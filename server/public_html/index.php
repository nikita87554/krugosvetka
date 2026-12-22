<?php
// Единственный файл, доступный из интернета. Всё остальное лежит на уровень выше.
// Проверка версии стоит до остального кода и понятна даже очень старому PHP.
if (PHP_VERSION_ID < 80100) {
    header('Content-Type: text/html; charset=utf-8', true, 500);
    echo '<!doctype html><meta charset="utf-8"><h1>Нужен PHP 8.1 или новее</h1><p>Сейчас у сайта PHP ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION
        . '. Выбери PHP 8.2 в настройках этого сайта и подожди до 10 минут.</p>';
    exit;
}
require dirname(__DIR__) . '/app/http.php';
