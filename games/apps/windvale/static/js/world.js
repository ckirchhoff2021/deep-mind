/* 云野纪 · WINDVALE — 世界模块
 * 程序化低多边形地形、六大生态群系、古老地标、上升气流风场、水面、天空穹顶、昼夜循环、环境氛围粒子与多样植被。
 */
import * as THREE from 'three';
import { mat } from './assets.js';

export const WORLD_SIZE = 900;
export const HALF = WORLD_SIZE / 2;
export const WATER_LEVEL = 2.0;
export const DAY_LENGTH = 300; // 秒 / 完整昼夜

/* ---------- 生态区域定义 ---------- */
export const BIOMES = {
  meadow: {
    id: 'meadow', name: '风语青原', en: 'WINDWHISPER MEADOW',
    sub: '微风拂过青草与野花，冒险从这里启程',
    grass1: 0x7ec850, grass2: 0x4e8c3a, rock: 0x8d8d93,
    mapLow: [112, 182, 82], mapMid: [78, 134, 62],
    fogTint: 0xcfeaff, particle: 0xfff3a8, accent: '#8affc1',
  },
  lake: {
    id: 'lake', name: '镜湖琉璃谷', en: 'MIRROR LAKE GLADE',
    sub: '碧水如镜，寒晶在湖畔低语',
    grass1: 0x58c4a6, grass2: 0x3b8f8c, rock: 0x7e99a8,
    mapLow: [82, 178, 160], mapMid: [58, 136, 132],
    fogTint: 0xbff2ff, particle: 0x80f2ff, accent: '#7ef9ff',
  },
  autumn: {
    id: 'autumn', name: '绯枫幽林', en: 'CRIMSON AUTUMN WOODS',
    sub: '红枫漫山，暗影在古树深处蛰伏',
    grass1: 0xc97b36, grass2: 0x8f432c, rock: 0x75666e,
    mapLow: [192, 118, 56], mapMid: [142, 68, 46],
    fogTint: 0xffd7b5, particle: 0xff8a4c, accent: '#ff9f68',
  },
  frost: {
    id: 'frost', name: '霜脊雪域', en: 'FROSTSPINE HIGHLANDS',
    sub: '凛风卷雪，冰晶铸就群峰之巅',
    grass1: 0xd6e8f2, grass2: 0x9ec4db, rock: 0x8a9eb0,
    mapLow: [204, 224, 236], mapMid: [152, 186, 208],
    fogTint: 0xdceeff, particle: 0xffffff, accent: '#a5f3fc',
  },
  ember: {
    id: 'ember', name: '赤岩烬土', en: 'EMBER CANYON',
    sub: '焦岩与余烬交织，炎魔在此称王',
    grass1: 0x9e4b34, grass2: 0x63332d, rock: 0x524547,
    mapLow: [156, 76, 54], mapMid: [100, 52, 46],
    fogTint: 0xffc7a6, particle: 0xff6b2b, accent: '#ff7a4d',
  },
  star: {
    id: 'star', name: '星语秘境', en: 'STARWHISPER RUINS',
    sub: '远古石阵与星辉长存的静谧高地',
    grass1: 0x6e78b8, grass2: 0x4c4882, rock: 0x7c7896,
    mapLow: [110, 118, 178], mapMid: [76, 72, 128],
    fogTint: 0xd8c8ff, particle: 0xd9a8ff, accent: '#d8b4fe',
  },
  summit: {
    id: 'summit', name: '云顶圣峰', en: 'CLOUDTOP SUMMIT',
    sub: '群山之冠，等待灯塔刺破云层',
    grass1: 0x88b878, grass2: 0x78828a, rock: 0x969aa6,
    mapLow: [134, 152, 146], mapMid: [152, 158, 168],
    fogTint: 0xe6f2ff, particle: 0xffe9a8, accent: '#ffd166',
  },
};

