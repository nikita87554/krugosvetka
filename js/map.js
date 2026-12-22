'use strict';
// Карта мира: контуры строятся один раз, потом меняются только заливка и масштаб.
const WorldMap = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  let svg, defs, onPick, zoom = 'world';
  const shapes = {};   // код -> контуры и кружок

  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function init(node, pick) {
    svg = node; onPick = pick;
    defs = el('defs', {}, svg);
    const hatch = el('pattern', { id: 'hatch', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    el('rect', { width: 5, height: 5, fill: '#e6d3a8' }, hatch);
    el('rect', { width: 2, height: 5, fill: '#8a6f45' }, hatch);
    for (const d of MAP.land) el('path', { d, class: 'land' }, svg);
    for (const [code, paths] of Object.entries(MAP.countries)) {
      const g = el('g', { 'data-c': code, class: 'country' }, svg);
      for (const d of paths) el('path', { d }, g);
      shapes[code] = { g };
    }
    for (const [code, [x, y]] of Object.entries(MAP.points)) {
      const c = el('circle', { cx: x, cy: y, r: 3, 'data-c': code, class: 'dot' }, svg);
      (shapes[code] = shapes[code] || {}).dot = c;
    }
    svg.addEventListener('click', click);
    new ResizeObserver(sizeDots).observe(svg);
  }

  function pattern(code, faded) {
    const id = (faded ? 'p-' : 'f-') + code;
    if (!document.getElementById(id)) {
      const p = el('pattern', { id, width: 1, height: 1, patternContentUnits: 'objectBoundingBox' }, defs);
      el('rect', { width: 1, height: 1, fill: '#e6d3a8' }, p);
      el('image', { href: `flags/${code}.svg`, width: 1, height: 1, preserveAspectRatio: 'none', opacity: faded ? .35 : 1 }, p);
    }
    return `url(#${id})`;
  }

  function paint(cards) {
    for (const [code, s] of Object.entries(shapes)) {
      const card = cards[code];
      const fill = isLearned(card) ? pattern(code, false)
        : isAlmost(card) ? pattern(code, true)
        : card ? 'url(#hatch)' : '#e6d3a8';
      if (s.g) s.g.setAttribute('fill', fill);
      if (s.dot) s.dot.setAttribute('fill', card ? fill : '#fbf4df');
    }
  }

  // Страна только что стала яркой: короткая вспышка поверх соседей.
  function celebrate(codes) {
    const firstDot = svg.querySelector('.dot');
    for (const code of codes) {
      const s = shapes[code] || {};
      if (s.g) svg.insertBefore(s.g, firstDot);
      for (const n of [s.g, s.dot]) {
        if (!n) continue;
        n.classList.add('bloom');
        n.addEventListener('animationend', () => n.classList.remove('bloom'), { once: true });
      }
    }
  }

  // Пикселей экрана на единицу карты.
  function scale() {
    const [, , w, h] = MAP.views[zoom];
    const box = svg.getBoundingClientRect();
    return Math.min(box.width / w, box.height / h) || 1;
  }

  function sizeDots() {
    const px = zoom === 'world' ? (svg.clientWidth < 600 ? 2.2 : 3.2) : (svg.clientWidth < 600 ? 6 : 8);
    const r = px / scale();
    for (const s of Object.values(shapes)) if (s.dot) s.dot.setAttribute('r', r.toFixed(2));
  }

  function setZoom(z) {
    zoom = z;
    const [x, y, w, h] = MAP.views[z];
    svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    svg.style.aspectRatio = `${w} / ${h}`;
    sizeDots();
  }

  // Сначала ближайший кружок (по пальцу в него трудно попасть), потом контур.
  function click(e) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    let best = null, bestD = 16 / scale();
    for (const [code, [x, y]] of Object.entries(MAP.points)) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) { best = code; bestD = d; }
    }
    const hit = best || e.target.closest('[data-c]')?.getAttribute('data-c');
    if (hit) onPick(hit);
  }

  return { init, paint, setZoom, celebrate };
})();
