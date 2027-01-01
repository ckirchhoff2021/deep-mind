/* 云野纪 · WINDVALE — 资产模块
 * 程序化 Low-poly 模型构建 + GLB 加载管线。
 * 所有游戏对象优先加载 static/models/<name>.glb（Blender 导出），
 * 加载失败时回退到内置程序化低模，保证游戏随时可玩。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const cache = new Map();

export async function preloadGLB(names) {
  await Promise.all(names.map(async (n) => {
    try {
      const gltf = await loader.loadAsync(`static/models/${n}.glb`);
      cache.set(n, gltf.scene);
    } catch {
      cache.set(n, null);
    }
  }));
}

export function hasGLB(name) { return cache.get(name) != null; }

export function instantiateGLB(name) {
  const src = cache.get(name);
  if (!src) return null;
  const clone = src.clone(true);
  clone.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true;
      if (o.material) o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
    }
  });
  return clone;
}

export function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color, flatShading: true, roughness: 0.92, metalness: 0.03, ...opts,
  });
}

/* ---------- 主角（按职业区分独立建模） ---------- */
export function buildHero(classId = 'swordsman') {
  if (classId === 'ranger') return buildRangerHero();
  if (classId === 'mage') return buildMageHero();
  return buildSwordsmanHero();
}

/* ---------- 风行剑士独立建模（魁梧重甲骑士 + 双层金边肩铠 + 羽缨战盔 + 猩红战袍） ---------- */
function buildSwordsmanHero() {
  const g = new THREE.Group();
  const steel = mat(0x3a4f66, { metalness: 0.62, roughness: 0.34 });
  const steelDark = mat(0x222f3e, { metalness: 0.55, roughness: 0.45 });
  const steelBright = mat(0x9fb8cf, { metalness: 0.72, roughness: 0.25 });
  const gold = mat(0xf2c14e, { metalness: 0.75, roughness: 0.28 });
  const crimson = mat(0x9e1c2b, { roughness: 0.85 });
  const crimsonBright = mat(0xd93848, { roughness: 0.78 });
  const visorDark = mat(0x0c131d, { roughness: 0.95 });
  const eyeGlow = new THREE.MeshStandardMaterial({
    color: 0x7ef9ff, emissive: 0x38bdf8, emissiveIntensity: 2.6,
  });
  const coreGlow = new THREE.MeshStandardMaterial({
    color: 0x7ef9ff, emissive: 0x22d3ee, emissiveIntensity: 2.0, flatShading: true,
  });

  // 魁梧倒三角重甲躯干 + 胸甲浮雕 + 能量胸核
  const waist = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.26, 0.36), steelDark);
  waist.position.y = 0.84; g.add(waist);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.11, 0.4), gold);
  belt.position.y = 0.86; g.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.43), crimsonBright);
  buckle.position.y = 0.86; g.add(buckle);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.56, 0.44), steel);
  chest.position.y = 1.24; g.add(chest);
  const breastplate = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.46, 0.1), steelBright);
  breastplate.position.set(0, 1.26, 0.21); g.add(breastplate);
  // 胸甲金色十字纹 + 青光核
  const trimV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.12), gold);
  trimV.position.set(0, 1.26, 0.22); g.add(trimV);
  const trimH = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.12), gold);
  trimH.position.set(0, 1.32, 0.22); g.add(trimH);
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), coreGlow);
  core.position.set(0, 1.32, 0.28); g.add(core);
  // 战裙甲片（前/侧护裙）
  const tassetF = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.06), crimson);
  tassetF.position.set(0, 0.64, 0.21); tassetF.rotation.x = -0.1; g.add(tassetF);

  // 高领护颈 + 精钢骑士战盔 + T型暗面甲 + 发光战瞳 + 猩红羽缨
  const gorget = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.16, 6), gold);
  gorget.position.y = 1.54; g.add(gorget);
  const helm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.44), steelBright);
  helm.position.y = 1.8; g.add(helm);
  const helmTop = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.4), steel);
  helmTop.position.y = 2.04; g.add(helmTop);
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.48), gold);
  brow.position.set(0, 1.92, 0.02); g.add(brow);
  // T型护面槽 + 双目发光
  const visorH = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.05), visorDark);
  visorH.position.set(0, 1.82, 0.21); g.add(visorH);
  const visorV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.05), visorDark);
  visorV.position.set(0, 1.72, 0.21); g.add(visorV);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.045, 0.04), eyeGlow);
    eye.position.set(s * 0.095, 1.82, 0.23); g.add(eye);
    // 战盔两侧金翼耳饰
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.14), gold);
    wing.position.set(s * 0.24, 1.88, -0.02); wing.rotation.z = -s * 0.35; wing.rotation.x = -0.25; g.add(wing);
  }
  // 飘逸红金头盔羽缨（Plume）
  const crestBase = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.34), gold);
  crestBase.position.set(0, 2.1, -0.04); g.add(crestBase);
  const plume1 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.24, 0.44), crimsonBright);
  plume1.position.set(0, 2.22, -0.16); plume1.rotation.x = -0.25; g.add(plume1);
  const plume2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.28, 0.18), crimson);
  plume2.position.set(0, 2.04, -0.36); plume2.rotation.x = 0.2; g.add(plume2);

  // 宽大飘逸猩红重甲披风（带金色领扣，跑动时猎猎翻飞）
  const capeGeo = new THREE.BoxGeometry(0.76, 1.12, 0.05).translate(0, -0.56, 0);
  const cape = new THREE.Mesh(capeGeo, crimson);
  cape.position.set(0, 1.48, -0.23);
  cape.rotation.x = 0.18;
  const capeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.09, 0.06), gold);
  capeTrim.position.set(0, -1.08, 0); cape.add(capeTrim);
  g.add(cape);

  // 粗壮重甲双腿（大腿护甲 + 金边护膝 + 厚重铁靴）
  const mkLeg = (x) => {
    const lg = new THREE.Group();
    lg.position.set(x, 0.78, 0);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.26), steelDark);
    thigh.position.y = -0.21;
    const knee = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.14, 0.29), gold);
    knee.position.set(0, -0.42, 0.02);
    const greave = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.36, 0.28), steelBright);
    greave.position.y = -0.58;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.36), steelDark);
    boot.position.set(0, -0.7, 0.04);
    lg.add(thigh, knee, greave, boot);
    return lg;
  };
  const legR = mkLeg(0.18), legL = mkLeg(-0.18);
  g.add(legR, legL);

  // 魁梧双臂 + 宽大双层金边肩铠 + 厚重臂甲护手
  const mkArm = (s) => {
    const ag = new THREE.Group();
    ag.position.set(s * 0.48, 1.42, 0);
    // 宽厚双层肩铠 + 金边尖刺
    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 0.46), steelBright);
    pauldron.position.set(s * 0.06, 0.06, 0); pauldron.rotation.z = -s * 0.22;
    const pTrim = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.07, 0.48), gold);
    pTrim.position.set(s * 0.06, -0.05, 0); pTrim.rotation.z = -s * 0.22;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.24, 4), gold);
    spike.position.set(s * 0.16, 0.22, 0); spike.rotation.z = -s * 0.38;
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.32, 0.22), steelDark);
    upper.position.y = -0.2;
    const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.25), steelBright);
    gauntlet.position.y = -0.46;
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.27), gold);
    cuff.position.y = -0.32;
    ag.add(pauldron, pTrim, spike, upper, gauntlet, cuff);
    return ag;
  };
  const armR = mkArm(1), armL = mkArm(-1);
  g.add(armR, armL);

  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { armR, armL, legR, legL, body: chest, cape } };
}

