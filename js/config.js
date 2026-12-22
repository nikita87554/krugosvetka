'use strict';
// Адрес сервера: дуэли и аккаунты. Это единственное место, где он записан.
// При переезде поменяй его здесь и выполни python3 tools/build_sw.py: разрешение в index.html обновится само.
// Если убрать (''), дуэлей и аккаунтов в приложении не будет.
const DUEL_SERVER = 'https://duel.barefootcomfort.kz/';
// При проверке на Mac (файл «Дуэль на Mac.command») сервер живёт рядом с приложением.
const DUEL_LOCAL = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
const DUEL_URL = DUEL_LOCAL ? new URL('duel-api/', location.href).href : DUEL_SERVER;
