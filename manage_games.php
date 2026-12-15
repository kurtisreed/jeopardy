<?php
// manage_games.php - list, edit (rename / categories / Daily Double) and delete games.
// Every request requires a logged-in session. Mutations are POST + JSON only.
//
//   GET  manage_games.php                      -> {success, games: [...]}
//   POST {"action":"update","name":..., "newName":?, "categories":?[5], "dailyDouble":?{category,pointValue}}
//   POST {"action":"delete","name":...}

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/games_lib.php';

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
        'slidesVersion' => $config['slidesVersion'] ?? null,
        'created' => game_created($dir, $config),
        'thumbVersion' => game_thumb_version($dir),
        'coverSlide' => game_cover($config),
        'customCover' => !empty($config['customCover']),
        'imageCount' => count($images),
        'modified' => game_modified($dir),
    ];
}

const MAX_SLIDE_BYTES = 25 * 1024 * 1024;   // per image
const MAX_TOTAL_BYTES = 600 * 1024 * 1024;  // all 53 images together

// Stamp the game so browsers re-fetch slides whose files were just replaced.
function touch_slides_version($dir, $created)
{
    $config = read_config($dir);
    if ($config === null) {
        $categories = read_categories($dir);
        if (count($categories) !== 5) {
            return; // legacy game with no usable categories: nothing to stamp
        }
        $config = default_config(basename($dir), $categories);
    }
    $config['slidesVersion'] = time();
    $config['created'] = $config['created'] ?? $created;
    write_file_atomic($dir . '/game.json', json_encode($config, JSON_PRETTY_PRINT));
}

// Replace all 53 slides of a game from an uploaded ZIP. Everything is validated and staged
// before the game folder is touched, and the swap is rolled back if it fails part-way.
// Returns an error message, or null on success.
function replace_slides($dir, $zipPath)
{
    $created = game_created($dir, read_config($dir)); // taken now, before 0001.jpg is replaced
    $zip = new ZipArchive();
    if ($zip->open($zipPath) !== true) {
        return 'Could not open the ZIP file.';
    }

    $entries = []; // slide number => zip entry name
    $total = 0;
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $entry = $zip->getNameIndex($i);
        if (!preg_match('/^(\d{4})\.jpg$/i', basename($entry), $m)) {
            continue;
        }
        $number = (int) $m[1];
        if ($number < 1 || $number > 53) {
            continue;
        }
        if (isset($entries[$number])) {
            $zip->close();
            return sprintf('The ZIP contains slide %04d more than once.', $number);
        }
        $size = $zip->statIndex($i)['size'];
        $total += $size;
        if ($size > MAX_SLIDE_BYTES || $total > MAX_TOTAL_BYTES) {
            $zip->close();
            return 'The ZIP is larger than the allowed size.';
        }
        if ($zip->getFromIndex($i, 3) !== "\xFF\xD8\xFF") {
            $zip->close();
            return sprintf('Slide %04d.jpg is not a valid JPEG.', $number);
        }
        $entries[$number] = $entry;
    }
    if (count($entries) !== 53) {
        $zip->close();
        return 'The ZIP should contain exactly 53 JPEG slides (0001.jpg to 0053.jpg), found ' . count($entries) . '.';
    }

    $work = __DIR__ . '/uploads/replace_' . bin2hex(random_bytes(6));
    $staged = $work . '/new';
    $backup = $work . '/old';
    if (!mkdir($staged, 0755, true) || !mkdir($backup, 0755, true)) {
        $zip->close();
        return 'Could not create a temporary folder (is ./uploads writable?).';
    }

    $error = null;
    $backedUp = [];
    $placed = [];
    try {
        // Stage the new slides under names we choose, never under zip-supplied paths
        foreach ($entries as $number => $entry) {
            $name = sprintf('%04d.jpg', $number);
            $in = $zip->getStream($entry);
            $out = fopen($staged . '/' . $name, 'wb');
            if (!$in || !$out || stream_copy_to_stream($in, $out) === false) {
                throw new RuntimeException('Could not read slide ' . $name . ' from the ZIP.');
            }
            fclose($in);
            fclose($out);
        }

        // Swap: move old slides aside, then move new ones in
        foreach (array_keys($entries) as $number) {
            $name = sprintf('%04d.jpg', $number);
            if (is_file($dir . '/' . $name)) {
                if (!rename($dir . '/' . $name, $backup . '/' . $name)) {
                    throw new RuntimeException('Could not move the existing slide ' . $name . ' aside.');
                }
                $backedUp[] = $name;
            }
        }
        foreach (array_keys($entries) as $number) {
            $name = sprintf('%04d.jpg', $number);
            if (!rename($staged . '/' . $name, $dir . '/' . $name)) {
                throw new RuntimeException('Could not write slide ' . $name . ' to the game folder.');
            }
            $placed[] = $name;
        }
    } catch (RuntimeException $e) {
        foreach ($placed as $name) {
            @unlink($dir . '/' . $name);
        }
        foreach ($backedUp as $name) {
            @rename($backup . '/' . $name, $dir . '/' . $name);
        }
        $error = $e->getMessage() . ' Nothing was changed.';
    }

    $zip->close();
    delete_tree($work);
    if ($error === null) {
        // A slide-based thumbnail is rebuilt from the new slides; a custom picture stays
        if (empty((read_config($dir) ?? [])['customCover'])) {
            @unlink($dir . '/thumb.jpg');
        }
        touch_slides_version($dir, $created);
    }
    return $error;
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

