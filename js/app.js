'use strict';
(() => {
  const KEY = 'krugosvetka.v1';
  const $ = (s) => document.querySelector(s);
  const emptyState = () => ({ v: 1, settings: { mode: 'flags', zoom: 'world', batch: 7, ask: 'mix' }, progress: { flags: {}, capitals: {}, both: {} }, confused: { flag: {}, capital: {} }, days: [] });
  const ASK = [
    { id: 'choice', name: '4 варианта', note: 'Всегда четыре варианта. Страны на карте остаются бледными: для ярких цветов нужен ответ без вариантов.' },
    { id: 'self', name: 'Вспоминать самому', note: 'Без вариантов: вспоминаешь, открываешь ответ и ставишь оценку.' },
    { id: 'mix', name: 'Смешанный', note: 'Обычно четыре варианта. С интервала 7 дней иногда «Вспомни сам»: после «Помню» страна становится яркой.' },
  ];

  let state = load();
  let session = null;   // идущее занятие
  let popup = null;     // карточка, открытая с карты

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
        if (ok && /^[a-z]{2}$/.test(code)) base.progress[m.id][code] = { step: c.step, top: +c.top || c.step, lapses: +c.lapses || 0, due: c.due, paint };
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
    base.settings.batch = Math.min(10, Math.max(5, +base.settings.batch || 7));
    if (Array.isArray(data.days)) base.days = data.days.filter((d) => typeof d === 'string');
    return base;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch { $('#warn').hidden = false; }
  }

  const mode = () => state.settings.mode;
  const cards = (m = mode()) => state.progress[m];
  const dueList = (m, now = Date.now()) => Object.keys(cards(m)).filter((code) => BY_CODE[code] && cards(m)[code].due <= now);
  function newList(m) {
    const z = state.settings.zoom;
    return COUNTRIES.filter((c) => !cards(m)[c.code] && (z === 'world' || c.continent === z)).map((c) => c.code);
  }
  const contName = (id) => CONTINENTS.find((c) => c.id === id).name;

  // ---------- главный экран ----------

  function renderHome() {
    const m = mode(), z = state.settings.zoom;
    const learned = COUNTRIES.filter((c) => isLearned(cards(m)[c.code])).length;
    $('#count').textContent = learned;
    $('#almost').textContent = COUNTRIES.filter((c) => isAlmost(cards(m)[c.code])).length;

    $('#tabs').innerHTML = MODES.map((x) => `<button data-mode="${x.id}" class="${x.id === m ? 'on' : ''}">${x.name}</button>`).join('');

    const due = dueList(m).length;
    const fresh = Math.min(newList(m).length, state.settings.batch);
    const parts = [];
    if (due) parts.push(`${due} повторить`);
    if (fresh) parts.push(`${fresh} ${plural(fresh, 'новая', 'новых', 'новых')}`);
    const study = $('#study');
    study.disabled = !parts.length;
    study.textContent = parts.length ? 'Учить: ' + parts.join(' + ') : 'Пока всё повторено';

    const next = Math.min(...Object.values(cards(m)).map((c) => c.due).filter((d) => d > Date.now()));
    let note = '';
    if (fresh) note = z === 'world' ? 'Новые идут по частям света, начиная с Европы' : `Новые: из части света «${contName(z)}»`;
    else if (z !== 'world') note = `В части света «${contName(z)}» новых не осталось. Нажми «Весь мир», чтобы взять другие.`;
    if (Number.isFinite(next) && !due) note += (note ? ' · ' : '') + 'следующее повторение ' + when(next);
    $('#note').textContent = note;

    WorldMap.setZoom(z);
    WorldMap.paint(cards(m));

    $('#chips').innerHTML = [`<button data-zoom="world" class="${z === 'world' ? 'on' : ''}">Весь мир</button>`]
      .concat(CONTINENTS.map((k) => {
        const all = COUNTRIES.filter((c) => c.continent === k.id);
        const got = all.filter((c) => isLearned(cards(m)[c.code])).length;
        return `<button data-zoom="${k.id}" class="${z === k.id ? 'on' : ''}">${k.name} ${all.length ? `${got}/${all.length}` : '· скоро'}</button>`;
      })).join('');

    $('#tickets').innerHTML = MODES.map((x) => {
      const n = COUNTRIES.filter((c) => isLearned(cards(x.id)[c.code])).length;
      const almost = COUNTRIES.filter((c) => isAlmost(cards(x.id)[c.code])).length;
      const started = Object.keys(cards(x.id)).length;
      return `<button class="ticket ${x.id === m ? 'on' : ''}" data-mode="${x.id}"><h2>${x.name}</h2>
        <p>Выучено <b>${n}</b> из ${COUNTRIES.length} · почти ${almost} · учу ${started - n - almost} · повторить&nbsp;${dueList(x.id).length}</p>
        <div class="bar"><b style="width:${(100 * n / COUNTRIES.length).toFixed(1)}%"></b></div></button>`;
    }).join('');

    $('#batch').value = state.settings.batch;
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

  function startSession() {
    const m = mode();
    const reviews = shuffle(dueList(m)).map((code) => ({ code, kind: 'review' }));
    const fresh = newList(m).slice(0, state.settings.batch);
    const queue = [
      ...reviews,
      ...fresh.map((code) => ({ code, kind: 'intro' })),
      ...shuffle(fresh.slice()).map((code) => ({ code, kind: 'check' })),
    ];
    if (!queue.length) return;
    session = { mode: m, queue, pos: 0, passed: new Set(), bright: [] };
    resetCard();
    document.body.classList.add('playing');
    $('#home').hidden = $('.hero').hidden = true;
    $('#session').hidden = false;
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
    });
  }

  const current = () => session && session.queue[session.pos];
  const partType = () => session.mode === 'capitals' || session.part === 1 ? 'capital' : 'flag';

  // Как спрашивать: вариантами или «Вспомни сам».
  function askType(item) {
    const how = state.settings.ask;
    if (how !== 'mix') return how === 'self' ? 'recall' : 'choice';
    const card = cards(session.mode)[item.code];
    if (item.repeat || !card || card.step < LEARNED_STEP) return 'choice';
    // пока страна не яркая, спрашиваем без вариантов каждый раз, потом — в трети случаев
    return !isLearned(card) || Math.random() < 1 / 3 ? 'recall' : 'choice';
  }

  function renderCard(keepScroll) {
    const s = session, item = current();
    $('#progress').style.width = (100 * s.pos / s.queue.length).toFixed(1) + '%';
    const modeName = MODES.find((x) => x.id === s.mode).name;
    $('#counter').textContent = item ? `${modeName} · ${s.pos + 1} из ${s.queue.length}` : modeName;
    if (!keepScroll) window.scrollTo(0, 0);

    if (!item) return renderDone();
    const c = BY_CODE[item.code];

    if (item.kind === 'intro') {
      return put(`<p class="kicker">Знакомство</p>${answer(c, s.mode)}`,
        '<button class="btn main big" data-act="next">Запомнил, дальше</button>');
    }
    item.ask ||= askType(item);
    if (item.ask === 'recall') renderRecall(c, item);
    else renderChoice(c, item);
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

    if (!done) return put(top, `<div class="opts">${buttons}</div>${hintButton('тогда будет «не помню»')}`, 'asking');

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
      return put(top, `${hintButton('тогда будет «не помню»')}<button class="btn main big" data-act="show">Показать ответ</button>`, 'asking');
    }
    const max = ceiling(s.hint);
    // подписи под кнопками: когда карточка вернётся
    const label = (g) => {
      if (g > max) return 'после подсказки нельзя';
      if (g === AGAIN) return stepLabel(0);
      if (item.repeat || !card) return stepLabel(item.repeat && card ? card.step : 0);
      return stepLabel(schedule(card, g, Date.now()).step);
    };
    let top = answer(c, s.mode);
    if (!item.repeat && max === GOOD && card && !isLearned(card) && card.step >= LEARNED_STEP) top += '<p class="warnline">Нажмёшь «Помню», и страна станет яркой на карте</p>';
    const grade = (g, name) => `<button data-grade="${g}" ${g > max ? 'disabled' : ''}>${name}<small>${label(g)}</small></button>`;
    put(top, `<div class="grades">${grade(AGAIN, 'Не помню')}${grade(HARD, 'С трудом')}${grade(GOOD, 'Помню')}</div>`, 'answered');
  }

  function renderDone() {
    const soon = dueSoon(session.mode);
    const more = newList(session.mode).length;
    $('#progress').style.width = '100%';
    put(`<h2 class="name">Готово!</h2>
      <p class="q">${session.passed.size} ${plural(session.passed.size, 'страна', 'страны', 'стран')} за это занятие</p>
      ${soon ? `<p class="center">${soon} ${plural(soon, 'карточка вернётся', 'карточки вернутся', 'карточек вернутся')} в течение 10 минут.</p>` : ''}`,
      `${more ? '<button class="btn" data-act="again">Ещё порцию</button>' : ''}<button class="btn main big" data-act="home">На главную</button>`);
  }
  const dueSoon = (m) => Object.values(cards(m)).filter((c) => c.due <= Date.now() + TEN_MIN).length;

  function advance() {
    session.pos++;
    resetCard();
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
    if (value === AGAIN) {
      // новая карточка, не прошедшая проверку, остаётся новой
      if (card) all[item.code] = item.repeat ? { ...card, due: now + TEN_MIN } : schedule(card, AGAIN, now);
      s.queue.splice(Math.min(s.pos + 4, s.queue.length), 0, { code: item.code, kind: item.kind, repeat: !!card });
    } else {
      // повтор внутри того же занятия расписание не двигает
      if (!item.repeat) all[item.code] = schedule(card, value, now, recalled);
      s.passed.add(item.code);
    }
    const day = new Date(now - 4 * 3600 * 1000).toLocaleDateString('sv');
    if (!state.days.includes(day)) state.days.push(day);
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
      // запоминаем путаницу в обе стороны
      for (const [a, b] of [[item.code, code], [code, item.code]]) {
        const row = state.confused[type][a] ||= {};
        row[b] = (row[b] || 0) + 1;
      }
      save();
    }
    if (s.mode === 'both' && s.part === 0) {
      s.outcome = right ? 'Верно!' : 'Ошибка';
    } else {
      const value = s.wrong || s.used === 2 ? AGAIN : s.used === 1 ? HARD : GOOD;
      grade(value, false);
      const card = cards(s.mode)[item.code];
      const back = stepLabel(card ? card.step : 0);
      if (value === AGAIN) s.outcome = !right ? 'Ошибка. Спрошу ещё раз в этом занятии' : s.wrong ? 'Верно, но страна была с ошибкой. Спрошу ещё раз' : 'Картина была открыта целиком: «не помню». Спрошу ещё раз';
      else s.outcome = value === HARD ? `Верно с подсказкой: «с трудом» · ${back}` : `Верно! · ${back}`;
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

  function exportData() {
    const file = new File([JSON.stringify(state)], `krugosvetka-${new Date().toLocaleDateString('sv')}.json`, { type: 'application/json' });
    // на телефоне удобнее системное «Поделиться»: сохранить в Файлы или отправить по AirDrop
    if (matchMedia('(hover:none)').matches && navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file] }).catch(() => {});
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  let incoming = null;
  async function importData(file) {
    const box = $('#import-box');
    try {
      incoming = normalize(JSON.parse(await file.text()));
    } catch {
      box.innerHTML = '<p class="warnline">Это не файл прогресса «Кругосветки».</p>';
      return;
    }
    const size = (s) => MODES.reduce((n, m) => n + Object.keys(s.progress[m.id]).length, 0);
    box.innerHTML = `<p class="warnline">Заменить прогресс на этом устройстве (${size(state)} карточек) прогрессом из файла (${size(incoming)})?</p>
      <button class="btn" data-act="import-yes">Заменить</button><button class="btn" data-act="import-no">Отмена</button>`;
  }

  // ---------- события ----------

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (e.target.id === 'popup') return closePopup();
    if (!t) return;
    const { mode: m, zoom, grade: mark, act, pick: option, ask } = t.dataset;
    if (m) { state.settings.mode = m; save(); renderHome(); }
    else if (zoom) { state.settings.zoom = zoom; save(); renderHome(); }
    else if (ask) { state.settings.ask = ask; save(); renderHome(); }
    else if (mark !== undefined) rate(+mark);
    else if (option !== undefined) pick(+option);
    else if (t.id === 'study') startSession();
    else if (t.id === 'export') exportData();
    else if (t.id === 'import') $('#file').click();
    else if (act === 'next') advance();
    else if (act === 'next-choice') nextChoice();
    else if (act === 'show') { session.shown = true; renderCard(); }
    else if (act === 'hint') hint();
    else if (act === 'again') { endSession(); startSession(); }
    else if (act === 'home') endSession();
    else if (act === 'close') closePopup();
    else if (act === 'reveal') { popup.shown = true; renderPopup(); }
    else if (act === 'import-yes') { state = incoming; save(); $('#import-box').innerHTML = '<p class="fine">Прогресс загружен.</p>'; renderHome(); }
    else if (act === 'import-no') $('#import-box').innerHTML = '';
  });

  $('#batch').addEventListener('change', (e) => { state.settings.batch = +e.target.value; save(); renderHome(); });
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

  const refresh = () => { if (!session && !document.hidden) renderHome(); };
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 30000);
  // второе открытое окно не должно затирать прогресс первого
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state = load(); if (!session) renderHome(); } });

  $('#total').textContent = COUNTRIES.length;
  WorldMap.init($('#map'), openPopup);
  renderHome();
})();
