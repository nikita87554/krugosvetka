<?php
// Для страницы проверки: версии и пробная игра двух игроков в настоящей базе. Комната сразу удаляется.
declare(strict_types=1);

const MIN_MYSQL = '5.7.0';
const MIN_MARIADB = '10.3.0';

function database_version(): array
{
    $text = (string) db()->query('SELECT VERSION()')->fetchColumn();
    $maria = stripos($text, 'mariadb') !== false;
    // MariaDB иногда приписывает спереди «5.5.5-»
    preg_match($maria ? '/(\d+\.\d+\.\d+)-mariadb/i' : '/^(\d+\.\d+\.\d+)/', $text, $m);
    $v = $m[1] ?? '0.0.0';
    return [($maria ? 'MariaDB ' : 'MySQL ') . implode('.', array_slice(explode('.', $v), 0, 2)), version_compare($v, $maria ? MIN_MARIADB : MIN_MYSQL, '>=')];
}

function trial_game(): void
{
    $must = function (bool $ok, string $step): void { if (!$ok) throw new RuntimeException("пробная игра: $step"); };
    $names = ['Ёж 🚩', 'Б'];   // 🚩 проверяет, что база хранит utf8mb4
    [$code, $one] = new_room($names[0], clean_settings(['n' => 2, 'time' => 10, 'mode' => 'fcc', 'zones' => ['europe', 'asia'], 'level' => 'hard', 'options' => 6, 'speed' => true, 'penalty' => true]));
    try {
        $two = join_room($code, $names[1])['token'];
        play('ready', $code, $one, ['on' => true]);
        $b = play('ready', $code, $two, ['on' => true]);
        $must($b['state'] === 'question' && $b['game'] === 1 && $b['total'] === 2, 'начало');
        $must(array_column($b['players'], 'name') === $names, 'имена');
        sql('UPDATE duel_rooms SET start_at = start_at - 5000 WHERE code = ?', [$code]);   // не ждём отсчёт
        $q = json_decode((string) sql('SELECT questions FROM duel_rooms WHERE code = ?', [$code])->fetchColumn(), true)[0];
        [$i, $j] = [array_search($q['c'], $q['o'], true), array_search($q['c'], $q['o2'], true)];
        play('answer', $code, $one, ['q' => 0, 'game' => 1, 'pick' => $i, 'pick2' => $j, 'ms' => 400]);
        $b = play('answer', $code, $two, ['q' => 0, 'game' => 1, 'pick' => ($i + 1) % 6, 'pick2' => $j, 'ms' => 500]);
        $must($b['state'] === 'reveal' && $b['last']['code'] === $q['c'], 'ответ');
        $must($b['players'][0]['score'] > 100 && $b['players'][1]['score'] === 0 && $b['last']['answers'][0]['pick'] === $i, 'счёт');
        play('leave', $code, $two, []);
        $a = play('poll', $code, $one, []);
        $must($a['state'] === 'finished' && $a['winner'] === 1, 'итог');
    } finally {
        sql('DELETE FROM duel_rooms WHERE code = ?', [$code]);
    }
    $must((int) sql('SELECT COUNT(*) FROM duel_rooms WHERE code = ?', [$code])->fetchColumn() === 0, 'уборка');
}

// Пробный аккаунт: вход, запись, столкновение версий, удаление вместе со всеми данными.
function trial_account(): void
{
    $must = function (bool $ok, string $step): void { if (!$ok) throw new RuntimeException("пробный аккаунт: $step"); };
    $password = bin2hex(random_bytes(8));
    $a = create_account('Check' . random_int(100000000, 999999999), $password, 'Проверка');
    try {
        $me = auth(['token' => $a['token']]);
        $body = '{"v":1,"progress":{"flags":{"fr":{"step":1,"top":1,"lapses":0,"due":1,"paint":0,"t":1,"lt":0}},"capitals":{},"both":{}},"days":[]}';
        $push = fn (int $rev) => act_owner(['do' => 'push', 'rev' => $rev, 'body' => $body], $me);
        $must($push(0) === ['rev' => 1] && $push(1) === ['rev' => 2], 'запись');
        $must($push(1) === ['conflict' => true] && $push(0) === ['conflict' => true], 'столкновение версий');
        $must(act_owner(['do' => 'pull'], $me) === ['rev' => 2, 'body' => $body], 'чтение');
        $must(password_verify($password, $me['pass']), 'пароль');
        act_owner(['do' => 'delete', 'password' => $password], $me);
    } finally {
        sql('DELETE FROM kv_users WHERE id = ?', [$a['id']]);
    }
    $left = sql('SELECT (SELECT COUNT(*) FROM kv_tokens WHERE user_id = ?) + (SELECT COUNT(*) FROM kv_progress WHERE user_id = ?)', [$a['id'], $a['id']])->fetchColumn();
    $must((int) $left === 0, 'удаление');
}

// Пробная рейтинговая игра: гостя не пускает, выход — поражение, рейтинг меняется один раз. Аккаунты и игра удаляются.
function trial_rating(): void
{
    $must = function (bool $ok, string $step): void { if (!$ok) throw new RuntimeException("пробный рейтинг: $step"); };
    $ids = [];
    $code = '';
    try {
        foreach ([0, 1] as $i) {
            $a = create_account('Check' . random_int(100000000, 999999999), bin2hex(random_bytes(8)), 'Проверка');
            $ids[] = $a['id'];
            $p[] = rated_player(['account' => $a['token']]);
        }
        [$code, $one] = create_rated($p[0]);
        try { join_room($code, 'Гость'); $must(false, 'гость вошёл'); } catch (Refusal $e) { $must($e->id === 'rated', 'отказ гостю'); }
        $two = join_room($code, $p[1]['nick'], $p[1])['token'];
        play('ready', $code, $one, ['on' => true]);
        $must(play('ready', $code, $two, ['on' => true])['state'] === 'question', 'начало');
        sql('UPDATE duel_rooms SET start_at = start_at - 5000 WHERE code = ?', [$code]);
        play('leave', $code, $two, []);
        $a = play('poll', $code, $one, []);
        $must($a['state'] === 'finished' && $a['winner'] === 1 && $a['rated']['result'] === ['from' => 500, 'to' => 508] && $a['rated']['today'] === 1, 'итог');
        $must(rating_of($ids[1]) === 492, 'поражение');
    } finally {
        if ($code) {
            sql('DELETE FROM kv_games WHERE room_id = (SELECT id FROM duel_rooms WHERE code = ?)', [$code]);
            sql('DELETE FROM duel_rooms WHERE code = ?', [$code]);
        }
        foreach ($ids as $id) sql('DELETE FROM kv_users WHERE id = ?', [$id]);
    }
}
