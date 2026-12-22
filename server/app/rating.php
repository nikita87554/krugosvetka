<?php
// Рейтинг Эло. Считает только сервер, внутри той же транзакции, которая заканчивает игру.
// Каждая рейтинговая игра — строка kv_games: появляется при старте, закрывается один раз (ended_at = 0 → время).
// Обычные комнаты сюда не попадают: у них нет строки в kv_rated.
declare(strict_types=1);

const RATING_START = 500;
const RATING_FLOOR = 100;
const RATING_K = 16;
const PAIR_GAMES = 5;                // рейтинговых игр в день с одним соперником
const DAY_SHIFT = 5 * 3600000;       // день считаем по времени Казахстана, UTC+5
const RATED_NET = 1000;              // задержка сети, в которую верим в рейтинговой игре
const RATED_SETTINGS = ['n' => 15, 'time' => 10, 'mode' => 'fc', 'zones' => ZONES, 'level' => 'normal', 'options' => 4, 'speed' => true, 'penalty' => false];

// ---------- формула ----------

// $score: 1 — победа, 0.5 — ничья, 0 — поражение. Победа и поражение меняют рейтинг хотя бы на 1.
function elo(int $mine, int $other, float $score): int
{
    $d = (int) round(RATING_K * ($score - 1 / (1 + 10 ** (($other - $mine) / 400))));
    return $score === 1.0 ? max(1, $d) : ($score === 0.0 ? min(-1, $d) : $d);
}

function floored(int $rating, int $delta): int
{
    return max(RATING_FLOOR, $rating + $delta);
}

function stakes(int $mine, int $other): array
{
    return array_map(fn (float $s) => floored($mine, elo($mine, $other, $s)) - $mine, ['win' => 1.0, 'draw' => 0.5, 'loss' => 0.0]);
}

function game_day(int $now): int
{
    return intdiv($now + DAY_SHIFT, 86400000);
}

// ---------- комната ----------

function rated_player(array $in): array
{
    if (!isset($in['account'])) throw new Refusal('rated', 'Это рейтинговая комната. Войди в аккаунт или создай его, потом зайди сюда ещё раз.', 403);
    $me = auth(['token' => $in['account']]);
    sql('INSERT IGNORE INTO kv_ratings (user_id, rating) VALUES (?, ?)', [$me['id'], RATING_START]);
    return $me;
}

function create_rated(array $me): array
{
    return new_room($me['nick'], RATED_SETTINGS, fn (int $room) => sql('INSERT INTO kv_rated (room_id, u1) VALUES (?, ?)', [$room, $me['id']]));
}

function rated_change(array &$room, array $new): void
{
    $room['rated'] = array_merge($room['rated'], $new);
    sql('UPDATE kv_rated SET ' . implode(', ', array_map(fn ($k) => "$k = ?", array_keys($new))) . ' WHERE room_id = ?', [...array_values($new), $room['id']]);
}

function rated_sit(array &$room, array $me): void
{
    if ($room['rated']['u1'] === $me['id']) throw new Refusal('self', 'Это твоя комната. Для рейтинга нужен соперник с другим аккаунтом.', 409);
    rated_change($room, ['u2' => $me['id'], 'back2' => 0, 'game_id' => null]);
}

function rating_of(int $user): int
{
    $r = sql('SELECT rating FROM kv_ratings WHERE user_id = ?', [$user])->fetchColumn();
    return $r === false ? RATING_START : $r;
}

// Рейтинги обоих с блокировкой, всегда в одном порядке. Удалённого аккаунта в ответе не будет.
function lock_ratings(array $users): array
{
    $users = array_filter($users);
    sort($users);
    $out = [];
    foreach ($users as $u) {
        $r = sql('SELECT rating FROM kv_ratings WHERE user_id = ? FOR UPDATE', [$u])->fetchColumn();
        if ($r !== false) $out[$u] = $r;
    }
    return $out;
}

// Сколько игр этой пары уже засчитано или идёт сегодня. Брошенная обоими игра не считается.
function pair_games(array $rated, int $now, bool $lock = false): int
{
    $n = 0;
    foreach ([[$rated['u1'], $rated['u2']], [$rated['u2'], $rated['u1']]] as $pair) {
        $n += sql('SELECT COUNT(*) FROM kv_games g WHERE g.u1 = ? AND g.u2 = ? AND g.day = ? AND (g.ended_at > 0 OR EXISTS
            (SELECT 1 FROM duel_players p WHERE p.room_id = g.room_id AND p.gone = 0 AND p.seen_at > ?))' . ($lock ? ' FOR UPDATE' : ''),
            [...$pair, game_day($now), $now - GIVE_UP])->fetchColumn();
    }
    return $n;
}

// ---------- игра ----------

function rated_allowed(array $room, int $now): void
{
    $r = $room['rated'];
    if (!$r['u2']) return;
    if (pair_games($r, $now) >= PAIR_GAMES) throw new Refusal('pair', 'Сегодня с этим соперником уже ' . PAIR_GAMES . ' рейтинговых игр. Новые — завтра.', 409);
    if ((int) sql('SELECT COUNT(*) FROM kv_ratings WHERE user_id IN (?, ?)', [$r['u1'], $r['u2']])->fetchColumn() !== 2) throw new Refusal('nouser', 'Аккаунт одного из игроков удалён, рейтинговой игры не будет.', 409);
}

