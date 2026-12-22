'use strict';
// Установка, работа без интернета и обновления. При открытии с диска ничего не делает.
(() => {
  const $ = (s) => document.querySelector(s);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;

  // просим браузер не чистить прогресс при нехватке места
  navigator.storage?.persist?.().catch(() => {});

  let reg = null, updating = false, checked = Date.now();
  const offer = () => { $('#update').hidden = !(reg.waiting && navigator.serviceWorker.controller); };

  $('#offline').textContent = 'Готовлю работу без интернета…';
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
    reg = r;
    offer();
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
  }).catch(() => { $('#offline').textContent = 'Без интернета пока не работает: открой страницу ещё раз при хорошей связи.'; });
  navigator.serviceWorker.ready.then(() => { $('#offline').textContent = '✓ Работает без интернета'; });

  $('#update').addEventListener('click', () => { updating = true; reg.waiting?.postMessage('update'); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating) location.reload(); });
  // приложение на телефоне живёт днями: иногда спрашиваем, нет ли новой версии
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !reg || Date.now() - checked < 3600 * 1000) return;
    checked = Date.now();
    reg.update().catch(() => {});
  });

  if (standalone) return;
  if (ios) $('#ios-install').hidden = false;
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; $('#install').hidden = false; });
  $('#install').addEventListener('click', () => { prompt?.prompt(); $('#install').hidden = true; });
  window.addEventListener('appinstalled', () => { $('#install').hidden = true; });
})();
