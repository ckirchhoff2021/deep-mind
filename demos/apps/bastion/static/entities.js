import * as THREE from 'three';
import { TOWER_DEFS } from './relics.js';

/**
 * High-Contrast Sci-Fi 3D Silhouettes for AETHER BASTION 3D.
 * Uses light titanium-ceramic armor + crisp EdgesGeometry rim outlines + contact shadow discs
 * + shadow-casting meshes so every tower and enemy pops sharply off the hex terrain!
 */

const ceramicLight = new THREE.MeshStandardMaterial({
  color: 0xdbeafe,
  metalness: 0.32,
  roughness: 0.28,
});
const titaniumMid = new THREE.MeshStandardMaterial({
  color: 0x64748b,
  metalness: 0.55,
  roughness: 0.3,
});
const darkRecess = new THREE.MeshStandardMaterial({
  color: 0x1e293b,
  metalness: 0.6,
  roughness: 0.35,
});

const shadowDiscGeo = new THREE.CircleGeometry(1.18, 24);
shadowDiscGeo.rotateX(-Math.PI / 2);
const shadowDiscMat = new THREE.MeshBasicMaterial({
  color: 0x020617,
  transparent: true,
  opacity: 0.48,
  depthWrite: false,
});

function addCrispEdges(mesh, colorHex = 0xe2e8f0, opacity = 0.55) {
  const edges = new THREE.EdgesGeometry(mesh.geometry, 24);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity })
  );
  mesh.add(line);
}