/* ---------- 苍穹游侠独立建模（翠绿游侠服 + 羽帽 + 箭袋 + 披风） ---------- */
function buildRangerHero() {
  const g = new THREE.Group();
  const skin = mat(0xf2c9a0);
  const coat = mat(0x217a4b, { roughness: 0.85 });
  const coatDark = mat(0x165234, { roughness: 0.9 });
  const leather = mat(0x6b4423, { roughness: 0.85 });
  const gold = mat(0xe8c15a, { metalness: 0.65, roughness: 0.35 });
  const eyeM = mat(0x1a202c);
  const featherM = mat(0x7ef9ff, { emissive: 0x38bdf8, emissiveIntensity: 0.8 });

  // 纤细躯干 + 皮质斜背带 + 腰带
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.28), coat);
  body.position.y = 1.04; g.add(body);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.1, 0.31), leather);
  belt.position.y = 0.78; g.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.33), gold);
  buckle.position.y = 0.78; g.add(buckle);
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.31), leather);
  strap.position.set(0, 1.05, 0); strap.rotation.z = 0.52; g.add(strap);
  // 围巾领口
  const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.34), coatDark);
  scarf.position.y = 1.34; g.add(scarf);

  // 头部 + 双眼 + 斜檐游侠羽帽
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.32), skin);
  head.position.y = 1.56; g.add(head);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.03), eyeM);
    eye.position.set(s * 0.085, 1.58, 0.16); g.add(eye);
  }
  const hatG = new THREE.Group();
  hatG.position.set(0, 1.74, 0);
  hatG.rotation.set(-0.08, 0, -0.14);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.05, 7), coatDark);
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.44, 6), coat);
  crown.position.set(0, 0.22, -0.03); crown.rotation.x = -0.22;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.06, 6), gold);
  band.position.y = 0.05;
  const feather = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.44, 0.12), featherM);
  feather.position.set(0.24, 0.28, -0.04); feather.rotation.z = -0.45;
  hatG.add(brim, crown, band, feather);
  g.add(hatG);

  // 背后斜挂箭袋 + 露出箭羽
  const quiver = new THREE.Group();
  quiver.position.set(-0.18, 1.12, -0.22);
  quiver.rotation.z = -0.38;
  const qBody = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.62, 6), leather);
  quiver.add(qBody);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.26, 4), mat(0xf1e5c8));
    shaft.position.set(Math.cos(a) * 0.04, 0.36, Math.sin(a) * 0.04);
    const fletch = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.015), featherM);
    fletch.position.y = 0.1; shaft.add(fletch);
    quiver.add(shaft);
  }
  g.add(quiver);

  // 游侠披风（跑动时飘动）
  const capeGeo = new THREE.BoxGeometry(0.52, 0.85, 0.04).translate(0, -0.42, 0);
  const cape = new THREE.Mesh(capeGeo, coatDark);
  cape.position.set(0, 1.32, -0.17);
  cape.rotation.x = 0.22;
  g.add(cape);

  // 四肢
  const legGeo = new THREE.BoxGeometry(0.15, 0.72, 0.17).translate(0, -0.36, 0);
  const bootGeo = new THREE.BoxGeometry(0.17, 0.28, 0.22).translate(0, -0.58, 0.02);
  const legR = new THREE.Group(); legR.position.set(0.13, 0.72, 0);
  legR.add(new THREE.Mesh(legGeo, mat(0x2d3a34)), new THREE.Mesh(bootGeo, leather));
  const legL = new THREE.Group(); legL.position.set(-0.13, 0.72, 0);
  legL.add(new THREE.Mesh(legGeo, mat(0x2d3a34)), new THREE.Mesh(bootGeo, leather));
  g.add(legR, legL);

  const armGeo = new THREE.BoxGeometry(0.13, 0.54, 0.15).translate(0, -0.27, 0);
  const armR = new THREE.Mesh(armGeo, coat); armR.position.set(0.32, 1.28, 0);
  const armL = new THREE.Mesh(armGeo, coat); armL.position.set(-0.32, 1.28, 0);
  g.add(armR, armL);

  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { armR, armL, legR, legL, body, cape } };
}

