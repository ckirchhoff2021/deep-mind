import * as THREE from 'three';

export const HEX_SIZE = 1.65;
export const GRID_RADIUS = 6;
export const HEX_DIRS = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export function hexKey(q, r) {
  return `${q},${r}`;
}

export function hexDistance(q1, r1, q2, r2) {
  return (Math.abs(q1 - q2) + Math.abs(q1 + r1 - q2 - r2) + Math.abs(r1 - r2)) / 2;
}

export function hexToWorld(q, r) {
  return {
    x: HEX_SIZE * Math.sqrt(3) * (q + r * 0.5),
    z: HEX_SIZE * 1.5 * r,
  };
}

// Deterministic Mulberry32 PRNG for reproducible map seeds
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class HexWorld {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.tiles = new Map(); // key -> tile object
    this.tileMeshes = [];
    this.portals = [];
    this.nexusTile = null;
    this.seed = 2026;

    this.pathGroup = new THREE.Group();
    this.root.add(this.pathGroup);

    this.previewPathGroup = new THREE.Group();
    this.root.add(this.previewPathGroup);

    this.nexusCoreMesh = null;
    this.portalMeshes = [];
    this.crystalProps = [];
    this.floatingRocks = null;
  }

  clear() {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.tiles.clear();
    this.tileMeshes = [];
    this.portals = [];
    this.portalMeshes = [];
    this.crystalProps = [];
    this.pathGroup = new THREE.Group();
    this.previewPathGroup = new THREE.Group();
    this.root.add(this.pathGroup, this.previewPathGroup);
  }

  generate(seed) {
    this.clear();
    this.seed = seed;
    const rng = mulberry32(seed);

    // 1. Create all 127 axial hexes
    for (let q = -GRID_RADIUS; q <= GRID_RADIUS; q++) {
      for (let r = -GRID_RADIUS; r <= GRID_RADIUS; r++) {
        if (hexDistance(q, r, 0, 0) > GRID_RADIUS) continue;
        const { x, z } = hexToWorld(q, r);
        const key = hexKey(q, r);
        this.tiles.set(key, {
          key,
          q,
          r,
          x,
          z,
          dist: hexDistance(q, r, 0, 0),
          type: 'plain', // plain | high | crystal | portal | nexus
          elevation: 0,
          surfaceY: 0.4,
          building: null,
          mesh: null,
          outline: null,
        });
      }
    }

    // 2. Place Nexus at center & 3 well-spaced Void Portals on rim
    this.nexusTile = this.tiles.get('0,0');
    this.nexusTile.type = 'nexus';
    this.nexusTile.elevation = 0;

    const portalCoords = [
      [-6, 0],
      [6, -3],
      [0, 6],
    ];
    for (const [pq, pr] of portalCoords) {
      const t = this.tiles.get(hexKey(pq, pr));
      if (t) {
        t.type = 'portal';
        this.portals.push(t);
      }
    }

    // 3. Place 6 outer Crystal Veins (for economic Extractors)
    const veinCandidates = [...this.tiles.values()].filter(
      (t) => t.type === 'plain' && t.dist >= 3 && t.dist <= 5
    );
    // Shuffle deterministically
    for (let i = veinCandidates.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [veinCandidates[i], veinCandidates[j]] = [veinCandidates[j], veinCandidates[i]];
    }
    const chosenVeins = [];
    for (const cand of veinCandidates) {
      if (chosenVeins.length >= 6) break;
      if (chosenVeins.every((v) => hexDistance(v.q, v.r, cand.q, cand.r) >= 3)) {
        cand.type = 'crystal';
        chosenVeins.push(cand);
      }
    }

    // 4. Sculpt High-Ground Plateau cliffs (+25% range bonus!) while guaranteeing open paths
    const highCandidates = [...this.tiles.values()].filter(
      (t) => t.type === 'plain' && t.dist >= 2 && t.dist <= 5
    );
    for (let i = highCandidates.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [highCandidates[i], highCandidates[j]] = [highCandidates[j], highCandidates[i]];
    }
    let highCount = 0;
    for (const cand of highCandidates) {
      if (highCount >= 22) break;
      // Don't hug portals too tightly
      if (this.portals.some((p) => hexDistance(p.q, p.r, cand.q, cand.r) <= 1)) continue;
      cand.type = 'high';
      cand.elevation = 1;
      // Verify all 3 portals still have clean paths
      if (this.portals.every((p) => this.findPath(p.key) !== null)) {
        highCount++;
      } else {
        cand.type = 'plain';
        cand.elevation = 0;
      }
    }

    // 5. Build 3D Island Geometry
    this._buildIslandMeshes(rng);
    this.refreshPaths();
  }

  _buildIslandMeshes(rng) {
    // Underside floating rocky island base
    const baseRock = new THREE.Mesh(
      new THREE.ConeGeometry(19.2, 14.5, 9),
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.9,
        metalness: 0.15,
        flatShading: true,
      })
    );
    baseRock.rotation.x = Math.PI;
    baseRock.position.set(0, -7.8, 0);
    this.root.add(baseRock);

    // Floating crystalline rock shards orbiting beneath the island
    this.floatingRocks = new THREE.Group();
    const rockGeo = new THREE.DodecahedronGeometry(0.9, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, flatShading: true, roughness: 0.85 });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + rng() * 0.3;
      const rad = 21 + rng() * 7;
      const m = new THREE.Mesh(rockGeo, rockMat);
      m.position.set(Math.cos(a) * rad, -2.5 - rng() * 6, Math.sin(a) * rad);
      m.scale.setScalar(0.6 + rng() * 1.3);
      m.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      this.floatingRocks.add(m);
    }
    this.root.add(this.floatingRocks);

    // Individual hex tiles
    const plainGeo = new THREE.CylinderGeometry(HEX_SIZE * 0.94, HEX_SIZE * 0.97, 0.8, 6);
    const highGeo = new THREE.CylinderGeometry(HEX_SIZE * 0.92, HEX_SIZE * 0.97, 1.65, 6);

    const outlinePts = [];
    for (let i = 0; i <= 6; i++) {
      const a = (Math.PI / 3) * i + Math.PI / 6;
      outlinePts.push(new THREE.Vector3(Math.cos(a) * HEX_SIZE * 0.92, 0.02, Math.sin(a) * HEX_SIZE * 0.92));
    }
    const outlineGeo = new THREE.BufferGeometry().setFromPoints(outlinePts);

    for (const tile of this.tiles.values()) {
      const isHigh = tile.type === 'high';
      const h = isHigh ? 1.65 : 0.8;
      tile.surfaceY = isHigh ? 1.25 : 0.4;

      let baseColor = 0x26354d;
      let emissive = 0x0b172d;
      if (tile.type === 'high') {
        baseColor = 0x4338ca;
        emissive = 0x271f72;
      } else if (tile.type === 'crystal') {
        baseColor = 0x115e59;
        emissive = 0x0f766e;
      } else if (tile.type === 'portal') {
        baseColor = 0x4c0519;
        emissive = 0x881337;
      } else if (tile.type === 'nexus') {
        baseColor = 0x0369a1;
        emissive = 0x0284c7;
      } else {
        baseColor = (tile.q + tile.r) % 2 === 0 ? 0x25354e : 0x1d2a40;
      }

      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive,
        emissiveIntensity: tile.type === 'nexus' ? 0.65 : tile.type === 'high' ? 0.35 : 0.22,
        roughness: 0.45,
        metalness: 0.22,
      });

      const mesh = new THREE.Mesh(isHigh ? highGeo : plainGeo, mat);
      mesh.position.set(tile.x, tile.surfaceY - h / 2, tile.z);
      mesh.userData.tileKey = tile.key;
      mesh.receiveShadow = true;
      mesh.castShadow = isHigh;
      if (isHigh) {
        const cliffEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(highGeo, 25),
          new THREE.LineBasicMaterial({ color: 0xa5b4fc, transparent: true, opacity: 0.68 })
        );
        mesh.add(cliffEdges);
      }
      this.root.add(mesh);

      const lineColor =
        tile.type === 'high'
          ? 0xc7d2fe
          : tile.type === 'crystal'
          ? 0x5eead4
          : tile.type === 'portal'
          ? 0xfb7185
          : tile.type === 'nexus'
          ? 0x7dd3fc
          : 0x475569;
      const outline = new THREE.Line(
        outlineGeo,
        new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: tile.type === 'plain' ? 0.48 : 0.9 })
      );
      outline.position.set(tile.x, tile.surfaceY, tile.z);
      this.root.add(outline);

      tile.mesh = mesh;
      tile.outline = outline;
      tile.baseEmissive = emissive;
      this.tileMeshes.push(mesh);

      // Decorative Crystal Vein clusters
      if (tile.type === 'crystal') {
        const g = new THREE.Group();
        g.position.set(tile.x, tile.surfaceY, tile.z);
        const cMat = new THREE.MeshStandardMaterial({
          color: 0x5eead4,
          emissive: 0x14b8a6,
          emissiveIntensity: 1.25,
          roughness: 0.15,
          metalness: 0.3,
        });
        for (let k = 0; k < 3; k++) {
          const spike = new THREE.Mesh(new THREE.OctahedronGeometry(0.28 + k * 0.08, 0), cMat);
          const a = (k / 3) * Math.PI * 2 + 0.4;
          spike.position.set(Math.cos(a) * 0.55, 0.35 + k * 0.12, Math.sin(a) * 0.55);
          spike.scale.set(0.65, 1.8, 0.65);
          spike.rotation.z = (k - 1) * 0.25;
          g.add(spike);
        }
        this.root.add(g);
        this.crystalProps.push(g);
      }

      // Void Portal rings
      if (tile.type === 'portal') {
        const pg = new THREE.Group();
        pg.position.set(tile.x, tile.surfaceY + 1.05, tile.z);
        const outer = new THREE.Mesh(
          new THREE.TorusGeometry(1.05, 0.12, 10, 28),
          new THREE.MeshBasicMaterial({ color: 0xf43f5e })
        );
        const inner = new THREE.Mesh(
          new THREE.TorusGeometry(0.68, 0.08, 10, 24),
          new THREE.MeshBasicMaterial({ color: 0xfb923c })
        );
        pg.add(outer, inner);
        this.root.add(pg);
        this.portalMeshes.push({ group: pg, outer, inner });
      }
    }

    // Central Aether Nexus Core monument
    const ng = new THREE.Group();
    ng.position.set(0, this.nexusTile.surfaceY, 0);
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.35, 0.65, 6),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.8, roughness: 0.25 })
    );
    pedestal.position.y = 0.32;
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.95, 0),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    core.position.y = 1.95;
    const ring1 = new THREE.Mesh(
      new THREE.TorusGeometry(1.38, 0.08, 10, 36),
      new THREE.MeshBasicMaterial({ color: 0x7dd3fc })
    );
    ring1.position.y = 1.95;
    const ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(1.08, 0.06, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0xfacc15 })
    );
    ring2.position.y = 1.95;
    ng.add(pedestal, core, ring1, ring2);
    this.root.add(ng);
    this.nexusCoreMesh = { group: ng, core, ring1, ring2 };
  }

  getNeighbors(tile) {
    const out = [];
    for (const [dq, dr] of HEX_DIRS) {
      const n = this.tiles.get(hexKey(tile.q + dq, tile.r + dr));
      if (n) out.push(n);
    }
    return out;
  }

  isWalkable(tile, virtualBlockedKey = null) {
    if (!tile) return false;
    if (tile.key === virtualBlockedKey) return false;
    if (tile.type === 'high') return false;
    if (tile.building) return false;
    return true;
  }

  // A* pathfinder from startKey to '0,0' (Nexus)
  findPath(startKey, virtualBlockedKey = null) {
    const start = this.tiles.get(startKey);
    if (!start) return null;
    if (startKey === '0,0') return [start];

    const open = [start];
    const openSet = new Set([startKey]);
    const cameFrom = new Map();
    const gScore = new Map([[startKey, 0]]);
    const fScore = new Map([[startKey, start.dist]]);

    while (open.length > 0) {
      let bestIdx = 0;
      let bestF = fScore.get(open[0].key) ?? Infinity;
      for (let i = 1; i < open.length; i++) {
        const f = fScore.get(open[i].key) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          bestIdx = i;
        }
      }
      const current = open.splice(bestIdx, 1)[0];
      openSet.delete(current.key);

      if (current.key === '0,0') {
        const path = [];
        let cur = current;
        while (cur) {
          path.unshift(cur);
          cur = cameFrom.get(cur.key);
        }
        return path;
      }

      const curG = gScore.get(current.key) ?? Infinity;
      for (const nb of this.getNeighbors(current)) {
        if (!this.isWalkable(nb, virtualBlockedKey)) continue;
        const tentativeG = curG + 1;
        if (tentativeG < (gScore.get(nb.key) ?? Infinity)) {
          cameFrom.set(nb.key, current);
          gScore.set(nb.key, tentativeG);
          fScore.set(nb.key, tentativeG + nb.dist);
          if (!openSet.has(nb.key)) {
            open.push(nb);
            openSet.add(nb.key);
          }
        }
      }
    }
    return null;
  }

  canPlaceAt(tile, towerId, activeGroundEnemies = []) {
    if (!tile || tile.building) return { ok: false, reason: '该地块已有建筑' };
    if (tile.type === 'portal' || tile.type === 'nexus') return { ok: false, reason: '不可建造于核心或传送门' };

    if (towerId === 'extractor') {
      if (tile.type !== 'crystal') return { ok: false, reason: '采掘塔仅可建在青色晶矿脉上' };
    } else {
      if (tile.type === 'crystal') return { ok: false, reason: '晶矿脉仅可部署晶矿采掘塔' };
    }

    // High ground never blocks ground routes!
    if (tile.type === 'high') {
      return { ok: true, paths: null };
    }

    // Ensure all 3 portals can still reach Nexus
    const previewPaths = [];
    for (const p of this.portals) {
      const path = this.findPath(p.key, tile.key);
      if (!path) return { ok: false, reason: '不可完全封死敌军通往核心的路线！' };
      previewPaths.push(path);
    }

    // Ensure no currently alive ground enemy is trapped
    for (const en of activeGroundEnemies) {
      if (en.currentTileKey === tile.key) {
        return { ok: false, reason: '敌军正位于该地块上' };
      }
      if (en.currentTileKey && !this.findPath(en.currentTileKey, tile.key)) {
        return { ok: false, reason: '不可困死行进中的敌军' };
      }
    }

    return { ok: true, paths: previewPaths };
  }

  refreshPaths() {
    while (this.pathGroup.children.length > 0) this.pathGroup.remove(this.pathGroup.children[0]);
    this.portalPaths = new Map();
    const mat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.45 });
    for (const p of this.portals) {
      const path = this.findPath(p.key);
      if (!path || path.length < 2) continue;
      this.portalPaths.set(p.key, path);
      const pts = path.map((t) => new THREE.Vector3(t.x, t.surfaceY + 0.12, t.z));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.15);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 5, 0.085, 6, false), mat);
      this.pathGroup.add(tube);
    }
  }

  showPreviewPaths(paths) {
    while (this.previewPathGroup.children.length > 0) {
      this.previewPathGroup.remove(this.previewPathGroup.children[0]);
    }
    if (!paths) return;
    const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 });
    for (const path of paths) {
      if (!path || path.length < 2) continue;
      const pts = path.map((t) => new THREE.Vector3(t.x, t.surfaceY + 0.2, t.z));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.15);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 5, 0.11, 6, false), mat);
      this.previewPathGroup.add(tube);
    }
  }

  animateProps(time) {
    if (this.nexusCoreMesh) {
      this.nexusCoreMesh.core.rotation.y = time * 1.1;
      this.nexusCoreMesh.core.position.y = 1.95 + Math.sin(time * 2.4) * 0.16;
      this.nexusCoreMesh.ring1.rotation.x = time * 0.9;
      this.nexusCoreMesh.ring1.rotation.y = time * 0.6;
      this.nexusCoreMesh.ring2.rotation.z = -time * 1.3;
      this.nexusCoreMesh.ring2.rotation.x = Math.PI / 3;
    }
    for (const pm of this.portalMeshes) {
      pm.outer.rotation.z = time * 1.5;
      pm.inner.rotation.z = -time * 2.4;
      pm.inner.rotation.x = Math.sin(time * 1.8) * 0.5;
    }
    if (this.floatingRocks) {
      this.floatingRocks.rotation.y = time * 0.04;
      this.floatingRocks.position.y = Math.sin(time * 0.8) * 0.35;
    }
  }
}
