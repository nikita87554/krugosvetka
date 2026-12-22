<?php
// Аккаунты и прогресс. Пароли — только password_hash, токены и коды восстановления — только хеш.
// Прогресс отдаётся и меняется только по токену владельца. Объединяют карточки телефоны, сервер хранит версию.
declare(strict_types=1);

const TOKEN_LIFE = 180 * 86400000;   // вход действует 180 дней с последнего использования
const MAX_DEVICES = 20;
const MAX_PROGRESS = 262144;         // байт; полный прогресс по 195 странам — около 90 КБ
const ACCOUNT_ACTIONS = ['register', 'login', 'recover', 'account', 'password', 'newcode', 'logout', 'logoutall', 'delete', 'pull', 'push'];

function act_account(array $in): array
{
    try {
        return run_account($in);
    } catch (PDOException $e) {
        // таблиц аккаунтов ещё нет: страницу проверки не открывали после обновления сервера
        if (($e->errorInfo[1] ?? 0) !== 1146) throw $e;
        schema();
        return run_account($in);
    }
}

function run_account(array $in): array
{
    return match ($in['do']) {
        'register' => act_register($in),
        'login' => act_login($in),
        'recover' => act_recover($in),
        default => act_owner($in, auth($in)),
    };
}

// ---------- проверка присланного ----------

function clean_nick($nick): string
{
    if (!is_string($nick) || !preg_match('/^(?:(?=[\p{Latin}\p{Cyrillic}])\p{L}|[0-9]){3,16}$/uD', $nick)) throw new Refusal('nick', 'Ник: от 3 до 16 букв и цифр, без пробелов.');
    return $nick;
}

// Одинаково выглядящие ники считаем одним: «Аня» русскими и латинскими буквами, большие и маленькие.
function nick_key(string $nick): string
{
    return strtr(mb_strtolower($nick, 'UTF-8'), ['а' => 'a', 'в' => 'b', 'е' => 'e', 'ё' => 'e', 'к' => 'k', 'м' => 'm', 'н' => 'h', 'о' => 'o', 'р' => 'p', 'с' => 'c',
        'т' => 't', 'у' => 'y', 'ү' => 'y', 'х' => 'x', 'і' => 'i', 'ї' => 'i', 'ј' => 'j', 'ѕ' => 's', 'һ' => 'h', '0' => 'o', '1' => 'i', 'l' => 'i']);
}

function clean_password($p, string $nick): string
{
    if (!is_string($p) || !mb_check_encoding($p, 'UTF-8') || preg_match('/\p{Cc}/u', $p)) throw new Refusal('password', 'Введи пароль.');
    if (mb_strlen($p, 'UTF-8') < 8) throw new Refusal('password', 'Пароль слишком короткий: нужно от 8 символов.');
    // bcrypt молча отбрасывает всё после 72 байт
    if (strlen($p) > 72) throw new Refusal('password', 'Пароль слишком длинный: до 72 латинских или 36 русских букв.');
    $low = mb_strtolower($p, 'UTF-8');
    $common = ['12345678', '123456789', '1234567890', '0987654321', '87654321', 'password', 'password1', 'qwertyui', 'qwerty123', 'qwertyuiop', 'йцукенгш', 'пароль123', '1q2w3e4r', 'iloveyou', 'krugosvetka', 'кругосветка'];
    if (in_array($low, $common, true) || $low === mb_strtolower($nick, 'UTF-8') || preg_match('/^(.)\1+$/u', $p)) throw new Refusal('password', 'Этот пароль легко угадать. Придумай другой.');
    return $p;
}

function clean_device($d): string
{
    if (!is_string($d) || !mb_check_encoding($d, 'UTF-8')) return 'Устройство';
    $d = trim((string) preg_replace(['/[\p{C}\p{Zl}\p{Zp}<>&]+/u', '/\s+/u'], ['', ' '], $d));
    return $d === '' ? 'Устройство' : mb_substr($d, 0, 40, 'UTF-8');
}

// Прогресс приходит текстом и хранится как есть, но только если это действительно прогресс «Кругосветки».
function clean_progress($text): string
{
    $bad = new Refusal('progress', 'Прогресс повреждён, не сохраняю его.');
    if (!is_string($text) || strlen($text) > MAX_PROGRESS) throw $bad;
    $data = json_decode($text, false, 14);
    if (!is_object($data) || ($data->v ?? null) !== 1 || !is_object($data->progress ?? null)) throw $bad;
    if (array_diff(array_keys(get_object_vars($data)), ['v', 'settings', 'progress', 'learn', 'place', 'missed', 'blitz', 'confused', 'days'])) throw $bad;
    foreach (['flags', 'capitals', 'both'] as $mode) {
        $cards = $data->progress->$mode ?? null;
        if (!is_object($cards)) throw $bad;
        foreach (get_object_vars($cards) as $code => $c) {
            if (!isset(countries()[$code]) || !is_object($c) || !is_int($c->step ?? null) || $c->step < 0 || $c->step > 6) throw $bad;
            foreach (get_object_vars($c) as $n) if (!is_int($n) && !is_float($n)) throw $bad;
        }
    }
    $left = 60000;
    $walk = function ($x) use (&$walk, &$left, $bad): void {
        if (--$left < 0) throw $bad;
        if (is_string($x) && (mb_strlen($x, 'UTF-8') > 200 || strpbrk($x, '<>&') !== false)) throw $bad;
        if (is_array($x)) foreach ($x as $y) $walk($y);
        if (is_object($x)) foreach (get_object_vars($x) as $k => $y) {
            if (!preg_match('/^[\w:.-]{1,24}$/D', (string) $k)) throw $bad;
            $walk($y);
        }
    };
    $walk($data);
    return $text;
}

