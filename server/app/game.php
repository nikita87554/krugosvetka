<?php
// Правила дуэли. Комната меняется только внутри транзакции с блокировкой, поэтому запросы двух игроков не мешают друг другу.
// Состояния: lobby → question ⇄ reveal → finished, pause — ждём пропавшего игрока, closed — создатель вышел.
declare(strict_types=1);

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // без похожих: O и 0, I, L и 1
const COUNTDOWN = 4200;     // отсчёт 3-2-1
const REVEAL = 4000;        // сколько показываем верный ответ
const PUBLISH = 2000;       // за сколько до начала отдаём следующий вопрос, чтобы у обоих успел загрузиться флаг
const GRACE = 1500;         // сколько ждём ответ, отправленный в последний момент
const NET = 2500;           // самая большая задержка сети, в которую верим
const AWAY = 6000;          // нет запросов дольше — игрок пропал
const GIVE_UP = 60000;      // после этого второй может завершить игру
const MODES = ['fc', 'cf', 'cc', 'fcc'];   // флаг → страна, страна → флаг, страна → столица, флаг → страна и столица
const ZONES = ['europe', 'asia', 'africa', 'namerica', 'samerica', 'oceania'];

function data(): array
{
    static $d = null;
    return $d ??= json_decode((string) file_get_contents(__DIR__ . '/countries.json'), true, 8, JSON_THROW_ON_ERROR);
}
function countries(): array { return data()['countries']; }
function flags_dir(): string { return getenv('DUEL_FLAGS') ?: __DIR__ . '/flags'; }

// ---------- проверка присланного ----------

function clean_code($code): string
{
    $code = is_string($code) ? strtoupper(trim($code)) : '';
    if (!preg_match('/^[' . LETTERS . ']{6}$/', $code)) throw new Refusal('code', 'В коде 6 букв и цифр. Проверь, всё ли введено верно.');
    return $code;
}

function clean_name($name): string
{
    if (!is_string($name) || !mb_check_encoding($name, 'UTF-8')) throw new Refusal('name', 'Введи имя.');
    // управляющие и невидимые символы, переворачивающие строку, убираем
    $name = trim((string) preg_replace(['/[\p{C}\p{Zl}\p{Zp}]+/u', '/\s+/u'], ['', ' '], $name));
    if ($name === '') throw new Refusal('name', 'Введи имя.');
    return mb_substr($name, 0, 20);
}

function clean_settings($s): array
{
    $bad = fn (string $what) => new Refusal('settings', "Проверь настройки: $what.");
    if (!is_array($s)) throw $bad('их нет');
    $n = $s['n'] ?? null;
    if (!is_int($n) || $n < 1 || $n > 50) throw $bad('вопросов может быть от 1 до 50');
    $time = $s['time'] ?? null;
    if (!is_int($time) || ($time !== 0 && ($time < 3 || $time > 60))) throw $bad('время — от 3 до 60 секунд или без ограничения');
    if (!in_array($s['mode'] ?? null, MODES, true)) throw $bad('что угадываем');
    $zones = $s['zones'] ?? null;
    if (!is_array($zones)) throw $bad('часть света');
    $zones = array_values(array_filter(ZONES, fn ($z) => in_array($z, $zones, true)));
    if (!$zones) throw $bad('выбери часть света');
    if (!in_array($s['level'] ?? null, ['easy', 'normal', 'hard'], true)) throw $bad('сложность');
    if (!in_array($s['options'] ?? null, [4, 6], true)) throw $bad('вариантов 4 или 6');
    if (!is_bool($s['speed'] ?? null) || !is_bool($s['penalty'] ?? null)) throw $bad('очки');
    return ['n' => min($n, count(pool($zones))), 'time' => $time, 'mode' => $s['mode'], 'zones' => $zones,
        'level' => $s['level'], 'options' => $s['options'], 'speed' => $s['speed'], 'penalty' => $s['penalty']];
}

// ---------- вопросы ----------

function pool(array $zones): array
{
    return array_keys(array_filter(countries(), fn ($c) => in_array($c[2], $zones, true)));
}

function mix(array $a): array
{
    $a = array_values($a);
    for ($i = count($a) - 1; $i > 0; $i--) {
        $j = random_int(0, $i);
        [$a[$i], $a[$j]] = [$a[$j], $a[$i]];
    }
    return $a;
}