/* ---------- 噪声与地形高度 ---------- */
function hash2(x, y) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}
function smooth(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  const u = smooth(xf), v = smooth(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct) {
  let v = 0, amp = 0.5, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) {
    v += amp * valueNoise(x * f, y * f);
    tot += amp; amp *= 0.5; f *= 2.03;
  }
  return v / tot;
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function rawHeight(x, z) {
  const nx = x * 0.008, nz = z * 0.008;
  let h = (fbm(nx + 13.7, nz + 7.3, 5) - 0.44) * 62;
  h += (fbm(nx * 3.7 + 31.4, nz * 3.7 + 17.9, 3) - 0.5) * 7;
  // 中央主峰（灯塔所在）
  const dc = Math.hypot(x, z);
  h += Math.pow(Math.max(0, 1 - dc / 135), 1.8) * 60;
  // 镜湖盆地（东北，大地图外移）
  const dl = Math.hypot(x - 215, z + 165);
  h -= Math.pow(Math.max(0, 1 - dl / 105), 1.6) * 34;
  // 边缘山脉围合山谷
  const r = Math.max(Math.abs(x), Math.abs(z));
  const rim = clamp((r - 340) / 110, 0, 1);
  h += rim * rim * 52;
  return h;
}

/* 山顶平台：灯塔周围压平成圆形台地，外圈平滑过渡到原山坡 */
const PLATEAU_R = 16, PLATEAU_BLEND = 16;
const PLATEAU_H = rawHeight(0, 0);
export function terrainHeight(x, z) {
  const h = rawHeight(x, z);
  const dc = Math.hypot(x, z);
  if (dc >= PLATEAU_R + PLATEAU_BLEND) return h;
  const t = smoothstep(PLATEAU_R, PLATEAU_R + PLATEAU_BLEND, dc);
  return PLATEAU_H + (h - PLATEAU_H) * t;
}

export function terrainSlope(x, z) {
  const e = 2.0;
  const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return Math.hypot(hx, hz) / (2 * e);
}

/* 群系判定（含轻量边界噪声，避免直线分割） */
export function getBiomeAt(x, z) {
  if (Math.hypot(x, z) < 76) return BIOMES.summit;
  const jitter = (valueNoise(x * 0.012 + 4.1, z * 0.012 - 2.7) - 0.5) * 44;
  const jx = x + jitter, jz = z - jitter * 0.8;
  if (jz < -220 && jx > -140) return BIOMES.frost;
  if (jz > 210 && jx < 105) return BIOMES.star;
  if (jx > 45 && jz >= 10) return BIOMES.ember;
  if (jx > 45 && jz < 10) return BIOMES.lake;
  if (jx < -20 && jz < 18) return BIOMES.autumn;
  return BIOMES.meadow;
}

/* 在标定点附近螺旋搜索可立足的地面（高于水面、坡度平缓） */
export function findLandSpot(x, z, minH = WATER_LEVEL + 1.6, maxSlope = 0.75) {
  if (terrainHeight(x, z) > minH && terrainSlope(x, z) < maxSlope) return { x, z };
  for (let ring = 1; ring <= 8; ring++) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const px = x + Math.cos(a) * ring * 9;
      const pz = z + Math.sin(a) * ring * 9;
      if (Math.abs(px) > HALF - 20 || Math.abs(pz) > HALF - 20) continue;
      if (terrainHeight(px, pz) > minH && terrainSlope(px, pz) < maxSlope) return { x: px, z: pz };
    }
  }
  return { x, z };
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 天空 ---------- */
const SKY = {
  dayTop: new THREE.Color(0x3f92e0), dayHor: new THREE.Color(0xcfeaff),
  nightTop: new THREE.Color(0x060c22), nightHor: new THREE.Color(0x141f42),
  duskTop: new THREE.Color(0x39406e), duskHor: new THREE.Color(0xff9d5c),
};