// ---------- коды и токены ----------

function new_code(): string
{
    $s = '';
    for ($i = 0; $i < 16; $i++) $s .= LETTERS[random_int(0, strlen(LETTERS) - 1)];
    return implode('-', str_split($s, 4));
}

function code_hash($code): string
{
    return hash('sha256', is_string($code) ? (string) preg_replace('/[^A-Z0-9]/', '', strtoupper($code)) : '');
}

function new_token(int $user, string $device): string
{
    $token = bin2hex(random_bytes(32));
    sql('INSERT INTO kv_tokens (user_id, hash, device, created_at, seen_at) VALUES (?, ?, ?, ?, ?)', [$user, hash('sha256', $token), $device, now_ms(), now_ms()]);
    sql('DELETE FROM kv_tokens WHERE user_id = ? AND seen_at < ?', [$user, now_ms() - TOKEN_LIFE]);
    // самые давние входы сверх лимита закрываем
    foreach (sql('SELECT id FROM kv_tokens WHERE user_id = ? ORDER BY seen_at DESC, id DESC LIMIT 100 OFFSET ' . MAX_DEVICES, [$user])->fetchAll() as $t) sql('DELETE FROM kv_tokens WHERE id = ?', [$t['id']]);
    return $token;
}

function auth(array $in): array
{
    $token = $in['token'] ?? null;
    if (is_string($token) && preg_match('/^[a-f0-9]{64}$/D', $token)) {
        $me = sql('SELECT t.id AS token_id, t.seen_at, u.id, u.nick, u.pass, u.created_at FROM kv_tokens t JOIN kv_users u ON u.id = t.user_id WHERE t.hash = ? AND t.seen_at > ?',
            [hash('sha256', $token), now_ms() - TOKEN_LIFE])->fetch();
        if ($me) {
            if (now_ms() - $me['seen_at'] > 600000) sql('UPDATE kv_tokens SET seen_at = ? WHERE id = ?', [now_ms(), $me['token_id']]);
            return $me;
        }
    }
    throw new Refusal('auth', 'Вход на этом устройстве закончился. Войди снова, прогресс здесь цел.', 401);
}

function hash_password(string $p): string
{
    return password_hash($p, PASSWORD_BCRYPT, ['cost' => 11]);
}

// ---------- вход и регистрация ----------

function act_register(array $in): array
{
    limit('reg', 10, 3600);
    $invite = config()['invite'] ?? '';
    if (!is_string($invite) || strlen($invite) < 8) throw new Refusal('closed', 'Регистрация сейчас закрыта.', 403);
    $given = $in['invite'] ?? '';
    if (!is_string($given) || !hash_equals(hash('sha256', strtoupper(trim($invite))), hash('sha256', strtoupper(trim($given))))) throw new Refusal('invite', 'Код приглашения не подходит.', 403);
    $nick = clean_nick($in['nick'] ?? null);
    $password = clean_password($in['password'] ?? null, $nick);
    limit_for('all', 'regall', 200, 86400);
    return create_account($nick, $password, clean_device($in['device'] ?? null));
}