// Ставки фиксируются при старте: сколько показали, столько и начислим.
function rated_start(array &$room, int $now): bool
{
    $r = $room['rated'];
    $now_ratings = lock_ratings([$r['u1'], $r['u2']]);
    if (count($now_ratings) !== 2 || pair_games($r, $now, true) >= PAIR_GAMES) return false;
    sql('INSERT INTO kv_games (room_id, day, started_at, u1, u2, base1, base2) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [$room['id'], game_day($now), $now, $r['u1'], $r['u2'], $now_ratings[$r['u1']], $now_ratings[$r['u2']]]);
    rated_change($room, ['game_id' => (int) db()->lastInsertId(), 'back1' => 0, 'back2' => 0]);
    return true;
}

// Засчитать игру. Второй раз ничего не делает: строка уже закрыта.
function settle(array $room, string $how, int $winner): void
{
    $id = $room['rated']['game_id'] ?? null;
    if (!$id) return;
    $g = sql('SELECT * FROM kv_games WHERE id = ? AND ended_at = 0 FOR UPDATE', [$id])->fetch();
    if (!$g) return;
    $now = lock_ratings([$g['u1'], $g['u2']]);
    $score = totals($room);
    $set = ['ended_at' => now_ms(), 'how' => $how, 'winner' => $winner, 'score1' => $score[1]['score'], 'score2' => $score[2]['score']];
    foreach ([1, 2] as $slot) {
        $user = $g["u$slot"];
        if (!isset($now[$user])) continue;   // аккаунт удалили во время игры
        $delta = elo($g["base$slot"], $g['base' . (3 - $slot)], $winner === 0 ? 0.5 : ($winner === $slot ? 1.0 : 0.0));
        $set["from$slot"] = $now[$user];
        $set["to$slot"] = floored($now[$user], $delta);
        sql('UPDATE kv_ratings SET rating = ?, games = games + 1 WHERE user_id = ?', [$set["to$slot"], $user]);
    }
    sql('UPDATE kv_games SET ' . implode(', ', array_map(fn ($k) => "$k = ?", array_keys($set))) . ' WHERE id = ?', [...array_values($set), $id]);
}

function drop_game(array &$room): void
{
    if ($room['rated']['game_id']) sql('DELETE FROM kv_games WHERE id = ? AND ended_at = 0', [$room['rated']['game_id']]);
    rated_change($room, ['game_id' => null]);
}

function game_over(array $room): bool { return $room['done'] >= count($room['questions']); }
function before_start(array $room, int $now): bool { return $room['done'] === 0 && $room['state'] === 'question' && $now < $room['start_at']; }

// Кто пропал. Вызывается до обновления времени последнего запроса.
// Поражение — если соперник ждал непрерывно 60 секунд. Вернулся через минуту, а соперника нет — игра отменяется.
function rated_presence(array &$room, int $me, int $now): void
{
    if (!playing($room) || game_over($room)) return;
    $other = $room['players'][3 - $me];
    $gap = $now - $room['players'][$me]['seen_at'];
    $away = $now - $other['seen_at'];
    if ($gap >= GIVE_UP && $away >= AWAY) {
        drop_game($room);
        change($room, ['state' => 'finished', 'reason' => 'cancel', 'winner' => 0]);
        return;
    }
    if ($gap >= AWAY) rated_change($room, ["back$me" => $now]);
    if ($now - max($other['seen_at'], $room['rated']["back$me"]) >= GIVE_UP) finish($room, 'away', $me);
}

// Выход до конца отсчёта рейтинг не меняет, после последнего вопроса — тоже: итог уже посчитан.
function rated_leave(array &$room, int $me, int $now): void
{
    if (game_over($room)) finish($room, 'end');
    elseif (before_start($room, $now)) {
        drop_game($room);
        change($room, ['state' => $me === 1 ? 'closed' : 'lobby']);
    } else finish($room, 'left', 3 - $me);
}

// ---------- что видит игрок ----------

function rated_view(array $room, int $me, int $now, array $out): array
{
    $r = $room['rated'];
    $out['rated'] = ['max' => PAIR_GAMES];
    if (playing($room)) {
        // через сколько отсутствующему сопернику засчитается поражение
        $out['rated']['left'] = max(0, GIVE_UP - ($now - max($room['players'][3 - $me]['seen_at'], $r["back$me"])));
        return $out;
    }
    foreach ($out['players'] as &$p) $p['rating'] = rating_of($r['u' . $p['slot']]);
    unset($p);
    if ($r['u2']) {
        $other = 3 - $me;
        $out['rated'] += ['today' => pair_games($r, $now), 'stake' => stakes(rating_of($r["u$me"]), rating_of($r["u$other"]))];
    }
    if ($room['state'] === 'finished' && $r['game_id']) {
        $g = sql("SELECT from$me AS a, to$me AS b FROM kv_games WHERE id = ?", [$r['game_id']])->fetch();
        if ($g && $g['b']) $out['rated']['result'] = ['from' => $g['a'], 'to' => $g['b']];
    }
    return $out;
}