function mates(string $code, string $list): array
{
    $all = [];
    foreach (data()[$list] as $g) if (in_array($code, $g, true)) $all = array_merge($all, $g);
    return mix(array_values(array_unique(array_diff($all, [$code]))));
}

// $what: 'name' — выбираем страну или флаг, 'capital' — столицу
function options(string $code, string $what, string $level, int $count): array
{
    $all = countries();
    $label = fn (string $x) => $what === 'capital' ? $all[$x][1] : $all[$x][0];
    $picked = [$code];
    $take = function (array $from, int $n) use (&$picked, $what, $count, $label): void {
        foreach ($from as $x) {
            if ($n <= 0 || count($picked) >= $count) return;
            if (in_array($x, $picked, true)) continue;
            // почти одинаковые флаги (Чад и Румыния) вместе не показываем
            if ($what === 'name') foreach (data()['twins'] as $pair) if (in_array($x, $pair, true) && array_intersect($pair, $picked)) continue 2;
            foreach ($picked as $p) if ($label($p) === $label($x)) continue 2;
            $picked[] = $x;
            $n--;
        }
    };
    $similar = $what === 'name' ? mates($code, 'similar') : [];
    $near = mates($code, 'regions');
    $same = mix(array_diff(array_keys(array_filter($all, fn ($c) => $c[2] === $all[$code][2])), [$code]));
    $world = mix(array_keys($all));
    if ($level === 'easy') {
        // непохожие флаги из других частей света
        $take(array_values(array_diff($world, $similar, $same)), $count);
    } elseif ($level === 'hard') {
        $take($similar, $count);
        $take($near, $count);
        $take($same, $count);
    } else {
        $take($similar, 1);
        $take($near, 1);
        $take($same, $count);
    }
    $take($world, $count);
    return mix($picked);
}

function make_questions(array $s, array $prev): array
{
    $pool = pool($s['zones']);
    // сначала страны, которых не было в прошлой игре, остальные — только если не хватает
    $codes = array_slice(array_merge(mix(array_diff($pool, $prev)), mix(array_intersect($pool, $prev))), 0, $s['n']);
    return array_map(function (string $code) use ($s) {
        $q = ['c' => $code, 'k' => bin2hex(random_bytes(8)), 'o' => options($code, $s['mode'] === 'cc' ? 'capital' : 'name', $s['level'], $s['options'])];
        if ($s['mode'] === 'fcc') $q['o2'] = options($code, 'capital', $s['level'], $s['options']);
        return $q;
    }, mix($codes));
}

// ---------- комната ----------

function in_room(string $code, callable $work)
{
    return retry(fn () => in_room_once($code, $work));
}

// Первый запрос берёт блокировку комнаты, поэтому всё прочитанное после него свежее при любом уровне изоляции.
function in_room_once(string $code, callable $work)
{
    db()->beginTransaction();
    try {
        $row = sql('SELECT * FROM duel_rooms WHERE code = ? AND created_at > ? FOR UPDATE', [$code, now_ms() - ROOM_LIFE])->fetch();
        if (!$row) throw new Refusal('room', 'Такой комнаты нет. Проверь код: комнаты живут сутки.', 404);
        $row['settings'] = json_decode($row['settings'], true);
        $row['questions'] = json_decode($row['questions'] ?? '[]', true);
        $row['rated'] = sql('SELECT * FROM kv_rated WHERE room_id = ?', [$row['id']])->fetch() ?: null;
        $row['players'] = [];
        foreach (sql('SELECT * FROM duel_players WHERE room_id = ? ORDER BY slot', [$row['id']]) as $p) $row['players'][$p['slot']] = $p;
        $result = $work($row);
        db()->commit();
        return $result;
    } catch (Throwable $e) {
        if (db()->inTransaction()) db()->rollBack();
        throw $e;
    }
}

function change(array &$room, array $new): void
{
    $room = array_merge($room, $new);
    foreach (['settings', 'questions', 'prev_codes'] as $k) if (isset($new[$k]) && is_array($new[$k])) $new[$k] = json_encode($new[$k], JSON_UNESCAPED_UNICODE);
    sql('UPDATE duel_rooms SET ' . implode(', ', array_map(fn ($k) => "$k = ?", array_keys($new))) . ' WHERE id = ?', [...array_values($new), $room['id']]);
}

