<?php
// Настройки, база, ограничение частоты запросов, уборка.
declare(strict_types=1);

const ROOM_LIFE = 86400000;   // комната живёт сутки, мс

function now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

final class BadConfig extends RuntimeException {}

function config(): array
{
    static $config = null;
    if ($config === null) {
        $file = getenv('DUEL_CONFIG') ?: dirname(__DIR__) . '/config.php';
        if (!is_file($file)) throw new RuntimeException('нет config.php');
        try { $config = require $file; } catch (ParseError $e) { $config = false; }
        if (!is_array($config)) { $config = null; throw new BadConfig('опечатка в config.php'); }
    }
    return $config;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = config();
        try {
            $new = new PDO("mysql:host={$c['host']};" . (isset($c['port']) ? "port={$c['port']};" : '') . "dbname={$c['database']};charset=utf8mb4", $c['user'], $c['password'], [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
                PDO::ATTR_STRINGIFY_FETCHES => false,
                PDO::ATTR_TIMEOUT => 5,
            ]);
        } catch (PDOException $e) {
            throw new RuntimeException('база недоступна', (int) $e->getCode());   // без исходного текста: там имя пользователя
        }
        $new->exec('SET SESSION innodb_lock_wait_timeout = 5');
        $pdo = $new;
    }
    return $pdo;
}

function sql(string $query, array $args = []): PDOStatement
{
    $s = db()->prepare($query);
    $s->execute($args);
    return $s;
}

// Два запроса столкнулись в базе (1213 — взаимная блокировка, 1205 — долго ждали). Такое бывает и безопасно повторить.
function retry(callable $work)
{
    for ($try = 1; ; $try++) {
        try {
            return $work();
        } catch (PDOException $e) {
            if ($try === 4 || !in_array($e->errorInfo[1] ?? 0, [1205, 1213], true)) throw $e;
            usleep(random_int(5000, 40000) * $try);
        }
    }
}

// После обновления сервера новых таблиц может ещё не быть: создаём их и повторяем запрос.
function with_tables(callable $work)
{
    try {
        return $work();
    } catch (PDOException $e) {
        if (($e->errorInfo[1] ?? 0) !== 1146) throw $e;
        schema();
        return $work();
    }
}

// Таблицы создаются сами при первом открытии страницы проверки.
function schema(): void
{
    $end = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    db()->exec('CREATE TABLE IF NOT EXISTS duel_rooms (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        code CHAR(6) CHARACTER SET ascii NOT NULL UNIQUE,
        created_at BIGINT NOT NULL,
        state VARCHAR(10) NOT NULL,
        settings TEXT NOT NULL,
        game INT NOT NULL DEFAULT 0,
        q INT NOT NULL DEFAULT 0,
        done INT NOT NULL DEFAULT 0,
        start_at BIGINT NOT NULL DEFAULT 0,
        counted TINYINT NOT NULL DEFAULT 0,
        reveal_at BIGINT NOT NULL DEFAULT 0,
        questions MEDIUMTEXT NULL,
        prev_codes TEXT NULL,
        reason VARCHAR(10) NOT NULL DEFAULT \'\',
        winner TINYINT NOT NULL DEFAULT 0,
        KEY created_at (created_at))' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS duel_players (
        room_id BIGINT UNSIGNED NOT NULL,
        slot TINYINT NOT NULL,
        token CHAR(64) CHARACTER SET ascii NOT NULL,
        name VARCHAR(40) NOT NULL,
        seen_at BIGINT NOT NULL,
        ready TINYINT NOT NULL DEFAULT 0,
        gone TINYINT NOT NULL DEFAULT 0,
        PRIMARY KEY (room_id, slot),
        FOREIGN KEY (room_id) REFERENCES duel_rooms (id) ON DELETE CASCADE)' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS duel_answers (
        room_id BIGINT UNSIGNED NOT NULL,
        q INT NOT NULL,
        slot TINYINT NOT NULL,
        c1 TINYINT NULL,
        c2 TINYINT NULL,
        ms INT NOT NULL,
        good TINYINT NOT NULL,
        points INT NOT NULL,
        PRIMARY KEY (room_id, q, slot),
        FOREIGN KEY (room_id) REFERENCES duel_rooms (id) ON DELETE CASCADE)' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS duel_limits (
        who CHAR(32) CHARACTER SET ascii NOT NULL,
        bucket VARCHAR(10) CHARACTER SET ascii NOT NULL,
        slice BIGINT NOT NULL,
        n INT NOT NULL,
        PRIMARY KEY (who, bucket),
        KEY slice (slice))' . $end);
    // Аккаунты. Отдельные таблицы: таблицы дуэлей не меняются, прежняя версия сервера продолжает с ними работать.
    db()->exec('CREATE TABLE IF NOT EXISTS kv_users (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        nick VARCHAR(16) NOT NULL,
        nick_key VARCHAR(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL UNIQUE,
        pass VARCHAR(255) CHARACTER SET ascii NOT NULL,
        code CHAR(64) CHARACTER SET ascii NOT NULL,
        created_at BIGINT NOT NULL)' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS kv_tokens (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        hash CHAR(64) CHARACTER SET ascii NOT NULL UNIQUE,
        device VARCHAR(40) NOT NULL,
        created_at BIGINT NOT NULL,
        seen_at BIGINT NOT NULL,
        KEY user_seen (user_id, seen_at),
        FOREIGN KEY (user_id) REFERENCES kv_users (id) ON DELETE CASCADE)' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS kv_progress (
        user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        rev INT NOT NULL,
        body MEDIUMTEXT NOT NULL,
        saved_at BIGINT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES kv_users (id) ON DELETE CASCADE)' . $end);
    // Рейтинг. kv_rated отмечает рейтинговые комнаты, kv_games хранит игры и после удаления комнаты.
    db()->exec('CREATE TABLE IF NOT EXISTS kv_ratings (
        user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        rating INT NOT NULL,
        games INT NOT NULL DEFAULT 0,
        KEY rating (rating),
        FOREIGN KEY (user_id) REFERENCES kv_users (id) ON DELETE CASCADE)' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS kv_rated (
        room_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        u1 BIGINT UNSIGNED NOT NULL,
        u2 BIGINT UNSIGNED NULL,
        game_id BIGINT UNSIGNED NULL,
        back1 BIGINT NOT NULL DEFAULT 0,
        back2 BIGINT NOT NULL DEFAULT 0,
        FOREIGN KEY (room_id) REFERENCES duel_rooms (id) ON DELETE CASCADE)' . $end);
    db()->exec('CREATE TABLE IF NOT EXISTS kv_games (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        room_id BIGINT UNSIGNED NOT NULL,
        day INT NOT NULL,
        started_at BIGINT NOT NULL,
        ended_at BIGINT NOT NULL DEFAULT 0,
        how VARCHAR(10) NOT NULL DEFAULT \'\',
        winner TINYINT NOT NULL DEFAULT 0,
        u1 BIGINT UNSIGNED NULL,
        u2 BIGINT UNSIGNED NULL,
        base1 INT NOT NULL,
        base2 INT NOT NULL,
        from1 INT NULL,
        to1 INT NULL,
        from2 INT NULL,
        to2 INT NULL,
        score1 INT NOT NULL DEFAULT 0,
        score2 INT NOT NULL DEFAULT 0,
        KEY pair (u1, u2, day),
        KEY second (u2),
        KEY open (ended_at),
        FOREIGN KEY (u1) REFERENCES kv_users (id) ON DELETE SET NULL,
        FOREIGN KEY (u2) REFERENCES kv_users (id) ON DELETE SET NULL)' . $end);
}

