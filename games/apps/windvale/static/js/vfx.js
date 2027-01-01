/* 云野纪 · WINDVALE — 技能特效
 * 冲击波环、剑气弧刃、光柱、残影、火花、地裂、顿帧。全部为加色混合的低模几何，无外部资源。
 */
import * as THREE from 'three';

const fx = [];                       // 活动特效
const MAX_FX = 320;

/* 共享几何 */
const GEO = {
  ring: new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2),
  disc: new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2),
  pillar: new THREE.CylinderGeometry(1, 1, 1, 16, 1, true).translate(0, 0.5, 0),
  spark: new THREE.OctahedronGeometry(0.1),
  crack: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0),
  rock: new THREE.IcosahedronGeometry(0.25, 0),
  box: new THREE.BoxGeometry(0.5, 1.5, 0.35),
  iceSpike: new THREE.ConeGeometry(0.42, 3.4, 5).translate(0, 1.7, 0),
  triSigil: new THREE.RingGeometry(1.1, 1.32, 3),
  snipeOuter: new THREE.RingGeometry(0.55, 0.72, 24),
  snipeInner: new THREE.RingGeometry(0.55, 0.72, 6),
  unitBeam: new THREE.CylinderGeometry(0.18, 0.18, 1, 8, 1, true).rotateX(Math.PI / 2),
  unitCore: new THREE.CylinderGeometry(0.06, 0.06, 1, 6, 1, true).rotateX(Math.PI / 2),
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
    push(G, m, 0.22, (f, k, dt) => { m.material.opacity = 0.9 * (1 - k); m.position.addScaledVector(dir, -22 * dt); });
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
  ring(G, base, { color: 0x7ef9ff, r0: 1.0, r1: 7.2, life: 0.55, y: 0.18 });
  ring(G, base, { color: 0xffffff, r0: 0.5, r1: 5.8, life: 0.4, y: 1.1, opacity: 0.9 });
  ring(G, base, { color: 0x38bdf8, r0: 1.8, r1: 8.2, life: 0.7, y: 0.1, opacity: 0.65 });
  ring(G, base, { color: 0xffd166, r0: 0.8, r1: 6.4, life: 0.48, y: 1.8, opacity: 0.7 });
  // 六道交错倾斜剑气龙卷
  for (let i = 0; i < 6; i++) {
    slashArc(G, base, (i / 6) * Math.PI * 2, {
      color: i % 2 === 0 ? 0x7ef9ff : (i === 5 ? 0xffd166 : 0xffffff),
      size: 4.8 + (i % 3) * 0.85, life: 0.44 + i * 0.04,
      y: 0.55 + i * 0.34, spin: (i % 2 === 0 ? 1 : -1) * Math.PI * 2.8,
      tilt: (i % 2 === 0 ? 0.2 : -0.2),
    });
  }
  pillar(G, base, { color: 0x7ef9ff, radius: 2.1, height: 11, life: 0.55, opacity: 0.55 });
  pillar(G, base, { color: 0xffffff, radius: 0.9, height: 14, life: 0.38, opacity: 0.65 });
  sparks(G, base.clone().setY(base.y + 1.2), { color: 0xbff7ff, n: 40, speed: 13, up: 6, gravity: 5 });
  G.camera3.shake = Math.max(G.camera3.shake, 0.35);
  hitstop(G, 0.06);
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
export function fxDashEnd(G, pos, yaw = 0) {
  ring(G, pos, { color: 0x7ef9ff, r0: 0.6, r1: 5.8, life: 0.45 });
  ring(G, pos, { color: 0xffffff, r0: 0.3, r1: 3.6, life: 0.28, y: 0.4 });
  // 终结十字居合斩光
  slashArc(G, pos, yaw, { color: 0xffffff, size: 4.6, life: 0.28, y: 1.15, spin: 1.6, tilt: 0.35 });
  slashArc(G, pos, yaw + Math.PI, { color: 0x7ef9ff, size: 4.8, life: 0.3, y: 1.15, spin: -1.6, tilt: -0.35 });
  sparks(G, pos.clone().setY(pos.y + 0.8), { color: 0xffffff, n: 20, speed: 9, up: 4 });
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
  ring(G, pos, { color: 0xffd166, r0: 1.0, r1: 9.2, life: 0.58, y: 0.16 });
  ring(G, pos, { color: 0xff7a3d, r0: 0.6, r1: 12.5, life: 0.85, y: 0.1, opacity: 0.78 });
  ring(G, pos, { color: 0xffffff, r0: 0.4, r1: 6.2, life: 0.32, y: 0.35 });
  ring(G, pos, { color: 0x7ef9ff, r0: 1.4, r1: 10.5, life: 0.68, y: 0.6, opacity: 0.55 });
  pillar(G, pos, { color: 0xffb23e, radius: 2.8, height: 22, life: 0.68, opacity: 0.72 });
  pillar(G, pos, { color: 0xffffff, radius: 1.1, height: 26, life: 0.42, opacity: 0.8 });
  cracks(G, pos, { n: 16, len: 10 });
  debris(G, pos.clone().setY(pos.y + 0.4), { n: 20, speed: 11 });
  sparks(G, pos.clone().setY(pos.y + 0.6), { color: 0xffc94d, n: 48, speed: 14, up: 11 });
  G.camera3.shake = Math.max(G.camera3.shake, 1.0);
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

/** 普通攻击剑气：支持三段连击不同倾角与终结宽弧 */
export function fxSwing(G, pos, yaw, color = 0xcfe8ff, power = 0, combo = 0) {
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const m = new THREE.Mesh(GEO.arc, addMat(color, 0.95));
  m.position.set(pos.x + fwd.x * 0.75, pos.y + 1.15, pos.z + fwd.z * 0.75);
  const base = yaw - Math.PI / 2;
  const dirSign = combo === 1 ? -1 : 1;
  const tilt = combo === 2 ? 0.04 : (combo === 1 ? -0.34 : 0.32);
  m.rotation.set(tilt, base - 0.8 * dirSign, 0);
  const size = (combo === 2 ? 3.6 : 2.8) + power * 0.28;
  push(G, m, combo === 2 ? 0.28 : 0.22, (f, k) => {
    m.rotation.y = base - 0.8 * dirSign + 1.6 * dirSign * (1 - Math.pow(1 - k, 2));
    const s = size * (0.85 + 0.38 * k);
    m.scale.set(s, 1, s);
    m.material.opacity = 0.95 * (1 - k * k);
  });
  if (combo === 2) {
    ring(G, pos.clone().addScaledVector(fwd, 1.4), { color: 0xffffff, r0: 0.4, r1: 3.4, life: 0.26, y: 0.3, opacity: 0.75 });
  }
}

/** 暴击星爆 */
export function fxCrit(G, pos) {
  const p = pos.clone().add(new THREE.Vector3(0, 1.0, 0));
  ring(G, pos, { color: 0xffd166, r0: 0.2, r1: 2.6, life: 0.25, y: 1.0, opacity: 0.9 });
  sparks(G, p, { color: 0xfff08a, n: 12, speed: 10, up: 5, life: 0.38, size: 1.15 });
}

/** 碎冰/元素爆裂 */
export function fxShatter(G, pos, color = 0x67e8f9) {
  const p = pos.clone().add(new THREE.Vector3(0, 1.0, 0));
  ring(G, pos, { color, r0: 0.4, r1: 4.2, life: 0.38, y: 0.8, opacity: 0.95 });
  sparks(G, p, { color: 0xe0f7ff, n: 18, speed: 11, up: 7, life: 0.5, size: 1.3 });
}

/** 完美闪避黄金波纹 */
export function fxPerfectDodge(G, pos) {
  ring(G, pos, { color: 0xffd166, r0: 0.4, r1: 5.5, life: 0.42, y: 0.9, opacity: 0.95 });
  ring(G, pos, { color: 0xffffff, r0: 0.2, r1: 3.2, life: 0.28, y: 1.1, opacity: 0.9 });
  sparks(G, pos.clone().setY(pos.y + 1.0), { color: 0xffe98a, n: 22, speed: 9, up: 5, life: 0.5 });
  hitstop(G, 0.065);
}

/** 剑士终极奥义 R · 剑刃风暴（纯近战黄金剑气风暴，无远程波） */
export function fxBladeTempest(G, pos, yaw, finale = false) {
  const base = pos.clone();
  if (finale) {
    ring(G, base, { color: 0xffd166, r0: 0.8, r1: 10.5, life: 0.65, y: 0.2, opacity: 0.95 });
    ring(G, base, { color: 0x7ef9ff, r0: 1.2, r1: 9.0, life: 0.55, y: 1.2, opacity: 0.85 });
    ring(G, base, { color: 0xffffff, r0: 0.5, r1: 7.2, life: 0.35, y: 0.7, opacity: 0.95 });
    pillar(G, base, { color: 0xffd166, radius: 2.6, height: 22, life: 0.65, opacity: 0.72 });
    cracks(G, base, { color: 0xffd166, n: 14, len: 9.5, life: 1.0 });
    for (let i = 0; i < 6; i++) {
      slashArc(G, base, yaw + (i / 6) * Math.PI * 2, {
        color: i % 2 === 0 ? 0xffd166 : 0xffffff,
        size: 6.4, life: 0.38, y: 0.7 + i * 0.28, spin: (i % 2 ? 1 : -1) * Math.PI * 2.4, tilt: (i % 2 ? 0.25 : -0.25),
      });
    }
    sparks(G, base.clone().setY(base.y + 1.2), { color: 0xffe98a, n: 44, speed: 15, up: 9 });
    G.camera3.shake = Math.max(G.camera3.shake, 0.95);
    hitstop(G, 0.085);
  } else {
    ring(G, base, { color: 0x7ef9ff, r0: 0.8, r1: 7.8, life: 0.3, y: 0.8, opacity: 0.85 });
    slashArc(G, base, yaw, { color: 0xffd166, size: 5.8, life: 0.24, y: 1.1, spin: 2.8, tilt: 0.28 });
    slashArc(G, base, yaw + Math.PI, { color: 0x7ef9ff, size: 5.5, life: 0.24, y: 1.4, spin: -2.8, tilt: -0.28 });
    afterimage(G, base, yaw, 0xffd166);
    sparks(G, base.clone().setY(base.y + 1.1), { color: 0xbff7ff, n: 14, speed: 11, up: 4, life: 0.35 });
    G.camera3.shake = Math.max(G.camera3.shake, 0.22);
  }
}

/** 法师终极奥义 R · 银河坍缩（巨型星河法阵 + 紫金吸积双环 + 冲天双光柱 + 满屏星尘） */
export function fxSupernova(G, pos) {
  const base = pos.clone();
  // 五层冲击波（地面 + 半空交错扩散）
  ring(G, base, { color: 0xc084fc, r0: 1.0, r1: 18.0, life: 0.95, y: 0.25, opacity: 0.95 });
  ring(G, base, { color: 0x7ef9ff, r0: 0.8, r1: 15.0, life: 0.78, y: 1.4, opacity: 0.92 });
  ring(G, base, { color: 0xffd166, r0: 1.5, r1: 13.0, life: 0.7, y: 2.6, opacity: 0.82 });
  ring(G, base, { color: 0xffffff, r0: 0.5, r1: 11.5, life: 0.48, y: 0.65, opacity: 0.95 });
  // 旋转星河法阵（高空俯视可见）
  for (let i = 0; i < 6; i++) {
    slashArc(G, base, (i / 6) * Math.PI * 2, {
      color: i % 2 === 0 ? 0xc084fc : 0x7ef9ff,
      size: 9.5 + (i % 2) * 3.5, life: 0.85, y: 1.2 + i * 0.45,
      spin: (i % 2 === 0 ? 1 : -1) * Math.PI * 2.2, tilt: (i % 2 === 0 ? 0.24 : -0.24),
    });
  }
  // 8 根环绕爆发星柱 + 中央巨型银河光柱
  pillar(G, base, { color: 0xa855f7, radius: 4.4, height: 36, life: 0.95, opacity: 0.82 });
  pillar(G, base, { color: 0xffffff, radius: 1.6, height: 40, life: 0.6, opacity: 0.9 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const sp = new THREE.Vector3(base.x + Math.cos(a) * 8.5, base.y, base.z + Math.sin(a) * 8.5);
    pillar(G, sp, { color: i % 2 ? 0x7ef9ff : 0xe9d5ff, radius: 0.65, height: 22, life: 0.65, opacity: 0.72 });
  }
  cracks(G, base, { color: 0xc084fc, n: 18, len: 15.0, life: 1.3 });
  sparks(G, base.clone().setY(base.y + 1.8), { color: 0xe9d5ff, n: 64, speed: 19, up: 15, life: 1.0 });
  G.camera3.shake = Math.max(G.camera3.shake, 1.1);
  hitstop(G, 0.095);
}

/* ---------- 游侠专属炫酷技能特效 ---------- */
/** 游侠 Q / 满蓄力：竖立于弓前的旋转狙击圣环 + 气浪 */
export function fxSnipeRing(G, pos, dir, color = 0xffd166, scale = 1) {
  const origin = pos.clone().add(new THREE.Vector3(0, 1.4, 0)).addScaledVector(dir, 1.35);
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(
      i === 0 ? GEO.snipeOuter : GEO.snipeInner,
      addMat(i === 0 ? color : 0xffffff, 0.95)
    );
    m.position.copy(origin).addScaledVector(dir, i * 0.55);
    m.lookAt(m.position.clone().add(dir));
    push(G, m, 0.34 + i * 0.08, (f, k) => {
      const e = 1 - Math.pow(1 - k, 3);
      m.scale.setScalar(scale * (0.4 + 2.1 * e));
      m.rotation.z += 0.16 * (i === 0 ? 1 : -1);
      m.material.opacity = 0.95 * (1 - k);
    });
  }
  sparks(G, origin, { color, n: 14, speed: 9, up: 3, life: 0.4, gravity: 4 });
}

/** 游侠 K 冰霜陷阱爆发：地面猛刺出 8 根发光巨型冰棱锥牢笼 + 冰柱 */
export function fxIceCage(G, pos) {
  const base = pos.clone();
  ring(G, base, { color: 0x67e8f9, r0: 0.6, r1: 7.4, life: 0.65, y: 0.2, opacity: 0.95 });
  ring(G, base, { color: 0xffffff, r0: 0.4, r1: 5.2, life: 0.4, y: 0.5, opacity: 0.9 });
  pillar(G, base, { color: 0x38bdf8, radius: 2.2, height: 15, life: 0.55, opacity: 0.65 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const m = new THREE.Mesh(GEO.iceSpike, addMat(i % 2 ? 0xa5f3fc : 0x38bdf8, 0.92));
    m.position.set(base.x + Math.cos(a) * 3.1, base.y - 0.2, base.z + Math.sin(a) * 3.1);
    m.rotation.set(Math.sin(a) * 0.36, -a, -Math.cos(a) * 0.36);
    push(G, m, 0.95, (f, k) => {
      const pop = Math.min(1, k * 6);
      const fade = k > 0.65 ? 1 - (k - 0.65) / 0.35 : 1;
      m.scale.set(1, pop * (0.85 + 0.15 * fade), 1);
      m.material.opacity = 0.92 * fade;
    });
  }
  cracks(G, base, { color: 0x67e8f9, n: 10, len: 6.8, life: 0.9 });
  sparks(G, base.clone().setY(base.y + 1.0), { color: 0xe0f7ff, n: 36, speed: 12, up: 9, life: 0.7 });
}

/** 游侠 R 苍穹星矢爆发：冲天翠金光柱 + 三重竖立星环 + 羽翼光爆 */
export function fxCelestialBurst(G, pos, dir) {
  const base = pos.clone();
  ring(G, base, { color: 0xffd166, r0: 0.8, r1: 9.5, life: 0.65, y: 0.25, opacity: 0.95 });
  ring(G, base, { color: 0x8affc1, r0: 0.5, r1: 7.2, life: 0.5, y: 1.4, opacity: 0.9 });
  pillar(G, base, { color: 0xffd166, radius: 2.2, height: 24, life: 0.75, opacity: 0.72 });
  pillar(G, base, { color: 0x8affc1, radius: 1.1, height: 28, life: 0.5, opacity: 0.82 });
  fxSnipeRing(G, base, dir, 0xffd166, 1.8);
  fxSnipeRing(G, base.clone().addScaledVector(dir, 1.2), dir, 0x8affc1, 2.3);
  sparks(G, base.clone().setY(base.y + 1.5), { color: 0xffe98a, n: 46, speed: 15, up: 10, life: 0.85 });
}

/* ---------- 法师专属炫酷技能特效 ---------- */
/** 法师 Q 奥术飞弹施法：脚下与背后双层六芒星阵 + 奥术光柱 */
export function fxArcaneCast(G, pos, dir, overloaded = false) {
  const base = pos.clone();
  const col = overloaded ? 0xffd166 : 0xc084fc;
  ring(G, base, { color: col, r0: 0.8, r1: overloaded ? 7.2 : 5.4, life: 0.6, y: 0.2, opacity: 0.95 });
  ring(G, base, { color: 0x7ef9ff, r0: 0.4, r1: overloaded ? 5.6 : 4.0, life: 0.42, y: 1.2, opacity: 0.85 });
  pillar(G, base, { color: col, radius: overloaded ? 2.0 : 1.4, height: overloaded ? 16 : 11, life: 0.5, opacity: 0.65 });
  // 背后竖立旋转六芒星奥术法阵
  const back = base.clone().add(new THREE.Vector3(0, 1.5, 0)).addScaledVector(dir, -0.6);
  for (let i = 0; i < 2; i++) {
    const sigil = new THREE.Mesh(GEO.triSigil, addMat(i === 0 ? col : 0x7ef9ff, 0.92));
    sigil.position.copy(back);
    sigil.lookAt(back.clone().add(dir));
    sigil.rotation.z = i * Math.PI;
    push(G, sigil, 0.6, (f, k) => {
      const s = (overloaded ? 1.55 : 1.15) * (0.6 + 0.55 * Math.min(1, k * 3));
      sigil.scale.setScalar(s);
      sigil.rotation.z += 0.08 * (i === 0 ? 1 : -1);
      sigil.material.opacity = 0.92 * (1 - k);
    });
  }
  sparks(G, base.clone().setY(base.y + 1.4), { color: overloaded ? 0xffe98a : 0xe9d5ff, n: overloaded ? 42 : 26, speed: 11, up: 7 });
}

/** 法师 K 星界瞬移：连接起点与落点的璀璨折跃光束 + 双端星霜光爆 */
export function fxBlinkBeam(G, fromPos, toPos) {
  const a = fromPos.clone().add(new THREE.Vector3(0, 1.2, 0));
  const b = toPos.clone().add(new THREE.Vector3(0, 1.2, 0));
  const diff = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(0.5, diff.length());
  const mid = a.clone().addScaledVector(diff, 0.5);
  const beam = new THREE.Mesh(GEO.unitBeam, addMat(0xc084fc, 0.92));
  beam.position.copy(mid);
  beam.lookAt(b);
  beam.scale.set(1, 1, len);
  push(G, beam, 0.42, (f, k) => {
    const s = 1 - k * 0.85;
    beam.scale.set(s, s, len);
    beam.material.opacity = 0.92 * (1 - k);
  });
  const core = new THREE.Mesh(GEO.unitCore, addMat(0x7ef9ff, 0.98));
  core.position.copy(mid);
  core.lookAt(b);
  core.scale.set(1, 1, len);
  push(G, core, 0.3, (f, k) => { core.material.opacity = 0.98 * (1 - k); });
  // 沿途洒下星界残影火花
  for (let i = 1; i <= 5; i++) {
    const pt = a.clone().lerp(b, i / 6);
    sparks(G, pt, { color: i % 2 ? 0xc084fc : 0x7ef9ff, n: 6, speed: 5, up: 3, life: 0.45 });
  }
}

/** 上升气流腾空爆发 */
export function fxUpdraftBurst(G, pos) {
  ring(G, pos, { color: 0x7ef9ff, r0: 0.6, r1: 4.2, life: 0.45, y: 0.4, opacity: 0.85 });
  ring(G, pos, { color: 0xffffff, r0: 0.4, r1: 3.0, life: 0.35, y: 1.4, opacity: 0.75 });
  sparks(G, pos.clone().setY(pos.y + 0.8), { color: 0xbff7ff, n: 14, speed: 4, up: 12, gravity: 4, life: 0.55 });
}

/** 圣殿快速传送 */
export function fxTeleport(G, pos) {
  ring(G, pos, { color: 0x7ef9ff, r0: 0.5, r1: 5.5, life: 0.65, y: 0.25, opacity: 0.9 });
  pillar(G, pos, { color: 0xffe9a8, radius: 1.5, height: 22, life: 0.75, opacity: 0.7 });
  sparks(G, pos.clone().setY(pos.y + 1.0), { color: 0xffe9a8, n: 28, speed: 7, up: 10, life: 0.8 });
}

/** 首领狂暴二阶段 */
export function fxBossEnrage(G, pos, color = 0xff4d6d) {
  ring(G, pos, { color, r0: 1.0, r1: 14.0, life: 0.75, y: 0.3, opacity: 0.95 });
  pillar(G, pos, { color, radius: 3.0, height: 26, life: 0.85, opacity: 0.75 });
  sparks(G, pos.clone().setY(pos.y + 2.0), { color, n: 40, speed: 14, up: 10, life: 0.85 });
  G.camera3.shake = Math.max(G.camera3.shake, 0.8);
}

/** 精英 / 首领韧性破防爆发特效 */
export function fxStaggerBreak(G, pos, scale = 1) {
  const base = pos.clone();
  ring(G, base, { color: 0xffffff, r0: 0.6, r1: 7.5 * scale, life: 0.5, y: 1.2, opacity: 0.98 });
  ring(G, base, { color: 0xffd166, r0: 0.4, r1: 9.2 * scale, life: 0.65, y: 0.3, opacity: 0.92 });
  pillar(G, base, { color: 0xffe98a, radius: 1.8 * scale, height: 18, life: 0.55, opacity: 0.72 });
  sparks(G, base.clone().setY(base.y + 1.5), { color: 0xffe98a, n: 34, speed: 13, up: 9, life: 0.75, size: 1.25 });
  hitstop(G, 0.08);
  G.camera3.shake = Math.max(G.camera3.shake, 0.65);
}

/** 雷霆印记遗物：两目标之间的锯齿连锁闪电 */
export function fxChainLightning(G, fromPos, toPos) {
  const a = fromPos.clone().add(new THREE.Vector3(0, 1.2, 0));
  const b = toPos.clone().add(new THREE.Vector3(0, 1.2, 0));
  const segs = 5;
  let prev = a;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const pt = a.clone().lerp(b, t);
    if (i < segs) {
      pt.x += (Math.random() - 0.5) * 1.1;
      pt.y += (Math.random() - 0.5) * 0.9;
      pt.z += (Math.random() - 0.5) * 1.1;
    }
    const diff = new THREE.Vector3().subVectors(pt, prev);
    const len = Math.max(0.15, diff.length());
    const mid = prev.clone().addScaledVector(diff, 0.5);
    const bolt = new THREE.Mesh(GEO.unitCore, addMat(0x7ef9ff, 0.98));
    bolt.position.copy(mid);
    bolt.lookAt(pt);
    bolt.scale.set(1.5, 1.5, len);
    push(G, bolt, 0.24, (f, k) => {
      bolt.material.opacity = 0.98 * (1 - k);
    });
    prev = pt;
  }
  sparks(G, b, { color: 0x7ef9ff, n: 10, speed: 7, up: 4, life: 0.35 });
}

/** 召唤 / 解除风灵坐骑光环 */
export function fxMountSummon(G, pos) {
  ring(G, pos, { color: 0x5ef2a8, r0: 0.5, r1: 4.5, life: 0.55, y: 0.2, opacity: 0.92 });
  ring(G, pos, { color: 0x7ef9ff, r0: 0.3, r1: 3.4, life: 0.42, y: 1.0, opacity: 0.85 });
  sparks(G, pos.clone().setY(pos.y + 1.0), { color: 0x7ef9ff, n: 22, speed: 6, up: 7, life: 0.6 });
}

/** 切职业入场连携技光爆 */
export function fxIntroBurst(G, pos, color = 0xffd166) {
  ring(G, pos, { color, r0: 0.6, r1: 8.5, life: 0.55, y: 0.25, opacity: 0.95 });
  ring(G, pos, { color: 0xffffff, r0: 0.3, r1: 5.0, life: 0.38, y: 1.1, opacity: 0.9 });
  pillar(G, pos, { color, radius: 1.6, height: 15, life: 0.48, opacity: 0.65 });
  sparks(G, pos.clone().setY(pos.y + 1.2), { color, n: 28, speed: 11, up: 8, life: 0.65 });
}
