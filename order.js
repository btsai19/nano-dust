import { CONFIG } from './js/config.js';

/* 預購頁。選的東西只留在這個頁面，不儲存、不送出。 */
const { portions, finishes } = CONFIG.order;
const root = document.documentElement, $ = (q) => [...document.querySelectorAll(q)];
$('[data-cfg]').forEach((el) => { el.textContent = el.dataset.cfg.split('.').reduce((o, k) => o?.[k], CONFIG); });
document.title = `預購奈米塵，${CONFIG.brand.zh} ${CONFIG.brand.en}`;

const state = { portion: 'one', finish: 'grey' };
let stage = null;
function show() {
  const data = { ...portions[state.portion], finish: finishes[state.finish] };
  $('[data-out]').forEach((el) => { el.textContent = data[el.dataset.out]; });
  for (const k of ['portion', 'finish']) $(`[data-${k}]`).forEach((b) => {
    const on = b.dataset[k] === state[k];
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  });
}
for (const k of ['portion', 'finish']) $(`[data-${k}]`).forEach((b) => b.addEventListener('click', () => {
  if (state[k] === b.dataset[k]) return;
  state[k] = b.dataset[k]; show(); stage?.[k](state[k]);
}));
// 墨色從手指的位置漫開
$('.key').forEach((b) => b.addEventListener('pointerdown', (ev) => {
  const r = b.getBoundingClientRect();
  b.style.setProperty('--x', `${ev.clientX - r.left}px`); b.style.setProperty('--y', `${ev.clientY - r.top}px`);
}));
const choose = document.getElementById('choose'), done = document.getElementById('done');
const swap = (ok) => { choose.hidden = ok; done.hidden = !ok; scrollTo(0, 0); stage?.rest(ok); };
document.getElementById('buy').addEventListener('click', () => { swap(true); done.querySelector('h1').focus({ preventScroll: true }); });
document.getElementById('again').addEventListener('click', () => { swap(false); document.getElementById('buy').focus({ preventScroll: true }); });
show();

// 畫面另外載入：沒有 WebGL 或載入失敗，表單照樣能用
const query = new URLSearchParams(location.search);
if (!query.has('nogl')) {
  try {
    const { createStage } = await import('./js/stage.js');
    stage = await createStage(document.getElementById('gl'), { ...state, still: query.has('still') || matchMedia('(prefers-reduced-motion: reduce)').matches });
    stage.portion(state.portion); stage.finish(state.finish); if (choose.hidden) stage.rest(true);
  } catch (e) { console.error(e); root.classList.remove('gl', 'ready'); }
}