/* ---------- 星穹法师独立建模（紫金长袍 + 尖顶法帽 + 悬浮星环） ---------- */
function buildMageHero() {
  const g = new THREE.Group();
  const skin = mat(0xf4d4b4);
  const robe = mat(0x4c2482, { roughness: 0.85 });
  const robeDeep = mat(0x2e1354, { roughness: 0.9 });
  const gold = mat(0xf5c84c, { metalness: 0.7, roughness: 0.3 });
  const glow = new THREE.MeshStandardMaterial({
    color: 0xc084fc, emissive: 0xa855f7, emissiveIntensity: 2.0, flatShading: true,
  });
  const eyeM = new THREE.MeshStandardMaterial({
    color: 0x7ef9ff, emissive: 0x38bdf8, emissiveIntensity: 2.5,
  });

  // 长法袍下摆 + 上衣 + 金色披肩
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.48, 0.82, 7), robe);
  skirt.position.y = 0.44; g.add(skirt);
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.49, 0.08, 7), gold);
  hem.position.y = 0.07; g.add(hem);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.56, 0.3), robeDeep);
  body.position.y = 1.08; g.add(body);
  const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.44, 0.2, 6), gold);
  mantle.position.y = 1.3; g.add(mantle);
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), glow);
  gem.position.set(0, 1.28, 0.2); g.add(gem);

  // 头部 + 发光星瞳 + 尖顶巫师帽
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.32), skin);
  head.position.y = 1.56; g.add(head);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.055, 0.03), eyeM);
    eye.position.set(s * 0.085, 1.58, 0.16); g.add(eye);
  }
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.54, 0.06, 8), robeDeep);
  brim.position.y = 1.74; g.add(brim);
  const hatBase = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.52, 7), robe);
  hatBase.position.set(0, 2.0, -0.02); hatBase.rotation.x = -0.15; g.add(hatBase);
  const hatTip = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 6), robe);
  hatTip.position.set(0, 2.34, -0.16); hatTip.rotation.x = -0.58; g.add(hatTip);
  const hatBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.31, 0.07, 7), gold);
  hatBand.position.y = 1.8; g.add(hatBand);

  // 背后悬浮旋转星环 + 双肩法力晶球
  const runeRing = new THREE.Group();
  runeRing.position.set(0, 1.38, -0.34);
  const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.026, 6, 18), glow);
  runeRing.add(ringMesh);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const node = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), glow);
    node.position.set(Math.cos(a) * 0.46, Math.sin(a) * 0.46, 0);
    runeRing.add(node);
  }
  g.add(runeRing);

  // 宽袖手臂 + 隐约靴子
  const armGeo = new THREE.CylinderGeometry(0.08, 0.14, 0.56, 6).translate(0, -0.28, 0);
  const armR = new THREE.Mesh(armGeo, robe); armR.position.set(0.34, 1.3, 0);
  const armL = new THREE.Mesh(armGeo, robe); armL.position.set(-0.34, 1.3, 0);
  g.add(armR, armL);

  const legGeo = new THREE.BoxGeometry(0.14, 0.3, 0.18).translate(0, -0.15, 0);
  const legR = new THREE.Mesh(legGeo, robeDeep); legR.position.set(0.12, 0.3, 0);
  const legL = new THREE.Mesh(legGeo, robeDeep); legL.position.set(-0.12, 0.3, 0);
  g.add(legR, legL);

  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { armR, armL, legR, legL, body, runeRing } };
}

