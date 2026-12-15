<?php
// manage_games.php - list, edit (rename / categories / Daily Double) and delete games.
// Every request requires a logged-in session. Mutations are POST + JSON only.
//
//   GET  manage_games.php                      -> {success, games: [...]}
//   POST {"action":"update","name":..., "newName":?, "categories":?[5], "dailyDouble":?{category,pointValue}}
//   POST {"action":"delete","name":...}

require_once __DIR__ . '/auth.php';

header('Content-Type: application/json');

const GAMES_DIR = __DIR__ . '/Games';
const POINT_VALUES = [100, 200, 300, 400, 500];

function respond($payload, $status = 200)
{
    http_response_code($status);
    echo json_encode($payload);
    exit;
}

function fail($message, $status = 400)
{
    respond(['success' => false, 'message' => $message], $status);
}

// Same rules as upload.php's sanitizeFolderName(), so renamed games look like uploaded ones.
function sanitize_game_name($name)
{
    $name = preg_replace('/[^A-Za-z0-9 _\-]/', '', (string) $name);
    $name = preg_replace('/\s+/', ' ', $name);
    return substr(trim($name), 0, 50);
}

// Resolve a client-supplied name to an existing game folder. Only exact matches against
// the real directory listing are accepted, so no path component can ever be injected.
function find_game($name)
{
    foreach (glob(GAMES_DIR . '/*', GLOB_ONLYDIR) ?: [] as $dir) {
        if (basename($dir) === $name && !is_link($dir)) {
            return $dir;
        }
    }
    return null;
}

function dd_images($category, $pointValue)
{
    $index = array_search($pointValue, POINT_VALUES, true);
    $question = 1 + ($category - 1) * 10 + $index * 2;
    return [sprintf('%04d.jpg', $question), sprintf('%04d.jpg', $question + 1)];
}

function default_config($name, $categories, $ddCategory = 4, $ddValue = 400)
{
    [$q, $a] = dd_images($ddCategory, $ddValue);
    $config = [
        'version' => '1.0',
        'name' => $name,
        'categories' => $categories,
        'pointValues' => POINT_VALUES,
        'dailyDouble' => [
            'enabled' => true,
            'category' => $ddCategory,
            'pointValue' => $ddValue,
            'questionImage' => $q,
            'answerImage' => $a,
        ],
        'finalJeopardy' => [
            'enabled' => true,
            'categoryImage' => '0051.jpg',
            'clueImage' => '0052.jpg',
            'answerImage' => '0053.jpg',
        ],
        'questions' => [],
    ];
    $n = 1;
    for ($cat = 1; $cat <= 5; $cat++) {
        foreach (POINT_VALUES as $points) {
            $config['questions']['cat' . $cat][$points] = [
                'question' => sprintf('%04d.jpg', $n),
                'answer' => sprintf('%04d.jpg', $n + 1),
            ];
            $n += 2;
        }
    }
    return $config;
}

function read_categories($dir)
{
    $file = $dir . '/categories.txt';
    if (!is_file($file)) {
        return [];
    }
    return array_slice(array_values(array_filter(array_map('trim', explode("\n", file_get_contents($file))), 'strlen')), 0, 5);
}

function read_config($dir)
{
    $file = $dir . '/game.json';
    if (!is_file($file)) {
        return null;
    }
    $config = json_decode(file_get_contents($file), true);
    return is_array($config) ? $config : null;
}

