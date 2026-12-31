/* 云野纪 · WINDVALE — 世界模块
 * 程序化低多边形地形、水面、天空穹顶、昼夜循环、云与植被。
 */
import * as THREE from 'three';
import { mat } from './assets.js';

export const WORLD_SIZE = 900;
export const HALF = WORLD_SIZE / 2;
export const WATER_LEVEL = 2.0;
export const DAY_LENGTH = 300; // 秒 / 完整昼夜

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

  /* 地形 */
  const seg = 256;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xe8d59e), cGrass = new THREE.Color(0x7ec850);
  const cGrass2 = new THREE.Color(0x4e8c3a), cRock = new THREE.Color(0x8d8d93);
  const cSnow = new THREE.Color(0xf4f6f7), tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = terrainHeight(x, z);
    pos.setY(i, h);
    const sl = terrainSlope(x, z);
    if (h < WATER_LEVEL + 1.2) tmp.copy(cSand);
    else if (h < 16) tmp.copy(cGrass).lerp(cGrass2, clamp((h - 6) / 10, 0, 1));
    else if (h < 34) tmp.copy(cGrass2).lerp(cRock, clamp((h - 16) / 18, 0, 1));
    else if (h < 52) tmp.copy(cRock);
    else tmp.copy(cRock).lerp(cSnow, clamp((h - 52) / 14, 0, 1));
    if (sl > 0.9 && h > WATER_LEVEL + 2) tmp.lerp(cRock, clamp((sl - 0.9) * 1.4, 0, 0.85));
    // 轻微颜色抖动，低模质感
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
      color: 0x3f9fd4, transparent: true, opacity: 0.82,
      roughness: 0.35, metalness: 0.15, flatShading: true,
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
  const starPos = new Float32Array(900 * 3);
  for (let i = 0; i < 900; i++) {
    const a = Math.random() * Math.PI * 2;
    const y = Math.random() * 0.85 + 0.08;
    const rr = Math.sqrt(1 - y * y);
    starPos[i * 3] = Math.cos(a) * rr * 1350;
    starPos[i * 3 + 1] = y * 1350;
    starPos[i * 3 + 2] = Math.sin(a) * rr * 1350;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xcfe0ff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false,
  }));
  scene.add(stars);

  /* 光照 */
  const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x3e5a34, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2d4, 2.4);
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
  for (let i = 0; i < 14; i++) {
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

  /* 植被（实例化） */
  const veg = plantVegetation(scene);

  G.world = {
    terrain, water, wpos, wbase, sky, sunMesh, moonMesh, stars,
    hemi, sun, clouds, veg,
    time: 0.09, // 清晨出发
    dayF: 1,
    fog: new THREE.Fog(0xcfeaff, 100, 560),
  };
  scene.fog = G.world.fog;
}

