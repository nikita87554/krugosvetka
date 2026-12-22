<?php
// Необязательная уборка по расписанию (CronTab): php cron.php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require __DIR__ . '/db.php';
sweep(true);
