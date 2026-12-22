'use strict';
// Синхронизация через закрытый репозиторий. Ключ лежит только в отдельной записи этого браузера:
// он не входит в прогресс и резервную копию и никогда не попадает в тексты ошибок.
const Sync = (() => {
  const REPO = 'nikita87554/krugosvetka-progress', FILE = 'progress.json';
  const API = `https://api.github.com/repos/${REPO}`;
  const KEY = 'krugosvetka.key', INFO = 'krugosvetka.sync';
  const $ = (s) => document.querySelector(s);
  const MIN = 60000;

  let app = null, running = null, again = false, lastTry = 0;
  let info = { at: 0, dirty: true, error: '' };
  try { info = { ...info, ...JSON.parse(localStorage.getItem(INFO)) }; } catch { /* начнём заново */ }

  const key = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const keep = () => { try { localStorage.setItem(INFO, JSON.stringify(info)); } catch { /* не страшно */ } };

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
    if (r.status === 401) throw new Trouble('Ключ не подходит или его срок истёк. Создай новый и вставь в «Настройки → Синхронизация»', false);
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

  // Скачать, объединить, отправить. Если другое устройство успело раньше — ещё раз.
  async function exchange(secret, force) {
    for (let i = 0; i < 5; i++) {
      const r = await call(`/contents/${FILE}`, {}, secret);
      let sha, cloud = null;
      if (r.status === 404) await checkRepo(secret);   // файла ещё нет или ключ не видит репозиторий
      else {
        const data = await r.json();
        sha = data.sha;
        try { cloud = app.parse(JSON.parse(decode(data.content))); }
        catch { throw new Trouble('Файл прогресса в репозитории повреждён. Ничего не менял, прогресс на этом устройстве цел', false); }
      }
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
    if (!secret) return false;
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
    if (!secret) return say('Вставь ключ в поле выше.');
    if (/^gh[a-z]_/.test(secret)) return say('Это ключ, который открывает все репозитории. Нужен Fine-grained, он начинается с github_pat_.');
    if (!/^github_pat_\w{20,}$/.test(secret)) return say('Не похоже на ключ: он начинается с github_pat_. Скопируй его целиком.');
    say('Проверяю ключ…');
    try { await checkRepo(secret); } catch (e) { return say((e instanceof Trouble ? e.message : 'Не получилось проверить ключ') + '.'); }
    if (running) await running;
    if (!await run(secret, true)) { const text = info.error; if (!key()) info.error = ''; paint(); return say(text + '. Ключ не сохранил.'); }
    try { localStorage.setItem(KEY, secret); } catch { return say('Браузер не даёт сохранить ключ.'); }
    input.value = '';
    say('');
    paint();
  }

  function disconnect() {
    localStorage.removeItem(KEY);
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
    const on = !!key(), line = $('#sync-line');
    $('#sync-off').hidden = on && !(info.error && !info.retry);   // ключ истёк — можно сразу вставить новый
    $('#sync-on').hidden = !on;
    line.hidden = !on;
    const past = info.at ? `Синхронизировано ${ago(info.at)}` : 'Ещё не синхронизировано';
    let text = past;
    if (info.error && !navigator.onLine) text = `Нет интернета, отправлю позже. ${past}`;
    else if (info.error) text = `${info.error}. ${past}`;
    else if (running && !info.at) text = 'Синхронизирую…';
    line.textContent = text;
    line.classList.toggle('bad', !!info.error && !info.retry);
    $('#sync-state').textContent = text;
  }

  // ---------- когда ----------

  function tick() {
    paint();
    if (!key() || document.hidden || running || !navigator.onLine || (info.error && !info.retry)) return;
    const quiet = Date.now() - lastTry;
    if (info.dirty ? quiet > (app.busy() ? 3 : 1) * MIN : quiet > 5 * MIN && !app.busy()) run();
  }

  function init(hooks) {
    app = hooks;
    $('#sync-connect').addEventListener('click', connect);
    $('#sync-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
    $('#sync-now').addEventListener('click', () => run());
    $('#sync-disconnect').addEventListener('click', disconnect);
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
    on: () => !!key(),
    changed: () => { if (!info.dirty) { info.dirty = true; keep(); } },
  };
})();