// Адрес посетителя. ip_header нужен, только если хостинг передаёт настоящий адрес в отдельном заголовке.
// В списке адресов верим последнему: его дописывает сам хостинг, остальные мог придумать посетитель.
function client_ip(): string
{
    $h = config()['ip_header'] ?? '';
    $ip = $h !== '' ? trim(array_slice(explode(',', (string) ($_SERVER[$h] ?? '')), -1)[0]) : '';
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : (string) ($_SERVER['REMOTE_ADDR'] ?? '');
}

// Не больше $max запросов за $seconds с одного адреса.
function limit(string $bucket, int $max, int $seconds): void
{
    limit_for(null, $bucket, $max, $seconds);
}

// То же для любого имени: ника, аккаунта. Сами адреса и имена не храним, только их отпечаток.
function limit_for(?string $name, string $bucket, int $max, int $seconds): void
{
    try {
        $who = substr(hash_hmac('sha256', $name ?? client_ip(), 'duel' . config()['password']), 0, 32);
        $slice = intdiv(time(), $seconds) * $seconds;
        retry(fn () => sql('INSERT INTO duel_limits (who, bucket, slice, n) VALUES (?, ?, ?, 1)
             ON DUPLICATE KEY UPDATE n = IF(slice = VALUES(slice), n + 1, 1), slice = VALUES(slice)', [$who, $bucket, $slice]));
        $n = (int) sql('SELECT n FROM duel_limits WHERE who = ? AND bucket = ?', [$who, $bucket])->fetchColumn();
    } catch (Throwable $e) {
        if ($bucket === 'page') return;   // страница проверки должна открыться и без базы
        throw $e;
    }
    if ($n > $max) {
        header('Retry-After: ' . ($slice + $seconds - time()));
        throw new Refusal('often', 'Слишком много запросов. Подожди немного.', 429);
    }
}

// Старые комнаты и отпечатки. Вместе с комнатой удаляются игроки и ответы.
function sweep(bool $always = false): void
{
    if (!$always && random_int(1, 50) !== 1) return;
    // сначала находим старые без блокировок, потом удаляем по ключу: идущие игры не ждут
    foreach (sql('SELECT id FROM duel_rooms WHERE created_at < ? LIMIT 200', [now_ms() - ROOM_LIFE])->fetchAll() as $r) {
        retry(fn () => sql('DELETE FROM duel_rooms WHERE id = ?', [$r['id']]));
    }
    foreach (sql('SELECT who, bucket FROM duel_limits WHERE slice < ? LIMIT 500', [time() - 172800])->fetchAll() as $r) {
        retry(fn () => sql('DELETE FROM duel_limits WHERE who = ? AND bucket = ? AND slice < ?', [$r['who'], $r['bucket'], time() - 172800]));
    }
    // рейтинговые игры, которые бросили оба: комнаты уже нет, засчитывать нечего
    foreach (sql('SELECT id FROM kv_games WHERE ended_at = 0 AND started_at < ? LIMIT 200', [now_ms() - 2 * ROOM_LIFE])->fetchAll() as $r) {
        retry(fn () => sql('DELETE FROM kv_games WHERE id = ? AND ended_at = 0', [$r['id']]));
    }
}
