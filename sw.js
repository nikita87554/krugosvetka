'use strict';
// Сгенерировано tools/build_sw.py, руками не править.
const CACHE = 'krugosvetka-9850e205f87c';
const FILES = ["css/fonts.css", "css/style.css", "data/africa.js", "data/asia.js", "data/europe.js", "data/map.js", "data/namerica.js", "data/oceania.js", "data/samerica.js", "data/similar.js", "flags/ad.svg", "flags/ae.svg", "flags/af.svg", "flags/ag.svg", "flags/al.svg", "flags/am.svg", "flags/ao.svg", "flags/ar.svg", "flags/at.svg", "flags/au.svg", "flags/az.svg", "flags/ba.svg", "flags/bb.svg", "flags/bd.svg", "flags/be.svg", "flags/bf.svg", "flags/bg.svg", "flags/bh.svg", "flags/bi.svg", "flags/bj.svg", "flags/bn.svg", "flags/bo.svg", "flags/br.svg", "flags/bs.svg", "flags/bt.svg", "flags/bw.svg", "flags/by.svg", "flags/bz.svg", "flags/ca.svg", "flags/cd.svg", "flags/cf.svg", "flags/cg.svg", "flags/ch.svg", "flags/ci.svg", "flags/cl.svg", "flags/cm.svg", "flags/cn.svg", "flags/co.svg", "flags/cr.svg", "flags/cu.svg", "flags/cv.svg", "flags/cy.svg", "flags/cz.svg", "flags/de.svg", "flags/dj.svg", "flags/dk.svg", "flags/dm.svg", "flags/do.svg", "flags/dz.svg", "flags/ec.svg", "flags/ee.svg", "flags/eg.svg", "flags/er.svg", "flags/es.svg", "flags/et.svg", "flags/fi.svg", "flags/fj.svg", "flags/fm.svg", "flags/fr.svg", "flags/ga.svg", "flags/gb.svg", "flags/gd.svg", "flags/ge.svg", "flags/gh.svg", "flags/gm.svg", "flags/gn.svg", "flags/gq.svg", "flags/gr.svg", "flags/gt.svg", "flags/gw.svg", "flags/gy.svg", "flags/hn.svg", "flags/hr.svg", "flags/ht.svg", "flags/hu.svg", "flags/id.svg", "flags/ie.svg", "flags/il.svg", "flags/in.svg", "flags/iq.svg", "flags/ir.svg", "flags/is.svg", "flags/it.svg", "flags/jm.svg", "flags/jo.svg", "flags/jp.svg", "flags/ke.svg", "flags/kg.svg", "flags/kh.svg", "flags/ki.svg", "flags/km.svg", "flags/kn.svg", "flags/kp.svg", "flags/kr.svg", "flags/kw.svg", "flags/kz.svg", "flags/la.svg", "flags/lb.svg", "flags/lc.svg", "flags/li.svg", "flags/lk.svg", "flags/lr.svg", "flags/ls.svg", "flags/lt.svg", "flags/lu.svg", "flags/lv.svg", "flags/ly.svg", "flags/ma.svg", "flags/mc.svg", "flags/md.svg", "flags/me.svg", "flags/mg.svg", "flags/mh.svg", "flags/mk.svg", "flags/ml.svg", "flags/mm.svg", "flags/mn.svg", "flags/mr.svg", "flags/mt.svg", "flags/mu.svg", "flags/mv.svg", "flags/mw.svg", "flags/mx.svg", "flags/my.svg", "flags/mz.svg", "flags/na.svg", "flags/ne.svg", "flags/ng.svg", "flags/ni.svg", "flags/nl.svg", "flags/no.svg", "flags/np.svg", "flags/nr.svg", "flags/nz.svg", "flags/om.svg", "flags/pa.svg", "flags/pe.svg", "flags/pg.svg", "flags/ph.svg", "flags/pk.svg", "flags/pl.svg", "flags/ps.svg", "flags/pt.svg", "flags/pw.svg", "flags/py.svg", "flags/qa.svg", "flags/ro.svg", "flags/rs.svg", "flags/ru.svg", "flags/rw.svg", "flags/sa.svg", "flags/sb.svg", "flags/sc.svg", "flags/sd.svg", "flags/se.svg", "flags/sg.svg", "flags/si.svg", "flags/sk.svg", "flags/sl.svg", "flags/sm.svg", "flags/sn.svg", "flags/so.svg", "flags/sr.svg", "flags/ss.svg", "flags/st.svg", "flags/sv.svg", "flags/sy.svg", "flags/sz.svg", "flags/td.svg", "flags/tg.svg", "flags/th.svg", "flags/tj.svg", "flags/tl.svg", "flags/tm.svg", "flags/tn.svg", "flags/to.svg", "flags/tr.svg", "flags/tt.svg", "flags/tv.svg", "flags/tz.svg", "flags/ua.svg", "flags/ug.svg", "flags/us.svg", "flags/uy.svg", "flags/uz.svg", "flags/va.svg", "flags/vc.svg", "flags/ve.svg", "flags/vn.svg", "flags/vu.svg", "flags/ws.svg", "flags/ye.svg", "flags/za.svg", "flags/zm.svg", "flags/zw.svg", "fonts/oswald-cyrillic-500-normal.woff2", "fonts/oswald-cyrillic-700-normal.woff2", "fonts/oswald-latin-500-normal.woff2", "fonts/oswald-latin-700-normal.woff2", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "index.html", "js/account.js", "js/app.js", "js/choices.js", "js/config.js", "js/core.js", "js/duel.js", "js/games.js", "js/map.js", "js/merge.js", "js/pwa.js", "js/sync.js", "manifest.webmanifest"];

self.addEventListener('install', (e) => {
  // мимо обычного кеша браузера, чтобы не сохранить старые файлы под новой версией
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('krugosvetka-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// новая версия ждёт, пока человек сам не нажмёт «Обновить»
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const home = url.pathname === new URL(self.registration.scope).pathname;
    return await cache.match(home ? 'index.html' : e.request, { ignoreSearch: true }) || fetch(e.request);
  })());
});
