<?php
// Helpers shared by subfolders.php and manage_games.php.

// When a game was added. Prefers the `created` stamp in game.json; older games fall back to
// the date of their first slide (or folder), which doesn't change when metadata is edited.
function game_created($dir, $config = null)
{
    if (is_array($config) && !empty($config['created'])) {
        return (int) $config['created'];
    }
    $first = $dir . '/0001.jpg';
    return is_file($first) ? filemtime($first) : filemtime($dir);
}

// Cache-busting value for the picker thumbnail, or null if the game has none yet.
function game_thumb_version($dir)
{
    $thumb = $dir . '/thumb.jpg';
    return is_file($thumb) ? filemtime($thumb) : null;
}

// Which slide the thumbnail is made from. Defaults to the first clue (0001.jpg).
function game_cover($config)
{
    $cover = is_array($config) ? ($config['coverSlide'] ?? '') : '';
    return preg_match('/^00(0[1-9]|[1-4]\d|5[0-3])\.jpg$/', $cover) ? $cover : '0001.jpg';
}

// When the game's content or settings last changed. The folder's own date isn't used because
// it also moves when generated files (like thumb.jpg) are added.
function game_modified($dir)
{
    $times = [];
    foreach (['game.json', 'categories.txt', '0001.jpg'] as $file) {
        if (is_file($dir . '/' . $file)) {
            $times[] = filemtime($dir . '/' . $file);
        }
    }
    return $times ? max($times) : filemtime($dir);
}
