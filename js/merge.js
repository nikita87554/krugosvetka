'use strict';
// Объединение прогресса двух устройств. Без сети и интерфейса.
// Правило: шаг назад бывает только из-за ошибки. Поэтому побеждает карточка, которая дальше,
// если на другом устройстве не ошиблись в этой стране позже.
// t — когда карточку меняли, lt — когда в ней последний раз ошиблись.

// У карточек, сохранённых до синхронизации, времени нет: восстанавливаем его по сроку повтора.
const guessTime = (c) => Math.max(0, c.step === 0 ? c.due - TEN_MIN : c.due - DAYS[c.step] * 86400000);

function mergeCard(a, b) {
  if (!a || !b) return a || b;
  const order = (x, y) => x.step - y.step || x.t - y.t || x.due - y.due || x.paint - y.paint;
  const [low, high] = order(a, b) <= 0 ? [a, b] : [b, a];
  const win = low.step < high.step && low.lt > high.t ? low : high, other = win === low ? high : low;
  // яркий цвет заработан, если после этого не было ошибки на другом устройстве
  const bright = (win.paint === 2 && !(other.lt > win.t)) || (other.paint === 2 && !(win.lt > other.t));
  return {
    step: win.step,
    top: Math.max(a.top, b.top),
    lapses: Math.max(a.lapses, b.lapses),
    due: win.due,
    paint: bright && win.step >= LEARNED_STEP ? 2 : a.paint || b.paint ? 1 : 0,
    t: Math.max(a.t, b.t),
    lt: Math.max(a.lt, b.lt),
  };
}

const newest = (a, b) => {
  if (!a || !b) return a || b;
  if ((a.t || 0) !== (b.t || 0)) return (a.t || 0) > (b.t || 0) ? a : b;
  return stable(a) >= stable(b) ? a : b;
};

// Одинаковые данные всегда дают одинаковый текст: по нему видно, нужно ли что-то отправлять.
function stable(x) {
  if (Array.isArray(x)) return `[${x.map(stable).join()}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(x[k])}`).join()}}`;
  return JSON.stringify(x) ?? 'null';
}

const joinKeys = (a, b, f) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, f(a[k], b[k])]));

// Настройки (режим, часть света, способ проверки) у каждого устройства остаются свои.
function mergeState(mine, other) {
  const out = { v: 1, settings: mine.settings, progress: {}, learn: {}, place: {}, missed: {}, blitz: {}, confused: {}, days: [...new Set([...mine.days, ...other.days])].sort() };
  for (const { id } of MODES) {
    out.progress[id] = joinKeys(mine.progress[id], other.progress[id], mergeCard);
    const byCode = (list) => Object.fromEntries(list.map((x) => [x.c, x]));
    out.learn[id] = Object.values(joinKeys(byCode(mine.learn[id]), byCode(other.learn[id]), (a, b) =>
      !a || !b ? { ...(a || b) } : { c: a.c, w: a.t === b.t ? Math.min(a.w, b.w) : (a.t > b.t ? a : b).w, t: Math.max(a.t, b.t) }))
      .filter((x) => !out.progress[id][x.c]).sort((x, y) => (x.c < y.c ? -1 : 1));
    out.missed[id] = joinKeys(mine.missed[id], other.missed[id], (a = 0, b = 0) => Math.max(a, b));
    for (const code of Object.keys(out.missed[id])) if (out.progress[id][code]) delete out.missed[id][code];
    out.blitz[id] = joinKeys(mine.blitz[id], other.blitz[id], (a = 0, b = 0) => Math.max(a, b));
    out.place[id] = joinKeys(mine.place[id], other.place[id], newest);
  }
  for (const type of ['flag', 'capital']) {
    out.confused[type] = joinKeys(mine.confused[type], other.confused[type], (a = {}, b = {}) => joinKeys(a, b, (x = 0, y = 0) => Math.max(x, y)));
  }
  return out;
}

const cloudText = ({ progress, learn, place, missed, blitz, confused, days }) => stable({ v: 1, progress, learn, place, missed, blitz, confused, days });