function write_file_atomic($path, $contents)
{
    $tmp = $path . '.tmp' . getmypid();
    if (file_put_contents($tmp, $contents) === false || !rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

function game_summary($dir)
{
    $config = read_config($dir);
    $images = glob($dir . '/[0-9][0-9][0-9][0-9].jpg') ?: [];
    $categories = $config['categories'] ?? read_categories($dir);
    return [
        'name' => basename($dir),
        'categories' => $categories,
        'hasConfig' => $config !== null,
        'dailyDouble' => $config['dailyDouble'] ?? ['category' => 4, 'pointValue' => 400, 'questionImage' => '0037.jpg', 'answerImage' => '0038.jpg'],
        'finalJeopardy' => $config['finalJeopardy'] ?? ['categoryImage' => '0051.jpg', 'clueImage' => '0052.jpg', 'answerImage' => '0053.jpg'],
        'questions' => $config['questions'] ?? default_config(basename($dir), $categories)['questions'],
        'imageCount' => count($images),
        'modified' => filemtime($dir),
    ];
}

function require_auth_json()
{
    if (!is_authenticated()) {
        fail('Your session expired. Reload the page and enter the PIN again.', 401);
    }
}

function delete_tree($dir)
{
    $items = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($items as $item) {
        // Symlinks are removed, never followed
        if ($item->isDir() && !$item->isLink()) {
            if (!rmdir($item->getPathname())) return false;
        } elseif (!unlink($item->getPathname())) {
            return false;
        }
    }
    return rmdir($dir);
}


require_auth_json();

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $games = array_map('game_summary', glob(GAMES_DIR . '/*', GLOB_ONLYDIR) ?: []);
    usort($games, fn($a, $b) => strcasecmp($a['name'], $b['name']));
    respond(['success' => true, 'games' => $games]);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    fail('Invalid request method.', 405);
}

$data = json_decode(file_get_contents('php://input'), true);
if (!is_array($data) || !isset($data['action'], $data['name'])) {
    fail('Invalid request.');
}

$dir = find_game((string) $data['name']);
if ($dir === null) {
    fail('Game not found.', 404);
}

if ($data['action'] === 'delete') {
    if (!delete_tree($dir)) {
        fail('Could not delete every file. Check folder permissions.', 500);
    }
    respond(['success' => true]);
}

if ($data['action'] === 'update') {
    $name = basename($dir);
    $config = read_config($dir);

    // Validate everything first so a bad request changes nothing
    $categories = null;
    if (isset($data['categories'])) {
        if (!is_array($data['categories']) || count($data['categories']) !== 5) {
            fail('Exactly five category names are required.');
        }
        $categories = [];
        foreach ($data['categories'] as $c) {
            $c = substr(trim(strip_tags((string) $c)), 0, 100);
            if ($c === '') fail('All five category names are required.');
            $categories[] = $c;
        }
    }

    $ddCategory = $ddValue = null;
    if (isset($data['dailyDouble'])) {
        $ddCategory = (int) ($data['dailyDouble']['category'] ?? 0);
        $ddValue = (int) ($data['dailyDouble']['pointValue'] ?? 0);
        if ($ddCategory < 1 || $ddCategory > 5 || !in_array($ddValue, POINT_VALUES, true)) {
            fail('Invalid Daily Double location.');
        }
    }

    $newName = $name;
    if (isset($data['newName']) && $data['newName'] !== $name) {
        $newName = sanitize_game_name($data['newName']);
        if ($newName === '') fail('Game name is required.');
        // A case-only change (macOS/Windows are case-insensitive) is allowed; anything else must be free
        if (strcasecmp($newName, $name) !== 0 && file_exists(GAMES_DIR . '/' . $newName)) {
            fail('A game with that name already exists.', 409);
        }
    }

    // Build the new config (creating one for legacy games that only have categories.txt)
    $categories = $categories ?? ($config['categories'] ?? read_categories($dir));
    if (count($categories) !== 5) {
        fail('This game has no valid categories yet. Enter all five.');
    }
    $config = $config ?? default_config($name, $categories);
    $config['name'] = $newName;
    $config['categories'] = $categories;
    if ($ddCategory !== null) {
        [$q, $a] = dd_images($ddCategory, $ddValue);
        $config['dailyDouble'] = ['enabled' => true, 'category' => $ddCategory, 'pointValue' => $ddValue, 'questionImage' => $q, 'answerImage' => $a];
    }

    if (!write_file_atomic($dir . '/game.json', json_encode($config, JSON_PRETTY_PRINT))
        || !write_file_atomic($dir . '/categories.txt', implode(PHP_EOL, $categories))) {
        fail('Could not save changes. Check folder permissions.', 500);
    }

    if ($newName !== $name) {
        if (!rename($dir, GAMES_DIR . '/' . $newName)) {
            fail('Changes were saved but the folder could not be renamed.', 500);
        }
        $dir = GAMES_DIR . '/' . $newName;
    }

    respond(['success' => true, 'game' => game_summary($dir)]);
}

fail('Unknown action.');
