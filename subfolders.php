<?php
// Public listing of games for the picker on the opening screen, newest first.
require_once __DIR__ . '/games_lib.php';

header('Content-Type: application/json');

$games = [];
foreach (glob(__DIR__ . '/Games/*', GLOB_ONLYDIR) ?: [] as $dir) {
    $configFile = $dir . '/game.json';
    $config = is_file($configFile) ? json_decode(file_get_contents($configFile), true) : null;
    $games[] = [
        'name' => basename($dir),
        'created' => game_created($dir, $config),
        'thumbVersion' => game_thumb_version($dir),
        'coverSlide' => game_cover($config),
        'slidesVersion' => is_array($config) ? ($config['slidesVersion'] ?? null) : null,
    ];
}

usort($games, fn($a, $b) => $b['created'] <=> $a['created'] ?: strcasecmp($a['name'], $b['name']));

echo json_encode($games);
