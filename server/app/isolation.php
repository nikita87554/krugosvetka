<?php
// Магазин на том же хостинге. Сервер сам закрывает себе всё, кроме своей папки,
// а на странице проверки говорит, что было бы доступно без этого. Чужие файлы и таблицы не открывает.
declare(strict_types=1);

function own_dirs(): array
{
    $dirs = [dirname(__DIR__)];
    // только при проверке на Mac настройки и флаги лежат в других местах
    foreach ([getenv('DUEL_CONFIG') ? dirname(getenv('DUEL_CONFIG')) : '', getenv('DUEL_FLAGS') ?: ''] as $d) if ($d !== '') $dirs[] = $d;
    return $dirs;
}

// После этой строки PHP отказывается открывать файлы вне своей папки. Снять запрет до конца запроса нельзя.
function lock_in(): void
{
    $dirs = array_map(fn ($d) => rtrim($d, '/') . '/', own_dirs());
    $dirs[] = rtrim(sys_get_temp_dir(), '/') . '/';   // сюда PHP складывает большие запросы
    @ini_set('open_basedir', implode(PATH_SEPARATOR, $dirs));
}

function locked_in(): bool
{
    return (string) ini_get('open_basedir') !== '' && @scandir(dirname(__DIR__, 2)) === false;
}

// Папки рядом с нашей: имена и права, без захода внутрь. Вызывать до lock_in().
function neighbours(): array
{
    $home = dirname(__DIR__, 2);
    $out = [];
    foreach (@scandir($home) ?: [] as $name) {
        $path = $home . '/' . $name;
        if ($name[0] === '.' || $path === dirname(__DIR__) || !@is_dir($path)) continue;
        $out[] = [$name, @is_readable($path), @is_writable($path)];
    }
    return $out;
}

// Базы, к которым есть доступ у нашего пользователя, кроме своей и служебных.
function foreign_databases(): array
{
    $all = db()->query('SHOW DATABASES')->fetchAll(PDO::FETCH_COLUMN);
    $skip = ['information_schema', 'performance_schema', 'mysql', 'sys', strtolower(config()['database'])];
    return array_values(array_filter($all, fn ($n) => !in_array(strtolower($n), $skip, true)));
}
