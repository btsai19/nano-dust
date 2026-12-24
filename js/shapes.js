import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const GROUND = -1.25;
export const TEX_W = 512;

// 雨傘的骨架尺寸，JS 建模和 shader 變形共用
export const UMB = { apex: 1.08, R: 1.55, half: 50 * Math.PI / 180, runner: -0.62 };
UMB.arc = UMB.R * UMB.half;
UMB.midR = UMB.R * Math.sin(UMB.half / 2);
UMB.midY = -UMB.R * (1 - Math.cos(UMB.half / 2));

// 懸浮塵團、相機鏡頭的位置，JS 和 shader 共用
export const ORB = { y: -0.17, r: 0.84 };
export const LENS = { x: 0.1, y: -0.62, z: 0.66, r: 0.31 };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 建模工具 ---------- */

function gridGeometry(nu, nv, fn, normals) {
  const pos = [], nrm = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const r = fn(i / nu, j / nv);
    pos.push(r[0], r[1], r[2]);
    if (normals) nrm.push(r[3], r[4], r[5]);
  }
  const w = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  else g.computeVertexNormals();
  return g;
}

// 旋轉體。輪廓由上方中心往外、往下列點，法線朝外。轉角大於 35 度保留銳邊。
export function revolve(profile, seg = 96) {
  const segN = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const dr = profile[i + 1][0] - profile[i][0], dh = profile[i + 1][1] - profile[i][1];
    const l = Math.hypot(dr, dh) || 1;
    segN.push([-dh / l, dr / l]);
  }
  const near = (a, b) => a && b && a[0] * b[0] + a[1] * b[1] > 0.82;
  const avg = (a, b) => { const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y); return [x / l, y / l]; };
  const parts = [];
  for (let i = 0; i < segN.length; i++) {
    const n0 = near(segN[i], segN[i - 1]) ? avg(segN[i], segN[i - 1]) : segN[i];
    const n1 = near(segN[i], segN[i + 1]) ? avg(segN[i], segN[i + 1]) : segN[i];
    parts.push(gridGeometry(seg, 1, (u, v) => {
      const a = u * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const r = profile[i][0] + (profile[i + 1][0] - profile[i][0]) * v;
      const h = profile[i][1] + (profile[i + 1][1] - profile[i][1]) * v;
      const nr = n0[0] + (n1[0] - n0[0]) * v, nh = n0[1] + (n1[1] - n0[1]) * v;
      return [r * c, h, r * s, nr * c, nh, nr * s];
    }, true));
  }
  return mergeGeometries(parts);
}

const arcPts = (cx, cy, rx, ry, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + (a1 - a0) * i / n;
  return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
});

// 沿 xy 平面曲線掃出扁平帶狀體，截面是圓角矩形
function sweep(curve, halfT, halfD, t0 = 0, t1 = 1, nu = 40, nv = 120, pow = 0.5, taper = true) {
  const sp = (x) => Math.sign(x) * Math.pow(Math.abs(x), pow);
  const g = gridGeometry(nu, nv, (u, v) => {
    const t = t0 + (t1 - t0) * v, e = 1e-3;
    const p = curve(t), q = curve(t + e), o = curve(t - e);
    const tx = q[0] - o[0], ty = q[1] - o[1], l = Math.hypot(tx, ty);
    const nx = -ty / l, ny = tx / l;
    const a = u * Math.PI * 2;
    const cap = !taper ? 1 : Math.min(1, Math.sqrt(Math.min(v, 1 - v) * 40 + 0.05));
    const k = sp(Math.cos(a)) * halfT(t) * cap, d = sp(Math.sin(a)) * halfD(t) * cap;
    return [p[0] + nx * k, p[1] + ny * k, d];
  });
  return g;
}

function tube(points, r, seg = 40, rs = 12) {
  const c = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(c, seg, r, rs, false);
}

class Builder {
  constructor() { this.list = []; }
  // tone：明暗；part：shader 變形用的部位；w：取點密度
  add(geo, tone, part = 0, w = 1, m) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3), wt = new Float32Array(n);
    for (let i = 0; i < n; i++) { col[i * 3] = tone; col[i * 3 + 1] = part; col[i * 3 + 2] = 0.25 / w; wt[i] = w; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('w', new THREE.BufferAttribute(wt, 1));
    this.list.push(g);
    return this;
  }
  build() { return mergeGeometries(this.list); }
}

const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

/* ---------- 耳機 ---------- */

export const CUP = { x: 0.93, y: -0.56 };

