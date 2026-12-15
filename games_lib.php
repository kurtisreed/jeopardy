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

// Thumbnail uploads (picker icons): JPEG, at most 800px, at most 400KB.
// Returns an error message, or null if the uploaded file is acceptable.
function thumbnail_upload_error(array $file)
{
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || $file['size'] > 400 * 1024) {
        return 'The thumbnail did not upload or is too large.';
    }
    $info = @getimagesize($file['tmp_name']);
    if (!$info || $info[2] !== IMAGETYPE_JPEG || $info[0] > 800 || $info[1] > 800) {
        return 'The thumbnail must be a JPEG no larger than 800px.';
    }
    return null;
}

// Saves a validated upload as {dir}/thumb.jpg (via a temp file, so it's never half-written).
function store_game_thumbnail($dir, array $file)
{
    $tmp = $dir . '/thumb.jpg.tmp' . getmypid();
    if (!move_uploaded_file($file['tmp_name'], $tmp) || !rename($tmp, $dir . '/thumb.jpg')) {
        @unlink($tmp);
        return false;
    }
    return true;
}
