/* 云野纪 · WINDVALE — 技能特效
 * 冲击波环、剑气弧刃、光柱、残影、火花、地裂、顿帧。全部为加色混合的低模几何，无外部资源。
 */
import * as THREE from 'three';

const fx = [];                       // 活动特效
const MAX_FX = 240;

/* 共享几何 */
const GEO = {
  ring: new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2),
  disc: new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2),
  pillar: new THREE.CylinderGeometry(1, 1, 1, 16, 1, true).translate(0, 0.5, 0),
  spark: new THREE.OctahedronGeometry(0.1),
  crack: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0),
  rock: new THREE.IcosahedronGeometry(0.25, 0),
  box: new THREE.BoxGeometry(0.5, 1.5, 0.35),
};
// 弧刃：扇形环
function arcGeo(inner, outer, ang) {
  const g = new THREE.RingGeometry(inner, outer, 28, 1, -ang / 2, ang).rotateX(-Math.PI / 2);
  return g;
}
GEO.arc = arcGeo(0.55, 1, 2.3);

function addMat(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
}

function push(G, mesh, life, update, opts = {}) {
  if (fx.length >= MAX_FX) { const o = fx.shift(); kill(G, o); }
  mesh.renderOrder = 5;
  G.scene.add(mesh);
  const f = { mesh, life, max: life, update, ownMat: opts.ownMat !== false, v: opts.v };
  fx.push(f);
  return f;
}
function kill(G, f) {
  G.scene.remove(f.mesh);
  if (f.ownMat && f.mesh.material) f.mesh.material.dispose();
}

/* ---------- 基础特效 ---------- */
/** 扩散冲击波环 */
export function ring(G, pos, { color = 0x7ef9ff, r0 = 0.5, r1 = 6, life = 0.5, y = 0.15, opacity = 0.9 } = {}) {
  const m = new THREE.Mesh(GEO.ring, addMat(color, opacity));
  m.position.set(pos.x, pos.y + y, pos.z);
  push(G, m, life, (f, k) => {
    const e = 1 - Math.pow(1 - k, 3);          // easeOutCubic
    m.scale.setScalar(r0 + (r1 - r0) * e);
    m.material.opacity = opacity * (1 - k);
  });
}

/** 垂直光柱（可上升/收缩） */
export function pillar(G, pos, { color = 0xffd166, radius = 1.2, height = 14, life = 0.6, opacity = 0.7 } = {}) {
  const m = new THREE.Mesh(GEO.pillar, addMat(color, opacity));
  m.position.set(pos.x, pos.y, pos.z);
  push(G, m, life, (f, k) => {
    const s = radius * (1 - k * 0.85);
    m.scale.set(s, height * (0.6 + 0.4 * Math.min(1, k * 4)), s);
    m.material.opacity = opacity * (1 - k);
  });
}

/** 剑气弧刃：绕点旋转并扩张 */
export function slashArc(G, pos, yaw, { color = 0x9ffcff, size = 4, life = 0.28, y = 1.1, spin = 0, tilt = 0 } = {}) {
  const m = new THREE.Mesh(GEO.arc, addMat(color, 0.95));
  m.position.set(pos.x, pos.y + y, pos.z);
  m.rotation.set(tilt, yaw, 0);
  push(G, m, life, (f, k) => {
    const s = size * (0.55 + 0.6 * (1 - Math.pow(1 - k, 2)));
    m.scale.set(s, 1, s);
    m.rotation.y = yaw + spin * k;
    m.material.opacity = 0.95 * (1 - k * k);
  });
}

/** 加色火花（带重力），比默认粒子更亮、更多 */
export function sparks(G, pos, { color = 0xffe08a, n = 20, speed = 9, up = 5, life = 0.7, gravity = 18, size = 1 } = {}) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(GEO.spark, addMat(color, 1));
    m.position.copy(pos);
    m.scale.setScalar(size * (0.7 + Math.random() * 1.2));
    const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.8);
    const v = new THREE.Vector3(Math.cos(a) * s, up * (0.3 + Math.random()), Math.sin(a) * s);
    push(G, m, life * (0.6 + Math.random() * 0.6), (f, k, dt) => {
      f.v.y -= gravity * dt;
      m.position.addScaledVector(f.v, dt);
      m.rotation.x += dt * 8; m.rotation.y += dt * 6;
      m.material.opacity = 1 - k;
    }, { v });
  }
}

