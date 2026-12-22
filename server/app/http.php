<?php
// Приём запросов: проверка источника, частоты и формата. Правила игры в game.php.
declare(strict_types=1);

ini_set('display_errors', '0');
error_reporting(E_ALL);
require __DIR__ . '/db.php';
require __DIR__ . '/game.php';
require __DIR__ . '/accounts.php';
require __DIR__ . '/rating.php';
require __DIR__ . '/isolation.php';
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
        lock_in();
        status_page(false);
        return;
    }
    // ключ приходит формой, а не в адресе: адреса попадают в журналы хостинга и историю браузера
    if ($method === 'POST' && isset($_POST['admin'])) {
        limit('page', 20, 60);
        $good = admin_key($_POST['admin']);
        $around = $good ? neighbours() : [];
        lock_in();
        status_page($good, $around, !$good);
        return;
    }
    lock_in();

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
    // большим бывает только прогресс. Текст внутри текста: кавычки в нём занимают вдвое больше места
    $raw = file_get_contents('php://input', false, null, 0, 2 * MAX_PROGRESS + 1);
    if ($raw === false || strlen($raw) > 2 * MAX_PROGRESS) throw new Refusal('size', 'Слишком большой запрос.', 413);
    $in = json_decode($raw, true, 6);
    if (!is_array($in)) throw new Refusal('format', 'Непонятный запрос.');
    if (strlen($raw) > 4096 && ($in['do'] ?? '') !== 'push') throw new Refusal('size', 'Слишком большой запрос.', 413);
    if (config()['closed'] ?? false) throw new Refusal('moving', 'Сервер переезжает. Обнови приложение или попробуй позже.', 503);
    send(['ok' => true] + with_tables(fn () => in_array($in['do'] ?? '', ACCOUNT_ACTIONS, true) ? act_account($in) : act($in)));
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

function admin_key($given): bool
{
    $key = config()['admin'] ?? '';
    return is_string($key) && strlen($key) >= 12 && is_string($given) && hash_equals(hash('sha256', $key), hash('sha256', trim($given)));
}

