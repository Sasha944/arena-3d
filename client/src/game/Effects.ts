import * as THREE from 'three';

const MAX_PARTICLES = 700;
const MAX_TRACERS = 24;
const MAX_DECALS = 80;

/**
 * Усі ефекти пулами: частинки (один InstancedMesh = один draw call),
 * трасери, спалахи дула, сліди від куль. Нічого не створюється під час гри.
 */
export class Effects {
  private particles: THREE.InstancedMesh;
  private pPos = new Float32Array(MAX_PARTICLES * 3);
  private pVel = new Float32Array(MAX_PARTICLES * 3);
  private pRot = new Float32Array(MAX_PARTICLES * 3);
  private pLife = new Float32Array(MAX_PARTICLES);
  private pMax = new Float32Array(MAX_PARTICLES);
  private pSize = new Float32Array(MAX_PARTICLES);
  private pGrav = new Float32Array(MAX_PARTICLES);
  private pNext = 0;

  private tracers: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; life: number }[] = [];
  private tNext = 0;
  private flashes: { mesh: THREE.Mesh; life: number }[] = [];
  private fNext = 0;
  private flashLight = new THREE.PointLight(0xffc870, 0, 7, 2);
  private flashLightLife = 0;
  private decals: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number }[] = [];
  private dNext = 0;

  private booms: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; life: number; radius: number }[] = [];
  private bNext = 0;
  private smokes: { spr: THREE.Sprite; mat: THREE.SpriteMaterial; life: number; max: number; size: number; vel: THREE.Vector3 }[] = [];
  private sNext = 0;
  private flames: { spr: THREE.Sprite; mat: THREE.SpriteMaterial; life: number; max: number; size: number; vel: THREE.Vector3 }[] = [];
  private flNext = 0;
  private jetLight = new THREE.PointLight(0xff8a2a, 0, 9, 2);
  private jetWant = 0;
  private bubbles: { spr: THREE.Sprite; mat: THREE.SpriteMaterial; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture; life: number }[] = [];
  private bubNext = 0;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.particles = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_PARTICLES);
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particles.frustumCulled = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.setColorAt(i, this.color.set(0xffffff));
      this.hideParticle(i);
    }
    scene.add(this.particles);

    // Дим: м'які спрайти, що ростуть, піднімаються і тануть.
    const smokeTex = radialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
    for (let i = 0; i < 90; i++) {
      const mat = new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0 });
      const spr = new THREE.Sprite(mat);
      spr.visible = false;
      scene.add(spr);
      this.smokes.push({ spr, mat, life: 0, max: 1, size: 1, vel: new THREE.Vector3() });
    }
    // Реактивний вогонь: адитивні спрайти, що з білого ядра переходять у помаранчевий і червоний.
    const flameTex = flameTexture();
    for (let i = 0; i < 220; i++) {
      const mat = new THREE.SpriteMaterial({ map: flameTex, transparent: true, depthWrite: false, opacity: 0, toneMapped: false });
      const spr = new THREE.Sprite(mat);
      spr.visible = false;
      spr.renderOrder = 2;
      scene.add(spr);
      this.flames.push({ spr, mat, life: 0, max: 1, size: 1, vel: new THREE.Vector3() });
    }
    scene.add(this.jetLight);
    // Хмаринки з фразами над головою.
    for (let i = 0; i < 6; i++) {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 128;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
      const spr = new THREE.Sprite(mat);
      spr.scale.set(2.6, 0.65, 1);
      spr.renderOrder = 10;
      spr.visible = false;
      scene.add(spr);
      this.bubbles.push({ spr, mat, ctx: c.getContext('2d')!, tex, life: 0 });
    }

    const tracerGeo = new THREE.BoxGeometry(1, 1, 1);
    tracerGeo.translate(0, 0, 0.5); // lookAt у Object3D повертає +Z до цілі
    for (let i = 0; i < MAX_TRACERS; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0 });
    }

    // Спалах дула — «зірочка» з трьох схрещених площин.
    const star = new THREE.BufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1);
    const parts = [0, 1, 2].map((k) => {
      const g = p.clone();
      if (k === 1) g.rotateY(Math.PI / 2);
      if (k === 2) g.rotateX(Math.PI / 2);
      return g;
    });
    const merged = mergeGeos(parts);
    star.copy(merged);
    const flashMat = new THREE.MeshBasicMaterial({
      map: radialTexture(),
      color: 0xffd27a,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(star, flashMat);
      mesh.visible = false;
      scene.add(mesh);
      this.flashes.push({ mesh, life: 0 });
    }
    scene.add(this.flashLight);

    // Вибухи — сфера, що швидко роздувається й тане.
    const boomGeo = new THREE.SphereGeometry(1, 16, 12);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(boomGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.booms.push({ mesh, mat, life: 0, radius: 1 });
    }

    const decalGeo = new THREE.PlaneGeometry(0.16, 0.16);
    const decalTex = radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
    for (let i = 0; i < MAX_DECALS; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
      const mesh = new THREE.Mesh(decalGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.decals.push({ mesh, mat, age: 0 });
    }
  }

  private hideParticle(i: number) {
    this.dummy.position.set(0, -1000, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    this.particles.setMatrixAt(i, this.dummy.matrix);
    this.pLife[i] = 0;
  }

  /** Випускає count частинок з point у напрямку normal (з розкидом). */
  burst(
    point: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    colors: number[],
    opts: { speed?: number; spread?: number; size?: number; life?: number; gravity?: number } = {},
  ) {
    const speed = opts.speed ?? 6;
    const spread = opts.spread ?? 0.8;
    const size = opts.size ?? 0.06;
    const life = opts.life ?? 0.45;
    const grav = opts.gravity ?? 18;
    for (let k = 0; k < count; k++) {
      const i = this.pNext;
      this.pNext = (this.pNext + 1) % MAX_PARTICLES;
      const sp = speed * (0.4 + Math.random() * 0.8);
      const dx = normal.x + (Math.random() * 2 - 1) * spread;
      const dy = normal.y + (Math.random() * 2 - 1) * spread + 0.3;
      const dz = normal.z + (Math.random() * 2 - 1) * spread;
      const l = Math.hypot(dx, dy, dz) || 1;
      this.pPos.set([point.x, point.y, point.z], i * 3);
      this.pVel.set([(dx / l) * sp, (dy / l) * sp, (dz / l) * sp], i * 3);
      this.pRot.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], i * 3);
      this.pLife[i] = this.pMax[i] = life * (0.6 + Math.random() * 0.8);
      this.pSize[i] = size * (0.6 + Math.random() * 0.9);
      this.pGrav[i] = grav;
      this.particles.setColorAt(i, this.color.setHex(colors[(Math.random() * colors.length) | 0]!));
    }
    this.particles.instanceColor!.needsUpdate = true;
  }

  /** Клуб диму: росте з size до ~3×size, піднімається, тане за life секунд. */
  smoke(pos: THREE.Vector3, vel: THREE.Vector3, size: number, life: number, color = 0x9a958f) {
    const s = this.smokes[this.sNext]!;
    this.sNext = (this.sNext + 1) % this.smokes.length;
    s.spr.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * 0.15, (Math.random() - 0.5) * 0.15, (Math.random() - 0.5) * 0.15));
    s.vel.copy(vel).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4));
    s.life = s.max = life * (0.8 + Math.random() * 0.4);
    s.size = size;
    s.mat.color.setHex(color);
    s.mat.rotation = Math.random() * Math.PI * 2;
    s.spr.visible = true;
  }

  /** Язик реактивного полум'я: летить зі швидкістю vel, живе life секунд. */
  flame(pos: THREE.Vector3, vel: THREE.Vector3, size: number, life: number) {
    const f = this.flames[this.flNext]!;
    this.flNext = (this.flNext + 1) % this.flames.length;
    f.spr.position.copy(pos);
    f.vel.copy(vel);
    f.life = f.max = life * (0.8 + Math.random() * 0.4);
    f.size = size * (0.8 + Math.random() * 0.4);
    f.mat.rotation = Math.random() * Math.PI * 2;
    f.spr.visible = true;
  }

  /** Світло від струменя: викликати щокадру, поки летить. */
  jetGlow(pos: THREE.Vector3, power: number) {
    this.jetLight.position.copy(pos);
    this.jetWant = Math.max(this.jetWant, power);
  }

  /** Фраза-хмаринка над головою (після вбивства). */
  bubble(pos: THREE.Vector3, text: string, color = '#ffd54a') {
    const b = this.bubbles[this.bubNext]!;
    this.bubNext = (this.bubNext + 1) % this.bubbles.length;
    const g = b.ctx;
    g.clearRect(0, 0, 512, 128);
    g.font = '900 56px system-ui, sans-serif';
    const w = Math.min(500, g.measureText(text).width + 60);
    const x0 = (512 - w) / 2;
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.beginPath();
    g.roundRect(x0, 10, w, 96, 40);
    g.fill();
    g.beginPath();
    g.moveTo(236, 104);
    g.lineTo(256, 126);
    g.lineTo(276, 104);
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = color;
    g.beginPath();
    g.roundRect(x0 + 3, 13, w - 6, 90, 38);
    g.stroke();
    g.fillStyle = '#1a1a1a';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 60, 470);
    b.tex.needsUpdate = true;
    b.spr.position.copy(pos);
    b.life = 1.8;
    b.mat.opacity = 1;
    b.spr.visible = true;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xfff0b0) {
    const t = this.tracers[this.tNext]!;
    this.tNext = (this.tNext + 1) % MAX_TRACERS;
    const len = from.distanceTo(to);
    t.mesh.position.copy(from);
    t.mesh.lookAt(to);
    t.mesh.scale.set(0.035, 0.035, len);
    t.mat.color.setHex(color);
    t.mat.opacity = 1;
    t.mesh.visible = true;
    t.life = 0.07;
  }

  muzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3, light = true) {
    const f = this.flashes[this.fNext]!;
    this.fNext = (this.fNext + 1) % this.flashes.length;
    f.mesh.position.copy(pos);
    f.mesh.lookAt(pos.x + dir.x, pos.y + dir.y, pos.z + dir.z);
    f.mesh.rotateZ(Math.random() * Math.PI);
    f.mesh.scale.setScalar(0.35 + Math.random() * 0.25);
    f.mesh.visible = true;
    f.life = 0.05;
    if (light) {
      this.flashLight.position.copy(pos);
      this.flashLight.intensity = 18;
      this.flashLight.distance = 7;
      this.flashLightLife = 0.06;
    }
  }

  explosion(pos: THREE.Vector3, radius: number, color = 0xffb347) {
    const b = this.booms[this.bNext]!;
    this.bNext = (this.bNext + 1) % this.booms.length;
    b.mesh.position.copy(pos);
    b.mat.color.setHex(color);
    b.radius = radius;
    b.life = 0.32;
    b.mesh.visible = true;
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = 60;
    this.flashLight.distance = radius * 5;
    this.flashLightLife = 0.06;
  }

  decal(point: THREE.Vector3, normal: THREE.Vector3, color = 0x141414, size = 1) {
    const d = this.decals[this.dNext]!;
    this.dNext = (this.dNext + 1) % MAX_DECALS;
    d.mesh.position.copy(point).addScaledVector(normal, 0.01);
    d.mesh.lookAt(point.x + normal.x, point.y + normal.y, point.z + normal.z);
    d.mesh.rotateZ(Math.random() * Math.PI);
    const s = (0.8 + Math.random() * 0.5) * size;
    d.mesh.scale.set(s, s, 1);
    d.mat.color.setHex(color);
    d.mat.opacity = 0.85;
    d.mesh.visible = true;
    d.age = 0;
  }

  update(dt: number) {
    const d = this.dummy;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.pLife[i]! <= 0) continue;
      this.pLife[i]! -= dt;
      if (this.pLife[i]! <= 0) {
        this.hideParticle(i);
        continue;
      }
      const o = i * 3;
      this.pVel[o + 1]! -= this.pGrav[i]! * dt;
      // Легкий опір повітря.
      const drag = Math.exp(-2.5 * dt);
      this.pVel[o]! *= drag;
      this.pVel[o + 2]! *= drag;
      this.pPos[o]! += this.pVel[o]! * dt;
      this.pPos[o + 1]! += this.pVel[o + 1]! * dt;
      this.pPos[o + 2]! += this.pVel[o + 2]! * dt;
      // Відскок від підлоги.
      if (this.pPos[o + 1]! < 0.02) {
        this.pPos[o + 1] = 0.02;
        this.pVel[o + 1] = -this.pVel[o + 1]! * 0.35;
        this.pVel[o]! *= 0.6;
        this.pVel[o + 2]! *= 0.6;
      }
      this.pRot[o]! += dt * 9;
      this.pRot[o + 1]! += dt * 7;
      const k = this.pLife[i]! / this.pMax[i]!;
      d.position.set(this.pPos[o]!, this.pPos[o + 1]!, this.pPos[o + 2]!);
      d.rotation.set(this.pRot[o]!, this.pRot[o + 1]!, 0);
      d.scale.setScalar(this.pSize[i]! * Math.min(1, k * 2.5));
      d.updateMatrix();
      this.particles.setMatrixAt(i, d.matrix);
    }
    this.particles.instanceMatrix.needsUpdate = true;

    for (const t of this.tracers) {
      if (!t.mesh.visible) continue;
      t.life -= dt;
      t.mat.opacity = Math.max(0, t.life / 0.07);
      if (t.life <= 0) t.mesh.visible = false;
    }
    for (const f of this.flashes) {
      if (!f.mesh.visible) continue;
      f.life -= dt;
      if (f.life <= 0) f.mesh.visible = false;
    }
    if (this.flashLightLife > 0) {
      this.flashLightLife -= dt;
      this.flashLight.intensity = this.flashLightLife > 0 ? this.flashLight.intensity * 0.8 : 0;
    }
    for (const b of this.booms) {
      if (!b.mesh.visible) continue;
      b.life -= dt;
      const k = 1 - Math.max(0, b.life) / 0.32;
      b.mesh.scale.setScalar(b.radius * (0.3 + 0.8 * Math.sqrt(k)));
      b.mat.opacity = (1 - k) * 0.85;
      if (b.life <= 0) b.mesh.visible = false;
    }
    for (const s of this.smokes) {
      if (!s.spr.visible) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.spr.visible = false;
        continue;
      }
      const k = 1 - s.life / s.max; // 0 → 1
      s.vel.multiplyScalar(Math.exp(-2 * dt));
      s.vel.y += 1.2 * dt; // теплий дим спливає
      s.spr.position.addScaledVector(s.vel, dt);
      s.spr.scale.setScalar(s.size * (1 + k * 2));
      s.mat.opacity = 0.75 * (1 - k) * Math.min(1, k * 8);
    }
    for (const f of this.flames) {
      if (!f.spr.visible) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.spr.visible = false;
        continue;
      }
      const k = 1 - f.life / f.max; // 0 → 1
      f.vel.multiplyScalar(Math.exp(-2.5 * dt));
      f.vel.y += 1.5 * dt;
      f.spr.position.addScaledVector(f.vel, dt);
      // Біле ядро → жовтий → помаранчевий → темно-червоний.
      if (k < 0.08) f.mat.color.setRGB(1, 0.9, 0.45);
      else if (k < 0.3) f.mat.color.setRGB(1, 0.9 - (k - 0.08) * 2.2, Math.max(0.04, 0.45 - (k - 0.08) * 1.9));
      else f.mat.color.setRGB(Math.max(0.45, 1 - (k - 0.3) * 0.8), Math.max(0.06, 0.42 - (k - 0.3) * 0.7), 0.04);
      f.spr.scale.setScalar(f.size * (0.7 + k * 0.9));
      f.mat.opacity = Math.min(0.95, (1 - k) * 1.8) * (k > 0.75 ? 0.7 : 1);
    }
    // Мерехтіння світла від струменя.
    this.jetLight.intensity += ((this.jetWant > 0 ? this.jetWant * (0.8 + Math.random() * 0.4) : 0) - this.jetLight.intensity) * Math.min(1, dt * 20);
    this.jetWant = 0;
    for (const b of this.bubbles) {
      if (!b.spr.visible) continue;
      b.life -= dt;
      b.spr.position.y += dt * 0.5;
      const k = 1.8 - b.life; // вік
      const pop = k < 0.15 ? 0.6 + (k / 0.15) * 0.5 : k < 0.3 ? 1.1 - ((k - 0.15) / 0.15) * 0.1 : 1;
      b.spr.scale.set(2.6 * pop, 0.65 * pop, 1);
      b.mat.opacity = Math.min(1, b.life / 0.4);
      if (b.life <= 0) b.spr.visible = false;
    }
    for (const dc of this.decals) {
      if (!dc.mesh.visible) continue;
      dc.age += dt;
      if (dc.age > 6) {
        dc.mat.opacity = Math.max(0, 0.85 - (dc.age - 6));
        if (dc.mat.opacity <= 0) dc.mesh.visible = false;
      }
    }
  }
}

/** М'яка «язикова» текстура полум'я з гарячим центром. */
function flameTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.3)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function mergeGeos(geos: THREE.BufferGeometry[]) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let off = 0;
  for (const g of geos) {
    const p = g.getAttribute('position');
    const u = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      uv.push(u.getX(i), u.getY(i));
    }
    const ix = g.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + off);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}