/** 地裂：从中心放射的发光裂纹 */
export function cracks(G, pos, { color = 0xffb23e, n = 10, len = 7, life = 1.1 } = {}) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(GEO.crack, addMat(color, 0.9));
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const L = len * (0.6 + Math.random() * 0.6);
    m.position.set(pos.x, pos.y + 0.12, pos.z);
    m.rotation.y = -a;
    push(G, m, life, (f, k) => {
      const e = Math.min(1, k * 5);
      m.scale.set(L * e, 1, 0.28 * (1 - k));
      m.material.opacity = 0.9 * (1 - k * k);
    });
  }
}

/** 碎石飞溅 */
export function debris(G, pos, { n = 10, color = 0x9a8f7a, speed = 8 } = {}) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(GEO.rock, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 1, transparent: true }));
    m.position.copy(pos);
    m.scale.setScalar(0.6 + Math.random() * 1.3);
    const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.7);
    const v = new THREE.Vector3(Math.cos(a) * s, 6 + Math.random() * 7, Math.sin(a) * s);
    push(G, m, 1.1, (f, k, dt) => {
      f.v.y -= 26 * dt;
      m.position.addScaledVector(f.v, dt);
      m.rotation.x += dt * 9; m.rotation.z += dt * 7;
      m.material.opacity = Math.min(1, (1 - k) * 2.5);
    }, { v });
  }
}

/** 残影：冲刺时在身后留下渐隐的蓝色人形 */
export function afterimage(G, pos, yaw, color = 0x6fd3ff) {
  const m = new THREE.Mesh(GEO.box, addMat(color, 0.55));
  m.position.set(pos.x, pos.y + 0.9, pos.z);
  m.rotation.y = yaw;
  push(G, m, 0.38, (f, k) => {
    m.material.opacity = 0.55 * (1 - k);
    m.scale.set(1 - k * 0.3, 1, 1 - k * 0.3);
  });
}

/** 速度线：沿冲刺方向拉伸的细条 */
export function speedLines(G, pos, dir, n = 6) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(GEO.spark, addMat(0xdff6ff, 0.9));
    const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar((Math.random() - 0.5) * 2.4);
    m.position.copy(pos).add(side).add(new THREE.Vector3(0, 0.3 + Math.random() * 1.8, 0));
    m.rotation.y = Math.atan2(dir.x, dir.z);
    m.scale.set(0.5, 0.5, 8 + Math.random() * 6);
    push(G, m, 0.22, (f, k) => { m.material.opacity = 0.9 * (1 - k); m.position.addScaledVector(dir, -22 * 0.016); });
  }
}

/** 治疗螺旋：绿色光点绕身体上升 */
export function healSpiral(G, pos, color = 0x8affc1) {
  for (let i = 0; i < 28; i++) {
    const m = new THREE.Mesh(GEO.spark, addMat(color, 1));
    const a0 = (i / 28) * Math.PI * 2 * 3;      // 3 圈
    const delay = i / 28 * 0.5;
    const R = 1.4;
    m.visible = false;
    push(G, m, 0.9 + delay, (f, k) => {
      const t = f.max * k - delay;
      if (t < 0) return;
      m.visible = true;
      const kk = t / 0.9;
      const a = a0 + kk * 5;
      m.position.set(pos.x + Math.cos(a) * R * (1 - kk * 0.4), pos.y + 0.2 + kk * 3.2, pos.z + Math.sin(a) * R * (1 - kk * 0.4));
      m.scale.setScalar(1.6 * (1 - kk * 0.6));
      m.material.opacity = 1 - kk;
    });
  }
}

/* ---------- 顿帧 ---------- */
export function hitstop(G, sec) { G.hitstop = Math.max(G.hitstop || 0, sec); }

/* ---------- 组合技能特效 ---------- */
export function fxWhirl(G, pos) {
  const base = pos.clone();
  ring(G, base, { color: 0x7ef9ff, r0: 1, r1: 6.2, life: 0.5, y: 0.2 });
  ring(G, base, { color: 0xffffff, r0: 0.5, r1: 5, life: 0.38, y: 1.0, opacity: 0.8 });
  ring(G, base, { color: 0x3fb4ff, r0: 1.5, r1: 7, life: 0.65, y: 0.1, opacity: 0.6 });
  // 三道旋转剑气，高度错开
  for (let i = 0; i < 3; i++) {
    slashArc(G, base, (i / 3) * Math.PI * 2, {
      color: i === 1 ? 0xffffff : 0x9ffcff, size: 4.8 + i * 0.5, life: 0.4 + i * 0.05,
      y: 0.7 + i * 0.55, spin: Math.PI * 2.2,
    });
  }
  pillar(G, base, { color: 0x7ef9ff, radius: 1.6, height: 7, life: 0.45, opacity: 0.45 });
  sparks(G, base.clone().setY(base.y + 1), { color: 0xbff7ff, n: 26, speed: 11, up: 3, gravity: 6 });
  G.camera3.shake = Math.max(G.camera3.shake, 0.25);
  hitstop(G, 0.05);
}