/* ---------- 史莱姆 ---------- */
export function buildSlime(scale = 1, guardian = false) {
  const glb = instantiateGLB(guardian ? 'guardian_slime' : 'slime');
  if (glb) { glb.scale.setScalar(scale); return { group: glb, parts: findParts(glb, ['body']) }; }

  const g = new THREE.Group();
  const color = guardian ? 0xb04ad4 : 0x6fc24f;
  const bodyMat = mat(color, { transparent: true, opacity: 0.94, roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 1), bodyMat);
  body.scale.set(1, 0.78, 1); body.position.y = 0.5; g.add(body);

  const eyeMat = mat(0x1c2733);
  const eyeGeo = new THREE.SphereGeometry(0.075, 6, 5);
  const e1 = new THREE.Mesh(eyeGeo, eyeMat); e1.position.set(0.2, 0.62, 0.5);
  const e2 = new THREE.Mesh(eyeGeo, eyeMat); e2.position.set(-0.2, 0.62, 0.5);
  g.add(e1, e2);

  const spikeMat = mat(guardian ? 0x7d2fa0 : 0x3f8f2e);
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 4), spikeMat);
    const a = (i / 5) * Math.PI * 2;
    s.position.set(Math.cos(a) * 0.34, 0.86, Math.sin(a) * 0.34);
    s.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
    g.add(s);
  }
  g.scale.setScalar(scale);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { body } };
}

/* ---------- 石魔像 ---------- */
export function buildGolem(scale = 1, guardian = false) {
  const glb = instantiateGLB(guardian ? 'guardian_golem' : 'golem');
  if (glb) { glb.scale.setScalar(scale); return { group: glb, parts: findParts(glb, ['armR', 'armL', 'legR', 'legL', 'core']) }; }

  const g = new THREE.Group();
  const stone = mat(guardian ? 0x6e5a7e : 0x8a8f98, { roughness: 1 });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xffb23e, emissive: 0xff8c1a, emissiveIntensity: 2.2, flatShading: true });
  coreMat.userData = { keep: true };
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.16),
    coreMat
  );
  core.position.y = 1.05; g.add(core);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.9, 0.6), stone);
  torso.position.y = 1.05; g.add(torso);
  const headM = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.38, 0.42), stone);
  headM.position.y = 1.72; g.add(headM);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffd77a, emissive: 0xffa92e, emissiveIntensity: 2 });
  eyeMat.userData = { keep: true };
  const eg = new THREE.BoxGeometry(0.08, 0.05, 0.03);
  const e1 = new THREE.Mesh(eg, eyeMat); e1.position.set(0.11, 1.74, 0.22);
  const e2 = new THREE.Mesh(eg, eyeMat); e2.position.set(-0.11, 1.74, 0.22);
  g.add(e1, e2);

  const armGeo = new THREE.BoxGeometry(0.26, 0.85, 0.28);
  armGeo.translate(0, -0.4, 0);
  const armR = new THREE.Mesh(armGeo, stone); armR.position.set(0.62, 1.42, 0);
  const armL = new THREE.Mesh(armGeo, stone); armL.position.set(-0.62, 1.42, 0);
  g.add(armR, armL);
  const legGeo = new THREE.BoxGeometry(0.3, 0.6, 0.34);
  legGeo.translate(0, -0.3, 0);
  const legR = new THREE.Mesh(legGeo, stone); legR.position.set(0.24, 0.62, 0);
  const legL = new THREE.Mesh(legGeo, stone); legL.position.set(-0.24, 0.62, 0);
  g.add(legR, legL);

  g.scale.setScalar(scale);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { armR, armL, legR, legL, core } };
}

