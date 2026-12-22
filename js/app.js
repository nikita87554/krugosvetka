'use strict';
const App = (() => {
  const KEY = 'krugosvetka.v1';
  const $ = (s) => document.querySelector(s);
  const emptyState = () => ({ v: 1, settings: { mode: 'flags', zoom: 'world', ask: 'mix' }, progress: { flags: {}, capitals: {}, both: {} }, confused: { flag: {}, capital: {} }, days: [],
    // learn — показаны, но ещё не прошли проверку: { c: код, w: через сколько карточек спросить }
    // place — карточка, на которой остановились, отдельно для каждого режима и части света
    learn: { flags: [], capitals: [], both: [] }, place: { flags: {}, capitals: {}, both: {} },
    // missed — ошибки в играх в странах, которые ещё не учил: { код: когда }. В «Повторить» они начинаются с картины
    missed: { flags: {}, capitals: {}, both: {} },
    // рекорды блица: { часть света: верных ответов }
    blitz: { flags: {}, capitals: {}, both: {} } });
  const ASK = [
    { id: 'choice', name: '4 варианта', note: 'Всегда четыре варианта. Страны на карте остаются бледными: для ярких цветов нужен ответ без вариантов.' },
    { id: 'self', name: 'Вспоминать самому', note: 'Без вариантов: вспоминаешь, открываешь ответ и ставишь оценку.' },
    { id: 'mix', name: 'Смешанный', note: 'Обычно четыре варианта. С интервала 7 дней иногда «Вспомни сам»: после «Помню» страна становится яркой.' },
  ];

  let state = load();
  let session = null;   // идущее занятие
  let popup = null;     // карточка, открытая с карты
  let screen = null;    // открытая игра (дуэль, блиц): раздел страницы

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(KEY));
      return data ? normalize(data) : emptyState();
    } catch { return emptyState(); }
  }
  function normalize(data) {
    const base = emptyState();
    if (!data || data.v !== 1 || typeof data.progress !== 'object') throw new Error('не тот формат');
    Object.assign(base.settings, data.settings);
    for (const m of MODES) {
      for (const [code, c] of Object.entries(data.progress[m.id] || {})) {
        const ok = c && Number.isInteger(c.step) && c.step >= 0 && c.step < DAYS.length && Number.isFinite(c.due);
        const paint = ok && ([0, 1, 2].includes(c.paint) ? c.paint : oldPaint(c));
        if (ok && /^[a-z]{2}$/.test(code)) base.progress[m.id][code] = withTimes({ step: c.step, top: +c.top || c.step, lapses: +c.lapses || 0, due: c.due, paint }, c);
      }
    }
    for (const type of ['flag', 'capital']) {
      for (const [code, others] of Object.entries(data.confused?.[type] || {})) {
        for (const [other, n] of Object.entries(others || {})) {
          if (/^[a-z]{2}$/.test(code) && /^[a-z]{2}$/.test(other) && n > 0) (base.confused[type][code] ||= {})[other] = +n;
        }
      }
    }
    if (!ASK.some((a) => a.id === base.settings.ask)) base.settings.ask = 'mix';
    if (!MODES.some((m) => m.id === base.settings.mode)) base.settings.mode = 'flags';
    if (!MAP.views[base.settings.zoom]) base.settings.zoom = 'world';
    base.settings = { mode: base.settings.mode, zoom: base.settings.zoom, ask: base.settings.ask, ...(base.settings.t > 0 && { t: +base.settings.t }) };
    for (const m of MODES) {
      for (const [code, t] of Object.entries(data.missed?.[m.id] || {})) if (BY_CODE[code] && !base.progress[m.id][code] && t > 0) base.missed[m.id][code] = +t;
      for (const [z, n] of Object.entries(data.blitz?.[m.id] || {})) if (Object.hasOwn(MAP.views, z) && Number.isInteger(n) && n > 0) base.blitz[m.id][z] = n;
      const list = data.learn?.[m.id], place = data.place?.[m.id];
      for (const x of Array.isArray(list) ? list : []) {
        if (BY_CODE[x?.c] && !base.progress[m.id][x.c] && !base.learn[m.id].some((y) => y.c === x.c)) base.learn[m.id].push({ c: x.c, w: +x.w || 0, t: +x.t || 0 });
      }
      for (const [key, x] of Object.entries(place && typeof place === 'object' ? place : {})) {
        if (x?.t && !x.item) base.place[m.id][key] = { t: x.t };   // здесь дошли до конца
        const parts = Object.values(x?.item?.options || {});
        if (BY_CODE[x?.item?.code] && parts.every((o) => Array.isArray(o) && o.every((code) => BY_CODE[code]))) base.place[m.id][key] = x;
      }
    }
    if (Array.isArray(data.days)) base.days = data.days.filter((d) => typeof d === 'string');
    return base;
  }
  function withTimes(card, old) {
    card.t = Number.isFinite(old.t) ? old.t : guessTime(card);
    card.lt = Number.isFinite(old.lt) ? old.lt : card.step === 0 && card.lapses ? card.t : 0;
    return card;
  }
  function save() {
    write();
    Sync.changed();
    Account.changed();
  }
  // t — когда меняли настройки: в аккаунте побеждают последние
  function setting(name, value) {
    state.settings[name] = value;
    state.settings.t = Math.max(Date.now(), (state.settings.t || 0) + 1);
    save();
    renderHome();
  }
  const syncNow = () => { Sync.now(); Account.now(); };
  function write() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch { $('#warn').hidden = false; }
  }

  const mode = () => state.settings.mode;
  const cards = (m = mode()) => state.progress[m];
  const zone = () => state.settings.zoom;
  const inZone = (code, z) => z === 'world' || BY_CODE[code]?.continent === z;
  const zoneList = (z) => COUNTRIES.filter((c) => inZone(c.code, z));
  const zoneName = (z) => z === 'world' ? 'Весь мир' : contName(z);
  const contName = (id) => CONTINENTS.find((c) => c.id === id).name;
  // пройдена — показана и хотя бы раз верно отвечена
  const passedCount = (m, z) => zoneList(z).filter((c) => cards(m)[c.code]).length;
  const dueList = (m, z = 'world', now = Date.now()) => [
    ...Object.keys(cards(m)).filter((code) => BY_CODE[code] && inZone(code, z) && cards(m)[code].due <= now),
    ...Object.keys(state.missed[m]).filter((code) => inZone(code, z) && !cards(m)[code])];

  // ---------- главный экран ----------

  // Дни подряд хотя бы с одним занятием. День начинается в 4 утра.
  const dayOf = (t) => new Date(t - 4 * 3600 * 1000).toLocaleDateString('sv');
  function streak(now = Date.now(), from = state) {
    const days = [...new Set(from.days.map((d) => Date.parse(d) / 86400000).filter(Number.isInteger))].sort((a, b) => a - b);
    const today = Date.parse(dayOf(now)) / 86400000;
    let best = 0, n = 0;
    days.forEach((d, i) => { n = d === days[i - 1] + 1 ? n + 1 : 1; best = Math.max(best, n); });
    const last = days.at(-1);
    return { now: last >= today - 1 ? n : 0, best, today: last >= today };
  }
  function renderStreak() {
    const s = streak(), el = $('#streak'), days = (n) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
    el.hidden = !s.now;
    el.innerHTML = `<b>${days(s.now)}</b> подряд${s.best > s.now ? ` · рекорд ${s.best}` : ''}${s.today ? '' : '<br>Позанимайся сегодня, чтобы серия не прервалась'}`;
  }

  // Враги: больше всего ошибок. Побеждён, когда после ошибок страна снова стала яркой.
  const foes = (m, z) => Object.keys(cards(m)).filter((c) => BY_CODE[c] && inZone(c, z) && cards(m)[c].lapses > 0 && !isLearned(cards(m)[c]))
    .sort((a, b) => cards(m)[b].lapses - cards(m)[a].lapses || cards(m)[b].lt - cards(m)[a].lt).slice(0, 10);
  const beaten = (m, z) => Object.keys(cards(m)).filter((c) => BY_CODE[c] && inZone(c, z) && cards(m)[c].lapses > 0 && isLearned(cards(m)[c])).length;

  function renderHome() {
    const m = mode(), z = state.settings.zoom;
    const learned = COUNTRIES.filter((c) => isLearned(cards(m)[c.code])).length;
    $('#count').textContent = learned;
    $('#almost').textContent = COUNTRIES.filter((c) => isAlmost(cards(m)[c.code])).length;

    $('#tabs').innerHTML = MODES.map((x) => `<button data-mode="${x.id}" class="${x.id === m ? 'on' : ''}">${x.name}</button>`).join('');

    $('#chips').innerHTML = ['world', ...CONTINENTS.map((k) => k.id)].map((id) =>
      `<button data-zoom="${id}" class="${z === id ? 'on' : ''}" aria-pressed="${z === id}">${zoneName(id)} (${zoneList(id).length})</button>`).join('');

    const total = zoneList(z).length, passed = passedCount(m, z);
    const started = passed || state.learn[m].some((x) => inZone(x.c, z)) || state.place[m][z]?.item;
    const study = $('#study');
    study.disabled = passed === total;
    study.textContent = passed === total ? `${zoneName(z)}: пройдено ${total} из ${total}`
      : started ? `Продолжить: ${zoneName(z)}, ${passed}\u00a0из\u00a0${total}` : `Начать: ${zoneName(z)}`;

    // повторы живут отдельно и не мешают идти дальше
    const due = dueList(m, z).length, elsewhere = dueList(m).length - due;
    const next = Math.min(...zoneList(z).map((c) => cards(m)[c.code]?.due).filter((d) => d > Date.now()));
    const small = [!due && Number.isFinite(next) && `по расписанию ${when(next)}, но можно и сейчас`, elsewhere && `в других частях света ждут ещё ${elsewhere}`].filter(Boolean).join(' · ');
    const review = $('#review');
    review.hidden = !passed && !due;
    review.dataset.start = due ? 'review' : 'practice';
    review.innerHTML = (due ? `Повторить: ${due}` : 'Повторить ещё раз') + (small ? `<small>${small}</small>` : '');

    renderStreak();

    const has = (f) => zoneList(z).filter((c) => f(cards(m)[c.code])).length;
    const nBright = has(isLearned), nAlmost = has(isAlmost);
    $('#n-done').textContent = nBright;
    $('#n-almost').textContent = nAlmost;
    $('#n-study').textContent = passed - nBright - nAlmost;
    $('#n-next').textContent = total - passed;

    WorldMap.setZoom(z);
    WorldMap.paint(cards(m));

    $('#tickets').innerHTML = MODES.map((x) => {
      const n = COUNTRIES.filter((c) => isLearned(cards(x.id)[c.code])).length;
      const almost = COUNTRIES.filter((c) => isAlmost(cards(x.id)[c.code])).length;
      const started = Object.keys(cards(x.id)).length;
      return `<button class="ticket ${x.id === m ? 'on' : ''}" data-mode="${x.id}"><h2>${x.name}</h2>
        <p>Выучено <b>${n}</b> из ${COUNTRIES.length} · почти ${almost} · учу ${started - n - almost} · повторить&nbsp;${dueList(x.id).length}</p>
        <div class="bar"><b style="width:${(100 * n / COUNTRIES.length).toFixed(1)}%"></b></div></button>`;
    }).join('');

    $('#ask').innerHTML = ASK.map((a) => `<button data-ask="${a.id}" class="${a.id === state.settings.ask ? 'on' : ''}" aria-pressed="${a.id === state.settings.ask}">${a.name}</button>`).join('');
    $('#ask-note').textContent = ASK.find((a) => a.id === state.settings.ask).note;
  }

  function when(ts) {
    const min = Math.ceil((ts - Date.now()) / 60000);
    if (min < 60) return `через ${min} мин`;
    if (ts - Date.now() < 36 * 3600 * 1000) return new Date(ts).getDate() === new Date().getDate() ? 'сегодня' : 'завтра';
    const d = Math.ceil((ts - Date.now()) / 86400000);
    return `через ${d} ${plural(d, 'день', 'дня', 'дней')}`;
  }

  // ---------- куски карточки ----------

  const flagImg = (c) => `<div class="post"><img src="flags/${c.code}.svg" alt="Флаг" ${c.ratio ? `style="aspect-ratio:${c.ratio}"` : ''}></div>`;
  const notes = (c, m) => [m !== 'capitals' && c.note, m !== 'flags' && c.capitalNote].filter(Boolean).map((t) => `<p class="fine">${t}</p>`).join('');

  function scenes(c, m, render) {
    let html = '';
    if (m !== 'capitals') html += `<div class="scene">${render(c.scene)}</div>`;
    if (m !== 'flags') html += `<div class="scene cap">${render(c.capitalScene)}</div>`;
    return html;
  }

  function front(c, m) {
    if (m === 'capitals') return `<h2 class="name big">${c.name}</h2><p class="q">Какая столица?</p>`;
    return `${flagImg(c)}<p class="q">${m === 'flags' ? 'Чей это флаг?' : 'Страна и столица?'}</p>`;
  }

  function answer(c, m) {
    const head = m === 'capitals'
      ? `<div class="sub">${c.name}</div><h2 class="name">${c.capital}</h2>`
      : `${flagImg(c)}<h2 class="name">${c.name}</h2>` + (m === 'both' ? `<div class="capital">${c.capital}</div>` : '');
    return `${head}<div class="sub">${contName(c.continent)}</div>${scenes(c, m, sceneFull)}${notes(c, m)}`;
  }

  // ---------- занятие ----------

  // kind: learn — новые страны, review — по расписанию, practice — просто ещё раз
  function start(kind) {
    if (screen) return;
    session = { mode: mode(), zone: zone(), kind, item: null, retry: [], seen: new Set(), last: null, count: 0, bright: [], foes: kind === 'foes' ? foes(mode(), zone()) : [] };
    document.body.classList.add('playing');
    $('#home').hidden = $('.hero').hidden = true;
    $('#session').hidden = false;
    resetCard();
    if (!resume()) pickNext();
    renderCard();
  }

  function endSession() {
    const bright = session.bright;
    session = null;
    document.body.classList.remove('playing');
    $('#session').hidden = true;
    $('#home').hidden = $('.hero').hidden = false;
    renderHome();
    window.scrollTo(0, 0);
    WorldMap.celebrate(bright);
    syncNow();
  }

  // то, что живёт только пока показана текущая карточка
  function resetCard() {
    Object.assign(session, {
      part: 0,        // в «флагах + столицах»: 0 — страна, 1 — столица
      picked: null,   // выбранный вариант
      wrong: false,
      hint: 0,        // подсказка на этой части: 0, 1 — со спрятанными слогами, 2 — целиком
      used: 0,        // самая сильная подсказка за всю карточку
      shown: false,   // открыт ли ответ в «Вспомни сам»
      answeredAt: 0,
      outcome: '',
      graded: false,  // оценка уже записана
    });
  }

  // ---------- место остановки ----------

  const PLACE = ['part', 'picked', 'wrong', 'hint', 'used', 'shown', 'outcome', 'graded'];
  const slot = () => session.kind === 'learn' ? session.zone : session.kind === 'review' ? 'review:' + session.zone : null;

  // Сохраняем после каждого изменения карточки: приложение могут закрыть в любой момент.
  function remember() {
    const s = session, key = slot();
    if (!key) return;
    if (s.item) state.place[s.mode][key] = { t: Date.now(), item: s.item, retry: s.retry, how: state.settings.ask, ...Object.fromEntries(PLACE.map((k) => [k, s[k]])) };
    else state.place[s.mode][key] = { t: Date.now() };
    save();
  }

  function resume() {
    const s = session, p = slot() && state.place[s.mode][slot()];
    if (!p?.item) return false;
    const { item } = p, card = cards(s.mode)[item.code];
    if (Array.isArray(p.retry)) s.retry = p.retry.filter((x) => cards(s.mode)[x?.c] || state.missed[s.mode][x?.c]);
    if (!p.graded) {
      // эту страну могли уже пройти в другом месте, например в «Весь мир»
      if (item.kind === 'intro' && (card || (s.kind === 'learn' ? state.learn[s.mode].some((x) => x.c === item.code) : !state.missed[s.mode][item.code]))) return false;
      if (item.kind === 'check' && card) return false;
      if (item.kind === 'review' && !(card && (item.repeat || card.due <= Date.now()))) return false;
    }
    s.item = item;
    for (const k of PLACE) if (k in p) s[k] = p[k];
    // способ проверки сменили в настройках, а отвечать ещё не начали
    if (p.how !== state.settings.ask && !s.graded && !s.part && s.picked === null && !s.shown) delete item.ask;
    return true;
  }

  // ---------- какая карточка следующая ----------

  // Через 3–5 карточек, но не вместе с другой: места не совпадают, поэтому проверка приходит вовремя.
  function gap(list) {
    const free = [3, 4, 5].filter((n) => !list.some((x) => x.w === n));
    return free.length ? shuffle(free)[0] : 5;
  }
  function putBack(list, code, near = list) {
    const w = gap(near.filter((x) => x.c !== code)), old = list.find((x) => x.c === code);
    if (old) Object.assign(old, { w, t: Date.now() }); else list.push({ c: code, w, t: Date.now() });
  }

  function pickNext() {
    const s = session, all = cards(s.mode);
    resetCard();
    s.item = null;
    const list = s.kind === 'learn' ? state.learn[s.mode].filter((x) => inZone(x.c, s.zone)) : s.retry;
    const waiting = list.slice().sort((a, b) => a.w - b.w);
    const soonest = waiting.find((x) => x.c !== s.last) || waiting[0];
    let back = waiting[0]?.w <= 0 ? waiting[0] : null, code;
    if (!back) {
      if (s.kind === 'learn') code = zoneList(s.zone).find((c) => !all[c.code] && !list.some((x) => x.c === c.code))?.code;
      else {
        const other = (x) => !list.some((y) => y.c === x);
        let pool = dueList(s.mode, s.zone).filter(other);
        if (s.kind === 'foes') pool = s.foes.filter((x) => all[x] && !s.seen.has(x) && other(x));
        if (s.kind === 'practice') {
          const mine = Object.keys(all).filter((x) => BY_CODE[x] && inZone(x, s.zone) && other(x));
          pool = mine.filter((x) => !s.seen.has(x));
          if (!pool.length && !back) { s.seen.clear(); pool = mine.filter((x) => x !== s.last); }   // по кругу, пока не надоест
          if (!pool.length && !waiting.length) pool = mine;
          // сначала то, что держится хуже
          const weakest = Math.min(...pool.map((x) => all[x].step));
          pool = pool.filter((x) => all[x].step === weakest);
        }
        code = shuffle(pool)[0];
      }
      if (!code) back = soonest;
    }
    if (back) code = back.c;
    if (!code) return;
    for (const x of list) if (x.c !== code) x.w--;
    if (s.kind === 'learn') s.item = { code, kind: back ? 'check' : 'intro' };
    else if (!all[code]) s.item = { code, kind: back ? 'check' : 'intro' };   // ошибка в игре, страну ещё не учил
    else {
      const early = all[code].due > Date.now();
      s.item = { code, kind: 'review', repeat: !!back && early, extra: !back && early };
    }
  }

  const current = () => session && session.item;
  const partType = () => session.mode === 'capitals' || session.part === 1 ? 'capital' : 'flag';

  // Как спрашивать: вариантами или «Вспомни сам».
  function askType(item) {
    const how = state.settings.ask;
    if (how !== 'mix') return how === 'self' ? 'recall' : 'choice';
    const card = cards(session.mode)[item.code];
    if (item.repeat || item.extra || !card || card.step < LEARNED_STEP) return 'choice';
    // пока страна не яркая, спрашиваем без вариантов каждый раз, потом — в трети случаев
    return !isLearned(card) || Math.random() < 1 / 3 ? 'recall' : 'choice';
  }

  function renderCard(keepScroll) {
    const s = session, item = current();
    let label, part;
    if (s.kind === 'learn') {
      const n = passedCount(s.mode, s.zone), total = zoneList(s.zone).length;
      label = `${zoneName(s.zone)} · ${n} из ${total}`;
      part = n / total;
    } else if (s.kind === 'review') {
      const rest = new Set([...dueList(s.mode, s.zone), ...s.retry.map((x) => x.c), ...(item && !s.graded ? [item.code] : [])]).size;
      label = `Повторение · осталось ${rest}`;
      part = s.count / (s.count + rest || 1);
    } else if (s.kind === 'foes') {
      const rest = new Set([...s.foes.filter((x) => !s.seen.has(x)), ...s.retry.map((x) => x.c), ...(item && !s.graded ? [item.code] : [])]).size;
      label = `Мои враги · осталось ${rest}`;
      part = s.count / (s.count + rest || 1);
    } else {
      label = `Повторение · ${s.count + 1}`;
      part = s.seen.size / passedCount(s.mode, s.zone);
    }
    $('#counter').textContent = label;
    $('#progress').style.width = (100 * part).toFixed(1) + '%';
    if (!keepScroll) window.scrollTo(0, 0);

    if (!item) { remember(); return renderDone(); }
    const c = BY_CODE[item.code];

    if (item.kind === 'intro') {
      remember();
      return put(`<p class="kicker">Знакомство</p>${answer(c, s.mode)}`,
        '<button class="btn main big" data-act="next">Запомнил, дальше</button>');
    }
    item.ask ||= askType(item);
    if (item.ask === 'recall') renderRecall(c, item);
    else renderChoice(c, item);
    remember();
  }

  // сверху карточка, снизу экрана — кнопки
  function put(top, actions, cls = '') {
    const body = $('#card-body');
    body.className = `body narrow ${cls}`;
    body.innerHTML = `${top}<div class="actions">${actions}</div>`;
  }

  function hintButton(warn) {
    if (session.hint === 0) return '<button class="btn" data-act="hint">Подсказка</button>';
    if (session.hint === 1) return `<button class="btn" data-act="hint">Открыть картину целиком<small>${warn}</small></button>`;
    return '';
  }

  function renderChoice(c, item) {
    const s = session, type = partType(), done = s.picked !== null;
    item.options ||= {};
    const options = item.options[s.part] ||= makeOptions(c.code, type, state.confused[type]);
    const scene = type === 'flag' ? c.scene : c.capitalScene;

    let top = '';
    if (s.mode !== 'capitals') top += flagImg(c);
    if (s.mode === 'capitals') top += `<h2 class="name big">${c.name}</h2>`;
    else if (s.part === 1) top += `<h2 class="name small">${c.name}</h2>`;
    if (!done) {
      top += `<p class="q">${type === 'flag' ? 'Чей это флаг?' : 'Какая столица?'}</p>`;
      if (s.hint === 1) top += `<div class="scene${type === 'capital' ? ' cap' : ''}">${sceneMasked(scene)}</div>`;
      if (s.hint === 2) top += `<div class="scene${type === 'capital' ? ' cap' : ''}">${sceneFull(scene)}</div><p class="warnline">Картина открыта целиком: будет «не помню»</p>`;
    }

    const buttons = options.map((code, i) => {
      const right = code === c.code, chosen = code === s.picked;
      const state_ = !done ? '' : right ? ' right' : chosen ? ' bad' : ' rest';
      const mark = !done ? '' : right ? '✓' : chosen ? '✕' : '';
      return `<button class="opt${state_}" data-pick="${i}" ${done ? 'disabled' : ''}><kbd>${i + 1}</kbd><span>${type === 'flag' ? BY_CODE[code].name : BY_CODE[code].capital}</span><i>${mark}</i></button>`;
    }).join('');

    if (!done) return put(top, `<div class="opts">${buttons}</div>${hintButton('тогда будет «не помню»')}`, s.hint ? 'asking hinted' : 'asking');

    const note = type === 'flag' ? c.note : c.capitalNote;
    top += `<p class="verdict ${s.picked === c.code ? 'ok' : 'no'}" role="status">${s.outcome}</p><div class="opts">${buttons}</div>`;
    top += `<div class="scene${type === 'capital' ? ' cap' : ''}">${sceneFull(scene)}</div>${note ? `<p class="fine">${note}</p>` : ''}`;
    const more = s.mode === 'both' && s.part === 0;
    put(top, `<button class="btn main big" data-act="next-choice">${more ? 'Дальше: столица' : 'Дальше'}</button>`, 'answered');
  }

  // лучшая оценка, доступная после подсказки
  const ceiling = (hint) => hint === 2 ? AGAIN : hint === 1 ? HARD : GOOD;

  function renderRecall(c, item) {
    const s = session, card = cards(s.mode)[item.code];
    if (!s.shown) {
      const twin = c.twin && s.mode !== 'capitals' && cards(s.mode)[c.twin] ? '<p class="warnline">У этого флага есть близнец: назови обе страны</p>' : '';
      let top = `<p class="kicker">Вспомни сам</p>${front(c, s.mode)}${twin}`;
      if (s.hint === 1) top += scenes(c, s.mode, sceneMasked) + '<p class="warnline">С подсказкой лучшая оценка — «с трудом»</p>';
      if (s.hint === 2) top += scenes(c, s.mode, sceneFull) + '<p class="warnline">Картина открыта целиком: будет «не помню»</p>';
      return put(top, `${hintButton('тогда будет «не помню»')}<button class="btn main big" data-act="show">Показать ответ</button>`, s.hint ? 'asking hinted' : 'asking');
    }
    const max = ceiling(s.hint);
    // подписи под кнопками: когда карточка вернётся
    const label = (g) => {
      if (g > max) return 'после подсказки нельзя';
      if (g === AGAIN) return item.kind === 'check' ? 'спрошу позже' : stepLabel(0);
      if (item.extra) return 'срок прежний';
      if (item.repeat || !card) return stepLabel(item.repeat && card ? card.step : 0);
      return stepLabel(schedule(card, g, Date.now()).step);
    };
    let top = answer(c, s.mode);
    if (!item.repeat && !item.extra && max === GOOD && card && !isLearned(card) && card.step >= LEARNED_STEP) top += '<p class="warnline">Нажмёшь «Помню», и страна станет яркой на карте</p>';
    const grade = (g, name) => `<button data-grade="${g}" ${g > max ? 'disabled' : ''}>${name}<small>${label(g)}</small></button>`;
    put(top, `<div class="grades">${grade(AGAIN, 'Не помню')}${grade(HARD, 'С трудом')}${grade(GOOD, 'Помню')}</div>`, 'answered');
  }

  function renderDone() {
    const s = session, total = zoneList(s.zone).length, passed = passedCount(s.mode, s.zone);
    const due = dueList(s.mode, s.zone).length;
    const home = '<button class="btn main big" data-act="home">На главную</button>';
    $('#progress').style.width = '100%';
    if (s.kind === 'learn') {
      return put(`<h2 class="name">${zoneName(s.zone)}: пройдено!</h2><p class="q">${total} из ${total}</p>
        <p class="center">Новых стран здесь больше нет. Дальше их закрепляют повторы.</p>`,
        `<button class="btn" data-start="${due ? 'review' : 'practice'}">${due ? `Повторить: ${due}` : 'Повторить ещё раз'}</button>${home}`);
    }
    if (s.kind === 'foes') {
      return put(`<h2 class="name">Бой окончен!</h2><p class="q">${s.count} ${plural(s.count, 'карточка', 'карточки', 'карточек')}</p>
        <p class="center">Враг побеждён, когда страна станет яркой на карте.</p>`, `<button class="btn" data-start="foes">Ещё бой</button>${home}`);
    }
    put(`<h2 class="name">Всё повторено!</h2><p class="q">${s.count} ${plural(s.count, 'карточка', 'карточки', 'карточек')}</p>`,
      `<button class="btn" data-start="practice">Повторять ещё</button>
      ${passed < total ? `<button class="btn" data-start="learn">Учить дальше: ${zoneName(s.zone)}, ${passed} из ${total}</button>` : ''}${home}`);
  }

  function advance() {
    const s = session, item = current();
    if (!item) return;
    if (item.kind === 'intro' && !cards(s.mode)[item.code]) {   // могли пройти на другом устройстве
      const list = s.kind === 'learn' ? state.learn[s.mode] : s.retry;
      putBack(list, item.code, list.filter((x) => inZone(x.c, s.zone)));
    }
    s.count++;
    s.last = item.code;
    s.seen.add(item.code);
    pickNext();
    renderCard();
  }

  function hint() {
    const item = current();
    if (!item || item.kind === 'intro' || session.hint >= 2 || session.shown || session.picked !== null) return;
    session.hint++;
    session.used = Math.max(session.used, session.hint);
    renderCard(true);
  }

  // Записать оценку: расписание, повтор ошибки в этом же занятии, отметка дня.
  function grade(value, recalled) {
    const s = session, item = current();
    const all = cards(s.mode), card = all[item.code], now = Date.now();
    // пока шла карточка, эту страну прошли на другом устройстве
    if (item.kind === 'check' && card) Object.assign(item, { kind: 'review', extra: true });
    if (item.kind === 'check') {
      // новая страна считается пройденной только после верного ответа
      const list = s.kind === 'learn' ? state.learn[s.mode] : s.retry;
      if (value === AGAIN) putBack(list, item.code, list.filter((x) => inZone(x.c, s.zone)));
      else {
        all[item.code] = schedule(card, value, now, recalled);
        delete state.missed[s.mode][item.code];
        state.learn[s.mode] = state.learn[s.mode].filter((x) => x.c !== item.code);
        s.retry = s.retry.filter((x) => x.c !== item.code);
      }
    } else if (value === AGAIN) {
      all[item.code] = item.repeat ? { ...card, due: now + TEN_MIN, t: now, lt: now } : schedule(card, AGAIN, now);
      putBack(s.retry, item.code);
    } else {
      // повтор ошибки и повторение раньше срока расписание не двигают
      if (!item.repeat && !item.extra) all[item.code] = schedule(card, value, now, recalled);
      s.retry = s.retry.filter((x) => x.c !== item.code);
    }
    s.graded = true;
    markDay();
    save();
  }

  function markDay() {
    const day = dayOf(Date.now());
    if (!state.days.includes(day)) state.days.push(day);
  }

  // запоминаем путаницу в обе стороны
  function confuse(type, one, two) {
    for (const [a, b] of [[one, two], [two, one]]) {
      const row = state.confused[type][a] ||= {};
      row[b] = (row[b] || 0) + 1;
    }
  }

  // Ошибка в дуэли или блице: страна сразу попадает в «Повторить». Интервал не сбрасываем, это решит само повторение.
  // picks — что выбрал вместо верного: [['flag', код], ['capital', код]]
  function miss(m, code, picks = []) {
    const card = cards(m)[code], now = Date.now();
    if (!card) state.missed[m][code] = now;
    else Object.assign(card, { due: Math.min(card.due, now), t: now, lapses: card.lapses + 1 });
    for (const [type, other] of picks) if (other !== code) confuse(type, code, other);
    save();
  }

  // выбран вариант
  function pick(index) {
    const s = session, item = current();
    if (!item || item.ask !== 'choice' || s.picked !== null) return;
    const code = item.options[s.part][index];
    if (!code) return;
    const type = partType(), right = code === item.code;
    s.picked = code;
    s.answeredAt = Date.now();
    if (!right) {
      s.wrong = true;
      confuse(type, item.code, code);
      save();
    }
    if (s.mode === 'both' && s.part === 0) {
      s.outcome = right ? 'Верно!' : 'Ошибка';
    } else {
      const value = s.wrong || s.used === 2 ? AGAIN : s.used === 1 ? HARD : GOOD;
      grade(value, false);
      const back = item.kind === 'review' && !item.extra ? ` · ${stepLabel(cards(s.mode)[item.code].step)}` : '';
      if (value === AGAIN) s.outcome = !right ? 'Ошибка. Спрошу чуть позже' : s.wrong ? 'Верно, но страна была с ошибкой. Спрошу чуть позже' : 'Картина была открыта целиком: «не помню». Спрошу чуть позже';
      else s.outcome = value === HARD ? `Верно с подсказкой: «с трудом»${back}` : `Верно!${back}`;
    }
    renderCard();
  }

  function nextChoice() {
    const s = session;
    // двойное касание по варианту не должно пролистнуть разбор
    if (s.picked === null || Date.now() - s.answeredAt < 350) return;
    if (s.mode === 'both' && s.part === 0) {
      s.part = 1;
      s.picked = null;
      s.hint = 0;
      renderCard();
    } else advance();
  }

  function toast(c) {
    const t = $('#toast');
    t.innerHTML = `<img src="flags/${c.code}.svg" alt=""><span>${c.name}: теперь яркая на карте!</span>`;
    t.classList.remove('show');
    void t.offsetWidth;   // чтобы анимация началась заново
    t.classList.add('show');
  }

  // оценка в «Вспомни сам»
  function rate(value) {
    const s = session, item = current();
    if (!item || item.ask !== 'recall' || !s.shown || value > ceiling(s.hint)) return;
    const before = isLearned(cards(s.mode)[item.code]);
    grade(value, true);
    if (!before && isLearned(cards(s.mode)[item.code])) {
      s.bright.push(item.code);
      toast(BY_CODE[item.code]);
    }
    advance();
  }

  // ---------- карточка с карты ----------

  function openPopup(code) {
    popup = { code, shown: isLearned(cards()[code]) };
    renderPopup();
    $('#popup').hidden = false;
  }
  function closePopup() { popup = null; $('#popup').hidden = true; }

  function renderPopup() {
    const c = BY_CODE[popup.code], m = mode();
    let html = '<button class="close" data-act="close" aria-label="Закрыть">✕</button>';
    if (!c) html += '<p class="q">Эта часть света скоро появится</p>';
    else {
      const card = cards()[c.code];
      const status = isLearned(card) ? 'Выучена' : card?.paint === 1 ? 'Подзабыта' : isAlmost(card) ? 'Почти выучена' : card ? 'Учу' : 'Ещё впереди';
      html += `<p class="kicker">${status}</p>`;
      html += popup.shown ? answer(c, m) : front(c, m) + '<button class="btn main" data-act="reveal">Показать ответ</button>';
    }
    $('#popup-body').innerHTML = html;
  }

  // ---------- экспорт и импорт ----------

  const exportData = () => saveFile(JSON.stringify(state), `krugosvetka-${new Date().toLocaleDateString('sv')}.json`, 'application/json');
  // возвращает, сохранён ли файл: на телефоне «Поделиться» можно закрыть
  function saveFile(text, name, type) {
    const file = new File([text], name, { type });
    // на телефоне удобнее системное «Поделиться»: сохранить в Файлы или отправить по AirDrop
    if (matchMedia('(hover:none)').matches && navigator.canShare?.({ files: [file] })) {
      // закрыли окно «Поделиться» — файла нет; не открылось совсем — скачиваем обычным способом
      return navigator.share({ files: [file] }).then(() => true, (e) => e.name !== 'AbortError' && download(file));
    }
    return Promise.resolve(download(file));
  }
  function download(file) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return true;
  }

  let incoming = null;
  const size = (s) => MODES.reduce((n, m) => n + Object.keys(s.progress[m.id]).length, 0);
  async function importData(file) {
    const box = $('#import-box');
    try {
      incoming = normalize(JSON.parse(await file.text()));
    } catch {
      box.innerHTML = '<p class="warnline">Это не файл прогресса «Кругосветки».</p>';
      return;
    }
    box.innerHTML = `<p class="warnline">Заменить прогресс на этом устройстве (${size(state)} карточек) прогрессом из файла (${size(incoming)})?${Account.on() ? ' Вход в аккаунт выполнен, поэтому он объединится с тем, что в аккаунте.' : Sync.on() ? ' Синхронизация включена, поэтому он объединится с тем, что в облаке.' : ''}</p>
      <button class="btn" data-act="import-yes">Заменить</button><button class="btn" data-act="import-no">Отмена</button>`;
  }

  // ---------- игры ----------

  // Открыть раздел игры вместо главного экрана и вернуться обратно.
  function open(id) {
    if (session) endSession();
    screen = $(id);
    document.body.classList.add('playing');
    $('#home').hidden = $('.hero').hidden = true;
    screen.hidden = false;
    window.scrollTo(0, 0);
  }
  function close() {
    if (!screen) return;
    screen.hidden = true;
    screen = null;
    document.body.classList.remove('playing');
    $('#home').hidden = $('.hero').hidden = false;
    renderHome();
    window.scrollTo(0, 0);
    syncNow();
  }

  // ---------- события ----------

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (e.target.id === 'popup') return closePopup();
    if (!t) return;
    const { mode: m, zoom, grade: mark, act, pick: option, ask, start: kind } = t.dataset;
    if (m) setting('mode', m);
    else if (zoom) setting('zoom', zoom);
    else if (ask) setting('ask', ask);
    else if (mark !== undefined) rate(+mark);
    else if (option !== undefined) pick(+option);
    else if (kind) { if (session) endSession(); start(kind); }
    else if (t.id === 'export') exportData();
    else if (t.id === 'import') $('#file').click();
    else if (act === 'next') advance();
    else if (act === 'next-choice') nextChoice();
    else if (act === 'show') { session.shown = true; renderCard(); }
    else if (act === 'hint') hint();
    else if (act === 'home') endSession();
    else if (act === 'close') closePopup();
    else if (act === 'reveal') { popup.shown = true; renderPopup(); }
    else if (act === 'import-yes') { state = incoming; save(); $('#import-box').innerHTML = '<p class="fine">Прогресс загружен.</p>'; renderHome(); syncNow(); }
    else if (act === 'import-no') $('#import-box').innerHTML = '';
  });

  $('#file').addEventListener('change', (e) => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; });

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (popup) { if (e.key === 'Escape') closePopup(); return; }
    if (!session) return;
    if (e.key === 'Escape') return endSession();
    const item = current();
    if (!item || e.repeat) return;
    const enter = e.key === 'Enter' || e.code === 'Space';
    const recall = item.ask === 'recall', choice = item.ask === 'choice';
    if (e.code === 'KeyH') return hint();
    if (enter) {
      if (item.kind === 'intro') advance();
      else if (choice && session.picked !== null) nextChoice();
      else if (recall && !session.shown) { session.shown = true; renderCard(); }
      else return;   // пусть сработает кнопка, на которой стоит фокус
      e.preventDefault();
    } else if (choice && ['1', '2', '3', '4'].includes(e.key)) pick(+e.key - 1);
    else if (recall && ['1', '2', '3'].includes(e.key)) rate(+e.key - 1);
  });

  const refresh = () => { if (!session && !screen && !document.hidden) renderHome(); };
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 30000);
  // второе открытое окно не должно затирать прогресс первого
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state = load(); if (!session) renderHome(); } });

  $('#total').textContent = COUNTRIES.length;
  WorldMap.init($('#map'), openPopup);
  renderHome();
  const busy = () => !!session || !!screen;
  const hooks = {
    read: () => state,
    parse: normalize,
    busy,
    // настройки с другого устройства не должны меняться посреди занятия или игры
    apply: (merged) => { state = busy() ? { ...merged, settings: state.settings } : merged; write(); if (!busy()) renderHome(); },
    // что накоплено на устройстве, словами. Открытая, но не отвеченная карточка — ещё не прогресс
    has() {
      const n = size(state), days = state.days.length, run = streak().now;
      const wrong = new Set(MODES.flatMap((m) => Object.keys(state.missed[m.id]))).size;
      const any = (x) => Object.values(x).some((y) => Object.keys(y).length);
      return [
        n && `${n} ${plural(n, 'карточка', 'карточки', 'карточек')}`,
        run ? `серия ${run} ${plural(run, 'день', 'дня', 'дней')}` : days && `${days} ${plural(days, 'день', 'дня', 'дней')} занятий`,
        any(state.blitz) && 'рекорды блица',
        wrong ? `ошибки из игр: ${wrong} ${plural(wrong, 'страна', 'страны', 'стран')}` : !n && any(state.confused) && 'ошибки в «Моих врагах»',
      ].filter(Boolean);
    },
    replace: (s) => { state = s ? normalize(s) : emptyState(); write(); renderHome(); },
    stats: (s = state) => ({ cards: size(s), bright: MODES.reduce((n, m) => n + Object.values(s.progress[m.id]).filter(isLearned).length, 0), streak: streak(Date.now(), s).now }),
    export: exportData,
    file: saveFile,
    tell(text) { const t = $('#toast'); t.classList.remove('show'); t.textContent = text; void t.offsetWidth; t.classList.add('show'); },
    ago: Sync.ago,
  };
  Sync.init(hooks);
  Account.init(hooks);
  return { open, close, start, miss, markDay, save, state: () => state, mode, zone, zoneList, zoneName, cards, foes, beaten };
})();