export function fxDashStart(G, pos, dir) {
  ring(G, pos, { color: 0xbfe8ff, r0: 0.4, r1: 3.2, life: 0.35 });
  sparks(G, pos.clone().setY(pos.y + 0.6), { color: 0xdff6ff, n: 14, speed: 6, up: 2, gravity: 4 });
  speedLines(G, pos.clone(), dir, 8);
  G.camera3.shake = Math.max(G.camera3.shake, 0.15);
}
export function fxDashTrail(G, pos, yaw, dir) {
  afterimage(G, pos, yaw);
  if (Math.random() < 0.5) sparks(G, pos.clone().setY(pos.y + 0.8), { color: 0x9fe4ff, n: 3, speed: 2, up: 1.5, life: 0.4, gravity: 2 });
  speedLines(G, pos.clone(), dir, 2);
}
export function fxDashEnd(G, pos) {
  ring(G, pos, { color: 0x7ef9ff, r0: 0.6, r1: 4.5, life: 0.4 });
  sparks(G, pos.clone().setY(pos.y + 0.5), { color: 0xffffff, n: 12, speed: 7, up: 3 });
}

export function fxHeal(G, pos) {
  ring(G, pos, { color: 0x8affc1, r0: 0.5, r1: 3.6, life: 0.7, y: 0.1 });
  ring(G, pos, { color: 0xeaffd6, r0: 0.3, r1: 2.4, life: 0.5, y: 0.1, opacity: 0.8 });
  pillar(G, pos, { color: 0x8affc1, radius: 1.5, height: 10, life: 0.9, opacity: 0.5 });
  healSpiral(G, pos);
  sparks(G, pos.clone().setY(pos.y + 0.5), { color: 0xbfffd6, n: 18, speed: 3, up: 7, gravity: -2, life: 1.0 });
}

export function fxSlamStart(G, pos) {
  ring(G, pos, { color: 0xffd166, r0: 0.5, r1: 3.5, life: 0.4 });
  pillar(G, pos, { color: 0xffd166, radius: 1.0, height: 6, life: 0.5, opacity: 0.55 });
  sparks(G, pos.clone().setY(pos.y + 0.5), { color: 0xffe08a, n: 16, speed: 5, up: 8, gravity: 10 });
}
export function fxSlamLand(G, pos) {
  ring(G, pos, { color: 0xffd166, r0: 1, r1: 8, life: 0.55, y: 0.15 });
  ring(G, pos, { color: 0xff7a3d, r0: 0.5, r1: 11, life: 0.8, y: 0.1, opacity: 0.7 });
  ring(G, pos, { color: 0xffffff, r0: 0.3, r1: 5, life: 0.3, y: 0.3 });
  pillar(G, pos, { color: 0xffb23e, radius: 2.4, height: 16, life: 0.6, opacity: 0.65 });
  cracks(G, pos, { n: 12, len: 8 });
  debris(G, pos.clone().setY(pos.y + 0.4), { n: 14 });
  sparks(G, pos.clone().setY(pos.y + 0.6), { color: 0xffc94d, n: 36, speed: 12, up: 9 });
  G.camera3.shake = Math.max(G.camera3.shake, 0.9);
  hitstop(G, 0.09);
}

/* ---------- 每帧更新 ---------- */
export function updateVfx(G, dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i];
    f.life -= dt;
    const k = Math.min(1, 1 - f.life / f.max);
    f.update(f, k, dt);
    if (f.life <= 0) { kill(G, f); fx.splice(i, 1); }
  }
}

/** 普通攻击剑气：随武器颜色，扫过 ±70° 扇面 */
export function fxSwing(G, pos, yaw, color = 0xcfe8ff, power = 0) {
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const m = new THREE.Mesh(GEO.arc, addMat(color, 0.9));
  m.position.set(pos.x + fwd.x * 0.6, pos.y + 1.15, pos.z + fwd.z * 0.6);
  const base = yaw - Math.PI / 2;
  m.rotation.set(0.25, base - 0.7, 0);
  const size = 2.6 + power * 0.25;
  push(G, m, 0.22, (f, k) => {
    m.rotation.y = base - 0.7 + 1.4 * (1 - Math.pow(1 - k, 2));
    const s = size * (0.8 + 0.35 * k);
    m.scale.set(s, 1, s);
    m.material.opacity = 0.9 * (1 - k * k);
  });
}