/* ---------- 风影狼（快速突袭） ---------- */
export function buildWolf(scale = 1) {
  const g = new THREE.Group();
  const fur = mat(0x526072, { roughness: 0.9 });
  const belly = mat(0x8896a6, { roughness: 0.95 });
  const dark = mat(0x2b333e, { roughness: 0.9 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffc857, emissive: 0xffa62b, emissiveIntensity: 2.2 });
  eyeMat.userData = { keep: true };

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, 1.12), fur);
  torso.position.set(0, 0.66, 0); g.add(torso);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.48, 0.45), belly);
  chest.position.set(0, 0.68, 0.38); g.add(chest);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.44), fur);
  head.position.set(0, 0.88, 0.72); g.add(head);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.3), dark);
  snout.position.set(0, 0.8, 1.02); g.add(snout);

  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 4), dark);
    ear.position.set(s * 0.14, 1.14, 0.66); g.add(ear);
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.04), eyeMat);
    eye.position.set(s * 0.11, 0.93, 0.94); g.add(eye);
  }

  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.52).translate(0, 0, -0.24), dark);
  tail.position.set(0, 0.78, -0.54); tail.rotation.x = 0.35; g.add(tail);

  const legGeo = new THREE.BoxGeometry(0.14, 0.48, 0.16).translate(0, -0.24, 0);
  const legFL = new THREE.Mesh(legGeo, dark); legFL.position.set(-0.18, 0.48, 0.4);
  const legFR = new THREE.Mesh(legGeo, dark); legFR.position.set(0.18, 0.48, 0.4);
  const legBL = new THREE.Mesh(legGeo, dark); legBL.position.set(-0.18, 0.48, -0.4);
  const legBR = new THREE.Mesh(legGeo, dark); legBR.position.set(0.18, 0.48, -0.4);
  g.add(legFL, legFR, legBL, legBR);

  g.scale.setScalar(scale);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { legFL, legFR, legBL, legBR, tail } };
}

/* ---------- 暗影蝠（空中俯冲） ---------- */
export function buildBat(scale = 1) {
  const g = new THREE.Group();
  const bodyMat = mat(0x3a2452, { roughness: 0.85 });
  const wingMat = mat(0x5a3280, { roughness: 0.8, side: THREE.DoubleSide });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xff4d6d, emissive: 0xff2a55, emissiveIntensity: 2.5 });
  eyeMat.userData = { keep: true };

  const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), bodyMat);
  body.scale.set(0.95, 1.05, 1.15); g.add(body);

  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 4), bodyMat);
    ear.position.set(s * 0.16, 0.36, 0.05); ear.rotation.z = -s * 0.25; g.add(ear);
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.05), eyeMat);
    eye.position.set(s * 0.12, 0.08, 0.34); g.add(eye);
  }

  const mkWing = (s) => {
    const wg = new THREE.Group();
    wg.position.set(s * 0.24, 0.04, 0);
    const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.03, 0.38).translate(s * 0.34, 0, -0.04), wingMat);
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 0.28).translate(s * 0.84, -0.04, -0.1), wingMat);
    p2.rotation.z = -s * 0.2;
    wg.add(p1, p2);
    return wg;
  };
  const wingL = mkWing(-1), wingR = mkWing(1);
  g.add(wingL, wingR);

  g.scale.setScalar(scale);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { wingL, wingR, body } };
}

/* ---------- 焰灵法师（远程火球） ---------- */
export function buildMage(scale = 1) {
  const g = new THREE.Group();
  const robe = mat(0x4c1d3d, { roughness: 0.9 });
  const trim = mat(0xd4a24a, { metalness: 0.5, roughness: 0.4 });
  const face = mat(0x16121f, { roughness: 1 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffae42, emissive: 0xff7b00, emissiveIntensity: 2.6 });
  eyeMat.userData = { keep: true };

  const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.35, 6), robe);
  skirt.position.y = 0.72; g.add(skirt);
  const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.16, 6), trim);
  sash.position.y = 1.1; g.add(sash);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 0.34), face);
  head.position.y = 1.54; g.add(head);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.04), eyeMat);
    eye.position.set(s * 0.09, 1.56, 0.17); g.add(eye);
  }

  // 尖顶巫师帽
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.52, 0.07, 7), robe);
  brim.position.y = 1.74; g.add(brim);
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.68, 6), robe);
  hat.position.set(0, 2.08, -0.04); hat.rotation.x = -0.18; g.add(hat);

  // 悬浮法杖 + 火球
  const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.6, 5), trim);
  staff.position.set(0.56, 1.1, 0.15); g.add(staff);
  const orbMat = new THREE.MeshStandardMaterial({ color: 0xffc857, emissive: 0xff5a1f, emissiveIntensity: 2.4, flatShading: true });
  orbMat.userData = { keep: true };
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), orbMat);
  orb.position.set(0.56, 2.02, 0.15); g.add(orb);

  g.scale.setScalar(scale);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, parts: { orb, staff } };
}