/* ---------- 植被 ---------- */
function plantVegetation(scene) {
  const dummy = new THREE.Object3D();
  const spots = { pine: [], round: [], rock: [], grass: [], flower: [] };
  let guard = 0;
  while (spots.pine.length < 460 && guard++ < 13000) {
    const x = (Math.random() - 0.5) * (WORLD_SIZE - 70);
    const z = (Math.random() - 0.5) * (WORLD_SIZE - 70);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 2.2 || h > 34 || terrainSlope(x, z) > 0.62) continue;
    if (Math.hypot(x, z) < 50) continue; // 主峰留空
    spots.pine.push({ x, z, h, s: 0.8 + Math.random() * 1.1, r: Math.random() * Math.PI * 2 });
  }
  guard = 0;
  while (spots.round.length < 360 && guard++ < 13000) {
    const x = (Math.random() - 0.5) * (WORLD_SIZE - 80);
    const z = (Math.random() - 0.5) * (WORLD_SIZE - 80);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 2.0 || h > 22 || terrainSlope(x, z) > 0.55) continue;
    if (Math.hypot(x - 215, z + 165) < 115) continue; // 镜湖周围留草坪
    spots.round.push({ x, z, h, s: 0.8 + Math.random() * 0.9, r: Math.random() * Math.PI * 2 });
  }
  guard = 0;
  while (spots.rock.length < 280 && guard++ < 10000) {
    const x = (Math.random() - 0.5) * (WORLD_SIZE - 50);
    const z = (Math.random() - 0.5) * (WORLD_SIZE - 50);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 0.6 || terrainSlope(x, z) > 1.1 || Math.hypot(x, z) < PLATEAU_R) continue;
    spots.rock.push({ x, z, h, s: 0.5 + Math.random() * 1.7, r: Math.random() * Math.PI * 2 });
  }
  guard = 0;
  while (spots.grass.length < 1500 && guard++ < 24000) {
    const x = (Math.random() - 0.5) * (WORLD_SIZE - 60);
    const z = (Math.random() - 0.5) * (WORLD_SIZE - 60);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1.4 || h > 28 || terrainSlope(x, z) > 0.7) continue;
    spots.grass.push({ x, z, h, s: 0.6 + Math.random() * 0.9, r: Math.random() * Math.PI * 2 });
  }
  guard = 0;
  const flowerCols = [0xff6b8a, 0xffd166, 0xc792ea, 0xffffff];
  while (spots.flower.length < 420 && guard++ < 15000) {
    const x = (Math.random() - 0.5) * (WORLD_SIZE - 90);
    const z = (Math.random() - 0.5) * (WORLD_SIZE - 90);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1.8 || h > 18 || terrainSlope(x, z) > 0.5) continue;
    spots.flower.push({ x, z, h, s: 0.8 + Math.random() * 0.5, c: flowerCols[Math.floor(Math.random() * flowerCols.length)] });
  }

  const mkInst = (geo, material, list, yOff = 0) => {
    const im = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach((p, i) => {
      dummy.position.set(p.x, p.h + yOff, p.z);
      dummy.rotation.set(0, p.r || 0, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.castShadow = true;
    im.instanceMatrix.needsUpdate = true;
    scene.add(im);
    return im;
  };

  // 松树：树干 + 三层锥
  const pineTrunk = mkInst(
    new THREE.CylinderGeometry(0.16, 0.24, 1.4, 5).translate(0, 0.7, 0),
    mat(0x8b5a2b), spots.pine
  );
  const pineLeafGeo = new THREE.BufferGeometry();
  const c1 = new THREE.ConeGeometry(1.5, 2.2, 6).translate(0, 2.2, 0);
  const c2 = new THREE.ConeGeometry(1.15, 1.9, 6).translate(0, 3.4, 0);
  const c3 = new THREE.ConeGeometry(0.8, 1.6, 6).translate(0, 4.5, 0);
  pineLeafGeo.copy(mergeGeoms([c1, c2, c3]));
  mkInst(pineLeafGeo, mat(0x2f7a3d), spots.pine);

  // 圆树：树干 + 圆冠
  mkInst(new THREE.CylinderGeometry(0.2, 0.28, 1.7, 5).translate(0, 0.85, 0), mat(0x9c6b3c), spots.round);
  mkInst(new THREE.IcosahedronGeometry(1.35, 0).translate(0, 2.5, 0), mat(0x57a05a), spots.round);

  // 石头
  mkInst(new THREE.IcosahedronGeometry(0.8, 0).translate(0, 0.3, 0), mat(0x9a9aa2, { roughness: 1 }), spots.rock);

  // 草丛
  mkInst(new THREE.ConeGeometry(0.24, 0.75, 4).translate(0, 0.36, 0), mat(0x8fd460), spots.grass);

  // 花（按颜色分批）
  for (const col of flowerCols) {
    const list = spots.flower.filter((f) => f.c === col);
    if (!list.length) continue;
    mkInst(new THREE.SphereGeometry(0.14, 5, 4).translate(0, 0.42, 0), mat(col, { roughness: 0.7 }), list);
    mkInst(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 3).translate(0, 0.21, 0), mat(0x4e8c3a), list);
  }
  return { pineTrunk };
}

function mergeGeoms(geos) {
  // 简易合并：全部转为非索引后拼接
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

/* ---------- 昼夜与世界动画 ---------- */
const _top = new THREE.Color(), _hor = new THREE.Color(), _fogC = new THREE.Color();
const _sunPos = new THREE.Vector3();

export function updateWorld(G, dt) {
  const w = G.world;
  w.time = (w.time + dt / DAY_LENGTH) % 1;
  const t = w.time;
  const sinA = Math.sin(t * Math.PI * 2);
  const cosA = Math.cos(t * Math.PI * 2);
  const dayF = smoothstep(-0.08, 0.24, sinA);
  w.dayF = dayF;
  const duskF = Math.pow(Math.max(0, 1 - Math.abs(sinA) / 0.32), 2);

  _top.copy(SKY.nightTop).lerp(SKY.dayTop, dayF).lerp(SKY.duskTop, duskF * 0.55);
  _hor.copy(SKY.nightHor).lerp(SKY.dayHor, dayF).lerp(SKY.duskHor, duskF * 0.8);
  w.sky.material.uniforms.topColor.value.copy(_top);
  w.sky.material.uniforms.horizonColor.value.copy(_hor);
  w.fog.color.copy(_fogC.copy(_hor).lerp(_top, 0.35));
  w.fog.near = 100 + dayF * 40;
  w.fog.far = 400 + dayF * 240;

  // 阴影相机位置按网格吸附，避免随玩家移动时阴影闪烁/游动
  const px = G.player ? Math.round(G.player.group.position.x / 2) * 2 : 0;
  const pz = G.player ? Math.round(G.player.group.position.z / 2) * 2 : 0;
  _sunPos.set(cosA * 600, sinA * 600, 180);
  w.sunMesh.position.copy(_sunPos);
  w.moonMesh.position.set(-_sunPos.x, -_sunPos.y, -_sunPos.z * 0.6);
  w.sunMesh.visible = sinA > -0.12;
  w.moonMesh.visible = sinA < 0.12;
  w.stars.material.opacity = clamp((0.06 - sinA) * 4, 0, 0.9);

  // 太阳光跟随玩家，保证阴影覆盖
  w.sun.position.set(px + cosA * 120, Math.max(sinA * 120, 8), pz + 46);
  w.sun.target.position.set(px, 0, pz);
  w.sun.intensity = 0.25 + dayF * 2.3;
  w.sun.color.setHSL(0.11 - duskF * 0.04, 0.55 + duskF * 0.35, 0.62 - duskF * 0.1);
  w.hemi.intensity = 0.16 + dayF * 0.85;

  // 水面微波（平面已旋转到 XZ，波峰沿 Y 轴）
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
}
