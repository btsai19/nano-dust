import * as THREE from 'three';
import { CONFIG } from './js/config.js';
import { buildShapes, grain, GROUND, ORB, CELL, rng } from './js/shapes.js';
import * as SH from './js/shaders.js';

/* ---------- 設定值填進頁面 ---------- */
const pick = (path) => path.split('.').reduce((o, k) => o?.[k], CONFIG);
document.querySelectorAll('[data-cfg]').forEach((el) => { el.textContent = pick(el.dataset.cfg); });
document.title = `${CONFIG.brand.zh} ${CONFIG.brand.en}，奈米塵`;

const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const query = new URLSearchParams(location.search);
const STILL = reduced.matches || query.has('still');

const canvas = document.getElementById('gl');
let gl = null;
if (!query.has('nogl')) {
  try { gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' }); } catch { /* 走文字版 */ }
}
if (gl && window.gsap && window.ScrollTrigger) start().catch((e) => { console.error(e); root.classList.remove('gl', 'ready'); });

async function start() {
  const { gsap, ScrollTrigger } = window;
  gsap.registerPlugin(ScrollTrigger);
  root.classList.add('gl');
  if (STILL) root.classList.add('still');

  /* ---------- 渲染器與鏡頭 ---------- */
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shader 直接輸出顯示值
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  const FOCUS = { v: 8 };
  let W = 1, H = 1, DPR = 1;

  const small = Math.min(innerWidth, innerHeight) < 640;
  const built = buildShapes(small ? CONFIG.particles.mobile : CONFIG.particles.desktop);

  const raw = (o) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, ...o });
  const U = { // 共用 uniform
    uTime: { value: 0 }, uOpen: { value: 0 }, uMouse: { value: new THREE.Vector2(9, 9) }, uMouseF: { value: 0 }, uFocus: { value: 8 },
    uPx: { value: 1 }, uRain: { value: 0 }, uMA: { value: new THREE.Matrix4() }, uMB: { value: new THREE.Matrix4() },
    uGroundY: { value: GROUND }, uSpan: { value: 3.6 }, uWet: { value: 0 }, uMU: { value: new THREE.Matrix4() },
    uIris: { value: 1 }, uPress: { value: 0 }, uTiles: { value: 0 }, uFold: { value: 0 }, uTint: { value: 0 },
  };
  const add = (geo, mat, order) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = order; scene.add(m); return m; };
  const quad = new THREE.PlaneGeometry(2, 2);

  /* ---------- 背景 ---------- */
  add(quad, raw({ vertexShader: SH.quadVert, fragmentShader: SH.bgFrag, uniforms: { uWet: U.uWet }, depthTest: false, depthWrite: false }), -10);

  /* ---------- 粒子 ---------- */
  const pg = new THREE.BufferGeometry();
  {
    const ids = new Float32Array(built.n), rnd = new Float32Array(built.n * 4);
    let s = 1234567;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    for (let i = 0; i < built.n; i++) { ids[i] = i; for (let k = 0; k < 4; k++) rnd[i * 4 + k] = r(); }
    const idAttr = new THREE.BufferAttribute(ids, 1);
    pg.setAttribute('position', idAttr);       // three 用 position 決定要畫幾點
    pg.setAttribute('aId', idAttr);
    pg.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 4));
    pg.setDrawRange(0, built.n);
    pg.boundingSphere = new THREE.Sphere();
  }
  const pu = {
    uPosA: { value: null }, uNrmA: { value: null }, uPosB: { value: null }, uNrmB: { value: null },
    uMA: U.uMA, uMB: U.uMB, uKA: { value: 0 }, uKB: { value: 1 }, uT: { value: 0 }, uTime: U.uTime, uOpen: U.uOpen,
    uIris: U.uIris, uPress: U.uPress, uTiles: U.uTiles, uFold: U.uFold, uTint: U.uTint, uBack: { value: 0 }, uWave: { value: 0 }, uZoom: { value: 1 }, uIntro: { value: 1 },
    uPull: { value: new THREE.Vector3(0, 0, 1) }, uPullK: { value: 0 }, uSize: { value: 0.0145 }, uPx: U.uPx, uLoose: { value: 1 },
    uMouse: U.uMouse, uMouseF: U.uMouseF, uFocus: U.uFocus, uClear: { value: new THREE.Vector4(0, 0, 1, 1) }, uClearK: { value: 0 },
  };
  const dust = new THREE.Points(pg, raw({ vertexShader: SH.particleVert(), fragmentShader: SH.particleFrag, uniforms: pu }));
  dust.frustumCulled = false; dust.renderOrder = 1; scene.add(dust);

  /* ---------- 霧面實體 ---------- */
  const solids = [built.geo.headphones, built.geo.umbrella, built.geo.camera, built.geo.phone, built.geo.glasses].map((g, i) => {
    const m = add(g, raw({
      vertexShader: SH.solidVert(), fragmentShader: SH.solidFrag(), side: THREE.DoubleSide,
      uniforms: { uOpen: U.uOpen, uIris: U.uIris, uPress: U.uPress, uTiles: U.uTiles, uFold: U.uFold, uTint: U.uTint, uTime: U.uTime, uKind: { value: i + 2 }, uSolid: { value: 0 }, uMouse: U.uMouse, uMouseF: U.uMouseF, uFocus: U.uFocus },
    }), 0);
    m.matrixAutoUpdate = false;
    return m;
  });

  /* ---------- 接觸陰影 ---------- */
  const rt = () => new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
  const sA = rt(), sB = rt(), sC = rt();
  const shadowScene = new THREE.Scene();
  const shadowDust = new THREE.Points(pg, raw({
    vertexShader: SH.shadowVert(), fragmentShader: SH.shadowFrag, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    uniforms: { ...pu, uGroundY: U.uGroundY, uSpan: U.uSpan, uK: { value: 0.09 * 150000 / built.n } },
  }));
  shadowDust.frustumCulled = false; shadowScene.add(shadowDust);
  const blurU = { uTex: { value: null }, uDir: { value: new THREE.Vector2() } };
  const blurScene = new THREE.Scene();
  const blurQuad = new THREE.Mesh(quad, raw({ vertexShader: SH.quadVert, fragmentShader: SH.blurFrag, uniforms: blurU, depthTest: false, depthWrite: false }));
  blurQuad.frustumCulled = false; blurScene.add(blurQuad);
  const groundU = { uTex: { value: sC.texture }, uSpan: U.uSpan, uGroundY: U.uGroundY, uShadow: { value: 1 }, uWet: U.uWet, uDry: { value: 1.2 } };
  const gg = new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2);
  add(gg, raw({ vertexShader: SH.groundVert, fragmentShader: SH.groundFrag, uniforms: groundU, transparent: true, depthWrite: false }), -5);

  /* ---------- 一顆塵的近照：靠近後，散落的幾顆對齊、伸出接點、扣成一塊 ---------- */
  const cells = [];
  let floorNdc = -0.74;
  {
    const r = rng(21), v = () => (r() - 0.5) * 2;
    for (let x = -3; x <= 3; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 0; z++) {
      const far = Math.hypot(x, y * 1.15, z * 1.2);
      if (far > 3.2 || (far > 1.2 && r() < 0.13 * far)) continue;
      cells.push({ home: new THREE.Vector3(x, y, z).multiplyScalar(CELL.pitch), far, late: r(),
        off: far ? new THREE.Vector3(x * 0.8 + v() * 0.7, y * 1.0 + v() * 0.8, z * 1.6 + v() * 0.6 - (y < 0 || x > 2 ? 2.4 : 0)) : new THREE.Vector3(),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(far ? v() * 1.5 : 0.5, far ? v() * 1.5 : 0.75, far ? v() * 1.5 : 0.25)) });
    }
  }
  const cellGeo = grain(), cellExt = new THREE.InstancedBufferAttribute(new Float32Array(cells.length), 1);
  cellGeo.setAttribute('iExt', cellExt);
  const cellMesh = new THREE.InstancedMesh(cellGeo, raw({ vertexShader: SH.grainVert(), fragmentShader: SH.grainFrag(), uniforms: { uFocus: U.uFocus }, side: THREE.DoubleSide }), cells.length);
  cellMesh.frustumCulled = false; cellMesh.renderOrder = 0; scene.add(cellMesh);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const cM = new THREE.Matrix4(), cG = new THREE.Matrix4(), cP = new THREE.Vector3(), cQ = new THREE.Quaternion(), cS = new THREE.Vector3(), ID = new THREE.Quaternion();
  function placeCells(zoom, latch, time) {
    const k = zoom / 40, grow = smooth(2.5, 7, zoom);
    cellMesh.visible = grow > 0.001;
    if (!cellMesh.visible) return;
    cG.makeRotationFromEuler(new THREE.Euler(0.34, -0.52 + latch * 0.16, 0.05));
    cells.forEach((c, i) => {
      const u = smooth(0, 1, latch * 1.9 - 0.22 * c.far - 0.12 * c.late);
      const drift = (1 - u) * 0.05 * (c.far ? 1 : 0.3);
      cP.copy(c.home).addScaledVector(c.off, 1 - u);
      cP.x += Math.sin(time * 0.6 + i) * drift; cP.y += Math.cos(time * 0.5 + i * 2) * drift;
      cQ.copy(c.q).slerp(ID, u);
      cS.setScalar(k * grow);
      cM.compose(cP.multiplyScalar(k), cQ, cS).premultiply(cG);
      // 不壓到下方的說明文字：太低的往上推
      const m = cM.elements, depth = Math.max(1, cam.position.z - m[14]);
      const low = floorNdc * Math.tan(cam.fov * Math.PI / 360) * depth + cam.position.y * 0.5 + 0.62 * k * grow;
      const h = m[13] - low; m[13] = low + 0.5 * (h + Math.sqrt(h * h + 0.02));
      cellMesh.setMatrixAt(i, cM);
      cellExt.array[i] = smooth(0.8, 1, u);
    });
    cellMesh.instanceMatrix.needsUpdate = true; cellExt.needsUpdate = true;
  }

  /* ---------- 雨 ---------- */
  const rainGroup = new THREE.Group(); scene.add(rainGroup);
  {
    const N = small ? 600 : 1500, S = 7;
    let s = 99; const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const iR = new Float32Array(N * 4).map(r);
    const uni = { uTime: U.uTime, uRain: U.uRain, uOpen: U.uOpen, uMU: U.uMU, uPx: U.uPx };
    const inst = () => {
      const p = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
      g.setIndex(p.index); g.setAttribute('position', p.attributes.position);
      g.setAttribute('iR', new THREE.InstancedBufferAttribute(iR, 4)); g.instanceCount = N;
      return g;
    };
    const o = { uniforms: uni, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    const a = new THREE.Mesh(inst(), raw({ vertexShader: SH.rainVert(), fragmentShader: SH.rainFrag, ...o })); a.renderOrder = 6;
    const b = new THREE.Mesh(inst(), raw({ vertexShader: SH.rippleVert(), fragmentShader: SH.rippleFrag, ...o })); b.renderOrder = -4;
    const sg = new THREE.BufferGeometry(), sr = new Float32Array(N * S * 4), ss = new Float32Array(N * S * 4);
    for (let i = 0; i < N * S; i++) for (let k = 0; k < 4; k++) { sr[i * 4 + k] = iR[Math.floor(i / S) * 4 + k]; ss[i * 4 + k] = r(); }
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * S), 1));
    sg.setAttribute('iR', new THREE.BufferAttribute(sr, 4)); sg.setAttribute('aS', new THREE.BufferAttribute(ss, 4)); sg.setDrawRange(0, N * S); sg.boundingSphere = new THREE.Sphere();
    const c = new THREE.Points(sg, raw({ vertexShader: SH.splashVert(), fragmentShader: SH.splashFrag, ...o })); c.renderOrder = 7;
    for (const m of [a, b, c]) { m.frustumCulled = false; rainGroup.add(m); }
  }

  /* ---------- 大字 ---------- */
  const texts = [...document.querySelectorAll('[data-gl]')].map((el) => {
    const tex = new THREE.CanvasTexture(document.createElement('canvas'));
    tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
    const u = { uTex: { value: tex }, uRect: { value: new THREE.Vector4() }, uDepth: { value: 8 }, uGone: { value: 0 }, uInk: { value: +el.dataset.ink }, uAspect: { value: 1 }, uGrain: { value: new THREE.Vector2() } };
    const mesh = add(new THREE.PlaneGeometry(1, 1), raw({ vertexShader: SH.textVert, fragmentShader: SH.textFrag, uniforms: u, transparent: true, depthWrite: false }), 2);
    const sib = [...el.parentElement.querySelectorAll('[data-gl]')];
    return { el, tex, u, mesh, key: el.dataset.gl, z: +el.dataset.z, side: sib.indexOf(el) ? 1 : -1, box: null };
  });

  function layoutText() {
    for (const t of texts) {
      const cs = getComputedStyle(t.el), r = t.el.getBoundingClientRect();
      const fs = parseFloat(cs.fontSize), pad = fs * 0.12;
      const w = r.width + pad * 2, h = r.height + pad * 2, k = Math.min(DPR, 2);
      const c = t.tex.image; c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
      const x = c.getContext('2d');
      x.scale(k, k);
      x.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
      if ('letterSpacing' in x) x.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
      x.textBaseline = 'alphabetic';
      const m = x.measureText('國');
      const mid = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      // 句尾的句號往回收，全形空白才不會撐出一個洞
      const str = t.el.textContent, dot = str.endsWith('。');
      const body = dot ? str.slice(0, -1) : str;
      x.fillText(body, pad, h / 2 + mid);
      if (dot) x.fillText('。', pad + x.measureText(body).width - fs * 0.2, h / 2 + mid);
      t.tex.dispose(); t.tex.needsUpdate = true;
      t.box = { x: r.left + r.width / 2, y: r.top + r.height / 2, w, h };
      t.u.uAspect.value = w / h; t.u.uGrain.value.set(w / 2.2, h / 2.2);
    }
  }

  // 粉塵要讓開的小字區塊
  const clear = {}, flash = document.querySelector('.flash');
  function layoutClear() {
    const tops = [...document.querySelectorAll('[data-copy="grain"]')].map((el) => el.getBoundingClientRect().top);
    floorNdc = 1 - 2 * (Math.min(...tops) - 12) / H;
    for (const k of ['cloud', 'one']) {
      const el = [...document.querySelectorAll(`[data-copy="${k}"]`)].pop(), r = (el.querySelector('p') || el).getBoundingClientRect();
      clear[k] = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width / 2 + 26, h: r.height / 2 + 26 };
    }
  }

  /* ---------- 滑動腳本：所有畫面狀態都由這條時間軸決定 ---------- */
  const S = {
    m: 0, lz: 0, latch: 0, shadow: 1, camY: 0.3, tgtY: -0.22, dist: 7.2, clearK: 0, pan: 0,
    solidH: 0, wave: 0, yawH: -0.95,
    solidC: 0, yawC: 0.75, iris: 1, press: 0, flash: 0,
    solidU: 0, yawU: 0.2, open: 0, rain: 0, wet: 0, lean: 0,
    solidP: 0, yawP: -3.75, tiles: 0,
    solidG: 0, yawG: -0.75, fold: 0, tint: 0, fly: 0,
    heroGone: 0, lineGone: 0, cloud: 1, grain: 0, earIn: 0, earOut: 0, one: 1, camIn: 0, camOut: 0, rainIn: 0, rainOut: 0, phoneIn: 0, phoneOut: 0, glassIn: 0, glassOut: 0, sun: 0, end: 1, endLine: 1,
  };
  // 粒子依序變成：塵團、粉塵、耳機、相機、雨傘、手機、眼鏡、塵團、自己選的那樣、塵團（數字是 shader 裡的種類）
  const KIND = [0, 1, 2, 4, 3, 5, 6, 0];
  const copy = (k) => document.querySelectorAll(`[data-copy="${k}"]`);
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' } });
  const to = (at, dur, v, ease = 'none') => tl.to(S, { ...v, duration: dur, ease }, at);
  const show = (k, a, b) => {
    tl.fromTo(copy(k), { opacity: 0, clipPath: 'inset(0 100% 0 0)' }, { opacity: 1, clipPath: 'inset(0 -10% -20% 0)', duration: 0.3, immediateRender: false }, a);
    if (b) tl.to(copy(k), { opacity: 0, duration: 0.25 }, b);
  };
  const END = 29.9;
  // 1 懸浮的一團塵
  gsap.set(copy('hero'), { autoAlpha: 1 }); gsap.set(copy('pick'), { autoAlpha: 0 });
  tl.to(copy('hero'), { autoAlpha: 0, duration: 0.3 }, 0.4); // 連按鈕一起停用
  // 2 散開，穿過文字
  to(0.45, 1.75, { m: 1 });
  to(0.45, 1.6, { camY: 0.1, tgtY: 0, dist: 8 }, 'sine.inOut');
  to(0.75, 0.8, { heroGone: 1 }); to(0.6, 0.5, { lineGone: 1 });
  to(0.8, 0.8, { shadow: 0 });
  to(1.75, 0.5, { cloud: 0 }); show('cloud', 2.0, 2.7);
  to(1.6, 0.5, { clearK: 1 }); to(2.7, 0.25, { clearK: 0 });
  to(2.65, 0.45, { cloud: 1 });
  // 3 聚焦到一顆，再看它們扣在一起
  to(2.75, 1.25, { lz: 4.45 }, 'sine.inOut');
  to(3.35, 0.7, { grain: 1 }, 'power3.out'); show('grain', 4.05, 5.2);
  to(4.2, 0.95, { latch: 1 }); to(4.15, 0.9, { lz: 3.36 }, 'sine.inOut');
  to(5.25, 0.45, { grain: 0 }, 'power2.in');
  to(5.3, 0.9, { lz: 0 }, 'sine.in');
  // 4a 耳機
  to(5.45, 1.55, { m: 2 });
  to(5.9, 0.9, { shadow: 1 });
  to(5.5, 1.4, { camY: 0.5, tgtY: -0.16, dist: 7.3 }, 'sine.inOut');
  to(5.6, 3.0, { yawH: -0.36 }, 'sine.out');
  to(6.7, 0.45, { solidH: 1 });
  to(6.3, 0.8, { earIn: 1 }, 'power3.out');
  show('headphones', 6.95, 8.2);
  to(7.2, 0.45, { wave: 1 }); to(8.0, 0.3, { wave: 0 });
  to(8.2, 0.35, { solidH: 0 }); to(8.0, 0.6, { earOut: 1 }, 'power2.in');
  // 一次只能變一樣
  to(8.35, 1.5, { m: 3 });
  to(8.5, 0.45, { one: 0 }); show('one', 8.7, 9.3);
  to(8.35, 0.4, { clearK: 1 }); to(9.35, 0.25, { clearK: 0 });
  to(9.25, 0.4, { one: 1 });
  // 4b 相機
  to(8.5, 1.5, { camY: 0.05, tgtY: -0.55, dist: 6.3 }, 'sine.inOut');
  to(8.6, 3.0, { yawC: -0.42 }, 'sine.out');
  to(9.6, 0.4, { solidC: 1 }); to(9.5, 0.75, { camIn: 1 }, 'power2.out');
  show('camera', 10.0, 11.35);
  to(10.45, 0.35, { iris: 0 }, 'power2.inOut'); to(10.62, 0.18, { press: 1 }, 'power2.in');
  to(10.8, 0.05, { flash: 1 }); to(10.85, 0.22, { flash: 0 }, 'power2.out');
  to(10.88, 0.2, { press: 0 }); to(10.92, 0.35, { iris: 1 }, 'power2.inOut');
  to(11.35, 0.35, { solidC: 0 }); to(11.3, 0.5, { camOut: 1 }, 'power2.in');
  // 4c 雨傘
  to(11.5, 1.45, { m: 4 });
  to(11.6, 1.5, { camY: 1.15, tgtY: -0.08, dist: 7.5 }, 'sine.inOut');
  to(12.7, 0.35, { solidU: 1 });
  to(12.75, 0.8, { rainIn: 1 }, 'power3.out');
  to(12.75, 0.7, { rain: 1, wet: 1 });
  to(13.15, 0.75, { open: 1 }, 'back.out(1.25)');
  to(13.15, 1.0, { lean: 1 }, 'sine.inOut');
  to(12.0, 3.6, { yawU: 1.1 });
  show('umbrella', 13.7, 14.95);
  to(14.9, 0.5, { rain: 0 }); to(14.9, 0.9, { wet: 0 });
  to(14.95, 0.35, { solidU: 0 }); to(14.95, 0.55, { rainOut: 1 }, 'power2.in');
  // 4d 手機：先看到背面，轉過來，畫面浮出來
  to(15.1, 1.45, { m: 5 });
  to(15.2, 1.5, { camY: 0.2, tgtY: -0.14, dist: 6.1 }, 'sine.inOut');
  to(16.3, 0.35, { solidP: 1 });
  to(15.4, 1.2, { yawP: -3.45 }); to(16.6, 1.15, { yawP: -0.36 }, 'power2.inOut');
  to(16.3, 0.8, { phoneIn: 1 }, 'power3.out');
  show('phone', 17.4, 18.8);
  to(17.7, 0.65, { tiles: 1 }); to(17.75, 1.2, { yawP: -0.46 }, 'sine.out');
  to(18.8, 0.35, { solidP: 0 }); to(18.75, 0.55, { phoneOut: 1 }, 'power2.in');
  // 4e 眼鏡：太陽出來，鏡片變深
  to(18.95, 1.4, { m: 6 });
  to(19.0, 1.4, { camY: 0.45, tgtY: -0.1, dist: 6.7 }, 'sine.inOut');
  to(19.0, 2.9, { yawG: 0.5 }, 'sine.out');
  to(20.05, 0.35, { solidG: 1 }); to(20.05, 0.75, { fold: 1 }, 'power2.inOut');
  to(19.9, 0.75, { glassIn: 1 }, 'power3.out');
  show('glasses', 20.55, 22.1);
  to(21.15, 0.6, { tint: 1 }); to(21.2, 0.5, { sun: 1 });
  to(22.1, 0.45, { glassOut: 1 }, 'power2.in');
  to(22.15, 1.25, { fly: 1 }, 'sine.in'); to(22.2, 0.4, { solidG: 0 });
  // 5 收回：捲成細流，回到一團塵
  to(22.2, 1.95, { m: 7 });
  to(22.4, 1.7, { camY: 0.3, tgtY: -0.22, dist: 7.2 }, 'sine.inOut');
  to(23.5, 0.6, { end: 0 }); to(23.75, 0.5, { endLine: 0 }); show('end', 24.05, 24.95);
  // 6 換你選：按哪一樣，就變哪一樣
  to(24.95, 0.6, { end: 1 }); to(24.95, 0.45, { endLine: 1 });
  to(25.05, 1.4, { m: 8 });
  to(25.1, 1.3, { camY: 0.35, tgtY: -0.45, dist: 7.9 }, 'sine.inOut');
  tl.fromTo(copy('pick'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3, immediateRender: false }, 26.15);
  tl.to(copy('pick'), { autoAlpha: 0, duration: 0.25 }, 27.65);
  // 7 規格
  to(27.7, 1.4, { m: 9 });
  to(27.8, 1.4, { camY: 0.3, tgtY: -0.22, dist: 7.2, pan: 1 }, 'sine.inOut');
  show('spec', 28.85);
  tl.to({}, { duration: 0.01 }, END - 0.01);

  const STOPS = [0, 2.4, 4.4, 5.15, 7.75, 9.1, 10.4, 14.5, 18.5, 21, 21.95, 24.6, 26.9, 29.7]; // 減少動態時只停在這幾個畫面
  let dirty = true;
  if (STILL) { S.m = 0; }
  const seek = (p) => {
    let t = p * END;
    if (STILL) t = STOPS.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
    tl.time(t); dirty = true;
  };
  const cfg = { trigger: '#track', start: 'top top', end: 'bottom bottom' };
  if (STILL) ScrollTrigger.create({ ...cfg, onUpdate: (s) => seek(s.progress), onRefresh: (s) => seek(s.progress) });
  else ScrollTrigger.create({ ...cfg, animation: tl, scrub: 0.5 });

  /* ---------- 每幀 ---------- */
  const mA = new THREE.Matrix4(), mH = new THREE.Matrix4(), mU = new THREE.Matrix4(), e = new THREE.Euler();
  const I = new THREE.Matrix4();
  const look = new THREE.Vector3();
  const pull = new THREE.Vector3(0, 0, 1), pullTo = new THREE.Vector3();
  const bare = query.has('bare'); // 檢查用：遮住所有文字，看形狀認不認得出來
  if (bare) root.classList.add('bare');
  let pullK = 0, intro = STILL ? 1 : 0;
  const mC = new THREE.Matrix4(), mP = new THREE.Matrix4(), mG = new THREE.Matrix4();
  const mouse = { x: 0, y: 0, tx: 0, ty: 0, f: 0, seen: false, last: 0 };

  function draw(time, dt) {
    // 鏡頭：直式畫面拉遠
    const wide = Math.min(1.9, Math.max(1, 1.28 / cam.aspect));
    const dist = S.dist * wide;
    const focus = Math.hypot(S.camY - S.tgtY, dist), halfH = Math.tan(cam.fov * Math.PI / 360) * focus;
    // 結尾：塵團讓到一邊（直式畫面讓到上方），空出規格的位置
    const px0 = cam.aspect > 0.95 ? S.pan * halfH * cam.aspect * 0.47 : 0, py0 = cam.aspect > 0.95 ? 0 : -S.pan * halfH * 0.42;
    cam.position.set(px0, S.camY + py0, dist); look.set(px0, S.tgtY + py0, 0); cam.lookAt(look); cam.updateMatrixWorld();
    U.uFocus.value = focus;
    U.uPx.value = H * DPR / (2 * Math.tan(cam.fov * Math.PI / 360));
    U.uTime.value = time;

    // 形狀配對
    const seg = Math.min(Math.floor(S.m), 8), picking = seg >= 7;
    let f = S.m - seg, ia, ib;
    if (!picking) { ia = seg; ib = seg + 1; }
    else if (pick.t < 1) { ia = pick.a; ib = pick.b; f = pick.t; }        // 正在換形狀，先把它換完
    else if (seg === 7) { ia = 7; ib = pick.b; }
    else { ia = pick.b; ib = 7; }
    const A = built.tex[ia], B = built.tex[ib];
    pu.uPosA.value = A.pos; pu.uNrmA.value = A.nrm; pu.uPosB.value = B.pos; pu.uNrmB.value = B.nrm;
    pu.uKA.value = KIND[ia]; pu.uKB.value = KIND[ib]; pu.uT.value = f; pu.uBack.value = seg === 6 ? 1 : 0;

    // 各物件的姿勢。自己選的那一段用同一個鏡頭看，所以另外擺
    const fit = Math.min(1, halfH * cam.aspect / 2.0);
    if (picking) {
      const sway = STILL ? 0 : Math.sin(time * 0.7) * 0.1 + mouse.x * 0.28;
      e.set(0.03, -0.4 + sway, 0); mH.makeRotationFromEuler(e);
      e.set(0, -0.4 + sway, 0); mC.makeRotationFromEuler(e); mC.elements[13] = 0.12;
      e.set(0.1, 1.1 + sway, -0.17, 'ZXY'); mU.makeRotationFromEuler(e).scale(cS.setScalar(0.94)); mU.elements[12] = -0.1; mU.elements[13] = -0.08; e.order = 'XYZ';
      e.set(-0.06, -0.42 + sway, 0.06); mP.makeRotationFromEuler(e); mP.elements[13] = -0.13;
      e.set(0.06, 0.48 + sway, 0); mG.makeRotationFromEuler(e).scale(cS.setScalar(1.12 * fit)); mG.elements[13] = -0.3;
    } else {
      e.set(0.03, S.yawH, 0); mH.makeRotationFromEuler(e);
      e.set(0, S.yawC, 0); mC.makeRotationFromEuler(e); mC.elements[12] = -0.05;
      e.set(0.1 * S.lean, S.yawU, -0.17 * S.lean, 'ZXY'); mU.makeRotationFromEuler(e); e.order = 'XYZ';
      if (S.lean > 0) { mA.makeTranslation(-0.14 * S.lean, 0.02 * S.lean, 0); mU.premultiply(mA); }
      e.set(-0.06, S.yawP, 0.07); mP.makeRotationFromEuler(e); mP.elements[13] = -0.05;
      const g = S.fly;
      e.set(0.05 - 0.5 * g, S.yawG - 0.7 * g, -0.4 * g); mG.makeRotationFromEuler(e).scale(cS.setScalar(1.22 * fit));
      mG.setPosition((1 - fit) * 0.45 + 2.7 * g * g, -0.1 + 1.7 * g * g, 0.35 + 0.8 * g);
    }
    const V = picking ? pick.P : S, pose = { 2: mH, 3: mC, 4: mU, 5: mP, 6: mG };
    U.uMA.value.copy(pose[ia] || I); U.uMB.value.copy(pose[ib] || I); U.uMU.value.copy(mU);
    pu.uWave.value = V.wave; U.uOpen.value = V.open; U.uIris.value = V.iris; U.uPress.value = V.press;
    U.uTiles.value = V.tiles; U.uFold.value = V.fold; U.uTint.value = V.tint;
    flash.style.opacity = STILL ? 0 : V.flash;
    const zoom = Math.exp(S.lz); pu.uZoom.value = zoom; placeCells(zoom, S.latch, time);

    // 選的那樣：粉塵到齊後實體才長出來，離開時先化掉
    const near = pick.t < 1 ? 1 : seg === 7 ? smooth(0.86, 1, f) : 1 - smooth(0, 0.2, f);
    [[mH, S.solidH, 2], [mU, S.solidU, 4], [mC, S.solidC, 3], [mP, S.solidP, 5], [mG, S.solidG, 6]].forEach(([m, k0, id], i) => {
      const k = picking ? pick.P.solid[id] * near : k0;
      solids[i].matrix.copy(m); solids[i].matrixWorldNeedsUpdate = true;
      solids[i].visible = k > 0.001; solids[i].material.uniforms.uSolid.value = k;
    });

    // 滑鼠：移動才有力，停下就收
    if (dt > 0) {
      const k = 1 - Math.exp(-dt * 12);
      mouse.x += (mouse.tx - mouse.x) * k; mouse.y += (mouse.ty - mouse.y) * k;
      mouse.f *= Math.exp(-dt * 1.7);
      intro = Math.min(1, intro + dt / 2.1);
      stepPick(dt);
    }
    U.uMouse.value.set(mouse.x * halfH * cam.aspect, mouse.y * halfH);
    // 塵團被滑鼠吸過去；其他時候滑鼠是把粉撥開
    const orbness = Math.max(...[0, 7, 9].map((k) => 1 - Math.abs(S.m - k) * 5), 0);
    U.uMouseF.value = mouse.f * (1 - 0.85 * Math.min(1, orbness)) * (S.lz > 0.5 ? 0 : 1);
    pullTo.set(U.uMouse.value.x + px0, U.uMouse.value.y + S.tgtY + py0 - ORB.y, 0.55);
    const reach = pullTo.length(); pullTo.normalize();
    if (dt > 0) {
      pull.lerp(pullTo, 1 - Math.exp(-dt * 7)).normalize();
      const want = mouse.seen ? Math.max(0, 1 - Math.max(0, reach - 0.9) / 2.2) * Math.min(1, orbness) : 0;
      pullK += (want - pullK) * (1 - Math.exp(-dt * 4));
    }
    pu.uPull.value.copy(pull); pu.uPullK.value = pullK;
    pu.uIntro.value = 1 - Math.pow(1 - intro, 3);

    // 小字淨空區
    const at = tl.time(), cz = clear[at < 3.6 ? 'cloud' : 'one'];
    pu.uClearK.value = S.clearK;
    if (cz) { const q = 2 * halfH / H; pu.uClear.value.set((cz.x - W / 2) * q, -(cz.y - H / 2) * q, cz.w * q, cz.h * q); }

    groundU.uShadow.value = S.shadow * pu.uIntro.value;
    U.uRain.value = S.rain; U.uWet.value = S.wet; groundU.uDry.value = 0.2 + 1.0 * S.open;
    rainGroup.visible = S.rain > 0.001;

    // 大字
    for (const t of texts) {
      if (!t.box) continue;
      let dx = 0, dy = 0, gone = 0, sc = 1;
      const L = t.side, off = H * 1.15;
      if (t.key === 'hero') gone = S.heroGone;
      else if (t.key === 'heroLine') gone = S.lineGone;
      else if (t.key === 'cloud') gone = S.cloud;
      else if (t.key === 'one') gone = S.one;
      else if (t.key === 'end') gone = S.end;
      else if (t.key === 'endLine') gone = S.endLine;
      else if (t.key === 'grain') { sc = Math.max(S.grain, 1e-3); dx = (W / 2 - t.box.x) * (1 - S.grain); dy = (H / 2 - t.box.y) * (1 - S.grain); gone = S.grain > 0.02 ? 0 : 1; } // 跟著鏡頭一起衝近
      else if (t.key === 'ear') { dx = L * (1 - S.earIn) * W * 0.55; dy = L * S.earOut * off; gone = S.earIn > 0 && S.earOut < 1 ? 0 : 1; }
      else if (t.key === 'camera') { sc = 1 + 0.7 * (1 - S.camIn); gone = Math.max(1 - S.camIn, S.camOut); }
      else if (t.key === 'rain') { dy = L * (1 - S.rainIn) * off; dx = L * S.rainOut * W * 0.55; gone = S.rainIn > 0 && S.rainOut < 1 ? 0 : 1; }
      else if (t.key === 'phone') { dy = (1 - S.phoneIn) * off - S.phoneOut * off; gone = S.phoneIn > 0 && S.phoneOut < 1 ? 0 : 1; }
      else if (t.key === 'eye' || t.key === 'sun' || t.key === 'mirror') { // 眼鏡的「眼」換成「墨」
        dx = (t.key === 'mirror' ? 1 : -1) * (1 - S.glassIn) * W * 0.55;
        gone = S.glassIn > 0 ? Math.max(S.glassOut, t.key === 'eye' ? S.sun : t.key === 'sun' ? 1 - S.sun : 0) : 1;
      }
      t.mesh.visible = gone < 0.999 && !bare;
      t.u.uGone.value = gone;
      const d = focus - t.z * wide, px = 2 * d * Math.tan(cam.fov * Math.PI / 360) / H;
      t.u.uDepth.value = d;
      t.u.uRect.value.set((t.box.x + dx - W / 2) * px, -(t.box.y + dy - H / 2) * px, t.box.w * px * sc, t.box.h * px * sc);
    }

    // 陰影
    renderer.setClearColor(0x000000, 1);
    if (S.shadow > 0.001) {
      renderer.setRenderTarget(sA); renderer.clear(); renderer.render(shadowScene, cam);
      blurU.uTex.value = sA.texture; blurU.uDir.value.set(1 / 256, 0);
      renderer.setRenderTarget(sB); renderer.render(blurScene, cam);
      blurU.uTex.value = sB.texture; blurU.uDir.value.set(0, 1 / 256);
      renderer.setRenderTarget(sC); renderer.render(blurScene, cam);
      renderer.setRenderTarget(null);
    }
    renderer.clear();
    renderer.render(scene, cam);
  }

  function resize() {
    W = innerWidth; H = canvas.clientHeight || innerHeight;
    DPR = Math.min(devicePixelRatio || 1, CONFIG.maxPixelRatio, quality.dpr);
    renderer.setPixelRatio(DPR); renderer.setSize(W, H, false);
    cam.aspect = W / H; cam.updateProjectionMatrix();
    layoutText(); layoutClear(); dirty = true;
  }

  /* ---------- 換你選：按一樣，粉塵當場從上一樣流成那一樣 ---------- */
  const SPEED = 0.8; // 秒，和規格寫的一樣
  const pick = {
    a: 4, b: 4, t: 1, now: 'umbrella', want: 'umbrella',
    P: { wave: 0, open: 1, iris: 1, press: 0, flash: 0, tiles: 0, fold: 1, tint: 0, solid: { 2: 0, 3: 0, 4: 1, 5: 0, 6: 0 } },
  };
  const ITEM = { headphones: 2, camera: 3, umbrella: 4, phone: 5, glasses: 6, sunglasses: 6 };
  const START = { headphones: { wave: 0 }, camera: { iris: 1, press: 0 }, umbrella: { open: 0 }, phone: { tiles: 0 }, glasses: { fold: 0, tint: 0 }, sunglasses: { fold: 0, tint: 1 } };
  const REST = { headphones: { wave: 1 }, camera: {}, umbrella: { open: 1 }, phone: { tiles: 1 }, glasses: { fold: 1 }, sunglasses: { fold: 1 } };
  const picks = [...document.querySelectorAll('[data-pick]')];
  const mark = () => picks.forEach((b) => { const on = b.dataset.pick === pick.want; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  function nextPick() {
    const k = pick.want, id = ITEM[k], P = pick.P;
    if (k === pick.now || pick.t < 1) return;
    pick.now = k; dirty = true;
    gsap.killTweensOf(P, 'open,wave,iris,press,flash,tiles,fold,tint');
    P.flash = 0;
    if (id === pick.b) {                        // 眼鏡和墨鏡是同一副，只有鏡片變
      P.fold = 1;
      if (STILL) P.tint = k === 'sunglasses' ? 1 : 0; else gsap.to(P, { tint: k === 'sunglasses' ? 1 : 0, duration: 0.7, ease: 'none' });
      return;
    }
    pick.a = pick.b; pick.b = id;
    Object.assign(P, START[k]);
    if (STILL) { Object.assign(P, REST[k]); for (const i in P.solid) P.solid[i] = +i === id ? 1 : 0; return; }
    pick.t = 0;
  }
  function stepPick(dt) {
    const P = pick.P;
    if (pick.t < 1) {
      pick.t = Math.min(1, pick.t + dt / SPEED * (S.m === 8 ? 1 : 2.5));
      P.solid[pick.a] = Math.max(0, 1 - pick.t * 5); P.solid[pick.b] = smooth(0.8, 1, pick.t);
      if (pick.t === 1) {
        const k = pick.now;
        if (k === 'umbrella') gsap.to(P, { open: 1, duration: 0.55, ease: 'back.out(1.25)' });
        else if (k === 'camera') gsap.timeline().to(P, { iris: 0, press: 1, duration: 0.3, ease: 'power2.inOut' }, 0.15).to(P, { flash: 0.8, duration: 0.05 }).to(P, { flash: 0, iris: 1, press: 0, duration: 0.35, ease: 'power2.out' });
        else gsap.to(P, { ...REST[k], duration: k === 'phone' ? 0.9 : 0.6, ease: k === 'phone' ? 'none' : 'power2.inOut' });
        nextPick();
      }
    }
  }
  picks.forEach((b) => b.addEventListener('click', () => { pick.want = b.dataset.pick; mark(); nextPick(); }));
  mark();

  /* ---------- 效能：連續掉幀就先降解析度，再減粒子 ---------- */
  const quality = { dpr: 2, frames: 0, slow: 0, level: 0 };
  function watch(dt) {
    if (dt > 0.2) return;
    quality.frames++; if (dt > 1 / 42) quality.slow++;
    if (quality.frames < 90) return;
    if (quality.slow > 50 && quality.level < 3) {
      quality.level++;
      if (quality.level === 1) { quality.dpr = 1.25; resize(); }
      else pg.setDrawRange(0, Math.floor(built.n * (quality.level === 2 ? 0.65 : 0.4)));
      pu.uSize.value = [0.0145, 0.0145, 0.0175, 0.021][quality.level];
    }
    quality.frames = quality.slow = 0;
  }

  /* ---------- 互動 ---------- */
  if (!STILL) {
    addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch' && !ev.isPrimary) return;
      const x = ev.clientX / W * 2 - 1, y = 1 - ev.clientY / H * 2;
      const v = Math.hypot(x - mouse.tx, y - mouse.ty);
      if (!mouse.seen) { mouse.x = x; mouse.y = y; mouse.seen = true; } else mouse.f = Math.min(1, mouse.f + v * 3.2);
      mouse.tx = x; mouse.ty = y;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { mouse.seen = false; });
  }
  let glide = null;
  const stop = () => { if (glide) { glide.kill(); glide = null; } document.querySelectorAll('.key.on[data-go]').forEach((b) => b.classList.remove('on')); };
  ['wheel', 'touchstart', 'keydown'].forEach((n) => addEventListener(n, (ev) => { if (n !== 'keydown' || /Arrow|Page|Home|End| /.test(ev.key)) if (glide) stop(); }, { passive: true }));
  document.querySelectorAll('[data-go], [data-pick]').forEach((b) => {
    b.addEventListener('pointerdown', (ev) => {
      const r = b.getBoundingClientRect();
      b.style.setProperty('--x', `${ev.clientX - r.left}px`); b.style.setProperty('--y', `${ev.clientY - r.top}px`);
    });
    if (b.dataset.go) b.addEventListener('click', (ev) => {
      ev.preventDefault(); stop();
      const y = +b.dataset.go / END * (document.getElementById('track').offsetHeight - innerHeight);
      if (STILL) { scrollTo(0, y); return; }
      if (b.classList.contains('key')) b.classList.add('on');
      const o = { y: scrollY }, d = Math.abs(y - o.y) / innerHeight;
      glide = gsap.to(o, { y, duration: Math.min(5, 1.2 + d * 0.62), ease: 'sine.inOut', onUpdate: () => scrollTo(0, o.y), onComplete: stop });
    });
  });

  /* ---------- 啟動 ---------- */
  const font = getComputedStyle(document.body).fontFamily;
  const all = texts.map((t) => t.el.textContent).join('');
  await Promise.race([
    Promise.all([800, 900].map((w) => document.fonts.load(`${w} 100px ${font}`, all))),
    new Promise((r) => setTimeout(r, 3500)),
  ]).catch(() => {});
  resize();
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });
  document.fonts.addEventListener?.('loadingdone', () => { layoutText(); dirty = true; });
  ScrollTrigger.refresh();

  let clock = 0, prev = 0, held = false;
  const frame = (now) => {
    requestAnimationFrame(frame);              // 分頁切走時瀏覽器會停掉 rAF
    const dt = prev ? Math.min((now - prev) / 1000, 0.25) : 0; prev = now;
    if (held || document.hidden) return;
    if (STILL) { if (dirty) { draw(3.1, 0); dirty = false; } return; }
    clock += Math.min(dt, 0.05);
    draw(clock, Math.min(dt, 0.05)); watch(dt);
  };
  draw(STILL ? 3.1 : 0, 0);
  root.classList.add('ready');
  requestAnimationFrame(frame);
  canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); root.classList.remove('gl', 'ready'); });

  // 檢查用：mote.at(5.4) 直接看腳本第 5.4 段的畫面
  window.mote = { S, tl, quality, renderer, pick, at(t, time = 3) { held = true; tl.time(t); draw(time, 0); }, settle(sec = 3) { for (let i = 0; i < sec * 30; i++) draw(i / 30, 1 / 30); }, mouse(x, y, f) { mouse.x = mouse.tx = x; mouse.y = mouse.ty = y; mouse.f = f; mouse.seen = true; }, release() { held = false; }, draw };
}