/* ---------- 世界首领（Boss） ---------- */
export function buildBoss(variant = 'inferno', scale = 2.1) {
  const palettes = {
    frost:   { body: 0x3b6e8c, armor: 0x7fd4ff, glow: 0x67e8f9, eye: 0xcffafe },
    shadow:  { body: 0x2b1e3d, armor: 0x6b3fa0, glow: 0xc084fc, eye: 0xf43f5e },
    inferno: { body: 0x4a221d, armor: 0x8f3422, glow: 0xff6b2b, eye: 0xffd166 },
  };
  const pal = palettes[variant] || palettes.inferno;
  const g = new THREE.Group();
  const bodyM = mat(pal.body, { roughness: 0.9 });
  const armorM = mat(pal.armor, { metalness: 0.45, roughness: 0.45 });
  const glowM = new THREE.MeshStandardMaterial({
    color: pal.glow, emissive: pal.glow, emissiveIntensity: 2.2, flatShading: true,
  });
  glowM.userData = { keep: true };
  const eyeM = new THREE.MeshStandardMaterial({
    color: pal.eye, emissive: pal.eye, emissiveIntensity: 2.8,
  });
  eyeM.userData = { keep: true };

  // 躯干与胸甲核心
  const torso = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.35, 0.85), bodyM);
  torso.position.y = 1.45; g.add(torso);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.6, 0.92), armorM);
  chest.position.y = 1.72; g.add(chest);
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), glowM);
  core.position.set(0, 1.65, 0.48); g.add(core);

  // 头部与王冠角
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.58, 0.62), bodyM);
  head.position.y = 2.42; g.add(head);
  for (const s of [-1, 1]) {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.72, 4), armorM);
    horn.position.set(s * 0.34, 2.82, 0.04);
    horn.rotation.z = -s * 0.38;
    horn.rotation.x = 0.2;
    g.add(horn);
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.05), eyeM);
    eye.position.set(s * 0.16, 2.46, 0.32); g.add(eye);
    // 肩甲
    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.65), armorM);
    pauldron.position.set(s * 0.9, 2.02, 0); g.add(pauldron);
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.5, 4), glowM);
    spike.position.set(s * 0.96, 2.38, 0); spike.rotation.z = -s * 0.3; g.add(spike);
  }

  // 四肢
  const armGeo = new THREE.BoxGeometry(0.38, 1.25, 0.4).translate(0, -0.58, 0);
  const armR = new THREE.Mesh(armGeo, bodyM); armR.position.set(0.92, 1.9, 0);
  const armL = new THREE.Mesh(armGeo, bodyM); armL.position.set(-0.92, 1.9, 0);
  // 右手巨刃/法锤
  const mace = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), glowM);
  mace.position.set(0, -1.25, 0.12);
  armR.add(mace);
  g.add(armR, armL);

  const legGeo = new THREE.BoxGeometry(0.42, 0.85, 0.46).translate(0, -0.42, 0);
  const legR = new THREE.Mesh(legGeo, bodyM); legR.position.set(0.36, 0.85, 0);
  const legL = new THREE.Mesh(legGeo, bodyM); legL.position.set(-0.36, 0.85, 0);
  g.add(legR, legL);

  // 脚下首领光环
  const aura = new THREE.Mesh(
    new THREE.RingGeometry(1.15, 1.55, 36).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: pal.glow, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  aura.position.y = 0.06;
  g.add(aura);

  g.scale.setScalar(scale);
  g.traverse((o) => { if (o.isMesh && o !== aura) o.castShadow = true; });
  return { group: g, parts: { armR, armL, legR, legL, core, aura } };
}

/* ---------- 圣殿 ---------- */
export function buildShrine() {
  const glb = instantiateGLB('shrine');
  if (glb) {
    return { group: glb, parts: { crystal: glb.getObjectByName('crystal') || null } };
  }
  const g = new THREE.Group();
  const stone = mat(0xa8a29a, { roughness: 1 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.9, 0.55, 8), stone);
  base.position.y = 0.27; base.receiveShadow = true; g.add(base);
  const step = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.9, 0.4, 8), stone);
  step.position.y = 0.72; g.add(step);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.3 + (i % 2) * 0.5, 0.5), stone);
    pillar.position.set(Math.cos(a) * 3.1, 1.4, Math.sin(a) * 3.1);
    pillar.rotation.y = -a;
    pillar.castShadow = true;
    g.add(pillar);
  }
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.8, 1.5, 6), stone);
  pedestal.position.y = 1.6; pedestal.castShadow = true; g.add(pedestal);

  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.62),
    new THREE.MeshStandardMaterial({
      color: 0x67e8f9, emissive: 0x22d3ee, emissiveIntensity: 0.35,
      flatShading: true, transparent: true, opacity: 0.92,
    })
  );
  crystal.position.y = 3.15; crystal.name = 'crystal';
  g.add(crystal);
  return { group: g, parts: { crystal } };
}

/* ---------- 中央灯塔 ---------- */
export function buildBeacon() {
  const glb = instantiateGLB('beacon');
  if (glb) return { group: glb, parts: { crystal: glb.getObjectByName('crystal') || null } };
  const g = new THREE.Group();
  const stone = mat(0x9aa0ad, { roughness: 1 });
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.6, 9, 7), stone);
  tower.position.y = 4.5; tower.castShadow = true; g.add(tower);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 1.7, 0.8, 7), stone);
  rim.position.y = 9.2; g.add(rim);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.34, 2.6, 4), stone);
    spike.position.set(Math.cos(a) * 1.9, 10.2, Math.sin(a) * 1.9);
    g.add(spike);
  }
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.05),
    new THREE.MeshStandardMaterial({
      color: 0xffd166, emissive: 0xff9d1a, emissiveIntensity: 0.25,
      flatShading: true, transparent: true, opacity: 0.94,
    })
  );
  crystal.position.y = 11.1; crystal.name = 'crystal';
  g.add(crystal);
  return { group: g, parts: { crystal } };
}