export function headphones() {
  const b = new Builder();
  const W = 0.93, top = 1.12, base = -0.1;
  const arch = (t) => {
    const a = Math.PI * (1 - t), c = Math.cos(a), s = Math.max(Math.sin(a), 0);
    return [W * Math.sign(c) * Math.pow(Math.abs(c), 0.82), base + (top - base) * Math.pow(s, 0.9)];
  };
  const inner = (t) => { const p = arch(t); return [p[0] * 0.925, base + (p[1] - base) * 0.925 - 0.005]; };
  // 頭帶：外層金屬、內層軟墊
  b.add(sweep(arch, () => 0.026, (t) => 0.10 + 0.075 * Math.sin(Math.PI * t), 0.0, 1.0, 48, 160, 0.5, false), 0.44, 0, 1.6);
  b.add(sweep(inner, () => 0.05, (t) => 0.10 + 0.075 * Math.sin(Math.PI * t), 0.17, 0.83, 48, 120, 0.7), 0.13, 0, 1.0);

  for (const s of [-1, 1]) {
    // 伸縮桿與 U 形支架
    b.add(new THREE.BoxGeometry(0.03, 0.34, 0.075, 2, 12, 4), 0.62, 0, 3, M(s * 0.945, -0.02, 0));
    b.add(new THREE.CylinderGeometry(0.045, 0.045, 0.1, 32, 2), 0.5, 0, 3, M(s * 0.945, 0.0, 0, 0, 0, 0));
    const yoke = Array.from({ length: 15 }, (_, i) => {
      const a = Math.PI * (i / 14);
      return [s * 0.985, CUP.y + 0.565 * Math.sin(a), 0.535 * Math.cos(a)];
    });
    b.add(tube(yoke, 0.026, 90, 12), 0.62, 0, 3.4);
    for (const z of [-1, 1]) b.add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 28, 1), 0.7, 0, 4, M(s * 0.985, CUP.y, z * 0.52, Math.PI / 2, 0, 0));

    // 耳罩：旋轉體，軸向朝外
    const mt = M(s * CUP.x, CUP.y, 0, 0, 0, s * -Math.PI / 2, 1.1, 1, 1).premultiply(new THREE.Matrix4());
    const shell = [
      [0, 0.205], [0.30, 0.205], [0.312, 0.19], [0.326, 0.19], [0.338, 0.205],
      ...arcPts(0.40, 0.125, 0.08, 0.08, Math.PI / 2, 0, 8),
      [0.48, 0.03], [0.468, 0.02], [0.468, 0.0], [0.48, -0.01], [0.48, -0.05], [0.44, -0.075],
    ];
    b.add(revolve(shell.slice(0, 2), 128), 0.36, 0, 0.9, mt);
    b.add(revolve(shell.slice(1, 5), 128), 0.72, 0, 5, mt);
    b.add(revolve(shell.slice(4, 14), 128), 0.36, 0, 1.3, mt);
    b.add(revolve(shell.slice(13), 128), 0.6, 0, 2.4, mt);
    // 外殼中心的小圓片
    b.add(revolve([[0, 0.222], [0.07, 0.222], [0.08, 0.214], [0.08, 0.2]], 64), 0.7, 0, 3, mt);
    // 皮革耳墊
    b.add(revolve(arcPts(0.345, -0.175, 0.13, 0.115, Math.PI * 0.5, -Math.PI * 1.1, 26), 128), 0.12, 0, 1.15, mt);
    b.add(revolve([[0, -0.135], [0.25, -0.135]].map((p) => p), 64), 0.3, 0, 0.6, mt);
  }
  const g = b.build();
  g.computeBoundingBox();
  // 立在地面上
  const dy = GROUND - g.boundingBox.min.y;
  g.translate(0, dy, 0);
  CUP.wy = CUP.y + dy;
  return g;
}

/* ---------- 雨傘（以張開的樣子建模，收合由 shader 變形） ---------- */