function change_player(array &$room, int $slot, array $new): void
{
    $room['players'][$slot] = array_merge($room['players'][$slot], $new);
    sql('UPDATE duel_players SET ' . implode(', ', array_map(fn ($k) => "$k = ?", array_keys($new))) . ' WHERE room_id = ? AND slot = ?', [...array_values($new), $room['id'], $slot]);
}

function add_player(int $room, int $slot, string $name): array
{
    $token = bin2hex(random_bytes(16));
    $p = ['room_id' => $room, 'slot' => $slot, 'token' => hash('sha256', $token), 'name' => $name, 'seen_at' => now_ms(), 'ready' => 0, 'gone' => 0];
    sql('REPLACE INTO duel_players (room_id, slot, token, name, seen_at, ready, gone) VALUES (?, ?, ?, ?, ?, ?, ?)', array_values($p));
    return [$token, $p];
}

function answers(array $room, int $q): array
{
    $out = [];
    foreach (sql('SELECT * FROM duel_answers WHERE room_id = ? AND q = ?', [$room['id'], $q]) as $a) $out[$a['slot']] = $a;
    return $out;
}

function playing(array $room): bool { return in_array($room['state'], ['question', 'reveal', 'pause'], true); }

// Довести комнату до текущего момента: часы сервера идут, только когда кто-то спрашивает.
function tick(array &$room, int $now): void
{
    $here = fn (int $ms) => count(array_filter($room['players'], fn ($p) => !$p['gone'] && $now - $p['seen_at'] < $ms)) === 2;
    $limit = $room['settings']['time'] * 1000;

    $go = in_array($room['state'], ['lobby', 'finished'], true) && $here(10000) && $room['players'][1]['ready'] && $room['players'][2]['ready'];
    if ($go && $room['rated'] && !rated_start($room, $now)) {
        foreach ([1, 2] as $slot) change_player($room, $slot, ['ready' => 0]);
    } elseif ($go) {
        $qs = make_questions($room['settings'], json_decode($room['prev_codes'] ?? '[]', true));
        sql('DELETE FROM duel_answers WHERE room_id = ?', [$room['id']]);
        foreach ([1, 2] as $slot) change_player($room, $slot, ['ready' => 0]);
        change($room, ['state' => 'question', 'game' => $room['game'] + 1, 'q' => 0, 'done' => 0, 'start_at' => $now + COUNTDOWN, 'counted' => 1,
            'questions' => $qs, 'prev_codes' => array_column($qs, 'c'), 'reason' => '', 'winner' => 0]);
    }
    if ($room['state'] === 'question') {
        $got = answers($room, $room['q']);
        $late = $limit && $now > $room['start_at'] + $limit + GRACE;
        if (count($got) === 2 || $late) {
            foreach ([1, 2] as $slot) if (!isset($got[$slot])) put_answer($room, $slot, null, null, $limit);
            change($room, ['state' => 'reveal', 'done' => $room['q'] + 1, 'reveal_at' => $now]);
            // рейтинг считаем сразу после последнего ответа: приложения могут закрыть раньше, чем покажется итог
            if ($room['rated'] && game_over($room)) settle($room, 'end', leader($room));
        }
    }
    if ($room['state'] === 'reveal') {
        $last = $room['done'] >= count($room['questions']);
        if ($last && $now >= $room['reveal_at'] + REVEAL) finish($room, 'end');
        elseif (!$last && $now >= $room['reveal_at'] + REVEAL - PUBLISH) {
            if ($here(AWAY)) change($room, ['state' => 'question', 'q' => $room['done'], 'counted' => 0, 'start_at' => max($room['reveal_at'] + REVEAL, $now + 1300)]);
            else change($room, ['state' => 'pause']);
        }
    }
    if ($room['state'] === 'pause' && $here(3000)) {
        change($room, ['state' => 'question', 'q' => $room['done'], 'counted' => 1, 'start_at' => $now + COUNTDOWN]);
    }
}

