import * as THREE from 'three';

/**
 * High-Craft Volumetric VFX & GLSL Soft-Glow Particle Engine for AETHER BASTION 3D.
 * Replaces raw cube sparks & 1px lines with:
 * - GPU soft-glow shader particle pool (radial glow + hot white core + smooth fade)
 * - Dual-layer volumetric 3D cylinder laser beams (inner core + outer plasma sheath + impact flare)
 * - Smooth expanding shockwave rings & multi-layer Orbital Ion Strike pillars
 * - Ambient floating aether motes around the island
 */

const SOFT_PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aSize * uPixelRatio * 290.0 / max(-mvPos.z, 1.5), 1.5, 64.0);
  }
`;

const SOFT_PARTICLE_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv);
    if (r > 0.5) discard;

    float core = exp(-r * r * 30.0);
    float halo = pow(max(0.0, 1.0 - r * 2.0), 2.1) * 0.68;
    float a = (core + halo) * vAlpha;
    vec3 col = mix(vColor, vec3(1.0), core * 0.58);
    gl_FragColor = vec4(col * a, a);
  }
`;

export class BastionVFX {
  constructor(scene, pixelRatio = 1.5) {
    this.root = new THREE.Group();
    scene.add(this.root);

    // 1. GPU Soft-Glow Particle Pool (2,400 particles)
    this.MAX_P = 2400;
    this.cursor = 0;
    this.pPos = new Float32Array(this.MAX_P * 3);
    this.pVel = new Float32Array(this.MAX_P * 3);
    this.pCol = new Float32Array(this.MAX_P * 3);
    this.pSize = new Float32Array(this.MAX_P);
    this.pAlpha = new Float32Array(this.MAX_P);
    this.pLife = new Float32Array(this.MAX_P);
    this.pMaxLife = new Float32Array(this.MAX_P);
    this.pGrav = new Float32Array(this.MAX_P);

    this.pGeo = new THREE.BufferGeometry();
    this.pGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    this.pGeo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 3));
    this.pGeo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1));
    this.pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1));

    this.pMat = new THREE.ShaderMaterial({
      vertexShader: SOFT_PARTICLE_VERT,
      fragmentShader: SOFT_PARTICLE_FRAG,
      uniforms: { uPixelRatio: { value: pixelRatio } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.pPoints = new THREE.Points(this.pGeo, this.pMat);
    this.pPoints.frustumCulled = false;
    this.root.add(this.pPoints);

    // 2. Ambient Floating Aether Dust Motes drifting around the island
    this.MOTE_COUNT = 260;
    const mPos = new Float32Array(this.MOTE_COUNT * 3);
    const mCol = new Float32Array(this.MOTE_COUNT * 3);
    const mSize = new Float32Array(this.MOTE_COUNT);
    const mAlpha = new Float32Array(this.MOTE_COUNT);
    this.mBase = new Float32Array(this.MOTE_COUNT * 3);
    const c1 = new THREE.Color(0x38bdf8);
    const c2 = new THREE.Color(0x2dd4bf);
    const c3 = new THREE.Color(0xc084fc);
    const tmp = new THREE.Color();

    for (let i = 0; i < this.MOTE_COUNT; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = 4 + Math.random() * 22;
      const x = Math.cos(a) * rad;
      const y = -2.5 + Math.random() * 11.5;
      const z = Math.sin(a) * rad;
      mPos[i * 3] = x; mPos[i * 3 + 1] = y; mPos[i * 3 + 2] = z;
      this.mBase[i * 3] = x; this.mBase[i * 3 + 1] = y; this.mBase[i * 3 + 2] = z;
      const r = Math.random();
      tmp.copy(r < 0.45 ? c1 : r < 0.8 ? c2 : c3);
      mCol[i * 3] = tmp.r; mCol[i * 3 + 1] = tmp.g; mCol[i * 3 + 2] = tmp.b;
      mSize[i] = 0.28 + Math.random() * 0.48;
      mAlpha[i] = 0.25 + Math.random() * 0.45;
    }
    this.mGeo = new THREE.BufferGeometry();
    this.mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
    this.mGeo.setAttribute('aColor', new THREE.BufferAttribute(mCol, 3));
    this.mGeo.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
    this.mGeo.setAttribute('aAlpha', new THREE.BufferAttribute(mAlpha, 1));
    this.mPoints = new THREE.Points(this.mGeo, this.pMat);
    this.root.add(this.mPoints);

    // 3. Transient Volumetric Meshes (beams, shockwave rings, impact flares, orbital pillars)
    this.transients = [];
    this.unitCylGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    this.flareGeo = new THREE.SphereGeometry(0.45, 10, 10);
    this.ringGeo = new THREE.RingGeometry(0.76, 1.0, 48);
    this.ringGeo.rotateX(-Math.PI / 2);
  }

  setPixelRatio(dpr) {
    this.pMat.uniforms.uPixelRatio.value = dpr;
  }

  // Emit smooth glowing shader particles
  emitBurst(x, y, z, colorHex, count = 20, opts = {}) {
    const col = new THREE.Color(colorHex);
    const speed = opts.speed ?? 8.5;
    const size = opts.size ?? 0.65;
    const life = opts.life ?? 0.58;
    const gravity = opts.gravity ?? 12.0;
    const upward = opts.upward ?? 3.8;

    for (let i = 0; i < count; i++) {
      const idx = this.cursor % this.MAX_P;
      this.cursor++;
      const ix = idx * 3;
      this.pPos[ix] = x + (Math.random() - 0.5) * 0.35;
      this.pPos[ix + 1] = y + (Math.random() - 0.5) * 0.35;
      this.pPos[ix + 2] = z + (Math.random() - 0.5) * 0.35;

      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.25 + Math.random() * 0.9);
      this.pVel[ix] = Math.cos(a) * sp;
      this.pVel[ix + 1] = upward * (0.3 + Math.random() * 1.1);
      this.pVel[ix + 2] = Math.sin(a) * sp;

      const bright = 0.85 + Math.random() * 0.35;
      this.pCol[ix] = Math.min(1.5, col.r * bright);
      this.pCol[ix + 1] = Math.min(1.5, col.g * bright);
      this.pCol[ix + 2] = Math.min(1.5, col.b * bright);

      this.pSize[idx] = size * (0.55 + Math.random() * 0.85);
      this.pAlpha[idx] = 1.0;
      const l = life * (0.65 + Math.random() * 0.6);
      this.pLife[idx] = l;
      this.pMaxLife[idx] = l;
      this.pGrav[idx] = gravity;
    }
  }

  // Volumetric dual-layer 3D laser beam (bright white core + glowing outer plasma sheath)
  spawnLaserBeam(p1, p2, colorHex, thickness = 0.14, duration = 0.14) {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 0.05) return;

    const group = new THREE.Group();
    group.position.copy(p1).addScaledVector(dir, 0.5);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());

    const outerMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outer = new THREE.Mesh(this.unitCylGeo, outerMat);
    outer.scale.set(thickness, len, thickness);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(this.unitCylGeo, coreMat);
    core.scale.set(thickness * 0.42, len, thickness * 0.42);

    group.add(outer, core);
    this.root.add(group);
    this.transients.push({
      kind: 'beam',
      mesh: group,
      mats: [outerMat, coreMat],
      life: duration,
      maxLife: duration,
      baseThick: thickness,
    });

    // Bright impact flare at destination
    if (duration >= 0.08) {
      const fMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flare = new THREE.Mesh(this.flareGeo, fMat);
      flare.position.copy(p2);
      flare.scale.setScalar(thickness * 4.5);
      this.root.add(flare);
      this.transients.push({ kind: 'flare', mesh: flare, mats: [fMat], life: duration * 1.2, maxLife: duration * 1.2 });
    }
  }

  // Smooth expanding radial shockwave ring on ground
  spawnShockwave(x, y, z, maxRadius, colorHex, duration = 0.48) {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, y + 0.14, z);
    mesh.scale.setScalar(0.35);
    this.root.add(mesh);
    this.transients.push({
      kind: 'ring',
      mesh,
      mats: [mat],
      maxRadius,
      life: duration,
      maxLife: duration,
    });
  }

  // Cinematic multi-layer Orbital Ion Strike sky pillar
  spawnOrbitalStrike(x, y, z, radius) {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outer = new THREE.Mesh(this.unitCylGeo, outerMat);
    outer.scale.set(2.8, 52, 2.8);
    outer.position.y = 26;

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(this.unitCylGeo, coreMat);
    core.scale.set(1.15, 52, 1.15);
    core.position.y = 26;

    g.add(outer, core);
    this.root.add(g);
    this.transients.push({ kind: 'pillar', mesh: g, mats: [outerMat, coreMat], life: 0.72, maxLife: 0.72 });

    this.spawnShockwave(x, y + 0.1, z, radius * 1.18, 0x38bdf8, 0.62);
    this.spawnShockwave(x, y + 0.15, z, radius * 0.75, 0xffffff, 0.42);
    this.emitBurst(x, y + 0.8, z, 0x38bdf8, 75, { speed: 15, size: 1.05, life: 0.85, upward: 9.5, gravity: 11 });
    this.emitBurst(x, y + 0.8, z, 0xfef08a, 35, { speed: 10, size: 0.85, life: 0.65, upward: 12, gravity: 13 });
  }

  update(dt, time) {
    // 1. Update soft-glow particle pool
    let dirty = false;
    for (let i = 0; i < this.MAX_P; i++) {
      if (this.pLife[i] <= 0) continue;
      dirty = true;
      this.pLife[i] -= dt;
      const ix = i * 3;
      if (this.pLife[i] <= 0) {
        this.pAlpha[i] = 0;
        continue;
      }
      this.pVel[ix + 1] -= this.pGrav[i] * dt;
      this.pVel[ix] *= 1 - 1.4 * dt;
      this.pVel[ix + 2] *= 1 - 1.4 * dt;
      this.pPos[ix] += this.pVel[ix] * dt;
      this.pPos[ix + 1] = Math.max(0.18, this.pPos[ix + 1] + this.pVel[ix + 1] * dt);
      this.pPos[ix + 2] += this.pVel[ix + 2] * dt;
      this.pAlpha[i] = Math.pow(this.pLife[i] / this.pMaxLife[i], 0.8);
    }
    if (dirty) {
      this.pGeo.attributes.position.needsUpdate = true;
      this.pGeo.attributes.aColor.needsUpdate = true;
      this.pGeo.attributes.aSize.needsUpdate = true;
      this.pGeo.attributes.aAlpha.needsUpdate = true;
    }

    // 2. Float ambient aether motes
    const mPos = this.mGeo.attributes.position.array;
    for (let i = 0; i < this.MOTE_COUNT; i++) {
      const ix = i * 3;
      mPos[ix] = this.mBase[ix] + Math.sin(time * 0.45 + i) * 0.7;
      mPos[ix + 1] = ((this.mBase[ix + 1] + time * 0.45 + 3.0) % 12.0) - 2.5;
      mPos[ix + 2] = this.mBase[ix + 2] + Math.cos(time * 0.4 + i * 1.3) * 0.7;
    }
    this.mGeo.attributes.position.needsUpdate = true;

    // 3. Update transient beams, rings, flares
    for (let i = this.transients.length - 1; i >= 0; i--) {
      const tr = this.transients[i];
      tr.life -= dt;
      const ratio = Math.max(0, tr.life / tr.maxLife);

      if (tr.kind === 'ring') {
        const ease = 1 - Math.pow(ratio, 2.2);
        tr.mesh.scale.setScalar(0.35 + ease * tr.maxRadius);
        tr.mats[0].opacity = ratio * 0.85;
      } else if (tr.kind === 'pillar') {
        tr.mesh.scale.set(0.3 + ratio * 0.9, 1, 0.3 + ratio * 0.9);
        tr.mats.forEach((m) => (m.opacity = ratio * 0.85));
      } else if (tr.kind === 'beam') {
        tr.mats[0].opacity = ratio * 0.72;
        tr.mats[1].opacity = ratio * 0.95;
      } else {
        tr.mesh.scale.multiplyScalar(1 + dt * 2.5);
        tr.mats[0].opacity = ratio * 0.85;
      }

      if (tr.life <= 0) {
        this.root.remove(tr.mesh);
        tr.mats.forEach((m) => m.dispose());
        this.transients.splice(i, 1);
      }
    }
  }
}