export function createTowerVisual(type, level = 1, branch = null) {
  const def = TOWER_DEFS[type];
  const accentHex = branch && def.branches && def.branches[branch] ? def.branches[branch].color : def.color;
  const accentMat = new THREE.MeshBasicMaterial({ color: accentHex });
  const accentArmor = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.45 + level * 0.14,
    metalness: 0.35,
    roughness: 0.26,
  });

  const root = new THREE.Group();
  let turretHead = null;
  let spinner = null;
  const scaleBoost = 1 + (level - 1) * 0.11;

  // Soft contact shadow disc grounds the tower cleanly onto the hex tile
  const groundShadow = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
  groundShadow.position.y = 0.02;
  root.add(groundShadow);

  // Two-tone armored hexagonal pedestal with sharp glowing outline
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.24, 0.38, 6), ceramicLight);
  base.position.y = 0.19;
  base.castShadow = true;
  base.receiveShadow = true;
  addCrispEdges(base, accentHex, 0.65);
  root.add(base);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.96, 0.2, 6), darkRecess);
  collar.position.y = 0.44;
  root.add(collar);

  const trim = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.065, 8, 6), accentMat);
  trim.rotation.x = Math.PI / 2;
  trim.position.y = 0.38;
  root.add(trim);

  if (type === 'wall') {
    const block = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.08, 1.05, 6), ceramicLight);
    block.position.y = 0.72;
    block.castShadow = true;
    addCrispEdges(block, 0x94a3b8, 0.7);
    const shieldBand = new THREE.Mesh(new THREE.CylinderGeometry(0.96, 0.96, 0.22, 6), accentArmor);
    shieldBand.position.y = 0.85;
    const cap = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.09, 8, 6), accentMat);
    cap.rotation.x = Math.PI / 2;
    cap.position.y = 1.26;
    root.add(block, shieldBand, cap);
  } else if (type === 'extractor') {
    const frame = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.78, 1.08, 6), ceramicLight);
    frame.position.y = 0.78;
    frame.castShadow = true;
    addCrispEdges(frame, accentHex, 0.7);

    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.62 * scaleBoost, 0), accentMat);
    crystal.position.y = 1.95;
    addCrispEdges(crystal, 0xffffff, 0.8);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.94, 0.075, 10, 28), accentMat);
    ring.position.y = 1.95;
    spinner = new THREE.Group();
    spinner.add(crystal, ring);
    root.add(frame, spinner);
  } else if (type === 'pulse') {
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.68, 0.65, 8), titaniumMid);
    neck.position.y = 0.7;
    neck.castShadow = true;
    root.add(neck);

    turretHead = new THREE.Group();
    turretHead.position.y = 1.18;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.56, 1.18), ceramicLight);
    housing.castShadow = true;
    addCrispEdges(housing, accentHex, 0.75);
    const topStrip = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.86), accentArmor);
    topStrip.position.y = 0.3;
    turretHead.add(housing, topStrip);

    if (branch === 'railgun') {
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 2.35), accentMat);
      barrel.position.set(0, 0.04, 1.15);
      addCrispEdges(barrel, 0xffffff, 0.85);
      turretHead.add(barrel);
    } else if (branch === 'vulcan') {
      [-0.26, 0, 0.26].forEach((ox) => {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 1.55, 8), accentMat);
        b.rotation.x = Math.PI / 2;
        b.position.set(ox, 0.02, 0.92);
        turretHead.add(b);
      });
    } else {
      [-0.25, 0.25].forEach((ox) => {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.35 * scaleBoost, 8), accentMat);
        b.rotation.x = Math.PI / 2;
        b.position.set(ox, 0.03, 0.82);
        turretHead.add(b);
      });
    }
    root.add(turretHead);
  } else if (type === 'prism') {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const prong = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.48, 0.32), ceramicLight);
      prong.position.set(Math.cos(a) * 0.62, 1.0, Math.sin(a) * 0.62);
      prong.rotation.y = -a;
      prong.rotation.z = 0.22;
      prong.castShadow = true;
      addCrispEdges(prong, accentHex, 0.7);
      root.add(prong);
    }
    spinner = new THREE.Group();
    spinner.position.y = 2.05;
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.58 * scaleBoost, 0), accentMat);
    addCrispEdges(gem, 0xffffff, 0.85);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.07, 10, 28), accentMat);
    spinner.add(gem, halo);
    root.add(spinner);
  } else if (type === 'cryo') {
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.68 * scaleBoost, 6), ceramicLight);
    spire.position.y = 1.22;
    spire.castShadow = true;
    addCrispEdges(spire, accentHex, 0.85);

    const iceCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), accentMat);
    iceCore.position.y = 2.15;

    spinner = new THREE.Group();
    spinner.position.y = 1.48;
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.075, 10, 28), accentMat);
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.06, 8, 22), accentMat);
    r2.rotation.x = Math.PI / 2;
    spinner.add(r1, r2);
    root.add(spire, iceCore, spinner);
  } else if (type === 'mortar') {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.98, 0.78, 12), ceramicLight);
    drum.position.y = 0.72;
    drum.castShadow = true;
    addCrispEdges(drum, accentHex, 0.65);
    root.add(drum);

    turretHead = new THREE.Group();
    turretHead.position.y = 1.12;
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.52, 1.65 * scaleBoost, 12), accentArmor);
    tube.rotation.x = Math.PI / 4;
    tube.position.set(0, 0.48, 0.34);
    tube.castShadow = true;
    const muzzle = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.085, 10, 18), accentMat);
    muzzle.position.set(0, 1.06, 0.92);
    muzzle.rotation.x = Math.PI / 4;
    turretHead.add(tube, muzzle);
    root.add(turretHead);
  } else if (type === 'pylon') {
    const obelisk = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), ceramicLight);
    obelisk.scale.set(0.85, 2.55, 0.85);
    obelisk.position.y = 1.85;
    obelisk.castShadow = true;
    addCrispEdges(obelisk, accentHex, 0.9);

    spinner = new THREE.Group();
    spinner.position.y = 2.05;
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(1.08, 0.075, 10, 28), accentMat);
    r1.rotation.x = Math.PI / 2;
    spinner.add(r1);
    root.add(obelisk, spinner);
  }

  // Glowing golden level gems clearly mounted in front
  if (type !== 'wall') {
    for (let i = 0; i < level; i++) {
      const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
      pip.position.set((i - (level - 1) * 0.5) * 0.38, 0.56, 1.02);
      root.add(pip);
    }
  }

  return { root, turretHead, spinner, accentHex };
}

export const ENEMY_SPECS = {
  swarmling: {
    name: '迅捷虫群',
    hp: 58,
    shield: 0,
    speed: 3.65,
    bounty: 14,
    nexusDmg: 1,
    flying: false,
    color: 0xf43f5e,
    radius: 0.48,
  },
  juggernaut: {
    name: '重盾铁卫',
    hp: 165,
    shield: 120,
    speed: 1.95,
    bounty: 30,
    nexusDmg: 2,
    flying: false,
    color: 0x38bdf8,
    radius: 0.74,
  },
  blinker: {
    name: '相位跃迁者',
    hp: 105,
    shield: 35,
    speed: 2.75,
    bounty: 26,
    nexusDmg: 1,
    flying: false,
    color: 0xc084fc,
    radius: 0.58,
  },
  flyer: {
    name: '虚空飞艇',
    hp: 120,
    shield: 45,
    speed: 2.55,
    bounty: 28,
    nexusDmg: 2,
    flying: true,
    color: 0xfbbf24,
    radius: 0.68,
  },
  boss: {
    name: '攻城巨像 Boss',
    hp: 1250,
    shield: 520,
    speed: 1.32,
    bounty: 180,
    nexusDmg: 6,
    flying: false,
    color: 0xff2a5f,
    radius: 1.28,
  },
};