function put_answer(array $room, int $slot, ?int $c1, ?int $c2, int $ms): void
{
    $s = $room['settings'];
    $q = $room['questions'][$room['q']];
    $good = $c1 !== null && $q['o'][$c1] === $q['c'] && ($s['mode'] !== 'fcc' || ($c2 !== null && $q['o2'][$c2] === $q['c']));
    $timeout = $c1 === null || ($s['mode'] === 'fcc' && $c2 === null);
    $points = 0;
    if ($good) $points = $s['speed'] ? 100 + (int) round(50 * max(0, 1 - $ms / (($s['time'] ?: 15) * 1000))) : 1;
    elseif (!$timeout && $s['penalty']) $points = $s['speed'] ? -50 : -1;
    sql('INSERT IGNORE INTO duel_answers (room_id, q, slot, c1, c2, ms, good, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [$room['id'], $room['q'], $slot, $c1, $c2, $ms, (int) $good, $points]);
}

// Счёт только по законченным вопросам. Ниже нуля не опускается.
function totals(array $room): array
{
    $t = [1 => ['score' => 0, 'good' => 0, 'ms' => 0], 2 => ['score' => 0, 'good' => 0, 'ms' => 0]];
    foreach (sql('SELECT * FROM duel_answers WHERE room_id = ? AND q < ? ORDER BY q', [$room['id'], $room['done']]) as $a) {
        $x = &$t[$a['slot']];
        $x['score'] = max(0, $x['score'] + $a['points']);
        $x['good'] += $a['good'];
        $x['ms'] += $a['ms'];
        unset($x);
    }
    foreach ($t as &$x) $x['avg'] = $room['done'] ? (int) round($x['ms'] / $room['done']) : 0;
    return $t;
}

function leader(array $room): int
{
    $t = totals($room);
    $by = $t[1]['score'] <=> $t[2]['score'];
    if ($by === 0 && $t[1]['good'] + $t[2]['good'] > 0) $by = $t[2]['avg'] <=> $t[1]['avg'];   // при равном счёте — кто быстрее
    return $by > 0 ? 1 : ($by < 0 ? 2 : 0);
}

function finish(array &$room, string $reason, int $winner = 0): void
{
    $winner = $winner ?: leader($room);
    if ($room['rated']) settle($room, $reason, $winner);
    change($room, ['state' => 'finished', 'reason' => $reason, 'winner' => $winner]);
}

// ---------- что видит игрок ----------

function view(array $room, int $me, int $now): array
{
    $s = $room['settings'];
    $all = countries();
    $played = $room['game'] > 0 && $room['state'] !== 'lobby';
    $t = $played ? totals($room) : null;
    $now_answers = $room['state'] === 'question' ? answers($room, $room['q']) : [];
    $players = [];
    foreach ($room['players'] as $slot => $p) {
        $players[] = ['slot' => $slot, 'name' => $p['name'], 'ready' => (bool) $p['ready'], 'gone' => (bool) $p['gone'],
            'away' => $slot === $me ? 0 : max(0, $now - $p['seen_at']), 'answered' => isset($now_answers[$slot])]
            + ($t ? ['score' => $t[$slot]['score'], 'good' => $t[$slot]['good'], 'avg' => $t[$slot]['avg']] : []);
    }
    $out = ['now' => $now, 'code' => $room['code'], 'state' => $room['state'], 'settings' => $s, 'me' => $me, 'players' => $players, 'game' => $room['game']];
    if ($room['rated']) $out = rated_view($room, $me, $now, $out);
    if (!$played) return $out;
    $out += ['total' => count($room['questions']), 'done' => $room['done'], 'reason' => $room['reason'], 'winner' => $room['winner']];

    // Верного ответа здесь нет: только картинка под случайным адресом и подписи вариантов.
    if ($room['state'] === 'question') {
        $q = $room['questions'][$room['q']];
        $names = fn (array $codes, int $i) => array_map(fn ($c) => $all[$c][$i], $codes);
        $ratio = fn (string $c) => $all[$c][3] ?? '';
        $out['question'] = ['q' => $room['q'], 'start' => $room['start_at'], 'counted' => (bool) $room['counted'], 'key' => $q['k']] + [
            'fc' => fn () => ['ratio' => $ratio($q['c']), 'options' => $names($q['o'], 0)],
            'cf' => fn () => ['title' => $all[$q['c']][0], 'ratios' => array_map($ratio, $q['o'])],
            'cc' => fn () => ['title' => $all[$q['c']][0], 'options' => $names($q['o'], 1)],
            'fcc' => fn () => ['ratio' => $ratio($q['c']), 'options' => $names($q['o'], 0), 'options2' => $names($q['o2'], 1)],
        ][$s['mode']]();
    }
    $show = function (int $i) use ($room): array {
        $q = $room['questions'][$i];
        $r = ['q' => $i, 'code' => $q['c'], 'options' => $q['o'], 'options2' => $q['o2'] ?? null, 'answers' => []];
        foreach (answers($room, $i) as $slot => $a) $r['answers'][] = ['slot' => $slot, 'pick' => $a['c1'], 'pick2' => $a['c2'], 'ms' => $a['ms'], 'good' => (bool) $a['good'], 'points' => $a['points']];
        return $r;
    };
    if ($room['state'] === 'finished') $out['review'] = $room['done'] ? array_map($show, range(0, $room['done'] - 1)) : [];
    elseif ($room['done']) $out['last'] = ['at' => $room['reveal_at'] + REVEAL] + $show($room['done'] - 1);
    return $out;
}

function flag_file(string $code, string $key, int $i): ?string
{
    $room = sql('SELECT state, settings, q, questions FROM duel_rooms WHERE code = ? AND created_at > ?', [$code, now_ms() - ROOM_LIFE])->fetch();
    if (!$room) return null;
    $mode = json_decode($room['settings'], true)['mode'];
    foreach (json_decode($room['questions'] ?? '[]', true) as $n => $q) {
        if (!hash_equals($q['k'], $key)) continue;
        if ($n > $room['q'] || $mode === 'cc') return null;   // будущие вопросы не выдаём
        $c = $mode === 'cf' ? ($q['o'][$i] ?? null) : ($i === 0 ? $q['c'] : null);
        return $c ? flags_dir() . "/$c.svg" : null;
    }
    return null;
}

// ---------- действия ----------

function act(array $in): array
{
    $do = $in['do'] ?? '';
    if ($do === 'create') return act_create($in);
    $code = clean_code($in['code'] ?? '');
    if ($do === 'join') return act_join($code, $in);

    $token = $in['token'] ?? '';
    if (!is_string($token) || !preg_match('/^[a-f0-9]{32}$/', $token)) throw new Refusal('token', 'Ты не в этой комнате.', 403);
    if (!in_array($do, ['poll', 'ready', 'answer', 'settings', 'finish', 'leave'], true)) throw new Refusal('do', 'Непонятный запрос.');
    sweep();
    return play($do, $code, $token, $in);
}

function play(string $do, string $code, string $token, array $in): array
{
    return in_room($code, function (array &$room) use ($do, $in, $token) {
        $me = 0;
        foreach ($room['players'] as $slot => $p) if (hash_equals($p['token'], hash('sha256', $token))) $me = $slot;
        if (!$me) throw new Refusal('token', 'Ты уже не в этой комнате.', 403);
        $now = now_ms();
        $other = 3 - $me;
        if ($room['rated']) rated_presence($room, $me, $now);
        if ($do !== 'leave') change_player($room, $me, ['seen_at' => $now, 'gone' => 0]);
        tick($room, $now);

        if ($do === 'ready' && in_array($room['state'], ['lobby', 'finished'], true)) {
            if ($room['rated'] && ($in['on'] ?? null) === true) rated_allowed($room, $now);
            change_player($room, $me, ['ready' => ($in['on'] ?? null) === true && isset($room['players'][2]) ? 1 : 0]);
        } elseif ($do === 'answer') {
            take_answer($room, $me, $in, $now);
        } elseif ($do === 'settings') {
            if ($room['rated']) throw new Refusal('rated', 'В рейтинговой игре правила одинаковые для всех.', 409);
            if ($me !== 1) throw new Refusal('host', 'Настройки меняет создатель комнаты.', 403);
            if (playing($room)) throw new Refusal('busy', 'Настройки можно изменить после игры.', 409);
            foreach (array_keys($room['players']) as $slot) change_player($room, $slot, ['ready' => 0]);
            change($room, ['settings' => clean_settings($in['settings'] ?? null), 'state' => 'lobby']);
        } elseif ($do === 'finish' && playing($room)) {
            $p = $room['players'][$other];
            if ($room['rated']) throw new Refusal('here', 'Если соперник не вернётся за 60 секунд, победа засчитается сама.', 409);
            if (!$p['gone'] && $now - $p['seen_at'] < GIVE_UP) throw new Refusal('here', 'Соперник ещё может вернуться.', 409);
            finish($room, 'away', $me);
        } elseif ($do === 'leave') {
            change_player($room, $me, ['gone' => 1, 'ready' => 0]);
            if (playing($room)) $room['rated'] ? rated_leave($room, $me, $now) : finish($room, 'left', $other);
            // после рейтинговой игры комнату не закрываем: второй ещё смотрит, как изменился рейтинг
            elseif ($me === 1 && !($room['rated'] && $room['state'] === 'finished')) change($room, ['state' => 'closed']);
            return ['left' => true];
        }
        tick($room, $now);
        return view($room, $me, $now);
    });
}

function act_create(array $in): array
{
    limit('create', 20, 600);
    if (($in['rated'] ?? null) === true) {
        [$code, $token] = create_rated(rated_player($in));
        sweep(true);
        return in_room($code, fn (array $room) => ['token' => $token] + view($room, 1, now_ms()));
    }
    $name = clean_name($in['name'] ?? null);
    $settings = clean_settings($in['settings'] ?? null);
    sweep(true);
    [$code, $token] = new_room($name, $settings);
    return in_room($code, fn (array $room) => ['token' => $token] + view($room, 1, now_ms()));
}

function new_room(string $name, array $settings, ?callable $more = null): array
{
    for ($try = 0; ; $try++) {
        $code = '';
        for ($i = 0; $i < 6; $i++) $code .= LETTERS[random_int(0, strlen(LETTERS) - 1)];
        try {
            sql('INSERT INTO duel_rooms (code, created_at, state, settings) VALUES (?, ?, ?, ?)', [$code, now_ms(), 'lobby', json_encode($settings)]);
            break;
        } catch (PDOException $e) {
            if ($e->getCode() !== '23000' || $try > 4) throw $e;   // такой код уже занят
        }
    }
    $id = (int) db()->lastInsertId();
    if ($more) $more($id);
    [$token] = add_player($id, 1, $name);
    return [$code, $token];
}

function act_join(string $code, array $in): array
{
    limit('join', 30, 60);
    // приложение сначала входит как обычно. Если комната рейтинговая, повторяет с аккаунтом: имя тогда — ник
    $me = isset($in['account']) ? rated_player($in) : null;
    return join_room($code, $me ? $me['nick'] : clean_name($in['name'] ?? null), $me);
}

function join_room(string $code, string $name, ?array $account = null): array
{
    return in_room($code, function (array &$room) use ($name, $account) {
        if ($room['rated'] && !$account) rated_player([]);   // откажет и объяснит
        if ($room['state'] === 'closed') throw new Refusal('closed', 'Создатель закрыл эту комнату. Попроси новую ссылку.', 410);
        $second = $room['players'][2] ?? null;
        if (playing($room) || ($second && !$second['gone'])) throw new Refusal('full', 'В комнате уже двое.', 409);
        if ($room['rated']) rated_sit($room, $account);
        [$token, $p] = add_player($room['id'], 2, $name);
        $room['players'][2] = $p;
        change_player($room, 1, ['ready' => 0]);
        if ($room['state'] !== 'lobby') change($room, ['state' => 'lobby']);
        return ['token' => $token] + view($room, 2, now_ms());
    });
}

function take_answer(array &$room, int $me, array $in, int $now): void
{
    // опоздавший или повторный ответ просто не учитываем: игрок увидит текущее состояние
    if ($room['state'] !== 'question' || ($in['q'] ?? null) !== $room['q'] || ($in['game'] ?? null) !== $room['game']) return;
    $s = $room['settings'];
    $passed = $now - $room['start_at'];
    if ($passed < 0) return;
    $limit = $s['time'] * 1000;
    $count = count($room['questions'][$room['q']]['o']);
    $pick = [];
    foreach (['pick', 'pick2'] as $k) {
        $v = $in[$k] ?? null;
        if ($v !== null && (!is_int($v) || $v < 0 || $v >= $count)) throw new Refusal('answer', 'Такого варианта нет.');
        $pick[] = $v;
    }
    if ($s['mode'] !== 'fcc') $pick[1] = null;
    $empty = $pick[0] === null || ($s['mode'] === 'fcc' && $pick[1] === null);
    if ($empty && (!$limit || $passed < $limit - 700)) return;   // «время вышло» раньше времени
    $ms = $in['ms'] ?? null;
    if (!is_int($ms)) throw new Refusal('answer', 'Нет времени ответа.');
    // Телефон не мог думать дольше, чем прошло, и сеть не могла задержать ответ больше чем на NET. В рейтинговой игре запас меньше.
    $ms = max(150, $passed - ($room['rated'] ? RATED_NET : NET), min($ms, $passed));
    put_answer($room, $me, $pick[0], $pick[1], $empty ? $limit : ($limit ? min($ms, $limit) : $ms));
}
