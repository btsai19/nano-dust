import * as THREE from 'three';
import { CONFIG } from './config.js';
import { buildShapes, GROUND, ORB } from './shapes.js';
import * as SH from './shaders.js';

/* 預購頁的畫面：選幾份就有幾團塵，停一下之後示範那個份量能變什麼 */
const HALF = 1 - Math.cbrt(0.5);                       // 體積一半，直徑是 0.79 倍
const LAYOUT = { half: [{ x: 0, s: HALF }], one: [{ x: 0, s: 0 }], two: [{ x: -1.2, s: 0 }, { x: 1.0, s: 0 }] };
const SHOWS = { half: [6], one: [4], two: [5, 2] };    // 眼鏡；雨傘；手機和耳機（材質編號）
const KIND = [0, 1, 2, 4, 3, 5, 6];                    // 材質編號 → shader 裡的種類
const SOLID = { 2: 0, 4: 1, 5: 2, 6: 3 };              // 材質編號 → 實體
const FINISH = { black: -1, grey: 0, white: 1 };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const back = (t) => 1 + 2.25 * (t - 1) ** 3 + 1.25 * (t - 1) ** 2;

export async function createStage(canvas, opt) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('沒有 WebGL2');
  const root = document.documentElement, STILL = opt.still;
  root.classList.add('gl');
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.autoClear = false;
  const scene = new THREE.Scene(), shadowScene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
  const small = Math.min(innerWidth, innerHeight) < 640;
  const built = buildShapes(small ? CONFIG.particles.mobile : Math.round(CONFIG.particles.desktop * 0.72)); // 最多同時畫兩團
  const raw = (o) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, ...o });
  const quad = new THREE.PlaneGeometry(2, 2);
  const put = (to, obj, order) => { obj.frustumCulled = false; obj.renderOrder = order; to.add(obj); return obj; };

  const U = {
    uTime: { value: 0 }, uOpen: { value: 0 }, uIris: { value: 1 }, uPress: { value: 0 }, uTiles: { value: 0 }, uFold: { value: 0 }, uTint: { value: 0 },
    uWave: { value: 0 }, uMouse: { value: new THREE.Vector2(99, 99) }, uMouseF: { value: 0 }, uFocus: { value: 8 }, uPx: { value: 1 }, uIntro: { value: 0 },
    uFinish: { value: FINISH[opt.finish] }, uGroundY: { value: GROUND }, uSpan: { value: 3.6 },
  };
  put(scene, new THREE.Mesh(quad, raw({ vertexShader: SH.quadVert, fragmentShader: SH.bgFrag, uniforms: { uWet: { value: 0 } }, depthTest: false, depthWrite: false })), -10);

  /* ---------- 塵：兩團，各自變形 ---------- */
  const ids = new Float32Array(built.n), rnd = new Float32Array(built.n * 4);
  let seed = 1234567;
  for (let i = 0; i < built.n; i++) { ids[i] = i; for (let k = 0; k < 4; k++) rnd[i * 4 + k] = (seed = (seed * 48271) % 2147483647) / 2147483647; }
  const idAttr = new THREE.BufferAttribute(ids, 1), rndAttr = new THREE.BufferAttribute(rnd, 4);
  const bodies = [0, 1].map((i) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', idAttr); geo.setAttribute('aId', idAttr); geo.setAttribute('aRnd', rndAttr);
    geo.boundingSphere = new THREE.Sphere();
    const u = {
      ...U, uPosA: { value: null }, uNrmA: { value: null }, uPosB: { value: null }, uNrmB: { value: null },
      uMA: { value: new THREE.Matrix4() }, uMB: { value: new THREE.Matrix4() }, uKA: { value: 0 }, uKB: { value: 0 }, uT: { value: 1 },
      uBack: { value: 0 }, uZoom: { value: 1 }, uPull: { value: new THREE.Vector3(0, 0, 1) }, uPullK: { value: 0 }, uSize: { value: 0.0165 }, uLoose: { value: 1 },
      uClear: { value: new THREE.Vector4(0, 0, 1, 1) }, uClearK: { value: 0 }, uShift: { value: new THREE.Vector3() }, uShrink: { value: 0 },
    };
    const dust = put(scene, new THREE.Points(geo, raw({ vertexShader: SH.particleVert(), fragmentShader: SH.particleFrag, uniforms: u })), 1);
    const shade = put(shadowScene, new THREE.Points(geo, raw({
      vertexShader: SH.shadowVert(), fragmentShader: SH.shadowFrag, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { ...u, uK: { value: 0.09 * 150000 / built.n } },
    })), 0);
    return { geo, u, dust, shade, a: 0, b: 0, t: 1, goal: 0, on: i === 0, x: 0, s: 0, to: { x: 0, s: 0 } };
  });

  const solids = [built.geo.headphones, built.geo.umbrella, built.geo.phone, built.geo.glasses].map((g, i) => {
    const m = put(scene, new THREE.Mesh(g, raw({
      vertexShader: SH.solidVert(), fragmentShader: SH.solidFrag(), side: THREE.DoubleSide, uniforms: { ...U, uKind: { value: [2, 3, 5, 6][i] }, uSolid: { value: 0 } },
    })), 0);
    m.matrixAutoUpdate = false; m.visible = false;
    return m;
  });

  /* ---------- 接觸陰影 ---------- */
  const rt = () => new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
  const sA = rt(), sB = rt(), sC = rt(), blurU = { uTex: { value: null }, uDir: { value: new THREE.Vector2() } }, blurScene = new THREE.Scene();
  put(blurScene, new THREE.Mesh(quad, raw({ vertexShader: SH.quadVert, fragmentShader: SH.blurFrag, uniforms: blurU, depthTest: false, depthWrite: false })), 0);
  put(scene, new THREE.Mesh(new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2), raw({
    vertexShader: SH.groundVert, fragmentShader: SH.groundFrag, transparent: true, depthWrite: false,
    uniforms: { uTex: { value: sC.texture }, uSpan: U.uSpan, uGroundY: U.uGroundY, uShadow: U.uIntro, uWet: { value: 0 }, uDry: { value: 1.2 } },
  })), -5);

  /* ---------- 後面的大字：半份、一份、兩份 ---------- */
  const words = Object.entries(CONFIG.order.portions).map(([key, p]) => {
    const c = document.createElement('canvas'); c.width = 1280; c.height = 560;
    const tex = new THREE.CanvasTexture(c); tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
    const u = { uTex: { value: tex }, uRect: { value: new THREE.Vector4() }, uDepth: { value: 8 }, uGone: { value: 1 }, uInk: { value: 0.74 }, uAspect: { value: 1280 / 560 }, uGrain: { value: new THREE.Vector2(420, 184) } };
    const mesh = put(scene, new THREE.Mesh(new THREE.PlaneGeometry(1, 1), raw({ vertexShader: SH.textVert, fragmentShader: SH.textFrag, uniforms: u, transparent: true, depthWrite: false })), 2);
    return { key, name: p.name, c, tex, u, mesh, gone: 1 };
  });
  const font = getComputedStyle(document.body).fontFamily;
  function paint() {
    for (const w of words) {
      const x = w.c.getContext('2d'); x.clearRect(0, 0, w.c.width, w.c.height);
      x.font = `900 500px ${font}`; x.textBaseline = 'alphabetic';
      const m = x.measureText('國'), y = w.c.height / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      x.textAlign = 'left'; x.fillText(w.name[0], 10, y); x.textAlign = 'right'; x.fillText(w.name[1], w.c.width - 10, y);
      w.tex.needsUpdate = true;
    }
  }

  /* ---------- 版面：電腦版塵在左邊，手機版在上方 ---------- */
  let W = 1, H = 1, dpr = CONFIG.maxPixelRatio, level = 0, sx = 0, sy = 0, dist = 9, unit = 1, wide = true;
  const TAN = Math.tan(cam.fov * Math.PI / 360);
  function resize() {
    W = innerWidth; H = canvas.clientHeight || innerHeight;
    const d = Math.min(devicePixelRatio || 1, dpr);
    renderer.setPixelRatio(d); renderer.setSize(W, H, false);
    wide = W > 760;
    const top = wide ? 0 : 62, w = wide ? document.querySelector('.form:not([hidden])').getBoundingClientRect().left : W, h = (wide ? innerHeight : innerHeight * 0.42) - top;
    sx = w / 2; sy = top + h / 2;
    dist = Math.max(4.75 / w, 3.5 / h) * H / (2 * TAN);
    cam.aspect = W / H; cam.setViewOffset(W, H, W / 2 - sx, H / 2 - sy, W, H);
    cam.position.set(0, -0.14 + dist * 0.07, dist); cam.lookAt(0, -0.14, 0); cam.updateMatrixWorld();
    U.uFocus.value = cam.position.distanceTo(new THREE.Vector3(0, -0.14, 0));
    unit = 2 * TAN * U.uFocus.value / H;
    U.uPx.value = H * d / (2 * TAN);
    dirty = true;
  }

  /* ---------- 動作 ---------- */
  let portion = opt.portion, finish = FINISH[opt.finish], resting = false, wait = 0, dirty = true;
  const P = { open: 0, tiles: 0, fold: 0, tint: 0 };
  const mouse = { x: 0, tx: 0, f: 0 };
  function aim() {
    const L = LAYOUT[portion];
    bodies.forEach((b, i) => {
      if (L[i] && !b.on) { b.on = true; b.x = bodies[0].x; b.s = bodies[0].s; b.a = b.b = 0; b.t = 1; }   // 從第一團分出來
      b.keep = !!L[i]; b.to = L[i] || L[0]; b.goal = 0;
    });
    wait = STILL ? 0 : 2.1;
    if (STILL) step(0);
    dirty = true;
  }
  const near = (a, b, dt, r) => (STILL ? b : a + (b - a) * (1 - Math.exp(-dt * r)));
  const toward = (a, b, d) => (STILL ? b : a < b ? Math.min(b, a + d) : Math.max(b, a - d));
  function step(dt) {
    U.uFinish.value = toward(U.uFinish.value, finish, dt / 0.45);
    wait -= dt;
    if (wait <= 0 && !resting) bodies.forEach((b, i) => { if (b.keep) b.goal = SHOWS[portion][i]; });
    for (const b of bodies) {
      b.x = near(b.x, b.to.x, dt, 5); b.s = near(b.s, b.to.s, dt, 5);
      if (STILL) { b.a = b.b = b.goal; b.t = 1; }
      else if (b.t < 1) b.t = Math.min(1, b.t + dt / 0.8);
      else if (b.goal !== b.b) {
        b.a = b.b; b.b = b.goal; b.t = 0;
        if (b.b === 4) P.open = 0; if (b.b === 5) P.tiles = 0; if (b.b === 6) P.fold = 0;
      }
      if (!b.keep && b.b === 0 && b.t === 1 && Math.abs(b.x - bodies[0].x) < 0.02) b.on = false;            // 併回去了
      if (b.t === 1) {
        if (b.b === 4) P.open = toward(P.open, 1, dt / 0.6);
        if (b.b === 5) P.tiles = toward(P.tiles, 1, dt / 0.9);
        if (b.b === 6) P.fold = toward(P.fold, 1, dt / 0.6);
      }
    }
    for (const w of words) w.gone = toward(w.gone, w.key === portion ? 0 : 1, dt / 0.7);
    U.uIntro.value = STILL ? 1 : 1 - (1 - Math.min(1, clock / 2.1)) ** 3;
    mouse.x += (mouse.tx - mouse.x) * (1 - Math.exp(-dt * 8)); mouse.f *= Math.exp(-dt * 1.7);
  }

  const e = new THREE.Euler(), M = new THREE.Matrix4(), T = new THREE.Matrix4(), v3 = new THREE.Vector3(), I = new THREE.Matrix4();
  function pose(id, m, time) {
    const sway = STILL ? 0 : Math.sin(time * 0.7) * 0.1 + mouse.x * 0.25;
    if (id === 2) { m.makeRotationFromEuler(e.set(0.03, -0.42 + sway, 0)).scale(v3.setScalar(0.8)); m.elements[13] = -0.2; }
    else if (id === 4) { m.makeRotationFromEuler(e.set(0.1, 1.1 + sway, -0.17, 'ZXY')); m.elements[12] = -0.1; e.order = 'XYZ'; }
    else if (id === 5) { m.makeRotationFromEuler(e.set(-0.06, -0.4 + sway, 0.06)).scale(v3.setScalar(0.94)); m.elements[13] = -0.12; }
    else if (id === 6) { m.makeRotationFromEuler(e.set(0.06, 0.48 + sway, 0)).scale(v3.setScalar(1.35)); m.elements[13] = -0.2; }
    else m.copy(I);
    return m;
  }

  function draw(time) {
    U.uTime.value = time; U.uMouseF.value = mouse.f * 0.6;
    U.uOpen.value = STILL ? P.open : back(P.open); U.uTiles.value = P.tiles; U.uFold.value = smooth(0, 1, P.fold);
    for (const s of solids) s.visible = false;
    for (const b of bodies) {
      b.dust.visible = b.shade.visible = b.on;
      if (!b.on) continue;
      const A = built.tex[b.a], B = built.tex[b.b], u = b.u;
      u.uPosA.value = A.pos; u.uNrmA.value = A.nrm; u.uPosB.value = B.pos; u.uNrmB.value = B.nrm;
      u.uKA.value = KIND[b.a]; u.uKB.value = KIND[b.b]; u.uT.value = b.t;
      pose(b.a, u.uMA.value, time); pose(b.b, u.uMB.value, time);
      u.uShift.value.set(b.x, 0, 0); u.uShrink.value = b.s;
      b.geo.setDrawRange(0, Math.floor(built.n * (1 - 0.5 * b.s / HALF) * [1, 1, 0.65, 0.4][level]));
      for (const [id, k] of b.a === b.b ? [[b.b, 1]] : [[b.a, 1 - b.t * 5], [b.b, smooth(0.8, 1, b.t)]]) {
        const s = solids[SOLID[id]];
        if (!s || k <= 0.001) continue;
        M.makeScale(1 - b.s, 1 - b.s, 1 - b.s).setPosition(b.x, ORB.y * b.s, 0);   // 和粒子一樣，以塵團中心縮小
        s.matrix.multiplyMatrices(M, pose(id, T, time)); s.matrixWorldNeedsUpdate = true;
        s.visible = true; s.material.uniforms.uSolid.value = k;
      }
    }
    const f = U.uFocus.value;
    for (const w of words) {
      w.mesh.visible = w.gone < 0.999; w.u.uGone.value = w.gone;
      const d = f + 1.6, k = d / f, width = 4.3 * k;
      w.u.uDepth.value = d; w.u.uRect.value.set(0, (wide ? 0.98 : 0.86) * k, width, width * 560 / 1280);
    }
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(sA); renderer.clear(); renderer.render(shadowScene, cam);
    blurU.uTex.value = sA.texture; blurU.uDir.value.set(1 / 256, 0); renderer.setRenderTarget(sB); renderer.render(blurScene, cam);
    blurU.uTex.value = sB.texture; blurU.uDir.value.set(0, 1 / 256); renderer.setRenderTarget(sC); renderer.render(blurScene, cam);
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(scene, cam);
  }

  if (!STILL) addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch') return;
    const x = (ev.clientX - sx) * unit, y = -(ev.clientY - sy) * unit;
    mouse.f = Math.min(1, mouse.f + Math.hypot(x - U.uMouse.value.x, y - U.uMouse.value.y) * 0.5);
    U.uMouse.value.set(x, y); mouse.tx = ev.clientX / W * 2 - 1;
  }, { passive: true });
  canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); root.classList.remove('gl', 'ready'); });

  await Promise.race([document.fonts.load(`900 100px ${font}`, '半一兩份國'), new Promise((r) => setTimeout(r, 3500))]).catch(() => {});
  paint(); document.fonts.addEventListener?.('loadingdone', () => { paint(); dirty = true; });
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });

  let clock = 0, prev = 0, frames = 0, slow = 0, held = false;
  resize(); aim(); wait = 3; words.forEach((w) => { w.gone = w.key === portion ? 0 : 1; });
  function tick(dt) { clock += dt; step(dt); draw(STILL ? 3.1 : clock); }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = prev ? (now - prev) / 1000 : 0; prev = now;
    if (held || document.hidden) return;
    if (STILL) { if (dirty) { tick(0); dirty = false; } return; }
    tick(Math.min(dt, 0.05));
    if (dt > 0.2) return;
    frames++; if (dt > 1 / 42) slow++;                // 連續掉幀：先降解析度，再減粒子
    if (frames < 90) return;
    if (slow > 50 && level < 3) { level++; if (level === 1) { dpr = 1.25; resize(); } }
    frames = slow = 0;
  }
  tick(0); root.classList.add('ready'); requestAnimationFrame(frame);

  const api = {
    portion(k) { if (k !== portion) { portion = k; aim(); } },
    finish(k) { finish = FINISH[k]; dirty = true; },
    rest(on) { resting = on; aim(); if (!on && !STILL) wait = 0.6; resize(); },
  };
  // 檢查用：stage.run(2) 手動推進 2 秒
  window.stage = { ...api, bodies, renderer, run(sec) { held = true; for (let i = 0; i < sec * 30; i++) tick(1 / 30); }, release() { held = false; } };
  return api;
}
