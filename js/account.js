'use strict';
// Аккаунт: вход, экраны и сохранение прогресса на сервере. Без интернета всё копится здесь и уходит позже.
// Токен входа лежит в отдельной записи: в прогресс, резервную копию и тексты ошибок он не попадает.
// Общее хранилище github.io видят и другие страницы на этом же адресе, поэтому опасные действия просят пароль.
const Account = (() => {
  const KEY = 'krugosvetka.account';      // { id, nick, token, own, at, dirty, error, retry, expired, nocode }
  const GUEST = 'krugosvetka.guest';      // прогресс без аккаунта, отложенный на время чужого входа
  const COPY = 'krugosvetka.before-move'; // копия перед переносом с GitHub
  const $ = (s) => document.querySelector(s);
  const box = $('#account');
  const MIN = 60000;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const n3 = (n, a, b, c) => `${n} ${plural(n, a, b, c)}`;
  const cardsText = (n) => n3(n, 'карточка', 'карточки', 'карточек');

  const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const store = (key, x) => { try { x === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(x)); return true; } catch { return false; } };

  let app = null, me = read(KEY), running = null, again = false, lastTry = 0;
  // Последняя прочитанная версия. Только в памяти: после перезапуска всё читается заново.
  let seen = null;      // { rev, body }
  let view = '', pending = null, code = '', devices = null, steps = null, note = '', busy = false;
  let after = null;     // куда вернуться, если сюда пришли из дуэли

  const keep = () => store(KEY, me);
  const text = (s) => stable({ ...JSON.parse(cloudText(s)), settings: s.settings });

  // retry — само пройдёт, иначе нужен человек
  class Trouble extends Error { constructor(message, retry = false, id = '') { super(message); this.retry = retry; this.id = id; } }

  async function call(what, data = {}) {
    let r, d;
    try {
      r = await fetch(DUEL_URL, { method: 'POST', body: JSON.stringify({ do: what, ...data }), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout?.(20000) });
    } catch { throw new Trouble(navigator.onLine ? 'Сервер не отвечает' : 'Нет интернета', true); }
    try { d = await r.json(); } catch { throw new Trouble('Сервер не отвечает', true); }
    if (d.ok) return d;
    throw new Trouble(String(d.text || 'Сервер не принял запрос').replace(/\.$/, ''), r.status === 429 || r.status >= 500, d.error);
  }

  // ---------- обмен прогрессом ----------

  // Скачать, объединить, отправить. Если другое устройство успело раньше — ещё раз.
  async function exchange() {
    const owner = me;
    const gone = () => me !== owner;   // пока ждали ответа, из аккаунта вышли
    for (let i = 0; i < 6; i++) {
      const got = await call('pull', { token: owner.token, ...(seen && { rev: seen.rev }) });
      if (gone()) return;
      const body = got.same ? seen.body : got.body;
      let cloud = null;
      if (body) {
        try { cloud = app.parse(JSON.parse(body)); } catch { throw new Trouble('Прогресс в аккаунте не читается. Ничего не менял, здесь всё цело'); }
      }
      owner.dirty = false;   // всё, что изменится после этой строки, уйдёт в следующий раз
      try {
        const mine = app.read();
        const merged = cloud ? { ...mergeState(mine, cloud), settings: newest(mine.settings, cloud.settings) } : mine;
        if (cloud) app.apply(merged);
        const out = text(merged);
        if (cloud && out === text(cloud)) { seen = { rev: got.rev, body }; return; }
        const w = await call('push', { token: owner.token, rev: got.rev, body: out });
        if (gone()) return;
        if (!w.conflict) { seen = { rev: w.rev, body: out }; return; }
        owner.dirty = true;
      } catch (e) { owner.dirty = true; throw e; }
      await new Promise((ok) => setTimeout(ok, 100 + Math.random() * 500));
    }
    throw new Trouble('Другое устройство сохраняет одновременно, повторю сам', true);
  }

  async function run() {
    if (!me || me.expired) return false;
    if (running) { again = true; return running; }
    lastTry = Date.now();
    const owner = me;
    running = (async () => {
      try {
        await exchange();
        owner.at = Date.now(); owner.error = ''; owner.retry = true;
        return true;
      } catch (e) {
        owner.error = e instanceof Trouble ? e.message : 'Не получилось сохранить, повторю сам';
        owner.retry = e instanceof Trouble ? e.retry : true;
        if (e.id === 'auth') owner.expired = true;
        return false;
      }
    })();
    paint();
    const done = await running;
    running = null;
    if (me === owner) keep();
    paint();
    if (again) { again = false; if (done && me === owner) return run(); }
    return done;
  }
  const settle = async () => { while (running) { again = false; await running; } };

  // ---------- чей прогресс на устройстве ----------

  // mine — прогресс этого устройства идёт в аккаунт; иначе он откладывается и вернётся после выхода
  async function adopt(p, mine) {
    await settle();
    if (!mine && !store(GUEST, app.read())) throw new Trouble('Браузер не даёт отложить прогресс этого устройства. Ничего не менял');
    me = { id: p.id, nick: p.nick, token: p.token, own: mine, at: 0, dirty: true, error: '', retry: true, nocode: !!p.nocode };
    seen = null;
    if (!keep()) { me = null; store(GUEST, null); throw new Trouble('Браузер не даёт сохранить вход. Выйди из частного режима'); }
    if (!mine) app.replace(null);
    Sync.repaint();
  }

  // Данные аккаунта убираем с устройства, отложенный прогресс возвращаем.
  function forget(leaveProgress) {
    const guest = read(GUEST);
    me = null; seen = null; again = false;
    store(KEY, null);
    if (!leaveProgress) app.replace(guest);
    store(GUEST, null);
    Sync.repaint(); paint();
  }

  // ---------- экраны ----------

  const top = (title, left = 'Назад') => `<div class="top"><button type="button" data-acc="back">✕ ${left}</button><span>${title}</span></div>`;
  const btn = (act, label, cls = '', small = '') => `<button type="button" class="btn ${cls}" data-acc="${act}">${label}${small && `<small>${small}</small>`}</button>`;
  const field = (name, label, hint = '', extra = '') => `<label class="lab"><span>${label}${hint && `<em>${hint}</em>`}</span><input class="field" name="${name}" ${extra} autocapitalize="off" autocorrect="off" spellcheck="false" required></label>`;
  const nickField = (value = '') => field('nick', 'Ник', '', `autocomplete="username" maxlength="16" value="${esc(value)}"`);
  const passField = (name, label, fresh, hint = '') => field(name, label, hint, `type="password" autocomplete="${fresh ? 'new-password' : 'current-password'}" maxlength="72"`);
  const say = () => `<p class="warnline" role="alert" ${note ? '' : 'hidden'}>${esc(note)}</p>`;
  const big = (label) => `<button class="btn main big" ${busy ? 'disabled' : ''}>${busy ? 'Подожди…' : label}</button>`;
  const page = (title, body, left) => { box.innerHTML = top(title, left) + `<div class="body narrow in">${body}</div>`; };

  const VIEWS = {
    entry() {
      page('Аккаунт', `<h2 class="name sm">Аккаунт</h2><p class="center">Прогресс, серия, рекорды и настройки будут одинаковыми на всех твоих устройствах.</p>
        ${btn('register', 'Создать аккаунт', 'main big', 'нужен код приглашения')}${btn('login', 'Войти', 'big')}
        <p class="fine center">Учиться и играть в дуэли можно и без аккаунта.</p>`);
    },
    register() {
      const has = app.has();
      page('Новый аккаунт', `<form data-form="register"><h2 class="name sm">Создать аккаунт</h2><p class="sub">Почта не нужна</p>
        ${field('nick', 'Ник', '3–16 букв и цифр', 'autocomplete="username" maxlength="16"')}
        ${passField('password', 'Пароль', true, 'от 8 символов')}${passField('repeat', 'Пароль ещё раз', true)}
        ${field('invite', 'Код приглашения', '', 'autocomplete="off" maxlength="60"')}
        ${has.length ? `<div class="box"><b>Прогресс с этого устройства перейдёт в аккаунт</b><br>${has.join(', ')}</div>` : ''}
        ${say()}${big('Создать аккаунт')}</form>${btn('login', 'Уже есть аккаунт')}<p class="fine center">Прогресс видишь только ты.</p>`);
    },
    login() {
      const again = me?.expired;
      page('Вход', `<form data-form="login"><h2 class="name sm">${again ? 'Войди снова' : 'Войти'}</h2>
        ${again ? '<p class="center">Прогресс на этом устройстве цел. Несохранённое уйдёт сразу после входа.</p>' : ''}
        ${nickField(me?.nick)}${passField('password', 'Пароль', false)}${say()}${big('Войти')}</form>
        ${btn('recover', 'Не помню пароль', '', 'войти по коду восстановления')}${again ? btn('leave', `Выйти из аккаунта ${esc(me.nick)}`) : btn('register', 'Создать аккаунт')}`);
    },
    recover() {
      page('Новый пароль', `<form data-form="recover"><h2 class="name sm">Вход по коду</h2><p class="center">Код восстановления показывался при регистрации. После входа он сменится, а остальные устройства выйдут из аккаунта.</p>
        ${nickField(me?.nick)}${field('recovery', 'Код восстановления', '16 знаков', 'autocomplete="off" maxlength="30" placeholder="XXXX-XXXX-XXXX-XXXX"')}
        ${passField('password', 'Новый пароль', true, 'от 8 символов')}${passField('repeat', 'Пароль ещё раз', true)}${say()}${big('Сменить пароль и войти')}</form>`);
    },
    code() {
      const half = code.split('-');
      page('Код восстановления', `<h2 class="name sm">Сохрани код</h2><p class="center">Он нужен, если забудешь пароль. Показываю <b>один раз</b>.</p>
        <div class="code rec"><b>${half.slice(0, 2).join('-')}<br>${half.slice(2).join('-')}</b></div>
        ${btn('copy', 'Скопировать')}${btn('file', 'Сохранить файлом')}
        <p class="warnline">Почты нет, поэтому без пароля и без этого кода аккаунт не вернуть. Никто не сможет.</p>
        <label class="chk"><input type="checkbox" id="code-kept"> Код сохранён в надёжном месте</label>
        <button type="button" id="code-done" class="btn main big" data-acc="code-done" disabled>Готово</button>`, 'Закрыть');
    },
    whose() {
      const has = [...app.has(), ...(Sync.linked() ? ['подключена синхронизация GitHub'] : [])];
      page('Чей прогресс', `<h2 class="name sm">Чей здесь прогресс?</h2><p class="center">Вход в аккаунт <b>${esc(pending.nick)}</b>.</p>
        <div class="box"><b>На этом устройстве без аккаунта уже есть:</b><br>${has.join(', ')}</div>
        ${say()}${btn('mine', 'Мой, добавить в аккаунт', 'main big')}${btn('not-mine', 'Не мой, не добавлять', 'big', 'вернётся на место, когда выйдешь из аккаунта')}
        <p class="fine center">Так прогресс друга, который зашёл с твоего телефона, не смешается с твоим.</p>`);
    },
    me() {
      const seenAt = (d) => d.me ? 'сейчас' : app.ago(Date.now() - (devices.now - d.seen));
      const list = devices?.list.map((d) => `<div class="pl"><span><b>${esc(d.name)}</b>${d.me ? ', это устройство' : ''}</span><span>${seenAt(d)}</span></div>`).join('');
      page('Аккаунт', `<h2 class="name sm">${esc(me.nick)}</h2><p id="acc-state" class="sub" role="status"></p>${say()}
        ${me.nocode ? '<p class="warnline">Код восстановления не сохранён. Создай новый: без него и без пароля аккаунт не вернуть.</p>' : ''}
        ${me.own && Sync.linked() && !Sync.off() ? btn('move', 'Перенести прогресс с GitHub', 'main', 'сначала сохраню копию') : ''}
        <h3>Вход выполнен на</h3>${list || `<p class="fine">${devices ? '' : 'Загружаю список…'}</p>`}
        ${btn('sync', 'Сохранить сейчас')}${btn('leave', 'Выйти на этом устройстве')}${btn('leave-all', 'Выйти на всех устройствах')}
        <h3>Пароль</h3>${btn('password', 'Сменить пароль', '', 'остальные устройства выйдут')}${btn('newcode', 'Новый код восстановления', '', 'старый перестанет работать')}
        <h3>Данные</h3>${btn('export', 'Скачать копию прогресса')}${btn('delete', 'Удалить аккаунт', 'danger', 'со всеми данными, навсегда')}`);
      paint();
    },
    unsent() {
      if (me.expired) return page('Выход', `<h2 class="name sm">Выйти без входа?</h2><p class="center">Вход закончился, поэтому проверить аккаунт не могу. Если его удалили на другом устройстве, этот прогресс остался только здесь.</p>
        ${btn('stay', 'Вернуться ко входу', 'main big')}${me.own ? btn('leave-keep', 'Выйти, прогресс оставить здесь', '', 'дальше как без аккаунта') : ''}${btn('export', 'Скачать копию прогресса')}${btn('leave-force', 'Выйти и убрать прогресс', 'danger')}`);
      page('Выход', `<h2 class="name sm">Не всё сохранено</h2><p class="center">${esc(me.error || 'Сервер не отвечает')}. Последние изменения есть только на этом устройстве. Если выйти сейчас, они пропадут.</p>
        ${btn('stay', 'Остаться', 'main big')}${btn('export', 'Скачать копию прогресса')}${btn('leave-force', 'Всё равно выйти', 'danger')}`);
    },
    password() {
      page('Смена пароля', `<form data-form="password"><h2 class="name sm">Новый пароль</h2><input type="hidden" name="username" autocomplete="username" value="${esc(me.nick)}">
        ${passField('password', 'Старый пароль', false)}${passField('fresh', 'Новый пароль', true, 'от 8 символов')}${passField('repeat', 'Новый пароль ещё раз', true)}
        ${say()}${big('Сменить пароль')}<p class="fine center">Остальные устройства выйдут из аккаунта. Код восстановления останется прежним.</p></form>`);
    },
    newcode() {
      page('Код восстановления', `<form data-form="newcode"><h2 class="name sm">Новый код</h2><p class="center">Старый код сразу перестанет работать.</p>${passField('password', 'Пароль', false)}${say()}${big('Показать новый код')}</form>`);
    },
    delete() {
      page('Удалить аккаунт', `<form data-form="delete"><h2 class="name sm">Удалить навсегда?</h2><p class="center">С сервера исчезнут прогресс, код восстановления и входы на всех устройствах. Вернуть будет нельзя.</p>
        <div class="box"><b>Что останется</b><br>${me.own ? 'Прогресс на этом устройстве, дальше как без аккаунта.' : 'На этом устройстве вернётся прогресс, который был до входа.'}</div>
        ${btn('export', 'Сначала скачать копию')}${passField('password', 'Пароль для подтверждения', false)}${say()}
        <button class="btn danger big" ${busy ? 'disabled' : ''}>${busy ? 'Подожди…' : 'Удалить аккаунт'}</button></form>${btn('back', 'Отмена', 'main big')}`);
    },
    move() {
      const list = steps?.list.map((s) => `<li class="${s.state}"><b>${s.name}</b>${s.info ? `<br>${esc(s.info)}` : ''}</li>`).join('') ?? '';
      const s = steps?.done && app.stats();
      page('Перенос прогресса', `<h2 class="name sm">Перенос с GitHub</h2><p class="sub">Файл на GitHub не меняю и не удаляю</p>
        ${steps ? `<ol class="steps">${list}</ol>` : `<p class="center">Сначала сохраню копию в файл, потом объединю прогресс GitHub, этого устройства и аккаунта. Проверю, что всё записалось, и только после этого остановлю GitHub.</p>${btn('move-go', 'Сохранить копию и перенести', 'main big')}`}
        ${say()}${steps && note ? btn('move-go', 'Попробовать ещё раз', 'main big') : ''}
        ${s ? `<div class="box"><b>Готово на этом устройстве.</b> Теперь войди в аккаунт на втором и сравни числа.<table><tr><td>Карточек</td><td>${s.cards}</td></tr><tr><td>Выучено</td><td>${s.bright}</td></tr><tr><td>Серия</td><td>${n3(s.streak, 'день', 'дня', 'дней')}</td></tr></table></div>${btn('back', 'Понятно', 'main big')}
        <p class="fine center">Синхронизация GitHub остановлена, ключ пока на месте. Вернуть её можно в «Настройки → Синхронизация через GitHub».</p>` : ''}`);
    },
  };

  function show(name, message = '') {
    view = name; note = message;
    VIEWS[name]();
    window.scrollTo(0, 0);
  }
  // перерисовать с сообщением, не стирая введённое
  function repaint(message = '') {
    const old = Object.fromEntries([...box.querySelectorAll('input[name]')].map((i) => [i.name, i.value]));
    note = message;
    VIEWS[view]();
    for (const i of box.querySelectorAll('input[name]')) if (old[i.name]) i.value = old[i.name];
    if (message) box.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' });
  }

  async function loadDevices() {
    const owner = me;
    try {
      const d = await call('account', { token: owner.token });
      devices = { now: d.now, list: d.devices };
    } catch (e) {
      devices = { now: 0, list: [] };
      if (e.id === 'auth' && me === owner) { owner.expired = true; owner.error = e.message; keep(); paint(); if (view === 'me') return show('login'); }
    }
    if (me === owner && view === 'me') repaint(note);
  }

  function openMe(message = '') { if (after) return closeAccount(); devices = null; show('me', message); loadDevices(); }
  function openAccount() {
    App.open('#account');
    if (!me) show('entry'); else if (me.expired) show('login'); else openMe();
  }
  function closeAccount() {
    view = ''; note = ''; code = ''; pending = null; steps = null;
    box.innerHTML = '';   // чтобы пароли и код не оставались на странице
    App.close();
    paint();
    const back = after;
    after = null;
    back?.();
  }

  // Вошли: если здесь уже есть чей-то прогресс, сначала спрашиваем, чей он.
  async function enter(p) {
    if (me?.expired) {
      if (me.id !== p.id) {
        call('logout', { token: p.token }).catch(() => {});
        throw new Trouble(`Здесь прогресс аккаунта ${me.nick}. Сначала выйди из него`);
      }
      await settle();
      Object.assign(me, { token: p.token, nick: p.nick, expired: false, error: '', retry: true, dirty: true, nocode: !!p.nocode || (me.nocode && !p.recovery) });
      seen = null; keep();
      return finish();
    }
    // GitHub спрашиваем и без карточек: иначе прогресс вошедшего друга ушёл бы в чужой репозиторий
    if (app.has().length || Sync.linked()) { pending = p; return show('whose'); }
    app.replace(null);   // место остановки в пустом занятии не должно сбить место из аккаунта
    await adopt(p, true);
    return finish();
  }
  async function finish(message = '') {
    pending = null;
    show('me', message);
    await run();
    if (view === 'me') openMe(note);
  }

  const device = () => {
    const ua = navigator.userAgent, has = (s) => ua.includes(s);
    const what = has('iPhone') ? 'iPhone' : has('iPad') || (has('Macintosh') && navigator.maxTouchPoints > 1) ? 'iPad' : has('Android') ? 'Android' : has('Mac') ? 'Mac' : has('Windows') ? 'Windows' : 'Компьютер';
    const how = has('YaBrowser') ? 'Яндекс' : has('Edg') ? 'Edge' : has('Firefox') || has('FxiOS') ? 'Firefox' : has('Chrome') || has('CriOS') ? 'Chrome' : has('Safari') ? 'Safari' : '';
    return how ? `${what}, ${how}` : what;
  };

  const SUBMIT = {
    async register(f) {
      const p = await call('register', { nick: f.nick, password: f.password, invite: f.invite, device: device() });
      code = p.recovery;
      await adopt(p, true);
      me.nocode = true; keep();
      show('code');
      run();
    },
    async login(f) { await enter(await call('login', { nick: f.nick, password: f.password, device: device() })); },
    async recover(f) {
      const p = await call('recover', { nick: f.nick, recovery: f.recovery, password: f.password, device: device() });
      code = p.recovery; pending = p;
      show('code');
    },
    async password(f) {
      await call('password', { token: me.token, password: f.password, fresh: f.fresh });
      openMe('Пароль сменён. Остальные устройства вышли из аккаунта.');
    },
    async newcode(f) {
      code = (await call('newcode', { token: me.token, password: f.password })).recovery;
      me.nocode = true; keep();
      show('code');
    },
    async delete(f) {
      await settle();
      await call('delete', { token: me.token, password: f.password });
      forget(me.own);
      closeAccount();
      app.tell('Аккаунт удалён');
    },
  };

  async function submit(form) {
    if (busy) return;
    const f = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.normalize('NFC')]));
    for (const k of ['nick', 'invite', 'recovery']) if (f[k]) f[k] = f[k].trim();
    if ('repeat' in f && f.repeat !== (f.fresh ?? f.password)) return repaint('Пароли не совпадают');
    const at = view;
    busy = true; repaint();
    let error = '';
    try { await SUBMIT[form.dataset.form](f); } catch (e) {
      error = e instanceof Trouble ? e.message : 'Не получилось, попробуй ещё раз';
      if (e.id === 'taken') error += '. Если это твой ник, нажми «Уже есть аккаунт»';
      if (e.id === 'auth' && me) { me.expired = true; keep(); }
    }
    busy = false;
    if (!view) return;
    if (error && me?.expired && at !== 'login' && at !== 'recover') show('login', error);
    else if (view === at) repaint(error);
  }

  // ---------- перенос с GitHub ----------

  async function move() {
    if (busy) return;
    busy = true; note = '';
    steps = { done: false, list: [] };
    const step = (name) => { const s = { name, info: '', state: 'now' }; steps.list.push(s); if (view === 'move') VIEWS.move(); return (info) => { s.info = info; s.state = 'ok'; }; };
    try {
      let ok = step('Сохраняю копию');
      const before = app.parse(JSON.parse(JSON.stringify(app.read())));
      const saved = app.export();   // сразу по нажатию: телефон открывает «Поделиться» только так
      if (!store(COPY, { at: Date.now(), state: before })) throw new Trouble('Браузеру не хватает места для копии. Перенос не начат');
      if (!await saved) throw new Trouble('Копия не сохранена, перенос не начат');
      const n = app.stats(before).cards;
      steps.list[0].name = 'Копия сохранена'; ok(`${cardsText(n)}, файл и запись в приложении`);

      ok = step('Скачиваю прогресс с GitHub');
      const cloud = await Sync.peek();
      steps.list[1].name = 'Прогресс с GitHub скачан'; ok(cloud ? cardsText(app.stats(cloud).cards) : 'файла на GitHub ещё нет');

      ok = step('Объединяю с этим устройством');
      await settle();
      const merged = cloud ? mergeState(app.read(), cloud) : app.read();
      app.apply(merged);
      steps.list[2].name = 'Объединено с этим устройством'; ok(`стало ${cardsText(app.stats(merged).cards)}`);

      ok = step('Записываю в аккаунт');
      me.dirty = true; keep();
      if (!await run()) throw new Trouble(me?.error || 'Не получилось записать в аккаунт', true);
      // читаем заново с сервера и сверяем: добавление копии и файла GitHub не должно ничего изменить
      const back = app.parse(JSON.parse((await call('pull', { token: me.token })).body));
      for (const part of [before, cloud, merged]) if (part && cloudText(mergeState(back, part)) !== cloudText(back)) throw new Trouble('Проверка не сошлась, поэтому GitHub не отключаю. Прогресс цел, попробуй ещё раз');
      steps.list[3].name = 'Записано в аккаунт и прочитано обратно'; ok(`${cardsText(app.stats(back).cards)}, ничего не потеряно`);

      Sync.pause(true);
      steps.done = true;
    } catch (e) {
      steps.list.at(-1).state = 'bad';
      note = e?.message && !(e instanceof TypeError) ? e.message.replace(', повторю сам', '') : 'Не получилось, попробуй ещё раз';
    }
    busy = false;
    if (view === 'move') VIEWS.move();
  }

  // ---------- выход ----------

  async function leave(force, keepHere = false) {
    if (!force) {
      if (busy) return;
      busy = true;
      if (!me.expired) { await run(); await settle(); }
      busy = false;
      if (me.dirty || me.expired) return show('unsent');
    }
    const token = me.token;
    forget(keepHere);
    call('logout', { token }).catch(() => {});
    closeAccount();
    app.tell('Выход выполнен');
  }
  async function leaveAll() {
    if (busy) return;
    busy = true;
    await run(); await settle();
    busy = false;
    if (me.dirty) return show('unsent');
    try { await call('logoutall', { token: me.token }); } catch (e) { return repaint(e.message); }
    forget(false);
    closeAccount();
    app.tell('Выход выполнен на всех устройствах');
  }

  const CLICK = {
    back() {
      if (busy && view === 'move') return;
      if (view === 'code') return CLICK['code-done']();
      if (view === 'whose') { call('logout', { token: pending.token }).catch(() => {}); return closeAccount(); }
      if (['password', 'newcode', 'delete', 'move', 'unsent'].includes(view)) { steps = null; return me?.expired ? show('login') : openMe(); }
      if (view === 'recover') return show('login');
      if (!me && ['register', 'login'].includes(view)) return show('entry');
      closeAccount();
    },
    register: () => show('register'), login: () => show('login'), recover: () => show('recover'),
    password: () => show('password'), newcode: () => show('newcode'), delete: () => show('delete'),
    move() { steps = null; show('move'); }, 'move-go': move,
    async mine() { await claim(true); }, async 'not-mine'() { await claim(false); },
    async sync() { await run(); }, stay: () => me.expired ? show('login') : openMe(),
    leave: () => leave(false), 'leave-force': () => leave(true), 'leave-keep': () => leave(true, true), 'leave-all': leaveAll,
    export: () => app.export(),
    copy(t) { (navigator.clipboard?.writeText(code) ?? Promise.reject()).then(() => { t.textContent = 'Скопировано'; }).catch(() => { t.textContent = 'Не получилось, выдели код вручную'; }); },
    file: () => app.file(`Кругосветка: код восстановления\n\nНик: ${(pending || me).nick}\nКод: ${code}\n\nКод нужен, если забудешь пароль. Никому его не показывай.\n`, 'krugosvetka-kod.txt', 'text/plain'),
    async 'code-done'() {
      const kept = $('#code-kept')?.checked;
      code = '';
      if (pending) { const p = { ...pending, nocode: !kept }; try { return await enter(p); } catch (e) { return show('login', e.message); } }
      if (kept) { me.nocode = false; keep(); }
      openMe();
    },
  };
  async function claim(mine) {
    if (busy) return;
    busy = true;
    try { await adopt(pending, mine); } catch (e) { busy = false; return repaint(e.message); }
    busy = false;
    await finish();
  }

  // ---------- что видно на главном экране ----------

  function stateText() {
    if (me.expired) return 'Вход закончился. Войди снова, прогресс здесь цел';
    const past = me.at ? `Сохранено в аккаунте ${app.ago(me.at)}` : 'В аккаунте ещё не сохранено';
    if (me.error && !navigator.onLine) return `Нет интернета, сохраню позже. ${past}`;
    if (me.error) return `${me.error}. ${past}`;
    return running && !me.at ? 'Сохраняю…' : past;
  }
  function paint() {
    const bar = $('#account-open'), line = $('#account-line');
    bar.hidden = !DUEL_URL;
    bar.innerHTML = me ? `<span><small>${me.expired ? 'вход закончился' : 'вход выполнен'}</small><b>${esc(me.nick)}</b></span><i>›</i>` : '<span><b>Войти или создать аккаунт</b></span><i>›</i>';
    line.hidden = !me;
    const words = me ? stateText() : '', state = $('#acc-state');
    line.textContent = words;
    line.classList.toggle('bad', !!me && (me.expired || (!!me.error && !me.retry)));
    if (state && me) state.textContent = words;
  }

  function tick() {
    paint();
    if (!me || me.expired || document.hidden || running || !navigator.onLine || (me.error && !me.retry)) return;
    const quiet = Date.now() - lastTry;
    if (me.dirty ? quiet > (app.busy() ? 3 : 1) * MIN : quiet > 5 * MIN && !app.busy()) run();
  }

  function init(hooks) {
    app = hooks;
    $('#account-open').addEventListener('click', openAccount);
    box.addEventListener('click', (e) => { const t = e.target.closest('[data-acc]'); if (t) CLICK[t.dataset.acc](t); });
    box.addEventListener('change', (e) => { if (e.target.id === 'code-kept') $('#code-done').disabled = !e.target.checked; });
    box.addEventListener('submit', (e) => { e.preventDefault(); submit(e.target); });
    // в другом окне вошли или вышли: это окно не должно смешать два прогресса
    window.addEventListener('storage', (e) => {
      if (e.key !== KEY) return;
      const now = read(KEY);
      if (now?.id !== me?.id || now?.token !== me?.token) location.reload();
    });
    window.addEventListener('online', run);
    window.addEventListener('offline', paint);
    document.addEventListener('visibilitychange', () => { if (document.hidden ? me?.dirty : Date.now() - lastTry > MIN) run(); });
    setInterval(tick, 15000);
    paint();
    run();
  }

  return {
    init,
    // для рейтинговой дуэли: ник и токен входа
    player: () => (me && !me.expired ? { nick: me.nick, token: me.token } : null),
    rating: async () => (await call('account', { token: me.token })).rating,
    lapsed: () => { if (me) { me.expired = true; keep(); paint(); } },
    open: (back) => { after = back; openAccount(); },
    now: () => { run(); },
    on: () => !!me,
    foreign: () => !!me && !me.own,   // вошёл не владелец прогресса: GitHub этого устройства не трогаем
    changed: () => { if (me && !me.dirty) { me.dirty = true; keep(); } },
  };
})();