function makeSky() {
  const geo = new THREE.SphereGeometry(1500, 24, 14);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: {
      topColor: { value: SKY.dayTop.clone() },
      horizonColor: { value: SKY.dayHor.clone() },
      offset: { value: 60 }, exponent: { value: 0.62 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor; uniform vec3 horizonColor;
      uniform float offset; uniform float exponent;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos + vec3(0.0, offset, 0.0)).y;
        float f = pow(max(h, 0.0), exponent);
        gl_FragColor = vec4(mix(horizonColor, topColor, f), 1.0);
      }`,
  });
  return new THREE.Mesh(geo, material);
}

/* ---------- 世界初始化 ---------- */
export function initWorld(G) {
  const { scene } = G;

  /* 地形（六大生态群系混合着色） */
  const seg = 256;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xe8d59e), cSnow = new THREE.Color(0xf4f6f7);
  const cG1 = new THREE.Color(), cG2 = new THREE.Color(), cRock = new THREE.Color(), tmp = new THREE.Color();
  const cBlend = new THREE.Color();
  const sampleBiomeColor = (x, z, h, sl, out) => {
    const b = getBiomeAt(x, z);
    cG1.setHex(b.grass1); cG2.setHex(b.grass2); cRock.setHex(b.rock);
    if (h < WATER_LEVEL + 1.2) {
      out.copy(b.id === 'ember' ? cRock : (b.id === 'frost' ? cSnow : cSand));
    } else if (h < 16) {
      out.copy(cG1).lerp(cG2, clamp((h - 6) / 10, 0, 1));
    } else if (h < 34) {
      out.copy(cG2).lerp(cRock, clamp((h - 16) / 18, 0, 1));
    } else if (h < 52) {
      out.copy(b.id === 'frost' ? cSnow : cRock);
    } else {
      out.copy(cRock).lerp(cSnow, clamp((h - 52) / 14, 0, 1));
    }
    if (sl > 0.9 && h > WATER_LEVEL + 2) out.lerp(cRock, clamp((sl - 0.9) * 1.4, 0, 0.85));
  };

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = terrainHeight(x, z);
    pos.setY(i, h);
    const sl = terrainSlope(x, z);
    sampleBiomeColor(x, z, h, sl, tmp);
    // 4 点邻域采样平滑过渡群系边缘色
    const step = 18;
    const b0 = getBiomeAt(x, z).id;
    if (
      getBiomeAt(x + step, z).id !== b0 || getBiomeAt(x - step, z).id !== b0 ||
      getBiomeAt(x, z + step).id !== b0 || getBiomeAt(x, z - step).id !== b0
    ) {
      sampleBiomeColor(x + step, z, h, sl, cBlend); tmp.lerp(cBlend, 0.16);
      sampleBiomeColor(x - step, z, h, sl, cBlend); tmp.lerp(cBlend, 0.16);
      sampleBiomeColor(x, z + step, h, sl, cBlend); tmp.lerp(cBlend, 0.16);
      sampleBiomeColor(x, z - step, h, sl, cBlend); tmp.lerp(cBlend, 0.16);
    }
    const j = (hash2(x * 0.7, z * 0.7) - 0.5) * 0.06;
    colors[i * 3] = clamp(tmp.r + j, 0, 1);
    colors[i * 3 + 1] = clamp(tmp.g + j, 0, 1);
    colors[i * 3 + 2] = clamp(tmp.b + j, 0, 1);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const terrain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0,
  }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  /* 水面 */
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD_SIZE * 1.2, WORLD_SIZE * 1.2, 40, 40),
    new THREE.MeshStandardMaterial({
      color: 0x3ba8d8, transparent: true, opacity: 0.82,
      roughness: 0.28, metalness: 0.22, flatShading: true,
    })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_LEVEL;
  water.receiveShadow = true;
  scene.add(water);
  const wpos = water.geometry.attributes.position;
  const wbase = Float32Array.from(wpos.array);

  /* 天空与日月星 */
  const sky = makeSky();
  scene.add(sky);
  const sunMesh = new THREE.Mesh(
    new THREE.SphereGeometry(34, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffe9a8, fog: false })
  );
  const moonMesh = new THREE.Mesh(
    new THREE.SphereGeometry(24, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xdfe8ff, fog: false })
  );
  scene.add(sunMesh, moonMesh);

  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(1100 * 3);
  for (let i = 0; i < 1100; i++) {
    const a = Math.random() * Math.PI * 2;
    const y = Math.random() * 0.85 + 0.08;
    const rr = Math.sqrt(1 - y * y);
    starPos[i * 3] = Math.cos(a) * rr * 1350;
    starPos[i * 3 + 1] = y * 1350;
    starPos[i * 3 + 2] = Math.sin(a) * rr * 1350;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xcfe0ff, size: 2.3, sizeAttenuation: false, transparent: true, opacity: 0, fog: false,
  }));
  scene.add(stars);

  /* 光照 */
  const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x3e5a34, 0.92);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2d4, 2.45);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -85; sun.shadow.camera.right = 85;
  sun.shadow.camera.top = 85; sun.shadow.camera.bottom = -85;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 500;
  sun.shadow.bias = -0.0006;
  scene.add(sun, sun.target);

  /* 云 */
  const clouds = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, flatShading: true, transparent: true, opacity: 0.88, roughness: 1,
  });
  for (let i = 0; i < 16; i++) {
    const c = new THREE.Group();
    const n = 3 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(6 + Math.random() * 7, 0), cloudMat);
      m.position.set((Math.random() - 0.5) * 22, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 12);
      m.scale.y = 0.45;
      c.add(m);
    }
    c.position.set((Math.random() - 0.5) * WORLD_SIZE * 1.4, 88 + Math.random() * 34, (Math.random() - 0.5) * WORLD_SIZE * 1.4);
    c.userData.speed = 1.2 + Math.random() * 1.6;
    clouds.add(c);
  }
  scene.add(clouds);

  /* 植被与群系地标 */
  G.colliders = G.colliders || [];
  const veg = plantVegetation(scene);
  buildLandmarks(scene, G.colliders);
  const updrafts = buildWindUpdrafts(scene);
  const ambient = buildAmbientParticles(scene);

  G.world = {
    terrain, water, wpos, wbase, sky, sunMesh, moonMesh, stars,
    hemi, sun, clouds, veg, updrafts, ambient,
    time: 0.09, // 清晨出发
    dayF: 1,
    fog: new THREE.Fog(0xcfeaff, 100, 560),
    fogTint: new THREE.Color(0xcfeaff),
  };
  scene.fog = G.world.fog;
}

/* ---------- 群系多样化植被与自然奇观 ---------- */
function plantVegetation(scene) {
  const rand = seeded(20260405);
  const dummy = new THREE.Object3D();
  const spots = {
    pine: [], snowPine: [], round: [], autumnRed: [], autumnGold: [], charred: [],
    rock: [], basalt: [], crystalIce: [], crystalEmber: [], crystalStar: [],
    grass: [], flower: [], mushroom: [],
  };

  let guard = 0;
  while (spots.pine.length + spots.snowPine.length + spots.charred.length < 520 && guard++ < 15000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 70);
    const z = (rand() - 0.5) * (WORLD_SIZE - 70);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 2.2 || h > 42 || terrainSlope(x, z) > 0.64) continue;
    if (Math.hypot(x, z) < 46) continue;
    const b = getBiomeAt(x, z).id;
    const item = { x, z, h, s: 0.8 + rand() * 1.15, r: rand() * Math.PI * 2 };
    if (b === 'frost' || h > 36) spots.snowPine.push(item);
    else if (b === 'ember') { if (rand() < 0.45) spots.charred.push(item); }
    else if (b === 'autumn') { (rand() < 0.55 ? spots.autumnRed : spots.autumnGold).push(item); }
    else spots.pine.push(item);
  }

  guard = 0;
  while (spots.round.length + spots.autumnRed.length + spots.autumnGold.length < 540 && guard++ < 16000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 80);
    const z = (rand() - 0.5) * (WORLD_SIZE - 80);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 2.0 || h > 24 || terrainSlope(x, z) > 0.56) continue;
    if (Math.hypot(x - 215, z + 165) < 105) continue;
    const b = getBiomeAt(x, z).id;
    if (b === 'frost' || b === 'ember') continue;
    const item = { x, z, h, s: 0.82 + rand() * 0.95, r: rand() * Math.PI * 2 };
    if (b === 'autumn') (rand() < 0.55 ? spots.autumnRed : spots.autumnGold).push(item);
    else spots.round.push(item);
  }

  guard = 0;
  while (spots.rock.length + spots.basalt.length < 340 && guard++ < 12000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 50);
    const z = (rand() - 0.5) * (WORLD_SIZE - 50);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 0.6 || terrainSlope(x, z) > 1.1 || Math.hypot(x, z) < PLATEAU_R) continue;
    const b = getBiomeAt(x, z).id;
    const item = { x, z, h, s: 0.55 + rand() * 1.7, r: rand() * Math.PI * 2 };
    if (b === 'ember') spots.basalt.push(item);
    else spots.rock.push(item);
  }

  // 群系特色发光晶簇 & 幽林荧光蘑菇
  guard = 0;
  while (spots.crystalIce.length + spots.crystalEmber.length + spots.crystalStar.length + spots.mushroom.length < 240 && guard++ < 12000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 80);
    const z = (rand() - 0.5) * (WORLD_SIZE - 80);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1.2 || terrainSlope(x, z) > 0.72 || Math.hypot(x, z) < 28) continue;
    const b = getBiomeAt(x, z).id;
    const item = { x, z, h, s: 0.7 + rand() * 1.3, r: rand() * Math.PI * 2 };
    if (b === 'frost' || b === 'lake') spots.crystalIce.push(item);
    else if (b === 'ember') spots.crystalEmber.push(item);
    else if (b === 'star') spots.crystalStar.push(item);
    else if (b === 'autumn') spots.mushroom.push(item);
  }

  guard = 0;
  while (spots.grass.length < 1400 && guard++ < 22000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 60);
    const z = (rand() - 0.5) * (WORLD_SIZE - 60);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1.4 || h > 28 || terrainSlope(x, z) > 0.7) continue;
    const b = getBiomeAt(x, z).id;
    if (b === 'ember' || b === 'frost') continue;
    spots.grass.push({ x, z, h, s: 0.6 + rand() * 0.9, r: rand() * Math.PI * 2 });
  }

  guard = 0;
  const flowerCols = [0xff6b8a, 0xffd166, 0xc792ea, 0xffffff];
  while (spots.flower.length < 440 && guard++ < 15000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 90);
    const z = (rand() - 0.5) * (WORLD_SIZE - 90);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1.8 || h > 20 || terrainSlope(x, z) > 0.52) continue;
    const b = getBiomeAt(x, z).id;
    if (b === 'ember' || b === 'frost') continue;
    spots.flower.push({ x, z, h, s: 0.8 + rand() * 0.55, c: flowerCols[Math.floor(rand() * flowerCols.length)] });
  }

  const mkInst = (geo, material, list, yOff = 0, cast = true) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach((p, i) => {
      dummy.position.set(p.x, p.h + yOff, p.z);
      dummy.rotation.set(0, p.r || 0, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.castShadow = cast;
    im.instanceMatrix.needsUpdate = true;
    scene.add(im);
    return im;
  };

  // 常绿松树
  const pineTrunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.4, 5).translate(0, 0.7, 0);
  const pineLeafGeo = mergeGeoms([
    new THREE.ConeGeometry(1.5, 2.2, 6).translate(0, 2.2, 0),
    new THREE.ConeGeometry(1.15, 1.9, 6).translate(0, 3.4, 0),
    new THREE.ConeGeometry(0.8, 1.6, 6).translate(0, 4.5, 0),
  ]);
  const pineTrunk = mkInst(pineTrunkGeo, mat(0x8b5a2b), spots.pine);
  mkInst(pineLeafGeo, mat(0x2f7a3d), spots.pine);

  // 霜雪松树（雪域/高海拔）
  mkInst(pineTrunkGeo, mat(0x5c4a3d), spots.snowPine);
  mkInst(pineLeafGeo, mat(0xcfe4f0, { roughness: 0.85 }), spots.snowPine);

  // 圆冠绿树
  const roundTrunkGeo = new THREE.CylinderGeometry(0.2, 0.28, 1.7, 5).translate(0, 0.85, 0);
  const roundLeafGeo = new THREE.IcosahedronGeometry(1.35, 0).translate(0, 2.5, 0);
  mkInst(roundTrunkGeo, mat(0x9c6b3c), spots.round);
  mkInst(roundLeafGeo, mat(0x57a05a), spots.round);

  // 绯枫红树 & 鎏金秋树
  mkInst(roundTrunkGeo, mat(0x6b4228), spots.autumnRed);
  mkInst(roundLeafGeo, mat(0xd94e34), spots.autumnRed);
  mkInst(roundTrunkGeo, mat(0x754d2d), spots.autumnGold);
  mkInst(roundLeafGeo, mat(0xe8a42e), spots.autumnGold);

  // 焦木枯树（赤岩烬土）
  const charredGeo = mergeGeoms([
    new THREE.CylinderGeometry(0.14, 0.26, 2.4, 5).translate(0, 1.2, 0),
    new THREE.CylinderGeometry(0.06, 0.12, 1.2, 4).rotateZ(0.65).translate(0.45, 2.0, 0),
    new THREE.CylinderGeometry(0.05, 0.1, 1.0, 4).rotateZ(-0.55).translate(-0.38, 1.7, 0.1),
  ]);
  mkInst(charredGeo, mat(0x2b2426, { roughness: 1 }), spots.charred);

  // 岩石 & 火山玄武岩柱
  mkInst(new THREE.IcosahedronGeometry(0.8, 0).translate(0, 0.3, 0), mat(0x9a9aa2, { roughness: 1 }), spots.rock);
  mkInst(new THREE.CylinderGeometry(0.55, 0.72, 2.4, 6).translate(0, 1.1, 0), mat(0x3a3238, { roughness: 0.95 }), spots.basalt);

  // 冰晶 / 炽晶 / 星晶 簇
  const crystalGeo = mergeGeoms([
    new THREE.ConeGeometry(0.28, 1.5, 5).translate(0, 0.75, 0),
    new THREE.ConeGeometry(0.2, 1.0, 5).rotateZ(0.35).translate(0.28, 0.45, 0.1),
    new THREE.ConeGeometry(0.18, 0.9, 5).rotateZ(-0.3).translate(-0.24, 0.4, -0.1),
  ]);
  mkInst(crystalGeo, mat(0x7ef9ff, { emissive: 0x38bdf8, emissiveIntensity: 0.85, roughness: 0.25, metalness: 0.2 }), spots.crystalIce, 0, false);
  mkInst(crystalGeo, mat(0xff7a2f, { emissive: 0xff4500, emissiveIntensity: 1.1, roughness: 0.3 }), spots.crystalEmber, 0, false);
  mkInst(crystalGeo, mat(0xc084fc, { emissive: 0x9333ea, emissiveIntensity: 1.0, roughness: 0.25 }), spots.crystalStar, 0, false);

  // 幽林发光巨菇
  mkInst(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 5).translate(0, 0.35, 0), mat(0xeadbc8), spots.mushroom, 0, false);
  mkInst(new THREE.ConeGeometry(0.55, 0.45, 7).translate(0, 0.82, 0), mat(0xc084fc, { emissive: 0x7e22ce, emissiveIntensity: 0.7 }), spots.mushroom, 0, false);

  // 草丛 & 花
  mkInst(new THREE.ConeGeometry(0.24, 0.75, 4).translate(0, 0.36, 0), mat(0x8fd460), spots.grass, 0, false);
  for (const col of flowerCols) {
    const list = spots.flower.filter((f) => f.c === col);
    if (!list.length) continue;
    mkInst(new THREE.SphereGeometry(0.14, 5, 4).translate(0, 0.42, 0), mat(col, { roughness: 0.7 }), list, 0, false);
    mkInst(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 3).translate(0, 0.21, 0), mat(0x4e8c3a), list, 0, false);
  }
  return { pineTrunk };
}

/* ---------- 远古遗迹拱门与群系地标 ---------- */
function buildLandmarks(scene, colliders) {
  const stoneM = mat(0x9a9690, { roughness: 0.98 });
  const darkStoneM = mat(0x524b5c, { roughness: 0.95 });
  const glowRuneM = (col) => new THREE.MeshStandardMaterial({
    color: col, emissive: col, emissiveIntensity: 1.6, flatShading: true,
  });

  const arches = [
    { x: -120, z: 110, rot: 0.7, col: 0x7ef9ff },   // 出生点通往主峰古门
    { x: 105,  z: -60, rot: -0.6, col: 0x67e8f9 },  // 镜湖入口拱门
    { x: -175, z: -95, rot: 0.4, col: 0xff9f68 },   // 绯枫幽林古门
    { x: 170,  z: 85,  rot: -0.9, col: 0xff6b2b },  // 赤岩烬土石门
    { x: -55,  z: 225, rot: 0.2, col: 0xc084fc },   // 星语秘境石阵门
    { x: 35,   z: -235, rot: 0.1, col: 0xa5f3fc },  // 霜脊雪域冰门
  ];

  for (const a of arches) {
    const spot = findLandSpot(a.x, a.z, WATER_LEVEL + 1.8, 0.45);
    const y = terrainHeight(spot.x, spot.z);
    const g = new THREE.Group();
    // 柱体向下延伸 2.2m，确保斜坡上两侧石柱始终牢牢扎入地面不悬空
    const pGeo = new THREE.BoxGeometry(0.95, 7.6, 0.95);
    const pL = new THREE.Mesh(pGeo, stoneM); pL.position.set(-2.5, 1.6, 0);
    const pR = new THREE.Mesh(pGeo, stoneM); pR.position.set(2.5, 1.6, 0);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.9, 1.15), darkStoneM);
    beam.position.set(0, 5.6, 0);
    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), glowRuneM(a.col));
    crest.position.set(0, 6.65, 0);
    g.add(pL, pR, beam, crest);
    // 两侧立石灯
    for (const s of [-1, 1]) {
      const rune = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.8, 0.22), glowRuneM(a.col));
      rune.position.set(s * 2.5, 3.0, 0.48);
      g.add(rune);
    }
    g.position.set(spot.x, y - 0.25, spot.z);
    g.rotation.y = a.rot;
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    scene.add(g);
    if (colliders) {
      const cosR = Math.cos(a.rot), sinR = Math.sin(a.rot);
      for (const s of [-1, 1]) {
        colliders.push({ x: spot.x + s * 2.5 * cosR, z: spot.z - s * 2.5 * sinR, r: 0.62 });
      }
    }
  }
}

/* ---------- 上升气流风场（14 处，踏入即御风腾空滑翔） ---------- */
function buildWindUpdrafts(scene) {
  const rawSpots = [
    [-130, 125], [-45, 65], [65, 55], [115, -55], [225, -95],
    [-145, -70], [-235, -120], [35, -175], [85, -265],
    [165, 115], [265, 85], [-45, 235], [-165, 230], [15, -80],
  ];
  const updrafts = [];
  const ringGeo = new THREE.TorusGeometry(2.6, 0.08, 6, 24).rotateX(Math.PI / 2);
  const colGeo = new THREE.CylinderGeometry(2.4, 1.5, 18, 12, 1, true).translate(0, 9, 0);

  for (const [rx, rz] of rawSpots) {
    const sp = findLandSpot(rx, rz, WATER_LEVEL + 1.2, 0.85);
    const y = terrainHeight(sp.x, sp.z);
    const g = new THREE.Group();
    const col = new THREE.Mesh(colGeo, new THREE.MeshBasicMaterial({
      color: 0x7ef9ff, transparent: true, opacity: 0.09,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    g.add(col);
    const rings = [];
    for (let i = 0; i < 4; i++) {
      const rm = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color: 0xbff7ff, transparent: true, opacity: 0.45,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      rm.position.y = i * 4.2;
      g.add(rm);
      rings.push(rm);
    }
    g.position.set(sp.x, y + 0.1, sp.z);
    scene.add(g);
    updrafts.push({ x: sp.x, y, z: sp.z, r: 3.3, h: 20, group: g, rings, phase: Math.random() * 6 });
  }
  return updrafts;
}

/* ---------- 生态氛围环境粒子（随当前群系与昼夜动态切换：萤火/落雪/红叶/火星/星辉） ---------- */
function buildAmbientParticles(scene) {
  const N = 220;
  const pos = new Float32Array(N * 3);
  const seeds = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 70;
    pos[i * 3 + 1] = Math.random() * 22;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 70;
    seeds[i * 3] = Math.random() * Math.PI * 2;
    seeds[i * 3 + 1] = 0.6 + Math.random() * 1.1;
    seeds[i * 3 + 2] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const matP = new THREE.PointsMaterial({
    color: 0xfff3a8, size: 0.34, transparent: true, opacity: 0.72,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
  });
  const points = new THREE.Points(geo, matP);
  points.frustumCulled = false;
  scene.add(points);
  return { points, pos, seeds, count: N, color: new THREE.Color(0xfff3a8) };
}

function mergeGeoms(geos) {
  let total = 0;
  const list = geos.map((g) => g.toNonIndexed());
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  let off = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    off += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

/* ---------- 昼夜、风场与生态粒子更新 ---------- */
const _top = new THREE.Color(), _hor = new THREE.Color(), _fogC = new THREE.Color();
const _sunPos = new THREE.Vector3(), _targetCol = new THREE.Color();

export function updateWorld(G, dt) {
  const w = G.world;
  w.time = (w.time + dt / DAY_LENGTH) % 1;
  const t = w.time;
  const sinA = Math.sin(t * Math.PI * 2);
  const cosA = Math.cos(t * Math.PI * 2);
  const dayF = smoothstep(-0.08, 0.24, sinA);
  w.dayF = dayF;
  const duskF = Math.pow(Math.max(0, 1 - Math.abs(sinA) / 0.32), 2);

  // 当前群系雾色微调
  const pxRaw = G.player ? G.player.group.position.x : 0;
  const pyRaw = G.player ? G.player.group.position.y : 20;
  const pzRaw = G.player ? G.player.group.position.z : 0;
  const biome = getBiomeAt(pxRaw, pzRaw);
  _targetCol.setHex(biome.fogTint);
  w.fogTint.lerp(_targetCol, Math.min(1, dt * 1.4));

  _top.copy(SKY.nightTop).lerp(SKY.dayTop, dayF).lerp(SKY.duskTop, duskF * 0.55);
  _hor.copy(SKY.nightHor).lerp(SKY.dayHor, dayF).lerp(SKY.duskHor, duskF * 0.8);
  w.sky.material.uniforms.topColor.value.copy(_top);
  w.sky.material.uniforms.horizonColor.value.copy(_hor);
  w.fog.color.copy(_fogC.copy(_hor).lerp(_top, 0.35)).lerp(w.fogTint, dayF * 0.26);
  w.fog.near = 100 + dayF * 40;
  w.fog.far = 420 + dayF * 240;

  // 阴影相机位置按网格吸附
  const px = G.player ? Math.round(pxRaw / 2) * 2 : 0;
  const pz = G.player ? Math.round(pzRaw / 2) * 2 : 0;
  _sunPos.set(cosA * 600, sinA * 600, 180);
  w.sunMesh.position.copy(_sunPos);
  w.moonMesh.position.set(-_sunPos.x, -_sunPos.y, -_sunPos.z * 0.6);
  w.sunMesh.visible = sinA > -0.12;
  w.moonMesh.visible = sinA < 0.12;
  w.stars.material.opacity = clamp((0.06 - sinA) * 4, 0, 0.92);

  w.sun.position.set(px + cosA * 120, Math.max(sinA * 120, 8), pz + 46);
  w.sun.target.position.set(px, 0, pz);
  w.sun.intensity = 0.25 + dayF * 2.35;
  w.sun.color.setHSL(0.11 - duskF * 0.04, 0.55 + duskF * 0.35, 0.62 - duskF * 0.1);
  w.hemi.intensity = 0.18 + dayF * 0.86;

  // 水面微波
  const tt = performance.now() * 0.001;
  const arr = w.wpos.array;
  for (let i = 0; i < w.wpos.count; i++) {
    const bx = w.wbase[i * 3], bz = w.wbase[i * 3 + 2];
    arr[i * 3 + 1] = Math.sin(bx * 0.06 + tt * 1.1) * 0.22 + Math.cos(bz * 0.08 + tt * 0.8) * 0.22;
  }
  w.wpos.needsUpdate = true;

  // 云漂移
  for (const c of w.clouds.children) {
    c.position.x += c.userData.speed * dt;
    if (c.position.x > WORLD_SIZE) c.position.x = -WORLD_SIZE;
  }

  // 上升气流动画（几何已 rotateX 置入 XZ 平面，绕 Y 轴水平旋绕）
  if (w.updrafts) {
    for (const u of w.updrafts) {
      u.rings.forEach((rm, idx) => {
        const cyc = ((tt * 1.35 + u.phase + idx * 0.25) % 1);
        rm.position.y = cyc * 17;
        rm.rotation.y = tt * 2.5 + idx;
        rm.scale.setScalar(0.65 + cyc * 0.55);
        rm.material.opacity = Math.sin(cyc * Math.PI) * 0.52;
      });
    }
  }

  // 生态氛围粒子（围绕玩家 70m 盒体循环）
  if (w.ambient && dt > 0) {
    const A = w.ambient;
    const isNight = dayF < 0.35;
    const colHex = isNight ? 0xffe87a : biome.particle;
    A.color.lerp(_targetCol.setHex(colHex), Math.min(1, dt * 2.5));
    A.points.material.color.copy(A.color);
    A.points.material.size = biome.id === 'frost' ? 0.38 : (isNight ? 0.44 : 0.32);
    A.points.material.opacity = isNight ? 0.85 : (biome.id === 'frost' || biome.id === 'ember' ? 0.78 : 0.55);

    const vy = biome.id === 'ember' ? 2.4 : (biome.id === 'frost' ? -2.8 : (biome.id === 'autumn' ? -1.4 : (isNight ? 0.5 : -0.45)));
    const vx = biome.id === 'frost' ? 2.2 : (biome.id === 'autumn' ? 1.8 : 0.9);
    const p = A.pos, sd = A.seeds;
    for (let i = 0; i < A.count; i++) {
      const idx = i * 3;
      const ph = sd[idx], spd = sd[idx + 1];
      p[idx] += (vx + Math.sin(tt * 0.9 + ph) * 0.9) * spd * dt;
      p[idx + 1] += (vy + Math.cos(tt * 1.4 + ph) * 0.5) * spd * dt;
      p[idx + 2] += Math.cos(tt * 0.8 + ph) * 0.8 * spd * dt;

      // 模运算瞬时包裹在玩家附近 36m 盒体内（传送/出生单帧同步，不拖尾）
      const dx = p[idx] - pxRaw;
      if (dx > 36 || dx < -36) p[idx] = pxRaw + ((((dx + 36) % 72) + 72) % 72) - 36;
      const dz = p[idx + 2] - pzRaw;
      if (dz > 36 || dz < -36) p[idx + 2] = pzRaw + ((((dz + 36) % 72) + 72) % 72) - 36;
      const dy = p[idx + 1] - pyRaw;
      if (dy > 18 || dy < -6) p[idx + 1] = pyRaw + ((((dy + 6) % 24) + 24) % 24) - 6;
    }
    A.points.geometry.attributes.position.needsUpdate = true;
  }
}
