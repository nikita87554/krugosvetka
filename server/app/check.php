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