export function umbrella() {
  const b = new Builder();
  const { apex, R, half, runner } = UMB;
  const step = Math.PI / 4;
  const on = (s, th, lift = 0) => {
    const f = s * half, r = (R + lift) * Math.sin(f);
    return [r * Math.cos(th), apex - R + (R + lift) * Math.cos(f), r * Math.sin(th)];
  };
  for (let k = 0; k < 8; k++) {
    const t0 = k * step;
    // 傘布：兩根傘骨之間拉平，邊緣內凹
    b.add(gridGeometry(28, 36, (u, v) => {
      const l = (u - 0.5) * step, mid = Math.cos(Math.PI * (u - 0.5));
      const s = Math.max(v, 0.002) * (1 - 0.055 * mid * v);
      const p = on(s, t0 + l + step / 2);
      const flat = 1 - (1 - Math.cos(step / 2) / Math.cos(l)) * 0.8 * v;
      return [p[0] * flat, p[1] - 0.012 * mid * v, p[2] * flat];
    }), 0.24, 1, 1);
    // 傘布縫線、邊緣包邊、傘骨
    const line = (lift, a = 0, z = 1) => Array.from({ length: 14 }, (_, i) => on(a + (z - a) * i / 13, t0, lift));
    b.add(tube(line(0.004), 0.008, 50, 8), 0.62, 1, 5);
    b.add(tube(line(-0.02), 0.0095, 50, 8), 0.75, 1, 4);
    const hem = Array.from({ length: 13 }, (_, i) => {
      const u = i / 12, l = (u - 0.5) * step, mid = Math.cos(Math.PI * (u - 0.5));
      const p = on(1 - 0.055 * mid, t0 + l + step / 2);
      const flat = 1 - (1 - Math.cos(step / 2) / Math.cos(l)) * 0.8;
      return [p[0] * flat, p[1] - 0.012 * mid, p[2] * flat];
    });
    b.add(tube(hem, 0.007, 36, 8), 0.5, 1, 5);
    b.add(new THREE.SphereGeometry(0.02, 14, 10), 0.8, 1, 5, M(...on(1.012, t0)));
    // 支撐桿
    const c = Math.cos(t0), s = Math.sin(t0);
    b.add(tube([[0.02 * c, apex + runner, 0.02 * s],
      [0.5 * UMB.midR * c, apex + (runner + UMB.midY) / 2, 0.5 * UMB.midR * s],
      [UMB.midR * c, apex + UMB.midY - 0.02, UMB.midR * s]], 0.0085, 30, 8), 0.7, 2, 4);
  }
  // 滑套、傘桿、傘尖
  b.add(new THREE.CylinderGeometry(0.042, 0.042, 0.14, 32, 4), 0.55, 3, 3, M(0, apex + runner - 0.03, 0));
  b.add(new THREE.CylinderGeometry(0.02, 0.02, 1.95, 24, 40), 0.6, 0, 2.6, M(0, apex - 0.975, 0));
  b.add(revolve([[0.001, 0.2], [0.012, 0.19], [0.016, 0.05], [0.05, 0.03], [0.055, -0.005]], 40), 0.7, 0, 4, M(0, apex, 0));
  // J 形把手
  const hy = apex - 1.95, hr = 0.125;
  const hook = [[0, hy + 0.3, 0], [0, hy + 0.15, 0], [0, hy, 0],
    ...Array.from({ length: 10 }, (_, i) => { const a = Math.PI * (i + 1) / 10; return [hr - hr * Math.cos(a), hy - hr * Math.sin(a), 0]; }),
    [2 * hr, hy + 0.05, 0]];
  b.add(tube(hook, 0.042, 90, 20), 0.2, 0, 2.6);
  b.add(new THREE.SphereGeometry(0.042, 20, 14), 0.2, 0, 2.6, M(2 * hr, hy + 0.05, 0));
  b.add(new THREE.CylinderGeometry(0.047, 0.047, 0.03, 28, 1), 0.75, 0, 4, M(0, hy + 0.3, 0));
  return b.build();
}

/* ---------- 相機 ---------- */