export function createEnemyVisual(kind) {
  const spec = ENEMY_SPECS[kind];
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    emissive: spec.color,
    emissiveIntensity: 0.55,
    metalness: 0.38,
    roughness: 0.28,
  });
  const brightMat = new THREE.MeshBasicMaterial({ color: spec.color });

  // Crisp glowing ground footprint ring so enemies are unmistakable on any hex tile
  if (!spec.flying) {
    const footRing = new THREE.Mesh(
      new THREE.RingGeometry(spec.radius * 0.78, spec.radius * 1.05, 20),
      new THREE.MeshBasicMaterial({ color: spec.color, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
    );
    footRing.rotation.x = -Math.PI / 2;
    footRing.position.y = 0.04;
    group.add(footRing);
  }

  if (kind === 'swarmling') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.48, 0), bodyMat);
    core.scale.set(1.05, 0.7, 1.4);
    core.position.y = 0.52;
    core.castShadow = true;
    addCrispEdges(core, 0xffffff, 0.7);
    group.add(core);
  } else if (kind === 'juggernaut') {
    const tank = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.82, 1.38), bodyMat);
    tank.position.y = 0.58;
    tank.castShadow = true;
    addCrispEdges(tank, 0x7dd3fc, 0.8);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 0.42, 6), brightMat);
    cap.position.y = 1.1;
    group.add(tank, cap);
  } else if (kind === 'blinker') {
    const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), brightMat);
    body.position.y = 0.92;
    addCrispEdges(body, 0xffffff, 0.85);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.075, 8, 22), brightMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.92;
    group.add(body, ring);
  } else if (kind === 'flyer') {
    const hull = new THREE.Mesh(new THREE.ConeGeometry(0.52, 1.75, 5), bodyMat);
    hull.rotation.x = Math.PI / 2;
    hull.castShadow = true;
    addCrispEdges(hull, 0xfef08a, 0.8);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.12, 0.65), brightMat);
    group.add(hull, wing);
  } else if (kind === 'boss') {
    const chassis = new THREE.Mesh(new THREE.DodecahedronGeometry(1.24, 0), bodyMat);
    chassis.position.y = 1.42;
    chassis.castShadow = true;
    addCrispEdges(chassis, 0xfef08a, 0.9);
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.14, 12, 36), brightMat);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.y = 1.42;
    const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
    crown.position.y = 2.75;
    group.add(chassis, ring1, crown);
  }

  let shieldBubble = null;
  if (spec.shield > 0) {
    shieldBubble = new THREE.Mesh(
      new THREE.IcosahedronGeometry(spec.radius * 1.5, 1),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.55 })
    );
    shieldBubble.position.y = kind === 'flyer' ? 0 : spec.radius + 0.25;
    group.add(shieldBubble);
  }

  const barWidth = kind === 'boss' ? 2.8 : 1.32;
  const barY = kind === 'boss' ? 3.7 : kind === 'flyer' ? 1.1 : 1.85;
  const barBg = new THREE.Mesh(
    new THREE.PlaneGeometry(barWidth, 0.18),
    new THREE.MeshBasicMaterial({ color: 0x020617, side: THREE.DoubleSide })
  );
  barBg.position.y = barY;
  const hpFill = new THREE.Mesh(
    new THREE.PlaneGeometry(barWidth - 0.06, 0.12),
    new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide })
  );
  hpFill.position.z = 0.01;
  barBg.add(hpFill);

  let shFill = null;
  if (spec.shield > 0) {
    shFill = new THREE.Mesh(
      new THREE.PlaneGeometry(barWidth - 0.06, 0.075),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })
    );
    shFill.position.set(0, 0.14, 0.01);
    barBg.add(shFill);
  }
  group.add(barBg);

  return { group, shieldBubble, barBg, hpFill, shFill, barWidth };
}