// Страница для проверки в браузере. Всем видно только, работает ли сервер. Версии, папки и базы — по ключу.
// Паролей не показывает никому.
function status_page(bool $full, array $around = [], bool $wrong = false): void
{
    config();
    $rows = [['PHP ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION, PHP_VERSION_ID >= 80100, 'Выбери для сайта PHP 8.1 или новее']];
    $lack = array_filter(['pdo_mysql', 'mysqlnd', 'mbstring', 'json'], fn ($x) => !extension_loaded($x));
    $rows[] = ['Расширения PHP', !$lack, 'Не хватает: ' . implode(', ', $lack) . '. Включи их в настройках PHP или спроси поддержку'];
    $rows[] = ['Файлы сервера на месте', count(countries()) === 195 && is_file(flags_dir() . '/fr.svg'), 'Загрузи папку app целиком'];
    $db = $game = $accounts = $rating = false;
    $version = $foreign = null;
    try {
        db();
        schema();
        db()->query('SELECT COUNT(*) FROM duel_rooms');
        sweep(true);
        $db = true;
        $version = database_version();
        if ($full) $foreign = foreign_databases();
        trial_game();
        $game = true;
        trial_account();
        $accounts = true;
        trial_rating();
        $rating = true;
    } catch (Throwable $e) {
        // своё сообщение без данных подключения, у ошибок базы — только номер
        error_log('duel: проверка: ' . get_class($e) . ' ' . $e->getCode() . ' ' . ($e instanceof PDOException ? ($e->errorInfo[1] ?? '') : $e->getMessage()));
    }
    $rows[] = ['База данных отвечает', $db, 'Проверь config.php: имя базы, пользователя и пароль'];
    if ($version) $rows[] = [$version[0], $version[1], 'Нужна MySQL 5.7 или MariaDB 10.3 и новее'];
    if ($db) $rows[] = ['Пробная игра прошла', $game, 'Пришли мне снимок этой страницы, паролей на ней нет'];
    if ($game) $rows[] = ['Пробный аккаунт: создан, сохранён, удалён', $accounts, 'Пришли мне снимок этой страницы, паролей на ней нет'];
    if ($accounts) $rows[] = ['Пробная рейтинговая игра: рейтинг посчитан', $rating, 'Пришли мне снимок этой страницы, паролей на ней нет'];
    $https = ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https' || ($_SERVER['SERVER_PORT'] ?? '') === '443';
    $rows[] = ['HTTPS', $https, 'Открой эту страницу по адресу с https://'];
    $good = !in_array(false, array_column($rows, 1), true);

    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Сервер «Кругосветки»</title>',
        '<style>body{font:18px/1.5 Georgia,serif;max-width:620px;margin:40px auto;padding:0 16px;background:#f3e8ca;color:#1f3a4d}h2{margin-top:32px}li{margin:6px 0}input,button{font:inherit;padding:8px 12px;border:2px solid;background:#fbf4df;color:inherit}</style>',
        '<body><h1>', $good ? 'Сервер работает' : 'Ещё не всё готово', '</h1>';
    if ($full) {
        print_rows($rows);
        print_isolation($around, $foreign);
        print_settings();
    } else {
        echo $wrong ? '<p><b>Ключ не подходит.</b></p>' : '', '<form method="post"><p>Подробности — по ключу <code>admin</code> из config.php</p><input type="password" name="admin" autocomplete="off" aria-label="Ключ"> <button>Показать</button></form>';
    }
    echo '</body></html>';
}

function print_rows(array $rows): void
{
    echo '<ul>';
    foreach ($rows as [$name, $ok, $tip]) echo '<li>', $ok ? '✓ ' : '✕ ', $name, $ok || $tip === '' ? '' : '. <b>' . $tip . '</b>', '</li>';
    echo '</ul>';
}

function print_isolation(array $around, ?array $foreign): void
{
    $e = fn ($x) => htmlspecialchars((string) $x, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $read = array_filter($around, fn ($n) => $n[1]);
    echo '<h2>Отделён ли магазин</h2><p>Смотрю только имена и права. Чужие файлы и таблицы не открываю.</p>';
    print_rows([
        $read ? ['Хостинг пускает в соседние папки, их ' . count($read), false, 'Полностью отделит только другой аккаунт хостинга'] : ['Хостинг не пускает в соседние папки', true, ''],
        locked_in() ? ['Сервер сам закрыл себе всё, кроме своей папки', true, ''] : ['Сервер не смог закрыть себе соседние папки', false, 'Напиши мне'],
        $foreign ? ['Видны чужие базы: ' . $e(implode(', ', $foreign)), false, 'Дай пользователю доступ только к его базе']
            : ['Чужих баз не видно', $foreign !== null, 'Не смог проверить: база не отвечает'],
    ]);
    if ($around) {
        echo '<p>Соседние папки, если бы сервер себя не закрыл:</p><ul>';
        foreach ($around as [$name, $r, $w]) echo '<li><code>', $e($name), '</code>: ', $r ? 'читать можно' : 'читать нельзя', ', ', $w ? 'менять можно' : 'менять нельзя', '</li>';
        echo '</ul>';
    }
}

function print_settings(): void
{
    $e = fn ($x) => htmlspecialchars((string) $x, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $invite = config()['invite'] ?? '';
    echo '<h2>Настройки</h2><ul><li>Регистрация: ', is_string($invite) && strlen($invite) >= 8 ? 'по коду приглашения' : 'закрыта, кода приглашения нет', '</li>',
        '<li>Твой адрес, как его видит сервер: <code>', $e(client_ip()), '</code>. Сравни с любым сайтом «мой IP». Если не совпал, ограничение попыток входа будет общим на всех: напиши мне</li>';
    foreach (['HTTP_X_REAL_IP', 'HTTP_X_FORWARDED_FOR'] as $h) if (isset($_SERVER[$h])) echo '<li>', $h, ': <code>', $e(substr((string) $_SERVER[$h], 0, 200)), '</code></li>';
    echo '</ul>';
}

try {
    handle();
} catch (Refusal $e) {
    send(['ok' => false, 'error' => $e->id, 'text' => $e->getMessage()], $e->status);
} catch (BadConfig $e) {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'OPTIONS' && !isset($_SERVER['HTTP_ORIGIN']) || isset($_POST['admin'])) {
        http_response_code(500);
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><meta charset="utf-8"><h1>Опечатка в config.php</h1><p>Проверь кавычки и запятые: каждая настройка заканчивается запятой.</p>';
    } else send(['ok' => false, 'error' => 'server', 'text' => 'На сервере ошибка. Попробуй чуть позже.'], 500);
} catch (Throwable $e) {
    // подробности только в журнал хостинга, без данных подключения
    error_log('duel: ' . get_class($e) . ' ' . $e->getCode() . ' ' . basename($e->getFile()) . ':' . $e->getLine());
    send(['ok' => false, 'error' => 'server', 'text' => 'На сервере ошибка. Попробуй чуть позже.'], 500);
}