export function camera() {
  const b = new Builder(), y0 = GROUND, { x: lx, y: ly, z: lz, r: lr } = LENS;
  const box = (w, h, d, r, x, y, z, tone, part = 0, dens = 1) => b.add(new RoundedBoxGeometry(w, h, d, 5, r), tone, part, dens, M(x, y, z));
  // 機身：下蓋、蒙皮、上蓋
  box(2.06, 0.1, 0.46, 0.045, 0, y0 + 0.05, 0, 0.6, 0, 1.6);
  box(2.1, 0.82, 0.48, 0.1, 0, y0 + 0.49, 0, 0.15, 0, 0.8);
  box(2.06, 0.2, 0.46, 0.07, 0, y0 + 0.97, 0, 0.62, 0, 1.6);
  // 握把
  box(0.36, 0.95, 0.4, 0.13, -0.83, y0 + 0.5, 0.22, 0.13, 0, 1.1);
  // 觀景窗、熱靴
  box(0.54, 0.26, 0.42, 0.075, lx, y0 + 1.13, -0.01, 0.55, 0, 2);
  box(0.24, 0.035, 0.24, 0.012, lx, y0 + 1.275, -0.02, 0.8, 0, 4);
  // 快門鈕、轉盤
  b.add(revolve([[0, 0.05], [0.075, 0.05], [0.088, 0.038], [0.088, -0.03]], 40), 0.82, 5, 7, M(-0.83, y0 + 1.1, 0.2));
  b.add(revolve([[0.1, 0.028], [0.125, 0.028], [0.13, 0.02], [0.13, -0.04]], 48), 0.5, 0, 5, M(-0.83, y0 + 1.09, 0.2));
  for (const [x, r, h] of [[0.62, 0.15, 0.13], [0.9, 0.095, 0.09]]) {
    b.add(revolve([[0, h], [r - 0.02, h], [r, h - 0.015], [r, 0]], 64), 0.55, 0, 3, M(x, y0 + 1.06, -0.02));
    const teeth = Math.round(r * 190);
    for (let i = 0; i < teeth; i++) {
      const a = i / teeth * Math.PI * 2;
      b.add(new THREE.BoxGeometry(0.012, h * 0.7, 0.012), 0.8, 0, 4, M(x + Math.cos(a) * r, y0 + 1.06 + h * 0.45, -0.02 + Math.sin(a) * r, 0, -a, 0));
    }
  }
  // 小燈窗
  b.add(revolve([[0, 0.012], [0.05, 0.012], [0.06, 0]], 32), 0.85, 0, 6, M(0.78, y0 + 0.74, 0.24, Math.PI / 2, 0, 0));
  // 鏡頭：接環、鏡筒、對焦環、前緣、往內收的內壁
  const L = M(lx, ly, 0, Math.PI / 2, 0, 0), F = lz + 0.2;
  b.add(revolve([[0.42, 0.29], [0.52, 0.29], [0.535, 0.275], [0.535, 0.22]], 128), 0.8, 0, 3.5, L);
  b.add(revolve([[0.475, 0.44], [0.475, 0.29]], 128), 0.2, 0, 1.4, L);
  b.add(revolve([[0.45, F - 0.13], [0.475, F - 0.14], [0.475, 0.7], [0.5, 0.69], [0.5, 0.45], [0.475, 0.44]], 128), 0.17, 0, 1.4, L);
  for (let i = 0; i < 60; i++) {
    const a = i / 60 * Math.PI * 2;
    b.add(new THREE.BoxGeometry(0.024, 0.02, 0.2), 0.42, 0, 2.4, M(lx + Math.cos(a) * 0.503, ly + Math.sin(a) * 0.503, 0.57, 0, 0, a + Math.PI / 2));
  }
  b.add(revolve([[0.385, F - 0.02], [0.4, F], [0.44, F], [0.452, F - 0.015], [0.452, F - 0.13]], 128), 0.72, 0, 4, L);
  b.add(revolve([[lr, lz + 0.01], [0.33, lz + 0.06], [0.385, F - 0.02]].reverse().map((q) => q), 128), 0.1, 0, 1.2, L);
  // 光圈葉片（part 4）與最深處的鏡片
  b.add(gridGeometry(126, 14, (u, v) => {
    const a = u * Math.PI * 2, r = Math.max(v, 0.002) * lr;
    return [lx + r * Math.cos(a), ly + r * Math.sin(a), lz, 0, 0, 1];
  }, true), 0.6, 4, 7);
  b.add(revolve([[0, 0.5], [0.12, 0.48], [0.22, 0.42], [lr, 0.32]], 64), 0.05, 0, 0.7, L);
  return b.build();
}

/* ---------- 手機 ---------- */

// 圓角長方形的外框，u 繞一圈
function roundRect(u, w, h, r) {
  const sx = w - 2 * r, sy = h - 2 * r, q = Math.PI * r / 2, L = 2 * (sx + sy) + 4 * q;
  let d = ((u % 1) + 1) % 1 * L;
  const seg = [[sy, 0], [q, 1], [sx, 0], [q, 1], [sy, 0], [q, 1], [sx, 0], [q, 1]];
  const at = [
    (t) => [w / 2, -sy / 2 + t], (t) => [sx / 2 + r * Math.cos(t / r), sy / 2 + r * Math.sin(t / r)],
    (t) => [sx / 2 - t, h / 2], (t) => [-sx / 2 - r * Math.sin(t / r), sy / 2 + r * Math.cos(t / r)],
    (t) => [-w / 2, sy / 2 - t], (t) => [-sx / 2 - r * Math.cos(t / r), -sy / 2 - r * Math.sin(t / r)],
    (t) => [-sx / 2 + t, -h / 2], (t) => [sx / 2 + r * Math.sin(t / r), -sy / 2 - r * Math.cos(t / r)]];
  for (let i = 0; i < 8; i++) { if (d <= seg[i][0] || i === 7) return at[i](Math.min(d, seg[i][0])); d -= seg[i][0]; }
}
const plate = (w, h, r, z, dir = 1) => gridGeometry(160, 6, (u, v) => {
  const p = roundRect(u, w, h, r), k = Math.max(v, 0.002); return [p[0] * k, p[1] * k, z, 0, 0, dir];
}, true);
const rim = (w, h, r, prof) => gridGeometry(200, prof.length - 1, (u, v) => {
  const [d, z] = prof[Math.round(v * (prof.length - 1))], p = roundRect(u, w - 2 * d, h - 2 * d, Math.max(r - d, 0.01)); return [p[0], p[1], z];
});

