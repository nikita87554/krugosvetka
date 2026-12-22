'use strict';
// Блиц и «Мои враги». Работают без интернета, в текущем режиме и части света.
(() => {
  const $ = (s) => document.querySelector(s);
  const btn = (d, text, cls = '') => `<button class="btn ${cls}" data-g="${d}">${text}</button>`;
  const top = (title) => `<div class="top"><button data-g="close">✕ Назад</button><span>${title}</span></div>`;
  const ratio = (c) => (c.ratio ? ` style="aspect-ratio:${c.ratio}"` : '');
  const modeName = () => MODES.find((m) => m.id === App.mode()).name;
  const place = () => `${App.zoneName(App.zone())} · ${modeName().toLowerCase()}`;

  // ---------- блиц ----------

  const TIME = 60000, FEW = 10;
  const blitz = $('#blitz');
  let run = null, clock = 0;

  // Спрашиваем то, что уже учил. Если таких стран мало, то всю часть света.
  function pool() {
    const all = App.zoneList(App.zone()).map((c) => c.code), known = all.filter((c) => App.cards()[c]);
    return known.length >= FEW ? { known: true, list: known } : { known: false, list: all };
  }
  const best = () => App.state().blitz[App.mode()][App.zone()] || 0;

  function showStart() {
    clearInterval(clock);
    run = null;
    App.open('#blitz');
    const p = pool(), n = p.list.length;
    blitz.innerHTML = `${top('Блиц')}<div class="body narrow in"><h2 class="name">Блиц</h2><p class="sub">60 секунд. Сколько успеешь?</p>
      <p class="q">${place()}</p>${best() ? `<p class="center">Твой рекорд: <b>${best()}</b></p>` : ''}
      <p class="center">${p.known ? `Спрошу страны, которые ты уже учил, их здесь ${n}.` : `Ты прошёл здесь меньше ${FEW} стран, поэтому спрошу все ${n}.`}</p>
      <p class="fine center">Ошибки попадут в «Повторить». Верные ответы срок повтора не меняют.</p>
      <div class="actions">${btn('go', 'Начать', 'main big')}</div></div>`;
  }

  function go() {
    const m = App.mode();
    run = { m, z: App.zone(), pool: pool().list, queue: [], end: performance.now() + TIME, good: 0, bad: [], count: 0, best: best(), last: null, locked: false };
    clearInterval(clock);
    clock = setInterval(tick, 100);
    next();
  }

  function next() {
    const r = run;
    if (!r) return;
    if (performance.now() >= r.end) return finish();
    if (!r.queue.length) {
      r.queue = shuffle([...r.pool]);
      if (r.queue.length > 1 && r.queue[0] === r.last) r.queue.push(r.queue.shift());
    }
    r.code = r.last = r.queue.shift();
    r.type = r.m === 'flags' ? 'flag' : r.m === 'capitals' ? 'capital' : Math.random() < 0.5 ? 'flag' : 'capital';
    r.options = makeOptions(r.code, r.type, App.state().confused[r.type]);
    r.picked = null;
    r.locked = false;
    draw();
  }

  function draw() {
    const r = run, c = BY_CODE[r.code], cap = r.type === 'capital', done = r.picked !== null;
    const cls = (x) => (!done ? '' : x === r.code ? ' right' : x === r.picked ? ' bad' : ' rest');
    blitz.innerHTML = `<div class="vs blitz"><button data-g="close" aria-label="Выйти">✕</button><div><small>верно</small><b>${r.good}</b></div><div class="mid">Блиц</div><div><small>секунд</small><b id="blitz-left"></b></div></div>
      <div class="time"><b id="blitz-time"></b></div><div class="body narrow in"><div class="post"><img src="flags/${r.code}.svg" alt="Флаг"${ratio(c)}></div>
      ${cap ? `<p class="sub">${c.name}</p>` : ''}<p class="q">${cap ? 'Какая столица?' : 'Чей это флаг?'}</p>
      <div class="actions">${r.options.map((x, i) => `<button class="opt${cls(x)}" data-g="pick" data-v="${i}" ${done ? 'disabled' : ''}><kbd>${i + 1}</kbd><span>${cap ? BY_CODE[x].capital : BY_CODE[x].name}</span></button>`).join('')}</div></div>`;
    tick();
  }

  function tick() {
    if (!run) return;
    const left = Math.max(0, run.end - performance.now());
    if (!left && !run.locked) return finish();
    const n = $('#blitz-left'), b = $('#blitz-time');
    if (n) n.textContent = Math.ceil(left / 1000);
    if (b) b.style.width = `${100 * left / TIME}%`;
  }

  function pick(i) {
    const r = run;
    if (!r || r.locked || performance.now() >= r.end) return;
    const x = r.options[i];
    if (!x) return;
    r.locked = true;
    r.picked = x;
    r.count++;
    const good = x === r.code;
    if (good) r.good++;
    else {
      if (!r.bad.some((b) => b.code === r.code)) r.bad.push({ code: r.code, type: r.type, picked: x });
      App.miss(r.m, r.code, [[r.type, x]]);
    }
    draw();
    setTimeout(() => { if (run === r) next(); }, good ? 250 : 1100);   // после ошибки успеваешь увидеть верный ответ
  }

  function finish() {
    const r = run;
    clearInterval(clock);
    run = null;
    const record = r.good > r.best;
    if (record) App.state().blitz[r.m][r.z] = r.good;
    if (r.count) { App.markDay(); App.save(); }
    blitz.innerHTML = `${top('Блиц окончен')}<div class="body narrow in"><h2 class="name">${record ? 'Новый рекорд!' : 'Время вышло'}</h2>
      <p class="big3 score">${r.good}</p><p class="center">${plural(r.good, 'верный ответ', 'верных ответа', 'верных ответов')} из ${r.count}${r.best ? ` · ${record ? 'прежний рекорд' : 'рекорд'} ${r.best}` : ''}</p>
      ${r.bad.length ? `<h3>Ошибки <em>добавлены в «Повторить»</em></h3>${r.bad.map((b) => {
        const c = BY_CODE[b.code], y = BY_CODE[b.picked], cap = b.type === 'capital';
        return `<div class="err"><img src="flags/${b.code}.svg" alt=""><div><b>${c.name}${cap ? `, ${c.capital}` : ''}</b><br>ты: ${cap ? y.capital : y.name}</div></div>`;
      }).join('')}` : r.count ? '<p class="verdict ok">Ни одной ошибки!</p>' : ''}
      <div class="actions">${btn('go', 'Ещё раз', 'main big')}${btn('close', 'На главную')}</div></div>`;
    window.scrollTo(0, 0);
  }

  // ---------- мои враги ----------

  const foes = $('#foes');
  function showFoes() {
    App.open('#foes');
    const m = App.mode(), z = App.zone(), list = App.foes(m, z), beaten = App.beaten(m, z);
    const types = m === 'flags' ? ['flag'] : m === 'capitals' ? ['capital'] : ['flag', 'capital'];
    const row = (code) => {
      const c = BY_CODE[code], n = App.cards()[code].lapses;
      // с кем путал чаще всего
      const mixed = types.flatMap((t) => Object.entries(App.state().confused[t][code] || {}).map(([x, k]) => [k, t === 'flag' ? BY_CODE[x]?.name : BY_CODE[x]?.capital])).filter((x) => x[1]).sort((a, b) => b[0] - a[0])[0];
      return `<div class="err foe"><img src="flags/${code}.svg" alt=""><div><b>${c.name}${m === 'flags' ? '' : `, ${c.capital}`}</b>${mixed ? `<br>путаешь: ${mixed[1]}` : ''}</div><span>${n} ${plural(n, 'ошибка', 'ошибки', 'ошибок')}</span></div>`;
    };
    foes.innerHTML = `${top('Мои враги')}<div class="body narrow in"><h2 class="name">Мои враги</h2><p class="sub">${place()}</p>
      ${list.length ? `<p class="center">Страны, где ты ошибался чаще всего. Враг побеждён, когда страна станет яркой на карте.</p>${list.map(row).join('')}` : `<p class="q">Врагов нет</p><p class="center">${beaten ? 'Ты победил всех.' : 'Здесь появятся страны, в которых ты ошибаешься.'}</p>`}
      ${beaten ? `<p class="fine center">Уже побеждено: ${beaten}</p>` : ''}
      <div class="actions">${list.length ? btn('fight', 'Сразиться', 'main big') : btn('close', 'На главную', 'main big')}</div></div>`;
  }

  // ---------- события ----------

  $('#blitz-open').addEventListener('click', showStart);
  $('#foes-open').addEventListener('click', showFoes);
  for (const box of [blitz, foes]) {
    box.addEventListener('click', (e) => {
      const t = e.target.closest('button[data-g]');
      if (!t || t.disabled) return;
      const { g, v } = t.dataset;
      if (g === 'close') { clearInterval(clock); if (run?.count) { App.markDay(); App.save(); } run = null; App.close(); }
      else if (g === 'go') go();
      else if (g === 'pick') pick(+v);
      else if (g === 'fight') { App.close(); App.start('foes'); }
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (run && /^[1-4]$/.test(e.key)) pick(+e.key - 1);
  });
})();