/* ---------- 光灵 ---------- */
export function buildMote() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.22, 0),
    new THREE.MeshStandardMaterial({ color: 0xfff7ae, emissive: 0xffe066, emissiveIntensity: 2.4, flatShading: true })
  );
  g.add(core);
  const halo = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.4, 0),
    new THREE.MeshBasicMaterial({ color: 0xffe98a, transparent: true, opacity: 0.18, depthWrite: false })
  );
  g.add(halo);
  return { group: g, parts: { core, halo } };
}

/* ---------- 风灵鹿坐骑（B 键召唤，青碧雪白身躯 + 发光鎏金双角 + 四足奔跑动画） ---------- */
export function buildWindStag() {
  const g = new THREE.Group();
  const coat = mat(0xdff7f5, { roughness: 0.65, emissive: 0x1a5f6b, emissiveIntensity: 0.18 });
  const teal = mat(0x38bdf8, { emissive: 0x22d3ee, emissiveIntensity: 0.85, roughness: 0.35 });
  const gold = mat(0xffd166, { metalness: 0.7, roughness: 0.25, emissive: 0xd99b26, emissiveIntensity: 0.7 });
  const saddleM = mat(0x2a405c, { roughness: 0.7 });
  const hoofM = mat(0x1f2d3d, { roughness: 0.5 });

  // 修长躯干 + 发光风脊纹 + 鞍座
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.62, 1.72), coat);
  body.position.set(0, 1.18, 0); g.add(body);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.56, 0.64), coat);
  chest.position.set(0, 1.24, 0.56); g.add(chest);
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 1.5), teal);
  ridge.position.set(0, 1.51, -0.05); g.add(ridge);
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.12, 0.68), saddleM);
  saddle.position.set(0, 1.52, -0.06); g.add(saddle);
  const saddleTrim = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.06, 0.72), gold);
  saddleTrim.position.set(0, 1.5, -0.06); g.add(saddleTrim);

  // 优雅抬起的长颈 + 鹿首 + 发光眸 + 树枝状鎏金鹿角
  const neck = new THREE.Group();
  neck.position.set(0, 1.42, 0.76);
  const neckMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.78, 0.4), coat);
  neckMesh.position.set(0, 0.34, 0.12); neckMesh.rotation.x = 0.28; neck.add(neckMesh);
  const mane = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, 0.18), teal);
  mane.position.set(0, 0.36, -0.05); mane.rotation.x = 0.28; neck.add(mane);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.58), coat);
  head.position.set(0, 0.74, 0.34); neck.add(head);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.3), coat);
  snout.position.set(0, 0.67, 0.66); neck.add(snout);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.09), teal);
    eye.position.set(s * 0.19, 0.78, 0.42); neck.add(eye);
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 4), coat);
    ear.position.set(s * 0.2, 0.94, 0.14); ear.rotation.z = -s * 0.6; neck.add(ear);
    // 分叉鎏金鹿角
    const horn1 = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.045, 0.68, 5), gold);
    horn1.position.set(s * 0.18, 1.15, 0.14); horn1.rotation.z = -s * 0.42; horn1.rotation.x = -0.2; neck.add(horn1);
    const horn2 = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.032, 0.42, 5), gold);
    horn2.position.set(s * 0.36, 1.38, 0.22); horn2.rotation.z = -s * 0.15; horn2.rotation.x = 0.35; neck.add(horn2);
    const horn3 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.028, 0.32, 5), gold);
    horn3.position.set(s * 0.26, 1.46, 0.02); horn3.rotation.z = -s * 0.55; neck.add(horn3);
  }
  g.add(neck);

  // 胸前悬浮风晶核 + 发光尾巴
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), teal);
  core.position.set(0, 1.24, 0.98); g.add(core);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.72, 5), teal);
  tail.position.set(0, 1.28, -1.04); tail.rotation.x = -1.05; g.add(tail);

  // 四条修长鹿腿（带关节锚点）
  const mkLeg = (x, z) => {
    const lg = new THREE.Group();
    lg.position.set(x, 0.95, z);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.5, 0.2), coat);
    upper.position.y = -0.24; lg.add(upper);
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.14), coat);
    lower.position.y = -0.68; lg.add(lower);
    const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.12, 0.18), hoofM);
    hoof.position.y = -0.9; lg.add(hoof);
    const fetlock = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.16), teal);
    fetlock.position.y = -0.8; lg.add(fetlock);
    return lg;
  };
  const legFL = mkLeg(-0.28, 0.62), legFR = mkLeg(0.28, 0.62);
  const legBL = mkLeg(-0.28, -0.62), legBR = mkLeg(0.28, -0.62);
  g.add(legFL, legFR, legBL, legBR);

  // 脚下风环光晕
  const aura = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.15, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x5ef2a8, transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  aura.position.y = 0.08;
  g.add(aura);

  g.traverse((o) => { if (o.isMesh && o !== aura) o.castShadow = true; });
  return { group: g, parts: { neck, core, tail, aura, legFL, legFR, legBL, legBR } };
}

