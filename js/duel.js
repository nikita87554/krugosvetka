'use strict';
// Живая дуэль. Правила, вопросы и счёт — на сервере, здесь только экраны и время ответа.
// На сервер уходят имя, настройки и ответы. Прогресс и ключ GitHub не отправляются.
// В рейтинговую комнату пускают по входу в аккаунт. Рейтинг считает сервер, приложение его только показывает.
(() => {
  if (!DUEL_URL) return;
  const LS = 'krugosvetka.duel';
  const $ = (s) => document.querySelector(s);
  const box = $('#duel');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);   // имена — только как текст

  const KINDS = [['fc', 'Флаг → страна'], ['cf', 'Страна → флаг'], ['cc', 'Страна → столица'], ['fcc', 'Флаг → страна и столица']];
  const LEVELS = [['easy', 'Лёгкая'], ['normal', 'Обычная'], ['hard', 'Жёсткая']];
  const LEVEL_NOTE = { easy: 'Варианты совсем разные, из других частей света.', normal: 'Похожий флаг, сосед и страны той же части света.', hard: 'Похожие флаги и соседи. Для столиц — соседние страны.' };
  const PRESETS = [
    { name: 'Быстрая', note: '10 вопросов, 5 с', set: { n: 10, time: 5, level: 'normal' } },
    { name: 'Обычная', note: '15 вопросов, 10 с', set: { n: 15, time: 10, level: 'normal' } },
    { name: 'Хардкор', note: '30 вопросов, 3 с', set: { n: 30, time: 3, level: 'hard' } },
  ];
  const DEFAULTS = { n: 15, time: 10, mode: 'fc', zones: CONTINENTS.map((c) => c.id), level: 'normal', options: 4, speed: false, penalty: false };
  const LETTERS = /^[A-HJKMNP-Z2-9]{6}$/;

  let saved = { name: '', settings: DEFAULTS, room: null };
  try { saved = { ...saved, ...JSON.parse(localStorage.getItem(LS)) }; } catch { /* начнём заново */ }
  saved.settings = { ...DEFAULTS, ...saved.settings };
  const keep = () => { try { localStorage.setItem(LS, JSON.stringify(saved)); } catch { /* не страшно */ } };

  let page = '';          // entry, setup, room
  let invited = '';       // код из ссылки
  let note = '';          // сообщение над экраном
  let view = null;        // последнее состояние комнаты с сервера
  let local = {};         // мой ответ на текущий вопрос
  let lost = false;       // нет связи
  let own = {};           // открыты ли поля «Своё»
  let shown = '';         // что сейчас нарисовано
  let waitUntil = 0;      // «Подождать» нажато до этого времени
  let sureUntil = 0;      // первый раз нажато «Выйти»
  let busy = false;
  let needLogin = false;  // комната рейтинговая, а входа в аккаунт нет
  let rating;             // мой рейтинг для экрана «Новая дуэль»
  let unrated = false;    // сервер ещё без рейтинга: выбор игры не показываем
  let timer = 0, clock = 0, awake = null;

  // ---------- связь ----------

  let offset = 0, samples = [];
  async function call(body) {
    const from = Date.now();
    let data;
    try {
      const r = await fetch(DUEL_URL, { method: 'POST', body: JSON.stringify(body), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout?.(8000) });
      data = await r.json();
    } catch { throw Object.assign(new Error(navigator.onLine ? 'Сервер дуэлей не отвечает.' : 'Для дуэли нужен интернет.'), { id: 'net' }); }
    if (!data.ok) throw Object.assign(new Error(data.text), { id: data.error });
    if (data.now) {
      // часы сервера: верим самому быстрому из последних ответов
      const to = Date.now(), one = { trip: to - from, offset: data.now - (from + to) / 2 };
      if (Math.abs(one.offset - offset) > 1000 + one.trip) samples = [];
      samples = [...samples, one].slice(-12);
      offset = samples.reduce((a, b) => (b.trip < a.trip ? b : a)).offset;
    }
    return data;
  }
  const time = () => Date.now() + offset;

  const room = (body) => call({ ...body, code: saved.room.code, token: saved.room.token });

  function accept(v) {
    if (!saved.room || (view && v.now < view.now)) return;   // ответы могли прийти не по порядку
    lost = false;
    if (v.state === 'closed') return drop('Создатель вышел, комната закрыта.');
    const before = view;
    view = v;
    saved.room.at = Date.now();
    if (v.question && before?.question?.key !== v.question.key) preload(v);
    study(v);
    keep();
    draw();
  }

  function fail(e) {
    if (['room', 'token', 'closed'].includes(e.id)) return drop(e.message);
    lost = true;
    draw();
  }

  async function poll() {
    clearTimeout(timer);
    if (!saved.room) return;
    const mine = saved.room;
    let pause = 1000;
    try {
      const v = await room({ do: 'poll' });
      if (saved.room !== mine) return;
      accept(v);
      if (!playing()) pause = 2000;
    } catch (e) {
      if (saved.room !== mine) return;
      fail(e);
      if (e.id === 'often') pause = 5000;
    }
    clearTimeout(timer);
    if (saved.room) timer = setTimeout(poll, pause);
  }

  const playing = () => view && ['question', 'reveal', 'pause'].includes(view.state);

  async function act(body) {
    if (busy) return;
    busy = true;
    try { accept(await room(body)); } catch (e) { if (e.id === 'net') fail(e); else if (['room', 'token', 'closed'].includes(e.id)) drop(e.message); else { note = e.message; draw(true); } }
    busy = false;
  }

  function enter(v) {
    saved.room = { code: v.code, token: v.token, at: Date.now(), done: [] };
    view = null; note = ''; invited = ''; local = {}; waitUntil = 0; needLogin = false;
    page = 'room';
    accept(v);
    startLoop();
  }

  function startLoop() {
    clearTimeout(timer);
    timer = setTimeout(poll, 1000);
    clearInterval(clock);
    clock = setInterval(frame, 100);
  }

  // комнаты больше нет или вышли из неё
  function drop(text) {
    clearTimeout(timer); clearInterval(clock);
    saved.room = null; view = null; keep();
    awake?.release?.().catch(() => {}); awake = null;
    note = text; page = 'entry';
    if (!box.hidden) draw(true);
  }

  // ---------- учёба ----------

  const CARD = { fc: 'flags', cf: 'flags', cc: 'capitals', fcc: 'both' };
  function study(v) {
    if (!v.game || v.state === 'lobby') return;
    for (const r of [...(v.review || []), ...(v.last ? [v.last] : [])]) {
      const key = `${v.game}:${r.q}`, a = r.answers.find((x) => x.slot === v.me);
      if (!a || saved.room.done.includes(key)) continue;
      saved.room.done.push(key);
      if (a.good) continue;   // верные ответы срок повтора не меняют
      const picks = [];
      if (a.pick !== null) picks.push([v.settings.mode === 'cc' ? 'capital' : 'flag', r.options[a.pick]]);
      if (r.options2 && a.pick2 !== null) picks.push(['capital', r.options2[a.pick2]]);
      App.miss(CARD[v.settings.mode], r.code, picks);
    }
    if (v.state === 'finished' && v.done && !saved.room.done.includes(`${v.game}:end`)) {
      saved.room.done.push(`${v.game}:end`);
      App.markDay();
      App.save();
    }
  }

  // ---------- игра ----------

  const flagUrl = (key, i = 0) => `${DUEL_URL}?r=${view.code}&flag=${key}&i=${i}`;
  function preload(v) {
    const q = v.question, m = v.settings.mode;
    const list = m === 'cc' ? [] : m === 'cf' ? q.ratios.map((_, i) => flagUrl(q.key, i)) : [flagUrl(q.key)];
    q.images = list.map((src) => { const i = new Image(); i.src = src; return i; });
    preload.images = q.images;
  }

  function phase() {
    const { state, question: q, last } = view;
    if (state !== 'question') return state;
    if (time() < q.start) return !q.counted && last ? 'reveal' : 'count';
    return me().answered || (local.key === q.key && local.sent) ? 'wait' : 'ask';
  }
  const me = () => view.players.find((p) => p.slot === view.me);
  const rival = () => view.players.find((p) => p.slot !== view.me);
  const limit = () => view.settings.time * 1000;

  // Десять раз в секунду: полоска времени, отсчёт и смена экрана точно по часам сервера.
  function frame() {
    if (!view || page !== 'room' || box.hidden) return;
    draw();
    const gone = $('#duel-away');
    if (gone) { const s = Math.ceil((view.now + view.rated.left - time()) / 1000); gone.textContent = s > 0 ? `Не вернётся через ${s} ${plural(s, 'секунду', 'секунды', 'секунд')} — победа твоя.` : 'Засчитываю победу…'; }
    if (view.state !== 'question') return;
    const q = view.question, now = time(), left = q.start + limit() - now;
    const count = $('#duel-count');
    if (count) count.textContent = Math.min(3, Math.max(1, Math.ceil((q.start - now) / 1000)));
    const next = $('#duel-next');
    if (next) next.textContent = `Следующий вопрос через ${Math.max(1, Math.ceil((q.start - now) / 1000))}…`;
    if (now < q.start || !limit()) return;
    const bar = $('#duel-time');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, 100 * left / limit()))}%`;
    const text = $('#duel-left'), sec = Math.max(0, Math.ceil(left / 1000));
    if (text) text.textContent = `${plural(sec, 'Осталась', 'Осталось', 'Осталось')} ${sec} ${plural(sec, 'секунда', 'секунды', 'секунд')}`;
    if (left <= 0 && phase() === 'ask') submit(true);
  }

  function pick(i) {
    if (!view || phase() !== 'ask' || local.key !== view.question.key) return;
    if (Date.now() - local.stepAt < 150) return;   // двойное касание не должно выбрать и столицу
    local.picks.push(i);
    if (view.settings.mode === 'fcc' && local.picks.length < 2) { local.stepAt = Date.now(); return draw(true); }
    submit(false);
  }

  async function submit(timeout) {
    const q = view.question, game = view.game, l = local;
    if (l.sent || l.key !== q.key) return;
    l.sent = true;
    const ms = timeout ? limit() : Math.round(performance.now() - l.from);
    const body = { do: 'answer', q: q.q, game, pick: l.picks[0] ?? null, pick2: l.picks[1] ?? null, ms };
    draw(true);
    // при плохой связи повторяем, пока вопрос не закончился: сервер учтёт только первый ответ
    while (saved.room && view?.state === 'question' && view.question.key === q.key && !me().answered) {
      try { accept(await room(body)); } catch (e) { fail(e); }
      if (view?.question?.key !== q.key || me()?.answered) break;
      await new Promise((ok) => setTimeout(ok, 700));
    }
  }

  // ---------- экраны ----------

  const btn = (d, text, cls = '', more = '') => `<button class="btn ${cls}" data-d="${d}" ${more}>${text}</button>`;
  const top = (left, d, title) => `<div class="top">${d ? `<button data-d="${d}">✕ ${left}</button>` : ''}<span>${title}</span></div>`;
  const message = () => (note ? `<p class="warnline" role="status">${esc(note)}</p>` : '') + (lost ? '<p class="warnline" role="status">Связь пропала, пробую ещё…</p>' : '');
  const seg = (d, list, on) => `<div class="seg">${list.map(([v, name]) => `<button data-d="${d}" data-v="${v}" class="${v === on ? 'on' : ''}" aria-pressed="${v === on}">${name}</button>`).join('')}</div>`;
  const ratioCss = (r) => (r ? ` style="aspect-ratio:${esc(r)}"` : '');
  const seconds = (ms) => (ms / 1000).toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '\u00a0с';
  const leaving = (text) => (Date.now() < sureUntil ? 'Точно выйти?' : text);

  const allZones = (z) => z.length === CONTINENTS.length;
  const poolSize = (zones) => COUNTRIES.filter((c) => zones.includes(c.continent)).length;
  function describe(s) {
    return [KINDS.find((k) => k[0] === s.mode)[1], allZones(s.zones) ? 'весь мир' : s.zones.map((z) => CONTINENTS.find((c) => c.id === z).name).join(', '),
      `${s.n} ${plural(s.n, 'вопрос', 'вопроса', 'вопросов')}`, s.time ? `${s.time} ${plural(s.time, 'секунда', 'секунды', 'секунд')} на ответ` : 'без ограничения времени',
      LEVELS.find((l) => l[0] === s.level)[1].toLowerCase(), `${s.options} ${plural(s.options, 'вариант', 'варианта', 'вариантов')}`,
      s.speed ? 'очки за верный ответ и скорость' : 'очки за верный ответ', s.penalty ? 'штраф за ошибку' : 'без штрафа'].join(' · ');
  }

  const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
  const rated = () => !unrated && Account.player() && saved.kind !== 'plain';
  const loginBtn = () => btn('login', 'Войти, чтобы играть на рейтинг<small>или создать аккаунт</small>', 'main big');

  function drawEntry() {
    if (needLogin) {
      return `${top('Назад', 'no-login', 'Дуэль')}<div class="body narrow in">${message()}<h2 class="name">Рейтинговая дуэль</h2><p class="sub">Комната ${esc(needLogin)}</p>
        <p class="center">Для неё нужен аккаунт у обоих игроков. После входа вернёшься сюда сам.</p>${loginBtn()}
        <p class="fine center" style="margin-top:auto">Без аккаунта можно играть в обычную дуэль: попроси друга создать её.</p></div>`;
    }
    const name = `<h3>Твоё имя</h3><input id="duel-name" class="field" maxlength="20" autocomplete="nickname" aria-label="Твоё имя" value="${esc(saved.name || Account.player()?.nick || '')}">`;
    if (invited) {
      return `${top('Назад', 'close', 'Дуэль')}<div class="body narrow in">${message()}<h2 class="name">Тебя зовут на дуэль</h2><p class="sub">Флаги и столицы, двое, одинаковые вопросы</p>${name}
        ${btn('join', `Войти в комнату ${esc(invited)}`, 'main big')}<p class="fine center" style="margin-top:auto">Для обычной дуэли регистрация не нужна.</p></div>`;
    }
    return `${top('Назад', 'close', 'Дуэль')}<div class="body narrow in">${message()}<h2 class="name">Дуэль</h2><p class="sub">Двое, одинаковые вопросы, один победитель</p>${name}
      ${btn('setup', 'Создать<small>настроить игру и позвать друга</small>', 'main big')}
      <p class="or">или друг уже прислал код</p>
      <input id="duel-code" class="field codein" maxlength="6" placeholder="K7MPX4" aria-label="Код комнаты" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">
      ${btn('join', 'Войти по коду', 'big')}
      <p class="fine center" style="margin-top:auto">Нужен интернет. Твой прогресс и ключ GitHub в дуэль не передаются.</p></div>`;
  }

  function drawSetup() {
    const s = saved.settings, size = poolSize(s.zones);
    const ns = [5, 10, 15, 20, 30], times = [3, 5, 10, 15];
    const ownN = own.n || !ns.includes(s.n), ownTime = own.time || (s.time && !times.includes(s.time));
    let warn = '';
    if (!size) warn = 'Выбери хотя бы одну часть света.';
    else if (s.n > size) {
      const where = s.zones.length === 1 ? `В ${CONTINENTS.find((c) => c.id === s.zones[0]).inName}` : 'В выбранных частях света';
      warn = `${where} ${size} ${plural(size, 'страна', 'страны', 'стран')}, а повторов в игре нет. Поэтому будет ${size} ${plural(size, 'вопрос', 'вопроса', 'вопросов')} вместо ${s.n}.`;
    }
    const login = Account.player(), kind = saved.room || unrated ? '' : `<h3>Какая игра</h3><div class="two">${login
      ? `<button data-d="kind" data-v="rated" class="${rated() ? 'on' : ''}" aria-pressed="${!!rated()}">Рейтинговая</button>` : '<button data-d="login">Войти, чтобы играть на рейтинг</button>'}<button data-d="kind" data-v="plain" class="${rated() ? '' : 'on'}" aria-pressed="${!rated()}">Обычная</button></div>`;
    if (kind && rated()) {
      return `${top('Назад', 'back', 'Новая дуэль')}<div class="body narrow in">${message()}${kind}
        <div class="box"><b>Одинаковые правила для всех</b><br>15 вопросов · весь мир · флаг → страна · 10 секунд · 4 варианта · обычная сложность · очки за скорость · без штрафа</div>
        <div class="pl"><span>Твой рейтинг</span><span id="duel-rating"><b>${rating ?? '…'}</b></span></div>
        <p class="fine">Нужны аккаунты у обоих. С одним соперником — до 5 рейтинговых игр в день. Вышел или пропал на 60 секунд — поражение.</p>
        <div class="actions">${btn('create-rated', 'Создать комнату', 'main big')}</div></div>`;
    }
    return `${top('Назад', 'back', saved.room ? 'Настройки' : 'Новая дуэль')}<div class="body narrow in">${message()}${kind}
      <div class="preset">${PRESETS.map((p, i) => `<button data-d="preset" data-v="${i}" class="${!own.n && !own.time && Object.entries(p.set).every(([k, v]) => s[k] === v) ? 'on' : ''}">${p.name}<small>${p.note}</small></button>`).join('')}</div>
      <h3>Вопросов</h3>${seg('n', [...ns.map((n) => [n, n]), ['own', 'Своё']], ownN ? 'own' : s.n)}
      ${ownN ? `<label class="own"><input id="duel-n" class="field" type="number" inputmode="numeric" min="1" max="50" value="${s.n}">от 1 до 50</label>` : ''}
      <h3>Время на ответ, секунд</h3>${seg('time', [...times.map((n) => [n, n]), ['own', 'Своё'], [0, 'Без огр.']], ownTime ? 'own' : s.time)}
      ${ownTime ? `<label class="own"><input id="duel-t" class="field" type="number" inputmode="numeric" min="3" max="60" value="${s.time || 20}">от 3 до 60 секунд</label>` : ''}
      <h3>Что угадываем</h3><div class="two">${KINDS.map(([v, name]) => `<button data-d="mode" data-v="${v}" class="${s.mode === v ? 'on' : ''}" aria-pressed="${s.mode === v}">${name}</button>`).join('')}</div>
      <h3>Где <em>можно несколько</em></h3><div class="chips"><button data-d="zone" data-v="all" class="${allZones(s.zones) ? 'on' : ''}" aria-pressed="${allZones(s.zones)}">Весь мир</button>${CONTINENTS.map((c) => {
        const on = !allZones(s.zones) && s.zones.includes(c.id);
        return `<button data-d="zone" data-v="${c.id}" class="${on ? 'on' : ''}" aria-pressed="${on}">${c.name}</button>`;
      }).join('')}</div>
      <p id="duel-warn" class="warnline" ${warn ? '' : 'hidden'}>${warn}</p>
      <h3>Сложность</h3>${seg('level', LEVELS, s.level)}<p class="fine">${LEVEL_NOTE[s.level]}</p>
      <div class="two"><div><h3>Вариантов</h3>${seg('options', [[4, 4], [6, 6]], s.options)}</div><div><h3>Штраф за ошибку</h3>${seg('penalty', [[0, 'Нет'], [1, 'Есть']], +s.penalty)}</div></div>
      <h3>Очки</h3>${seg('speed', [[0, 'За верный ответ'], [1, 'И за скорость']], +s.speed)}
      <p class="fine">${s.speed ? `100 за верный ответ и до 50 за скорость${s.penalty ? ', −50 за ошибку' : ''}` : `1 очко за верный ответ${s.penalty ? ', −1 за ошибку' : ''}`}. ${s.penalty ? 'Ниже нуля счёт не падает, за «время вышло» штрафа нет.' : ''}</p>
      ${btn(saved.room ? 'save' : 'create', saved.room ? 'Сохранить настройки' : 'Создать комнату', 'main big', size ? '' : 'disabled')}</div>`;
  }

  function drawLobby() {
    const other = rival(), here = other && !other.gone, mine = me();
    const status = (p) => (p.gone ? 'нет в комнате' : p.away > 8000 ? 'нет связи' : p.ready ? 'готов ✓' : 'здесь');
    const r = view.rated, full = r && r.today >= r.max;
    const person = (p) => (p.slot === view.me ? `<b>${esc(p.name)}</b>` : esc(p.name)) + (r ? ` · ${p.rating}` : '');
    const game = !r ? `<h3>Игра <em>${view.me === 1 ? 'друг тоже это видит' : 'настраивает создатель'}</em></h3><p style="margin:0">${describe(view.settings)}</p>`
      : `<h3>Что на кону</h3>${here ? `<div class="stake"><div class="up"><small>победа</small><b>${signed(r.stake.win)}</b></div><div><small>ничья</small><b>${signed(r.stake.draw)}</b></div><div class="dn"><small>поражение</small><b>${signed(r.stake.loss)}</b></div></div>
        <p class="center" style="margin:8px 0 0">${full ? `Сегодня с этим соперником уже <b>${r.max} из ${r.max}</b>. Новые игры — завтра.` : `Сегодня с этим соперником: игра <b>${r.today + 1} из ${r.max}</b>`}</p>` : '<p style="margin:0">Покажу, когда войдёт соперник: зависит от рейтинга обоих.</p>'}
        <p class="fine center">15 вопросов · весь мир · 10 секунд · очки за скорость</p>`;
    const fine = r && here ? '<p class="fine center">Рейтинг начнёт считаться после отсчёта 3-2-1. Выйдешь раньше — ничего не изменится.</p>' : '';
    return `${top(leaving('Выйти'), 'leave', r ? 'Рейтинговая дуэль' : 'Комната')}<div class="body narrow in">${message()}
      <p class="q" style="margin:4px 0">Код комнаты</p><div class="code"><b>${view.code}</b><span class="fine">друг вводит его в «Дуэль» → «Войти по коду»</span></div>
      ${here ? '' : btn('share', 'Отправить ссылку<small>WhatsApp, сообщения или другое приложение</small>', 'main big') + btn('copy', 'Скопировать ссылку')}
      <h3>Игроки</h3>${view.players.map((p) => `<div class="pl"><span>${person(p)}</span><span>${status(p)}</span></div>`).join('')}
      ${other ? '' : '<div class="pl"><span>Соперник</span><span>ждём…</span></div>'}
      ${game}
      <div class="actions">${view.me === 1 && !r ? btn('edit', 'Изменить настройки') : ''}
      ${here ? btn('ready', mine.ready ? `Ждём: ${esc(other.name)}<small>нажми, чтобы отменить</small>` : 'Готов', `big ${mine.ready ? '' : 'main'}`, full ? 'disabled' : '') : btn('ready', 'Готов<small>можно нажать, когда друг войдёт</small>', 'main big', 'disabled')}${fine}</div></div>`;
  }

  const head = (n) => {
    const a = me(), b = rival(), answered = view.state === 'question' && time() >= view.question.start;
    const cell = (p) => `<div><small>${esc(p.name)}${answered && p.answered ? ' ✓' : ''}</small><b>${p.score}</b></div>`;
    return `<div class="vs"><button data-d="leave" aria-label="Выйти">${Date.now() < sureUntil ? 'Выйти?' : '✕'}</button>${cell(a)}<div class="mid">Вопрос<br>${n + 1} из ${view.total}</div>${cell(b)}</div>`;
  };

  function drawAsk(p) {
    const q = view.question, s = view.settings, l = local, step = s.mode === 'fcc' && l.picks.length ? 1 : 0;
    const wait = p === 'wait', cap = s.mode === 'cc' || step === 1;
    let html = `${head(q.q)}<div class="time"><b id="duel-time"></b></div><div class="body narrow in">${message()}`;
    if (s.mode === 'fc' || s.mode === 'fcc') html += `<div class="post${s.options > 4 ? ' low' : ''}"><img src="${flagUrl(q.key)}" alt="Флаг"${ratioCss(q.ratio)}></div>`;
    else html += `<h2 class="name big">${q.title}</h2>`;
    html += `<p class="q">${s.mode === 'cf' ? 'Какой флаг?' : cap ? 'Какая столица?' : 'Чей это флаг?'}</p>`;
    if (step && l.picks[0] !== undefined) html += `<p class="sub">Страна: ${q.options[l.picks[0]]}</p>`;
    html += wait ? `<p class="fine center" role="status">${l.picks.length ? 'Ответ принят' : 'Время вышло'}. Ждём: ${esc(rival().name)}</p>` : limit() ? '<p id="duel-left" class="fine center"></p>' : '<p class="fine center">Время не ограничено</p>';
    const chosen = l.picks[step], off = wait ? 'disabled' : '';
    const cls = (i) => (wait ? (i === chosen ? ' mine' : ' rest') : '');
    if (s.mode === 'cf') {
      html += `<div class="actions"><div class="flagopts${q.ratios.length > 4 ? ' six' : ''}">${q.ratios.map((r, i) => `<button data-d="pick" data-v="${i}" class="${cls(i)}" aria-label="Флаг ${i + 1}" ${off}><img src="${flagUrl(q.key, i)}" alt=""></button>`).join('')}</div></div>`;
    } else {
      html += `<div class="actions">${(step ? q.options2 : q.options).map((name, i) => `<button class="opt${cls(i)}" data-d="pick" data-v="${i}" ${off}><kbd>${i + 1}</kbd><span>${name}</span></button>`).join('')}</div>`;
    }
    return html + '</div>';
  }

  function drawReveal() {
    const r = view.last, s = view.settings, c = BY_CODE[r.code];
    const by = (slot) => r.answers.find((a) => a.slot === slot);
    const mine = by(view.me), what = s.mode === 'cc' ? c.capital : s.mode === 'fcc' ? `${c.name}, ${c.capital}` : c.name;
    const said = (a) => {
      if (a.pick === null) return 'время вышло';
      if (s.mode !== 'fcc') return a.good ? 'верно' : 'ошибка';
      return `${BY_CODE[r.options[a.pick]].name}, ${a.pick2 === null ? 'столицу не успел выбрать' : BY_CODE[r.options2[a.pick2]].capital}`;
    };
    const line = (p) => { const a = by(p.slot); return `${esc(p.name)}: ${a.pick === null ? '' : seconds(a.ms) + ', '}${said(a)}${a.points ? `, ${a.points > 0 ? '+' : '−'}${Math.abs(a.points)}` : ''}`; };
    const verdict = mine.good ? 'Верно!' : mine.pick === null ? 'Время вышло.' : 'Ошибка.';
    const tags = (i) => view.players.filter((p) => by(p.slot).pick === i).map((p) => `<span class="who">${esc(p.name)}</span>`).join('');
    const cls = (i) => (r.options[i] === r.code ? 'right' : tags(i) ? 'bad' : 'rest');
    let html = `${head(r.q)}<div class="time"></div><div class="body narrow in">${message()}`;
    if (s.mode !== 'cf') html += `<div class="post${s.options > 4 && s.mode !== 'fcc' ? ' low' : ''}"><img src="flags/${r.code}.svg" alt="Флаг"${ratioCss(c.ratio)}></div>`;
    html += `<p class="verdict ${mine.good ? 'ok' : 'no'}" style="font-size:18px" role="status">${verdict} Это ${what}</p>
      <p class="center" style="margin:4px 0">${line(me())}<br>${line(rival())}</p>
      <p id="duel-next" class="fine center">${view.done >= view.total ? 'Сейчас покажу итог…' : 'Готовлю следующий вопрос…'}</p>`;
    if (s.mode === 'cf') html += `<div class="actions"><div class="flagopts${r.options.length > 4 ? ' six' : ''}">${r.options.map((code, i) => `<button class="${cls(i)}" disabled><img src="flags/${code}.svg" alt="${BY_CODE[code].name}"><span class="tags">${tags(i)}</span></button>`).join('')}</div></div>`;
    else if (s.mode !== 'fcc') html += `<div class="actions">${r.options.map((code, i) => `<button class="opt ${cls(i)}" disabled><span>${s.mode === 'cc' ? BY_CODE[code].capital : BY_CODE[code].name}</span>${tags(i)}</button>`).join('')}</div>`;
    return html + '</div>';
  }

  // соперник пропал: после минуты можно завершить
  function awayBox() {
    const b = rival();
    if (view.rated) return '';   // победа засчитается сама
    if (b.away < 60000 || Date.now() < waitUntil) return '';
    return `<div class="actions"><p class="fine center">${esc(b.name)}: нет связи больше минуты</p>${btn('wait', 'Подождать ещё')}${btn('finish', 'Завершить игру', 'main big')}</div>`;
  }

  function drawPause() {
    return `${head(Math.min(view.done, view.total - 1))}<div class="time"></div><div class="body narrow in">${message()}<h2 class="name" style="margin-top:20vh">Пауза</h2>
      <p class="center">${esc(rival().name)}: связь пропала.<br>Игра продолжится сама с того же места.</p>${view.rated ? '<p id="duel-away" class="center"></p><p class="fine center">Выйдешь раньше — засчитается поражение тебе.</p>' : ''}${awayBox()}</div>`;
  }

  function drawResult() {
    const a = me(), b = rival(), s = view.settings;
    const r = view.rated, off = r && view.reason === 'cancel', d = r?.result, full = r && r.today >= r.max;
    const title = off ? 'Игра отменена' : view.winner === 0 ? 'Ничья!' : view.winner === view.me ? 'Победа!' : `Победа: ${esc(b.name)}`;
    const why = off ? 'Связь пропала у обоих, рейтинг не изменился' : r && view.reason === 'away' ? (view.winner === view.me ? `${esc(b.name)}: не вернулся за 60 секунд` : 'Связь пропала больше чем на 60 секунд') : view.reason === 'left' ? (view.winner === view.me ? `${esc(b.name)}: выход из игры` : 'Ты вышел из игры') : view.reason === 'away' ? 'Игра завершена: соперник не вернулся' : a.score === b.score && view.winner ? 'Счёт равный, решила скорость' : '';
    const cell = (p) => `<div class="${view.winner === p.slot ? 'win' : ''}"><span>${esc(p.name)}</span><b>${p.score}</b><small>верно ${p.good} из ${view.done}${view.done ? `<br>в среднем ${seconds(p.avg)}` : ''}</small></div>`;
    const ans = (r, slot) => {
      const x = r.answers.find((y) => y.slot === slot);
      if (x.good) return 'верно';
      if (x.pick === null) return 'время вышло';
      const one = r.options[x.pick], cap = s.mode === 'cc' ? BY_CODE[one].capital : BY_CODE[one].name;
      return s.mode === 'fcc' ? `${cap}, ${x.pick2 === null ? '—' : BY_CODE[r.options2[x.pick2]].capital}` : cap;
    };
    const row = (r, who) => { const c = BY_CODE[r.code]; return `<div class="err"><img src="flags/${r.code}.svg" alt=""><div><b>${c.name}${s.mode === 'cc' || s.mode === 'fcc' ? `, ${c.capital}` : ''}</b><br>${who}</div></div>`; };
    const good = (r, slot) => r.answers.find((x) => x.slot === slot).good;
    const mine = view.review.filter((r) => !good(r, view.me)), theirs = view.review.filter((r) => good(r, view.me) && !good(r, b.slot));
    const again = b.gone ? `<p class="fine center">${esc(b.name)}: больше не в комнате</p>` : b.ready && !a.ready ? `<p class="fine center" role="status">${esc(b.name)} хочет реванш</p>` : '';
    return `${top('На главную', 'leave-now', 'Дуэль окончена')}<div class="body narrow in">${message()}<h2 class="name" style="margin-top:4px">${title}</h2>
      ${why ? `<p class="sub">${why}</p>` : ''}<div class="res">${cell(a)}${cell(b)}</div>${d ? `<div class="delta"><small>рейтинг</small><b>${d.from} → ${d.to}</b><span>${signed(d.to - d.from)}</span></div>` : ''}<p class="fine center">${describe(s)}</p>
      ${mine.length ? `<h3>Твои ошибки <em>добавлены в «Повторить»</em></h3>${mine.map((r) => row(r, `ты: ${ans(r, view.me)} · ${esc(b.name)}: ${ans(r, b.slot)}`)).join('')}` : view.done ? '<p class="verdict ok">Ни одной ошибки!</p>' : ''}
      ${theirs.length ? `<h3>Ошибся только соперник</h3>${theirs.map((r) => row(r, `${esc(b.name)}: ${ans(r, b.slot)}`)).join('')}` : ''}
      <div class="actions">${full && !b.gone ? `<p class="fine center">Сегодня с этим соперником уже ${r.max} из ${r.max}. Новые рейтинговые игры — завтра.</p>` : again}${b.gone || full ? '' : btn('ready', a.ready ? `Ждём: ${esc(b.name)}<small>нажми, чтобы отменить</small>` : r ? `Реванш<small>победа ${signed(r.stake.win)} · поражение ${signed(r.stake.loss)} · игра ${r.today + 1} из ${r.max}</small>` : 'Реванш', `big ${a.ready ? '' : 'main'}`)}
      ${view.me === 1 && !b.gone && !r ? btn('edit', 'Изменить настройки') : ''}${b.gone || full ? btn('again', 'Новая дуэль', 'main big') : ''}</div></div>`;
  }

  // Рисуем, только когда меняется то, что видно: иначе сбивались бы касания и прокрутка.
  function draw(force) {
    if (box.hidden) return;
    let key = page, html;
    if (page === 'room' && !view) {
      key = 'load';
      html = () => `${top('Назад', 'close', 'Дуэль')}<div class="body narrow in">${message()}<p class="q">Возвращаюсь в комнату…</p></div>`;
    } else if (page === 'room') {
      const p = phase(), q = view.question;
      if (p === 'ask' && local.key !== q.key) begin(q);
      const people = view.players.map((x) => [x.name, x.ready, x.gone, x.answered, x.score, x.away > 8000, x.away >= 60000]);
      key = JSON.stringify([p, view.game, p === 'reveal' ? view.last.q : q?.q, p === 'ask' || p === 'wait' ? local.picks : 0, people, view.settings, lost, Date.now() < waitUntil, Date.now() < sureUntil, view.rated && !playing() ? [view.rated, view.players.map((x) => x.rating)] : 0]);
      html = {
        lobby: drawLobby, finished: drawResult, pause: drawPause, reveal: drawReveal, ask: () => drawAsk(p) + (rival().away >= 60000 ? awayBox() : ''), wait: () => drawAsk(p) + awayBox(),
        count: () => `${head(q.q)}<div class="time"></div><div class="body narrow in">${message()}<p class="q">${q.q ? 'Продолжаем' : 'Приготовься'}</p><div id="duel-count" class="big3">3</div><p class="fine center">${describe(view.settings)}</p></div>`,
      }[p];
      if (playing() && !awake && navigator.wakeLock) { awake = {}; navigator.wakeLock.request('screen').then((x) => { awake = x; x.addEventListener('release', () => { awake = null; }); }).catch(() => {}); }
    } else html = page === 'setup' ? drawSetup : drawEntry;
    if (!force && key === shown) return;
    const jump = key.slice(0, 12) !== shown.slice(0, 12);
    shown = key;
    box.innerHTML = html();
    if (jump) window.scrollTo(0, 0);
  }

  // Новый вопрос: время ответа считаем с момента, когда флаг действительно виден.
  function begin(q) {
    local = { key: q.key, picks: [], sent: false, stepAt: 0, from: performance.now() - Math.max(0, time() - q.start) };
    const slow = (preload.images || []).filter((i) => !i.complete);
    const l = local;
    if (slow.length) Promise.all(slow.map((i) => i.decode().catch(() => {}))).then(() => { l.from = performance.now(); });
  }

  // ---------- кнопки ----------

  const link = () => `${location.origin}${location.pathname}#duel=${view.code}`;
  async function copy() {
    try { await navigator.clipboard.writeText(link()); note = 'Ссылка скопирована. Вставь её в чат с другом.'; }
    catch { note = `Скопируй ссылку сам: ${link()}`; }
    draw(true);
    note = '';
  }
  async function share() {
    if (!navigator.share) return copy();
    try { await navigator.share({ title: 'Кругосветка: дуэль', text: view.rated ? `Вызываю тебя на рейтинговую дуэль: флаги стран. Нужен аккаунт. Код комнаты ${view.code}` : `Вызываю тебя на дуэль: флаги и столицы. Код комнаты ${view.code}`, url: link() }); }
    catch (e) { if (e.name !== 'AbortError') copy(); }
  }

  function readName() {
    const el = $('#duel-name');
    if (el) saved.name = el.value.trim();
    keep();
    if (saved.name) return true;
    note = 'Введи имя, чтобы соперник знал, с кем играет.';
    draw(true);
    $('#duel-name').focus();
    return false;
  }

  async function join() {
    const typed = invited || ($('#duel-code')?.value || '').trim().toUpperCase();
    if (!readName()) { if ($('#duel-code')) $('#duel-code').value = typed; return; }
    if (!LETTERS.test(typed)) {
      note = 'В коде 6 букв и цифр. Букв O, I, L и цифр 0 и 1 в нём не бывает.';
      draw(true);
      if ($('#duel-code')) { $('#duel-code').value = typed; $('#duel-code').focus(); }
      return;
    }
    await enterRoom(typed);
  }
  // Сначала входим как обычно. Рейтинговая комната ответит, что нужен аккаунт.
  async function enterRoom(code) {
    const back = () => { if ($('#duel-code')) $('#duel-code').value = code; };
    let need = needLogin === code;
    if (!need) await ask({ do: 'join', code, name: saved.name }, back, (e) => { need = e.id === 'rated'; return need; });
    if (!need) return;
    needLogin = false;
    if (Account.player()) await ask({ do: 'join', code, account: Account.player().token }, back);
    if (!saved.room && !Account.player()) { needLogin = code; draw(true); }
  }
  // За входом в аккаунт и обратно на то же место.
  function toLogin() {
    const code = needLogin, at = page;
    close();
    Account.open(() => {
      openDuel();
      if (saved.room) return;
      page = at; needLogin = code;
      if (at === 'setup') loadRating();
      draw(true);
      if (code && Account.player()) enterRoom(code);
    });
  }
  async function loadRating() {
    if (!Account.player()) return;
    try { rating = await Account.rating(); unrated = rating === undefined; } catch (e) { if (e.id === 'auth') Account.lapsed(); }
    if (page === 'setup' && !box.hidden && !saved.room) { const el = $('#duel-rating b'); if (el && Account.player() && !unrated) el.textContent = rating ?? '…'; else draw(true); }
  }
  async function ask(body, after, quiet) {
    if (busy) return;
    busy = true;
    note = '';
    try { enter(await call(body)); } catch (e) { if (e.id === 'auth') Account.lapsed(); if (!quiet?.(e)) { note = e.message; draw(true); after?.(); } }
    busy = false;
  }

  async function leave() {
    const r = saved.room;
    drop('');
    if (r) call({ do: 'leave', code: r.code, token: r.token }).catch(() => {});
    close();
  }
  function close() { note = ''; invited = ''; needLogin = false; page = ''; shown = ''; App.close(); label(); }

  const set = (x) => { saved.settings = { ...saved.settings, ...x }; keep(); draw(true); };
  function number(el, min, max) { return Math.min(max, Math.max(min, Math.round(+el.value) || min)); }

  box.addEventListener('click', (e) => {
    const t = e.target.closest('button[data-d]');
    if (!t || t.disabled) return;
    const { d, v } = t.dataset, s = saved.settings;
    if (d === 'close') close();
    else if (d === 'pick') pick(+v);
    else if (d === 'setup') { if (readName()) { note = ''; own = {}; page = 'setup'; draw(true); window.scrollTo(0, 0); loadRating(); } }
    else if (d === 'join') join();
    else if (d === 'login') toLogin();
    else if (d === 'no-login') { needLogin = false; note = ''; draw(true); }
    else if (d === 'kind') { saved.kind = v; keep(); note = ''; draw(true); }
    else if (d === 'create-rated') ask({ do: 'create', rated: true, account: Account.player()?.token });
    else if (d === 'back') { note = ''; page = saved.room ? 'room' : 'entry'; draw(true); }
    else if (d === 'create') ask({ do: 'create', name: saved.name, settings: { ...s, n: Math.min(s.n, poolSize(s.zones)) } });
    else if (d === 'save') { page = 'room'; act({ do: 'settings', settings: { ...s, n: Math.min(s.n, poolSize(s.zones)) } }).then(() => draw(true)); }
    else if (d === 'edit') { note = ''; own = {}; page = 'setup'; draw(true); window.scrollTo(0, 0); }
    else if (d === 'share') share();
    else if (d === 'copy') copy();
    else if (d === 'ready') act({ do: 'ready', on: !me().ready });
    else if (d === 'finish') act({ do: 'finish' });
    else if (d === 'wait') { waitUntil = Date.now() + 60000; draw(true); }
    else if (d === 'leave') { if (Date.now() < sureUntil) { sureUntil = 0; leave(); } else { sureUntil = Date.now() + 3000; if (view?.rated && playing() && !(phase() === 'count' && !view.done)) note = 'Выйдешь сейчас — засчитается поражение.'; draw(true); note = ''; } }
    else if (d === 'leave-now') leave();
    else if (d === 'again') { const r = saved.room; drop(''); call({ do: 'leave', code: r.code, token: r.token }).catch(() => {}); page = 'setup'; own = {}; draw(true); loadRating(); }
    else if (d === 'preset') { own = {}; set(PRESETS[v].set); }
    else if (d === 'n') { own.n = v === 'own'; if (own.n) draw(true); else set({ n: +v }); }
    else if (d === 'time') { own.time = v === 'own'; if (own.time) set({ time: s.time || 20 }); else set({ time: +v }); }
    else if (d === 'mode' || d === 'level') set({ [d]: v });
    else if (d === 'options') set({ options: +v });
    else if (d === 'speed' || d === 'penalty') set({ [d]: v === '1' });
    else if (d === 'zone') {
      const all = CONTINENTS.map((c) => c.id);
      if (v === 'all') return set({ zones: all });
      const now = allZones(s.zones) ? [] : s.zones;
      const next = now.includes(v) ? now.filter((z) => z !== v) : [...now, v];
      set({ zones: next.length ? all.filter((z) => next.includes(z)) : all });   // ничего не выбрано — снова весь мир
    }
  });
  box.addEventListener('change', (e) => {
    if (e.target.id === 'duel-n') { own.n = true; set({ n: number(e.target, 1, 50) }); }
    if (e.target.id === 'duel-t') { own.time = true; set({ time: number(e.target, 3, 60) }); }
    if (e.target.id === 'duel-name') { saved.name = e.target.value.trim(); keep(); }
  });
  document.addEventListener('keydown', (e) => {
    if (box.hidden || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.key === 'Enter' && e.target.id === 'duel-code') return join();
    if (e.key === 'Enter' && e.target.id === 'duel-name' && invited) return join();
    if (page === 'room' && view && /^[1-6]$/.test(e.key) && phase() === 'ask') {
      const n = view.settings.mode === 'cf' ? view.question.ratios.length : view.question.options.length;
      if (+e.key <= n) pick(+e.key - 1);
    }
  });

  // ---------- вход ----------

  function label() { $('#duel-open').innerHTML = saved.room ? 'Вернуться в дуэль<small>комната ещё открыта</small>' : 'Дуэль<small>вдвоём по сети</small>'; }

  function openDuel() {
    const n = $('#game-note');
    n.hidden = navigator.onLine;
    n.textContent = 'Для дуэли нужен интернет: вопросы у обоих должны идти одновременно. Всё остальное работает и без сети.';
    if (!navigator.onLine) return;
    App.open('#duel');
    page = saved.room ? 'room' : 'entry';
    shown = '';
    draw(true);
    if (saved.room) { startLoop(); poll(); }
  }

  function fromLink() {
    const m = /^#duel=([A-Za-z0-9]{6})$/.exec(location.hash);
    if (!m) return false;
    history.replaceState(null, '', location.pathname + location.search);
    const code = m[1].toUpperCase();
    if (saved.room?.code !== code) {
      if (saved.room) drop('');
      invited = code;
    }
    openDuel();
    return true;
  }

  $('#duel-open').hidden = false;
  $('#duel-open').addEventListener('click', openDuel);
  window.addEventListener('hashchange', fromLink);
  window.addEventListener('online', () => { $('#game-note').hidden = true; if (!box.hidden) poll(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !box.hidden && saved.room) poll(); });

  if (saved.room && Date.now() - saved.room.at > 86400000) { saved.room = null; keep(); }
  label();
  // приложение закрыли во время дуэли: возвращаемся сразу
  if (!fromLink() && saved.room && navigator.onLine) openDuel();
})();