export function phone() {
  const b = new Builder(), W = 1.0, H = 2.06, R = 0.17, D = 0.055;
  // 金屬邊框、正面玻璃、背板
  b.add(rim(W, H, R, [[0.03, D], [0.012, D - 0.004], [0.002, D - 0.016], [0, D - 0.03], [0, -D + 0.03], [0.002, -D + 0.016], [0.012, -D + 0.004], [0.03, -D]]), 0.66, 0, 2.4);
  b.add(plate(W - 0.06, H - 0.06, R - 0.03, D), 0.01, 0, 1.2); // 比 .02 暗：螢幕反光要淡，不然畫面會被洗白
  b.add(plate(W - 0.06, H - 0.06, R - 0.03, -D, -1), 0.34, 0, 0.9);
  for (const [y, l] of [[0.42, 0.2], [0.14, 0.2]]) b.add(new RoundedBoxGeometry(0.02, l, 0.045, 3, 0.008), 0.6, 0, 4, M(-W / 2 - 0.006, y, 0));
  b.add(new RoundedBoxGeometry(0.02, 0.3, 0.045, 3, 0.008), 0.6, 0, 4, M(W / 2 + 0.006, 0.26, 0));
  // 背面：兩顆鏡頭和補光燈
  b.add(rim(0.36, 0.7, 0.18, [[0.02, -D - 0.035], [0.004, -D - 0.028], [0, -D - 0.015], [0, -D]]), 0.5, 0, 3, M(0.26, 0.6, 0));
  b.add(plate(0.32, 0.66, 0.16, -D - 0.035, -1), 0.24, 0, 1.6, M(0.26, 0.6, 0));
  for (const y of [0.75, 0.45]) {
    b.add(revolve([[0.09, 0.03], [0.12, 0.03], [0.13, 0.02], [0.13, -0.01]], 56), 0.8, 0, 5, M(0.26, y, -D - 0.035, -Math.PI / 2, 0, 0));
    b.add(revolve([[0, 0.022], [0.09, 0.026]], 48), 0.03, 0, 3, M(0.26, y, -D - 0.035, -Math.PI / 2, 0, 0));
  }
  b.add(revolve([[0, 0.008], [0.035, 0.008], [0.04, 0]], 28), 0.85, 0, 5, M(-0.02, 0.78, -D, -Math.PI / 2, 0, 0));
  // 前鏡頭
  b.add(revolve([[0.018, 0.004], [0.028, 0.004], [0.03, 0]], 28), 0.35, 0, 5, M(0, 0.93, D, Math.PI / 2, 0, 0));
  // 畫面：每一格都是一小塊，會浮出來（part 20 起）
  let id = 20;
  const z = D + 0.012, tile = (x, y, w, h, tone, r = 0.045) => {
    b.add(plate(w, h, r, z), tone, id, 2.6, M(x, y, 0));
    b.add(rim(w, h, r, [[0, z], [0, z - 0.022]]), tone * 0.7, id, 2.6, M(x, y, 0));
  };
  const mark = (x, y, w, h, tone, r) => b.add(plate(w, h, r, z + 0.004), tone, id, 6, M(x, y, 0));
  // 上方大卡片：一條折線加一個圓
  tile(0, 0.66, 0.8, 0.36, 0.78, 0.07);
  mark(-0.25, 0.66, 0.17, 0.17, 0.2, 0.084); mark(0.12, 0.72, 0.4, 0.05, 0.25, 0.024); mark(0.05, 0.62, 0.26, 0.04, 0.45, 0.019); id++;
  const cols = [-0.315, -0.105, 0.105, 0.315], rows = [0.34, 0.12, -0.1, -0.32, -0.54];
  rows.forEach((y, j) => cols.forEach((x, i) => {
    const k = (i * 3 + j * 5) % 7, light = k % 3 !== 1;
    tile(x, y, 0.165, 0.165, light ? 0.62 + 0.05 * (k % 4) : 0.3);
    const c = light ? 0.18 : 0.85;
    if (k % 4 === 0) mark(x, y, 0.08, 0.08, c, 0.039);
    else if (k % 4 === 1) { mark(x, y + 0.022, 0.09, 0.022, c, 0.01); mark(x, y - 0.022, 0.09, 0.022, c, 0.01); }
    else if (k % 4 === 2) mark(x, y, 0.09, 0.06, c, 0.014);
    else { mark(x - 0.028, y, 0.022, 0.05, c, 0.01); mark(x, y, 0.022, 0.09, c, 0.01); mark(x + 0.028, y, 0.022, 0.065, c, 0.01); }
    id++;
  }));
  tile(0, -0.82, 0.8, 0.2, 0.5, 0.08);
  for (const x of cols) mark(x * 0.9, -0.82, 0.12, 0.12, 0.88, 0.035);
  return b.build();
}