// Replace slides arrives as multipart/form-data (it carries a file), everything else as JSON
// (A multipart body that PHP discarded for exceeding post_max_size leaves $_POST and $_FILES empty.
// JSON requests also leave them empty, so only treat multipart bodies as "too large".)
$isMultipart = stripos($_SERVER['CONTENT_TYPE'] ?? '', 'multipart/form-data') === 0;
if ($isMultipart && empty($_POST) && empty($_FILES) && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
    fail('The upload is larger than this server allows (post_max_size is ' . ini_get('post_max_size') . ').', 413);
}
if (($_POST['action'] ?? '') === 'set_thumbnail') {
    $dir = find_game((string) ($_POST['name'] ?? ''));
    if ($dir === null) {
        fail('Game not found.', 404);
    }
    $file = $_FILES['thumb'] ?? ['error' => UPLOAD_ERR_NO_FILE];
    if (($thumbError = thumbnail_upload_error($file)) !== null) {
        fail($thumbError);
    }

    // Optional explicit cover choice: `cover` = the slide this thumbnail was made from, or
    // `custom` = an uploaded picture. Automatic generation sends neither, so it never changes
    // a saved choice.
    $cover = $_POST['cover'] ?? null;
    $custom = ($_POST['custom'] ?? '') === '1';
    if ($cover !== null && $custom) {
        fail('Choose either a slide or a custom picture.');
    }
    if ($cover !== null || $custom) {
        if ($cover !== null && (game_cover(['coverSlide' => $cover]) !== $cover || !is_file($dir . '/' . $cover))) {
            fail('Invalid cover slide.');
        }
        $config = read_config($dir);
        if ($config === null) {
            $categories = read_categories($dir);
            if (count($categories) !== 5) {
                fail('Add category names (Edit) before choosing a cover for this game.');
            }
            $config = default_config(basename($dir), $categories);
        }
        $config['created'] = $config['created'] ?? game_created($dir, null);
        unset($config['customCover']); // each choice replaces the previous one
        if ($custom) {
            $config['customCover'] = true;
            unset($config['coverSlide']);
        } elseif ($cover === '0001.jpg') {
            unset($config['coverSlide']); // back to the default
        } else {
            $config['coverSlide'] = $cover;
        }
        if (!write_file_atomic($dir . '/game.json', json_encode($config, JSON_PRETTY_PRINT))) {
            fail('Could not save the cover choice. Check folder permissions.', 500);
        }
    }
    if (!store_game_thumbnail($dir, $file)) {
        fail('Could not save the thumbnail.', 500);
    }
    $saved = read_config($dir);
    respond([
        'success' => true,
        'thumbVersion' => game_thumb_version($dir),
        'coverSlide' => game_cover($saved),
        'customCover' => !empty($saved['customCover']),
    ]);
}

if (($_POST['action'] ?? '') === 'replace_slides') {
    $dir = find_game((string) ($_POST['name'] ?? ''));
    if ($dir === null) {
        fail('Game not found.', 404);
    }
    $file = $_FILES['slides'] ?? null;
    if (!$file || $file['error'] !== UPLOAD_ERR_OK) {
        fail('The slides file did not upload (error ' . ($file['error'] ?? 'none') . ').');
    }
    ini_set('max_execution_time', 300);
    $error = replace_slides($dir, $file['tmp_name']);
    if ($error !== null) {
        fail($error, 400);
    }
    respond(['success' => true, 'game' => game_summary($dir)]);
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
    $config['created'] = $config['created'] ?? game_created($dir, null);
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
