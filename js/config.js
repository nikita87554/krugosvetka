'use strict';
// Адрес сервера дуэлей. Если его убрать (''), кнопки «Дуэль» в приложении не будет.
// Этот же адрес разрешён в index.html (Content-Security-Policy: connect-src и img-src).
const DUEL_SERVER = 'https://duel.barefootcomfort.kz/';
// При проверке на Mac (файл «Дуэль на Mac.command») сервер живёт рядом с приложением.
const DUEL_LOCAL = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
const DUEL_URL = DUEL_LOCAL ? new URL('duel-api/', location.href).href : DUEL_SERVER;