/* ---------- 眼鏡 ---------- */

export const GLASS = { cx: 0.57, a: 0.44, b: 0.35, hx: 1.05, hz: -0.17 };

export function glasses() {
  const b = new Builder(), { cx, a: A, b: B, hx, hz } = GLASS;
  const wrap = (x) => -0.14 * x * x;                               // 鏡面微微往兩側包
  const edge = (t, s, o = 0) => {
    const c = Math.cos(t), q = Math.sin(t), y = B * Math.sign(q) * Math.pow(Math.abs(q), 0.72);
    const x = A * Math.sign(c) * Math.pow(Math.abs(c), 0.72) * (1 + 0.1 * y / B), l = Math.hypot(x, y);
    return [s * cx + s * x * (1 + o / l), y * (1 + o / l)];
  };
  for (const s of [-1, 1]) {
    // 鏡框：上緣較厚
    b.add(gridGeometry(140, 20, (u, v) => {
      const t = u * Math.PI * 2, f = v * Math.PI * 2, c = Math.cos(f), q = Math.sin(f), top = 1 + 0.55 * Math.max(0, Math.sin(t));
      const sq = (n) => Math.sign(n) * Math.pow(Math.abs(n), 0.6), h = 0.026 * top;
      const p = edge(t, s, h - 0.008 + h * sq(c)); return [p[0], p[1], wrap(p[0]) + 0.045 * sq(q)];
    }), 0.13, 0, 2.2);
    // 鏡片（part 30）：平常透明，太陽出來才變深
    b.add(gridGeometry(96, 14, (u, v) => {
      const p = edge(u * Math.PI * 2, s), k = Math.max(v, 0.002), x = s * cx + (p[0] - s * cx) * k, y = p[1] * k;
      const n = new THREE.Vector3(0.28 * x + 0.24 * (x - s * cx) / A, 0.26 * y / B, 1).normalize();
      return [x, y, wrap(x) + 0.05 * (1 - k * k) + 0.005, n.x, n.y, n.z];
    }, true), 0.03, 30, 1.3);
    // 鼻墊
    b.add(tube([[s * 0.13, -0.05, -0.02], [s * 0.1, -0.09, -0.1], [s * 0.1, -0.12, -0.13]], 0.011, 16, 8), 0.8, 0, 6);
    b.add(new THREE.SphereGeometry(1, 24, 16), 0.72, 0, 5, M(s * 0.1, -0.14, -0.14, 0.2, s * 0.5, s * 0.25, 0.022, 0.07, 0.04));
    // 鏡腳（part 31、32）：從鉸鏈往後，尾端往下彎
    const part = s > 0 ? 31 : 32;
    b.add(new RoundedBoxGeometry(0.12, 0.13, 0.09, 4, 0.025), 0.13, 0, 3, M(s * (hx - 0.03), 0.2, hz + 0.02));
    b.add(revolve([[0, 0.006], [0.022, 0.006], [0.026, 0]], 24), 0.9, 0, 9, M(s * (hx - 0.03), 0.2, hz + 0.066, Math.PI / 2, 0, 0));
    b.add(new THREE.CylinderGeometry(0.022, 0.022, 0.13, 20, 1), 0.8, part, 5, M(s * hx, 0.2, hz - 0.03));
    const path = new THREE.CatmullRomCurve3([[hx, 0.2, hz - 0.04], [hx + 0.02, 0.2, -0.8], [hx, 0.19, -1.35], [hx - 0.03, 0.08, -1.66], [hx - 0.06, -0.16, -1.86]].map((p) => new THREE.Vector3(s * p[0], p[1], p[2])));
    b.add(gridGeometry(16, 90, (u, v) => {
      const p = path.getPoint(v), t = path.getTangent(v), f = u * Math.PI * 2, end = Math.sqrt(Math.max(0, 1 - Math.pow(v * 2 - 1, 24)));
      const up = new THREE.Vector3(0, -t.z, t.y).normalize(), h = (0.058 - 0.02 * Math.sin(Math.PI * Math.min(1, v * 1.2))) * end, w = 0.024 * end;
      return [p.x + Math.cos(f) * w, p.y + up.y * Math.sin(f) * h, p.z + up.z * Math.sin(f) * h];
    }), 0.13, part, 2.2);
  }
  // 鼻樑
  b.add(tube([[-0.16, 0.13, 0.0], [0, 0.18, 0.02], [0.16, 0.13, 0.0]], 0.036, 30, 14), 0.13, 0, 2.6);
  return b.build();
}

