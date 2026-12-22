'use strict';
// Четыре варианта ответа: верный и три похожих, порядок каждый раз новый.
// type: 'flag' (по флагу выбираем страну) или 'capital' (по стране выбираем столицу).
function makeOptions(code, type, confused) {
  const own = BY_CODE[code];
  const picked = [code];
  const label = (x) => type === 'flag' ? BY_CODE[x].name : BY_CODE[x].capital;
  const clash = (x) => type === 'flag' && picked.some((p) => NEVER_TOGETHER.some((pair) => pair.includes(p) && pair.includes(x)));
  const take = (pool, n) => {
    for (const x of pool) {
      if (picked.length >= 4 || n <= 0) return;
      if (!BY_CODE[x] || picked.includes(x) || clash(x) || picked.some((p) => label(p) === label(x))) continue;
      picked.push(x);
      n--;
    }
  };
  const mates = (list) => shuffle([...new Set(list.filter((g) => g.includes(code)).flat())]);

  // сначала то, что уже путали (чаще путаемое вперёд), потом похожие флаги и соседи
  const mine = confused[code] || {};
  take(shuffle(Object.keys(mine)).sort((a, b) => mine[b] - mine[a]), 2);
  if (type === 'flag') take(mates(SIMILAR), 2);
  take(mates(REGIONS), type === 'flag' ? 1 : 3);
  if (type === 'flag') take(mates(SIMILAR), 3);
  take(mates(REGIONS), 3);
  take(shuffle(COUNTRIES.filter((c) => c.continent === own.continent).map((c) => c.code)), 3);
  take(shuffle(COUNTRIES.map((c) => c.code)), 3);
  return shuffle(picked);
}
