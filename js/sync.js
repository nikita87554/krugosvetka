'use strict';
// Синхронизация через закрытый репозиторий. Ключ лежит только в отдельной записи этого браузера:
// он не входит в прогресс и резервную копию и никогда не попадает в тексты ошибок.
const Sync = (() => {
  const REPO = 'nikita87554/krugosvetka-progress', FILE = 'progress.json';
  const API = `https://api.github.com/repos/${REPO}`;
  const KEY = 'krugosvetka.key', OFF = 'krugosvetka.sync-off', UNTIL = 'krugosvetka.key-until', INFO = 'krugosvetka.sync';
  const $ = (s) => document.querySelector(s);
  const MIN = 60000, WARN_DAYS = 7;

  let app = null, running = null, again = false, lastTry = 0;
  let info = { at: 0, dirty: true, error: '' };
  try { info = { ...info, ...JSON.parse(localStorage.getItem(INFO)) }; } catch { /* начнём заново */ }

  const key = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  // OFF — прогресс уже перенесён в аккаунт. И пока вошёл чужой аккаунт, его прогресс не должен попасть в этот репозиторий.
  const off = () => { try { return localStorage.getItem(OFF) === '1'; } catch { return false; } };
  const paused = () => off() || Account.foreign();
  const live = () => !!key() && !paused();
  const keep = () => { try { localStorage.setItem(INFO, JSON.stringify(info)); } catch { /* не страшно */ } };

  // ---------- срок ключа ----------
  // GitHub не сообщает его приложению, поэтому дату один раз вводит человек.

  const until = () => { try { return localStorage.getItem(UNTIL) || ''; } catch { return ''; } };
  const parts = (date) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date); return m && [+m[1], m[2] - 1, +m[3]]; };
  // целые календарные дни от сегодня, без ошибок из-за времени суток и перевода часов
  function daysLeft(date = until()) {
    const p = parts(date), now = new Date();
    return p ? Math.round((Date.UTC(...p) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000) : null;
  }
  const dateText = (date) => new Date(...parts(date)).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');

  // retry — само пройдёт, иначе нужен человек
  class Trouble extends Error { constructor(text, retry) { super(text); this.retry = retry; } }

  async function call(path, options = {}, secret = key()) {
    let r;
    try {
      r = await fetch(API + path, {
        ...options, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.timeout?.(20000),
      });
    } catch { throw new Trouble('Нет связи с GitHub', true); }
    if (r.status === 401) throw new Trouble('Ключ не подходит или его срок истёк. Создай новый и вставь в «Настройки → Синхронизация через GitHub»', false);
    if (r.status === 429 || (r.status === 403 && (r.headers.get('x-ratelimit-remaining') === '0' || r.headers.get('retry-after')))) throw new Trouble('GitHub просит подождать, повторю сам', true);
    if (r.status === 403) throw new Trouble('Ключу не хватает прав: нужен доступ Contents «Read and write»', false);
    if (r.status >= 500) throw new Trouble('GitHub сейчас не отвечает, повторю сам', true);
    return r;
  }

  const encode = (text) => { let s = ''; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };
  const decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

  async function checkRepo(secret) {
    const r = await call('', {}, secret);
    if (r.status !== 200) throw new Trouble('Ключ не видит репозиторий krugosvetka-progress. Проверь, что выбрал в ключе именно его', false);
    if ((await r.json()).private !== true) throw new Trouble('Репозиторий открыт для всех. Сделай его закрытым, тогда включу синхронизацию', false);
  }

  const parse = (data) => {
    try { return app.parse(JSON.parse(decode(data.content))); }
    catch { throw new Trouble('Файл прогресса в репозитории повреждён. Ничего не менял, прогресс на этом устройстве цел', false); }
  };
  // Только прочитать файл, для переноса в аккаунт.
  async function peek() {
    const r = await call(`/contents/${FILE}`);
    if (r.status !== 404) return parse(await r.json());
    await checkRepo(key());
    return null;
  }

  // Скачать, объединить, отправить. Если другое устройство успело раньше — ещё раз.
  async function exchange(secret, force) {
    for (let i = 0; i < 5; i++) {
      const r = await call(`/contents/${FILE}`, {}, secret);
      let sha, cloud = null;
      if (r.status === 404) await checkRepo(secret);   // файла ещё нет или ключ не видит репозиторий
      else {
        const data = await r.json();
        sha = data.sha;
        cloud = parse(data);
      }
      if (paused() && !force) return;   // пока ждали ответа, прогресс на устройстве мог смениться
      info.dirty = false;   // всё, что изменится после этой строки, уйдёт в следующий раз
      const merged = cloud ? mergeState(app.read(), cloud) : app.read();
      if (cloud) app.apply(merged);
      const text = cloudText(merged);
      if (cloud && !force && text === cloudText(cloud)) return;
      const who = { name: 'krugosvetka', email: 'sync@krugosvetka.invalid' };
      const w = await call(`/contents/${FILE}`, { method: 'PUT', body: JSON.stringify({ message: 'Прогресс', content: encode(text), sha, author: who, committer: who }) }, secret);
      if (w.ok) return;
      if (w.status === 404) throw new Trouble('Ключу не хватает прав: нужен доступ Contents «Read and write»', false);
      if (w.status !== 409 && w.status !== 422) throw new Trouble('GitHub не принял прогресс, повторю сам', true);
      await new Promise((ok) => setTimeout(ok, 200 + Math.random() * 800));
    }
    throw new Trouble('Другое устройство сохраняет одновременно, повторю сам', true);
  }

  async function run(secret = key(), force = false) {
    if (!secret || (paused() && !force)) return false;
    if (running) { again = true; return running; }
    lastTry = Date.now();
    running = (async () => {
      try {
        await exchange(secret, force);
        info.at = Date.now(); info.error = ''; info.retry = true;
        return true;
      } catch (e) {
        info.dirty = true;
        info.error = e instanceof Trouble ? e.message : 'Не получилось синхронизировать, повторю сам';
        info.retry = e instanceof Trouble ? e.retry : true;
        return false;
      }
    })();
    paint();
    const done = await running;
    running = null;
    keep(); paint();
    if (again) { again = false; if (done && key()) return run(); }
    return done;
  }

  // ---------- подключение ----------

  async function connect() {
    const input = $('#sync-key'), out = $('#sync-result'), secret = input.value.trim();
    const say = (text) => { out.textContent = text; };
    if (Account.foreign()) return say('Сейчас вошёл другой человек. Сначала выйди из его аккаунта.');
    if (!secret) return say('Вставь ключ в поле выше.');
    if (/^gh[a-z]_/.test(secret)) return say('Это ключ, который открывает все репозитории. Нужен Fine-grained, он начинается с github_pat_.');
    if (!/^github_pat_\w{20,}$/.test(secret)) return say('Не похоже на ключ: он начинается с github_pat_. Скопируй его целиком.');
    const date = $('#sync-until-new').value;
    if (!parts(date)) return say('Укажи, до какого числа действует ключ.');
    if (daysLeft(date) < 0) return say('Эта дата уже прошла. Проверь срок ключа.');
    say('Проверяю ключ…');
    try { await checkRepo(secret); } catch (e) { return say((e instanceof Trouble ? e.message : 'Не получилось проверить ключ') + '.'); }
    if (running) await running;
    if (!await run(secret, true)) { const text = info.error; if (!key()) info.error = ''; paint(); return say(text + '. Ключ не сохранил.'); }
    try { localStorage.setItem(KEY, secret); localStorage.setItem(UNTIL, date); localStorage.removeItem(OFF); } catch { return say('Браузер не даёт сохранить ключ.'); }
    input.value = $('#sync-until-new').value = '';
    say('');
    paint();
  }

  function disconnect() {
    localStorage.removeItem(KEY);
    localStorage.removeItem(UNTIL);
    localStorage.removeItem(OFF);
    info = { at: 0, dirty: true, error: '' };
    keep(); paint();
  }

  // ---------- что видно ----------

  function ago(ts) {
    const m = Math.floor((Date.now() - ts) / MIN), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (m < 1) return 'только что';
    if (h < 1) return `${m} ${plural(m, 'минуту', 'минуты', 'минут')} назад`;
    if (d < 1) return `${h} ${plural(h, 'час', 'часа', 'часов')} назад`;
    return `${d} ${plural(d, 'день', 'дня', 'дней')} назад`;
  }

  function paint() {
    const on = live(), line = $('#sync-line'), broken = !!info.error && !info.retry;
    const date = until(), left = daysLeft(), soon = on && left !== null && left <= WARN_DAYS;
    const field = $('#sync-until'), warn = $('#key-warn');
    if (document.activeElement !== field) field.value = date;
    $('#sync-days').textContent = left === null ? 'Укажи дату, чтобы я напомнил за 7 дней до конца.' : left < 0 ? 'Срок закончился.' : left === 0 ? 'Последний день.' : `Осталось ${left} ${plural(left, 'день', 'дня', 'дней')}.`;
    // если GitHub уже отказал ключу, об этом говорит строка синхронизации
    warn.hidden = !on || broken || !(soon || left === null);
    if (!warn.hidden) {
      const what = left === null ? 'Укажи срок ключа GitHub в «Настройки → Синхронизация через GitHub», и я напомню за 7 дней до конца.'
        : left < 0 ? `Срок ключа GitHub закончился ${dateText(date)}.`
        : left === 0 ? 'Ключ GitHub заканчивается сегодня.' : `Ключ GitHub закончится через ${left} ${plural(left, 'день', 'дня', 'дней')}, ${dateText(date)}.`;
      warn.textContent = what + (left === null ? '' : ' Создай новый и вставь его в «Настройки → Синхронизация через GitHub». Прогресс не пропадёт.');
    }
    $('#sync-moved').hidden = !key() || !paused();
    $('#sync-moved-text').textContent = off() ? 'Прогресс перенесён в аккаунт, эта синхронизация остановлена. Ключ и файл на GitHub не тронуты.' : 'Остановлена, пока вошёл другой человек. После выхода включится сама.';
    $('#sync-back').hidden = $('#sync-copy').hidden = !off() || Account.foreign();
    $('#sync-off').hidden = !!key() && (paused() || (on && !broken && !soon));   // ключ истёк — можно сразу вставить новый
    $('#sync-on').hidden = !on;
    line.hidden = !on;
    const past = info.at ? `Синхронизировано ${ago(info.at)}` : 'Ещё не синхронизировано';
    let text = past;
    if (info.error && !navigator.onLine) text = `Нет интернета, отправлю позже. ${past}`;
    else if (info.error) text = `${info.error}. ${past}`;
    else if (running && !info.at) text = 'Синхронизирую…';
    line.textContent = text;
    line.classList.toggle('bad', broken);
    $('#sync-state').textContent = text;
  }

  // ---------- когда ----------

  function tick() {
    paint();
    if (!live() || document.hidden || running || !navigator.onLine || (info.error && !info.retry)) return;
    const quiet = Date.now() - lastTry;
    if (info.dirty ? quiet > (app.busy() ? 3 : 1) * MIN : quiet > 5 * MIN && !app.busy()) run();
  }

  function pause(yes) {
    try { yes ? localStorage.setItem(OFF, '1') : localStorage.removeItem(OFF); } catch { return; }
    info.dirty = true; info.error = '';
    keep(); paint();
    if (!yes) run();
  }

  function init(hooks) {
    app = hooks;
    $('#sync-connect').addEventListener('click', connect);
    $('#sync-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
    $('#sync-until').addEventListener('change', (e) => {
      if (!parts(e.target.value)) return;
      try { localStorage.setItem(UNTIL, e.target.value); } catch { /* не страшно */ }
      paint();
    });
    $('#sync-now').addEventListener('click', () => run());
    $('#sync-disconnect').addEventListener('click', disconnect);
    $('#sync-back').addEventListener('click', () => pause(false));
    $('#sync-copy').addEventListener('click', () => {
      const copy = JSON.parse(localStorage.getItem('krugosvetka.before-move'));
      if (copy) app.file(JSON.stringify(copy.state), 'krugosvetka-do-perenosa.json', 'application/json');
    });
    window.addEventListener('online', () => run());
    window.addEventListener('offline', paint);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden ? info.dirty : Date.now() - lastTry > MIN) run();
    });
    setInterval(tick, 15000);
    paint();
    run();
  }

  return {
    init,
    now: () => { run(); },
    on: live,
    linked: () => !!key(),
    off, pause, peek, ago,
    repaint: () => { paint(); run(); },
    changed: () => { if (!info.dirty) { info.dirty = true; keep(); } },
  };
})();