/* ---------- 一顆塵：球體切出六個平面，每面一支可伸出的接點 ---------- */

export const CELL = { flat: 0.4, reach: 0.24, pitch: 1.28 };

export function grain() {
  const out = [], up = new THREE.Vector3(0, 1, 0), D = new THREE.Vector3();
  const push = (geo, tone, part, dir, m) => {
    const b = new Builder().add(geo, tone, part, 1, m).build(), n = b.attributes.position.count, d = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) d.set(dir, i * 3);
    b.setAttribute('dir', new THREE.BufferAttribute(d, 3)); b.deleteAttribute('w');
    out.push(b);
  };
  const body = new THREE.SphereGeometry(0.5, 72, 48), P = body.attributes.position, f = CELL.flat;
  body.setAttribute('normal', P.clone()); // 存切平之前的位置，平面的圓邊由 shader 逐像素判斷才會銳利
  for (let i = 0; i < P.count; i++) P.setXYZ(i, ...[P.getX(i), P.getY(i), P.getZ(i)].map((c) => Math.max(-f, Math.min(f, c))));
  push(body, 0.26, 1, [0, 0, 0]);
  for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    const m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, D.set(...d)));
    push(revolve([[0.175, f + 0.002], [0.185, f + 0.018], [0.235, f + 0.018], [0.25, f + 0.001]], 48), 0.78, 0, [0, 0, 0], m);
    push(revolve([[0, f + 0.003], [0.176, f + 0.003]], 48), 0.03, 0, [0, 0, 0], m);
    for (let i = 0; i < 6; i++) { // 平面四周的小螺絲
      const a = (i + 0.5) / 6 * Math.PI * 2;
      push(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 12), 0.7, 0, [0, 0, 0], M(Math.cos(a) * 0.273, f + 0.003, Math.sin(a) * 0.273).premultiply(m));
    }
    push(revolve([[0, 0.418], [0.07, 0.418], [0.078, 0.41], [0.078, 0.36], [0.1, 0.355], [0.1, 0.1]], 32), 0.6, 0, d, m);
    push(revolve([[0.1, 0.33], [0.118, 0.325], [0.118, 0.29], [0.1, 0.285]], 32), 0.85, 0, d, m);
    for (let i = 0; i < 3; i++) { // 三爪卡扣
      const a = i / 3 * Math.PI * 2;
      push(new RoundedBoxGeometry(0.05, 0.1, 0.075, 1, 0.01), 0.75, 0, d, M(Math.cos(a) * 0.115, 0.385, Math.sin(a) * 0.115, 0, -a, 0).premultiply(m));
    }
  }
  return mergeGeometries(out);
}

/* ---------- 取點 ---------- */

function samplePoints(geo, n, seed) {
  const s = new MeshSurfaceSampler(new THREE.Mesh(geo)).setWeightAttribute('w');
  s.setRandomGenerator(rng(seed)).build();
  const P = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Color();
  const pos = new Float32Array(n * 4), nrm = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    s.sample(P, N, C);
    N.normalize();
    pos.set([P.x, P.y, P.z, C.r], i * 4);
    nrm.set([N.x, N.y, N.z, Math.round(C.g) + C.b], i * 4); // 小數部分：取點密度的倒數，算陰影時用
  }
  return { pos, nrm };
}

// 懸浮塵團：均勻的球殼，表面的起伏由 shader 算
function sampleOrb(n, seed) {
  const r = rng(seed), pos = new Float32Array(n * 4), nrm = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = r() * 2 - 1, a = r() * Math.PI * 2, q = Math.sqrt(1 - y * y);
    const x = q * Math.cos(a), z = q * Math.sin(a), k = ORB.r * (1 - 0.045 * r());
    pos.set([x * k, y * k, z * k, 0.2 + 0.2 * r()], i * 4);
    nrm.set([x, y, z, 0], i * 4);
  }
  return { pos, nrm };
}

