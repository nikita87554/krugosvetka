<?php
// Приём запросов: проверка источника, частоты и формата. Правила игры в game.php.
declare(strict_types=1);

ini_set('display_errors', '0');
error_reporting(E_ALL);
require __DIR__ . '/db.php';
require __DIR__ . '/game.php';
require __DIR__ . '/check.php';

// Ошибка, текст которой можно показать игроку.
final class Refusal extends Exception
{
    public string $id;
    public int $status;
    public function __construct(string $id, string $text, int $status = 400)
    {
        parent::__construct($text);
        $this->id = $id;
        $this->status = $status;
    }
}

function send(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

function handle(): void
{
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    header('Cache-Control: no-store');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if ($method === 'GET' && isset($_GET['flag'])) {
        limit('flag', 900, 60);
        flag_image();
        return;
    }
    if ($method === 'GET') {
        limit('page', 20, 60);
        status_page();
        return;
    }

    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if (!in_array($origin, config()['origins'], true)) throw new Refusal('origin', 'Запрос не из приложения.', 403);
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    if ($method === 'OPTIONS') {
        header('Access-Control-Allow-Methods: POST');
        header('Access-Control-Allow-Headers: Content-Type');
        http_response_code(204);
        return;
    }
    if ($method !== 'POST') throw new Refusal('method', 'Так нельзя.', 405);

    limit('all', 420, 60);
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    if ($raw === false || strlen($raw) > 4096) throw new Refusal('size', 'Слишком большой запрос.', 413);
    $in = json_decode($raw, true, 6);
    if (!is_array($in)) throw new Refusal('format', 'Непонятный запрос.');
    send(['ok' => true] + act($in));
}

function flag_image(): void
{
    [$code, $key, $i] = [$_GET['r'] ?? '', $_GET['flag'], $_GET['i'] ?? '0'];
    if (!is_string($code) || !is_string($key) || !is_string($i) || !preg_match('/^[a-f0-9]{16}$/', $key) || !preg_match('/^[0-5]$/', $i)) throw new Refusal('flag', 'Нет такого флага.', 404);
    $file = flag_file(clean_code($code), $key, (int) $i);
    if ($file === null || !is_file($file)) throw new Refusal('flag', 'Нет такого флага.', 404);
    header('Content-Type: image/svg+xml');
    header('Cache-Control: private, max-age=3600');
    header('Cross-Origin-Resource-Policy: cross-origin');
    readfile($file);
}

// Страница для проверки в браузере: всё ли настроено. Паролей и имён не показывает.
function status_page(): void
{
    $rows = [['PHP ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION, PHP_VERSION_ID >= 80100, 'Выбери для сайта PHP 8.1 или новее']];
    $lack = array_filter(['pdo_mysql', 'mysqlnd', 'mbstring', 'json'], fn ($x) => !extension_loaded($x));
    $rows[] = ['Расширения PHP', !$lack, 'Не хватает: ' . implode(', ', $lack) . '. Включи их в настройках PHP или спроси поддержку'];
    $rows[] = ['Файлы приложения на месте', count(countries()) === 195 && is_file(flags_dir() . '/fr.svg'), 'Загрузи папку app целиком'];
    $db = $game = false;
    $version = null;
    try {
        db();
        schema();
        db()->query('SELECT COUNT(*) FROM duel_rooms');
        sweep(true);
        $db = true;
        $version = database_version();
        trial_game();
        $game = true;
    } catch (Throwable $e) {
        // своё сообщение без данных подключения, у ошибок базы — только номер
        error_log('duel: проверка: ' . get_class($e) . ' ' . $e->getCode() . ' ' . ($e instanceof PDOException ? ($e->errorInfo[1] ?? '') : $e->getMessage()));
    }
    $rows[] = ['База данных отвечает', $db, 'Проверь config.php: имя базы, пользователя и пароль'];
    if ($version) $rows[] = [$version[0], $version[1], 'Нужна MySQL 5.7 или MariaDB 10.3 и новее'];
    if ($db) $rows[] = ['Пробная игра прошла', $game, 'Пришли мне снимок этой страницы, паролей на ней нет'];
    $https = ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https' || ($_SERVER['SERVER_PORT'] ?? '') === '443';
    $rows[] = ['HTTPS', $https, 'Открой эту страницу по адресу с https://'];
    $good = !in_array(false, array_column($rows, 1), true);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Сервер дуэлей</title>',
        '<body style="font:18px/1.5 Georgia,serif;max-width:560px;margin:40px auto;padding:0 16px;background:#f3e8ca;color:#1f3a4d"><h1>', $good ? 'Сервер дуэлей работает' : 'Ещё не всё готово', '</h1><ul>';
    foreach ($rows as [$name, $ok, $tip]) echo '<li>', $ok ? '✓ ' : '✕ ', $name, $ok ? '' : '. <b>' . $tip . '</b>', '</li>';
    echo '</ul></body></html>';
}

try {
    handle();
} catch (Refusal $e) {
    send(['ok' => false, 'error' => $e->id, 'text' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    // подробности только в журнал хостинга, без данных подключения
    error_log('duel: ' . get_class($e) . ' ' . $e->getCode() . ' ' . basename($e->getFile()) . ':' . $e->getLine());
    send(['ok' => false, 'error' => 'server', 'text' => 'На сервере дуэлей ошибка. Попробуй чуть позже.'], 500);
}