function create_account(string $nick, string $password, string $device): array
{
    $code = new_code();
    try {
        sql('INSERT INTO kv_users (nick, nick_key, pass, code, created_at) VALUES (?, ?, ?, ?, ?)', [$nick, nick_key($nick), hash_password($password), code_hash($code), now_ms()]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') throw new Refusal('taken', 'Такой или очень похожий ник уже занят.', 409);
        throw $e;
    }
    $id = (int) db()->lastInsertId();
    return ['id' => $id, 'nick' => $nick, 'recovery' => $code, 'token' => new_token($id, $device)];
}

function find_user($nick): ?array
{
    if (!is_string($nick) || strlen($nick) > 100 || !mb_check_encoding($nick, 'UTF-8')) $nick = '';
    $key = nick_key($nick);
    limit('login', 30, 900);
    limit_for($key . '|' . client_ip(), 'nick', 8, 900);
    limit_for($key, 'nickall', 100, 3600);
    return sql('SELECT * FROM kv_users WHERE nick_key = ?', [$key])->fetch() ?: null;
}

function act_login(array $in): array
{
    $u = find_user($in['nick'] ?? null);
    $p = $in['password'] ?? null;
    // для несуществующего ника тратим столько же времени, чтобы его нельзя было отличить
    $good = password_verify(is_string($p) && strlen($p) <= 72 ? $p : '', $u['pass'] ?? '$2y$11$abcdefghijklmnopqrstuuOZ3QFmDPOQXyY3mUp1cW6dCqgkQW1mC');
    if (!$u || !$good) throw new Refusal('login', 'Ник или пароль не подходит.', 403);
    return ['id' => $u['id'], 'nick' => $u['nick'], 'token' => new_token($u['id'], clean_device($in['device'] ?? null))];
}

function act_recover(array $in): array
{
    $u = find_user($in['nick'] ?? null);
    if (!hash_equals($u['code'] ?? str_repeat('0', 64), code_hash($in['recovery'] ?? null)) || !$u) throw new Refusal('login', 'Ник или код восстановления не подходит.', 403);
    $password = clean_password($in['password'] ?? null, $u['nick']);
    $code = new_code();
    // код одноразовый: из двух одновременных запросов пройдёт один
    if (sql('UPDATE kv_users SET pass = ?, code = ? WHERE id = ? AND code = ?', [hash_password($password), code_hash($code), $u['id'], $u['code']])->rowCount() !== 1) throw new Refusal('login', 'Этот код уже использован.', 403);
    sql('DELETE FROM kv_tokens WHERE user_id = ?', [$u['id']]);
    return ['id' => $u['id'], 'nick' => $u['nick'], 'recovery' => $code, 'token' => new_token($u['id'], clean_device($in['device'] ?? null))];
}

// ---------- действия владельца ----------

function confirm(array $in, array $me): void
{
    limit_for('user' . $me['id'], 'confirm', 10, 900);
    $p = $in['password'] ?? null;
    if (!is_string($p) || strlen($p) > 72 || !password_verify($p, $me['pass'])) throw new Refusal('wrong', 'Пароль не подходит.', 403);
}

function act_owner(array $in, array $me): array
{
    $id = $me['id'];
    switch ($in['do']) {
        case 'account':
            $list = sql('SELECT id, device, seen_at FROM kv_tokens WHERE user_id = ? AND seen_at > ? ORDER BY seen_at DESC', [$id, now_ms() - TOKEN_LIFE])->fetchAll();
            return ['nick' => $me['nick'], 'now' => now_ms(), 'devices' => array_map(fn ($t) => ['name' => $t['device'], 'seen' => $t['seen_at'], 'me' => $t['id'] === $me['token_id']], $list)];
        case 'pull':
            $p = sql('SELECT rev, body FROM kv_progress WHERE user_id = ?', [$id])->fetch();
            if (!$p) return ['rev' => 0, 'body' => null];
            return $p['rev'] === ($in['rev'] ?? null) ? ['rev' => $p['rev'], 'same' => true] : ['rev' => $p['rev'], 'body' => $p['body']];
        case 'push':
            limit_for('user' . $id, 'push', 60, 60);
            $rev = $in['rev'] ?? null;
            if (!is_int($rev) || $rev < 0) throw new Refusal('progress', 'Нет номера версии.');
            $body = clean_progress($in['body'] ?? null);
            // записываем, только если с прошлого чтения никто не успел раньше: иначе телефон объединит и повторит
            $done = $rev === 0
                ? sql('INSERT IGNORE INTO kv_progress (user_id, rev, body, saved_at) VALUES (?, 1, ?, ?)', [$id, $body, now_ms()])->rowCount()
                : sql('UPDATE kv_progress SET rev = rev + 1, body = ?, saved_at = ? WHERE user_id = ? AND rev = ?', [$body, now_ms(), $id, $rev])->rowCount();
            return $done === 1 ? ['rev' => $rev + 1] : ['conflict' => true];
        case 'password':
            confirm($in, $me);
            sql('UPDATE kv_users SET pass = ? WHERE id = ?', [hash_password(clean_password($in['fresh'] ?? null, $me['nick'])), $id]);
            sql('DELETE FROM kv_tokens WHERE user_id = ? AND id <> ?', [$id, $me['token_id']]);
            return [];
        case 'newcode':
            confirm($in, $me);
            $code = new_code();
            sql('UPDATE kv_users SET code = ? WHERE id = ?', [code_hash($code), $id]);
            return ['recovery' => $code];
        case 'logout':
            sql('DELETE FROM kv_tokens WHERE id = ?', [$me['token_id']]);
            return [];
        case 'logoutall':
            sql('DELETE FROM kv_tokens WHERE user_id = ?', [$id]);
            return [];
        case 'delete':
            confirm($in, $me);
            sql('DELETE FROM kv_users WHERE id = ?', [$id]);   // входы и прогресс удаляются вместе с ним
            return [];
    }
    throw new Refusal('do', 'Непонятный запрос.');
}