// 滿畫面的粉塵：把均勻的點沿著無散度的流場多次推移，摺出煙一樣的絲縷
function sampleCloud(n, seed) {
  const r = rng(seed), pos = new Float32Array(n * 4), nrm = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    let x = (r() - 0.5) * 8.6, y = (r() - 0.5) * 4.6, z = -3.4 + 6.6 * r();
    if (r() < 0.86) { // 大部分集中在幾條捲曲的帶子上
      const t = r() * 2 - 1, k = Math.floor(r() * 4), w = Math.pow(r(), 0.9) * (0.35 + 0.95 * (0.5 + 0.5 * Math.sin(t * 5 + k * 2))), a = r() * 6.283;
      x = t * 4.6;
      y = Math.sin(t * 2.4 + k * 1.7) * (0.9 + 0.25 * k) + (k - 1.5) * 0.45 + Math.cos(a) * w;
      z = Math.cos(t * 2.1 + k * 2.3) * 1.7 - 0.5 + Math.sin(a) * w;
    }
    for (let q = 0; q < 4; q++) {
      const f = 1.1 + q * 0.75, m = 0.3 / (1 + q * 0.75);
      const nx = Math.sin(y * f + q * 1.3) + Math.cos(z * f * 1.2 + q);
      const ny = Math.sin(z * f + q * 2.1) + Math.cos(x * f * 0.9 - q);
      const nz = Math.sin(x * f - q * 0.7) + Math.cos(y * f * 1.1 + q * 1.9);
      x += nx * m; y += ny * m * 0.8; z += nz * m;
    }
    const v = [r() - 0.5, r() - 0.5, r() - 0.5], l = Math.hypot(...v) || 1;
    pos.set([x, y + 0.05, Math.min(z, 4.2), 0.16 + 0.42 * r() * r()], i * 4);
    nrm.set([v[0] / l, v[1] / l, v[2] / l, 0], i * 4);
  }
  return { pos, nrm };
}

/* ---------- 空間配對：每個形狀用同一套 k-d 切法排序，左對左、上對上 ---------- */

function kdOrder(pos, n) {
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  const stack = [[0, n - 1, 0]];
  while (stack.length) {
    const [lo, hi, d] = stack.pop();
    if (hi - lo < 12) continue;
    const ax = d % 3, mid = (lo + hi) >> 1;
    let l = lo, h = hi;
    while (l < h) {
      const pv = pos[idx[(l + h) >> 1] * 4 + ax];
      let i = l, j = h;
      while (i <= j) {
        while (pos[idx[i] * 4 + ax] < pv) i++;
        while (pos[idx[j] * 4 + ax] > pv) j--;
        if (i <= j) { const t = idx[i]; idx[i] = idx[j]; idx[j] = t; i++; j--; }
      }
      if (mid <= j) h = j; else if (mid >= i) l = i; else break;
    }
    stack.push([lo, mid, d + 1], [mid + 1, hi, d + 1]);
  }
  return idx;
}

function toTextures({ pos, nrm }, n, perm) {
  const order = kdOrder(pos, n), H = n / TEX_W;
  const P = new Float32Array(n * 4), N = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const src = order[i] * 4, dst = perm[i] * 4;
    for (let k = 0; k < 4; k++) { P[dst + k] = pos[src + k]; N[dst + k] = nrm[src + k]; }
  }
  const mk = (a) => {
    const t = new THREE.DataTexture(a, TEX_W, H, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  };
  return { pos: mk(P), nrm: mk(N) };
}

export function buildShapes(count) {
  const n = Math.ceil(count / TEX_W) * TEX_W;
  // 打散順序，減量時才會平均變疏
  const perm = new Uint32Array(n), r = rng(7);
  for (let i = 0; i < n; i++) perm[i] = i;
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  const geo = { headphones: headphones(), camera: camera(), umbrella: umbrella(), phone: phone(), glasses: glasses() };
  const tex = [
    toTextures(sampleOrb(n, 11), n, perm),
    toTextures(sampleCloud(n, 12), n, perm),
    toTextures(samplePoints(geo.headphones, n, 13), n, perm),
    toTextures(samplePoints(geo.camera, n, 15), n, perm),
    toTextures(samplePoints(geo.umbrella, n, 14), n, perm),
    toTextures(samplePoints(geo.phone, n, 16), n, perm),
    toTextures(samplePoints(geo.glasses, n, 17), n, perm),
  ];
  tex.push(tex[0]); // 最後回到同一團塵
  return { n, tex, geo };
}
