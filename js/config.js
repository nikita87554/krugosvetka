'use strict';
// Адрес сервера дуэлей, например 'https://duel.example.ru/'. Пока он пустой, кнопки «Дуэль» в приложении нет.
// Вместе с ним нужно разрешить этот адрес в index.html (Content-Security-Policy: connect-src и img-src).
const DUEL_SERVER = '';
// При проверке на Mac (файл «Дуэль на Mac.command») сервер живёт рядом с приложением.
const DUEL_URL = DUEL_SERVER || (location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname) ? new URL('duel-api/', location.href).href : '');