/* ---------- 篝火营地 + 流浪商人 NPC ---------- */
export function buildCampfireHub() {
  const g = new THREE.Group();
  const stoneM = mat(0x7c808a, { roughness: 0.96 });
  const woodM = mat(0x6b4226, { roughness: 0.92 });
  const tentM = mat(0xd99b52, { roughness: 0.85 });
  const tentTrim = mat(0x9e2a2b, { roughness: 0.85 });

  // 石头火坑环
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), stoneM);
    s.scale.set(1.1, 0.65, 1.0);
    s.position.set(Math.cos(a) * 1.05, 0.16, Math.sin(a) * 1.05);
    g.add(s);
  }
  // 交叉柴火原木
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.5, 6), woodM);
    log.position.y = 0.2;
    log.rotation.z = Math.PI / 2 - 0.18;
    log.rotation.y = (i / 3) * Math.PI;
    g.add(log);
  }
  // 多层动态火焰锥 + 温暖火光 PointLight
  const flameOuter = new THREE.Mesh(
    new THREE.ConeGeometry(0.55, 1.35, 6),
    new THREE.MeshBasicMaterial({ color: 0xff6b2b, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  flameOuter.position.y = 0.78;
  const flameInner = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.92, 5),
    new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  flameInner.position.y = 0.64;
  const light = new THREE.PointLight(0xffa94d, 14, 28, 1.4);
  light.position.set(0, 1.8, 0);
  g.add(flameOuter, flameInner, light);

  // 营地休憩范围暖环
  const healRing = new THREE.Mesh(
    new THREE.RingGeometry(5.9, 6.25, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffb703, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  healRing.position.y = 0.1;
  g.add(healRing);

  // 尖顶小帐篷（在火堆后侧）
  const tent = new THREE.Group();
  tent.position.set(-3.2, 0, -2.6);
  tent.rotation.y = 0.65;
  const canvas = new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.5, 4), tentM);
  canvas.position.y = 1.25; canvas.rotation.y = Math.PI / 4; tent.add(canvas);
  const trim = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.9, 5), woodM);
  trim.position.y = 1.45; tent.add(trim);
  const pennant = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.28, 0.04), tentTrim);
  pennant.position.set(0.35, 2.75, 0); tent.add(pennant);
  g.add(tent);

  // 流浪商人 NPC（火堆旁，戴草帽背大货箱，头顶金菱标）
  const npc = new THREE.Group();
  npc.position.set(2.3, 0, -0.8);
  npc.rotation.y = -0.5;
  const cloak = mat(0x2a6f6b, { roughness: 0.85 });
  const skin = mat(0xf0c29e, { roughness: 0.85 });
  const hatM = mat(0xd4a359, { roughness: 0.9 });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 1.25, 6), cloak);
  torso.position.y = 0.65; npc.add(torso);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skin);
  head.position.y = 1.46; npc.add(head);
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.28, 8), hatM);
  hat.position.y = 1.72; npc.add(hat);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.68, 0.36), woodM);
  pack.position.set(0, 0.95, -0.35); npc.add(pack);
  const marker = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.22, 0),
    new THREE.MeshBasicMaterial({ color: 0xffd166, fog: false })
  );
  marker.position.y = 2.45; npc.add(marker);
  g.add(npc);

  g.traverse((o) => { if (o.isMesh && o !== flameOuter && o !== flameInner && o !== healRing && o !== marker) o.castShadow = true; });
  return { group: g, parts: { flameOuter, flameInner, light, healRing, marker, npc } };
}

/* ---------- 限时战斗挑战石碑 ---------- */
export function buildObelisk() {
  const g = new THREE.Group();
  const dark = mat(0x2a2438, { roughness: 0.72, metalness: 0.25 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.85, 0.6, 6), dark);
  base.position.y = 0.3; g.add(base);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.92, 4.2, 4), dark);
  shaft.position.y = 2.5; g.add(shaft);
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.58, 0),
    new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 1.8, flatShading: true })
  );
  crystal.position.y = 5.35; g.add(crystal);
  const ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(1.9, 2.25, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  ringMesh.position.y = 0.14; g.add(ringMesh);
  g.traverse((o) => { if (o.isMesh && o !== ringMesh) o.castShadow = true; });
  return { group: g, parts: { crystal, ringMesh } };
}

function findParts(root, names) {
  const parts = {};
  for (const n of names) parts[n] = root.getObjectByName(n) || null;
  return parts;
}
