import * as THREE from 'three';

const MAX = 420;

/**
 * Пір'я від вибухів: розлітається хмарою, гальмує в повітрі, далі плавно
 * спадає «маятником» і крутиться, а на землі лягає й лежить ще кілька секунд.
 * Один InstancedMesh — один draw call на все пір'я.
 */
export class Feathers {
  private mesh: THREE.InstancedMesh;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private rot = new Float32Array(MAX * 3);
  private spin = new Float32Array(MAX * 3);
  private phase = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private life = new Float32Array(MAX); // > 0 — живе; секунди до зникнення
  private landed = new Uint8Array(MAX);
  private floor = new Float32Array(MAX);
  private next = 0;
  private time = 0;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();

  /** Висота поверхні під точкою (для приземлення пір'я). */
  groundAt: (x: number, z: number, y: number) => number = () => 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(0.42, 1);
    const mat = new THREE.MeshBasicMaterial({ map: featherTexture(), alphaTest: 0.4, side: THREE.DoubleSide, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < MAX; i++) {
      this.mesh.setColorAt(i, this.color.set(0xffffff));
      this.hide(i);
    }
    scene.add(this.mesh);
  }

  /** Хмара пір'я з точки. `colors` — палітра (на кожну пір'їну випадковий колір). */
  burst(at: THREE.Vector3, count: number, colors: number[], power = 1) {
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      const o = i * 3;
      // Випадковий напрям, з перевагою вгору: пір'я злітає над вибухом.
      const th = Math.random() * Math.PI * 2;
      const up = 0.15 + Math.random() * 0.95;
      const sp = (3 + Math.random() * 6.5) * power;
      const hr = Math.sqrt(1 - up * up);
      this.pos[o] = at.x + (Math.random() - 0.5) * 0.3;
      this.pos[o + 1] = at.y + (Math.random() - 0.5) * 0.3;
      this.pos[o + 2] = at.z + (Math.random() - 0.5) * 0.3;
      this.vel[o] = Math.cos(th) * hr * sp;
      this.vel[o + 1] = up * sp;
      this.vel[o + 2] = Math.sin(th) * hr * sp;
      this.rot[o] = Math.random() * 6.28;
      this.rot[o + 1] = Math.random() * 6.28;
      this.rot[o + 2] = Math.random() * 6.28;
      this.spin[o] = (Math.random() - 0.5) * 10;
      this.spin[o + 1] = (Math.random() - 0.5) * 6;
      this.spin[o + 2] = (Math.random() - 0.5) * 10;
      this.phase[i] = Math.random() * 6.28;
      this.size[i] = 0.13 + Math.random() * 0.13;
      this.life[i] = 9 + Math.random() * 4;
      this.landed[i] = 0;
      this.floor[i] = -1e9;
      this.mesh.setColorAt(i, this.color.setHex(colors[(Math.random() * colors.length) | 0]!));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number) {
    this.time += dt;
    const d = this.dummy;
    let any = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i]! <= 0) continue;
      any = true;
      const o = i * 3;
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) {
        this.hide(i);
        continue;
      }
      if (!this.landed[i]) {
        // Сильний опір повітря: швидкий розліт швидко гасне.
        const drag = Math.exp(-3.2 * dt);
        this.vel[o]! *= drag;
        this.vel[o + 2]! *= drag;
        this.vel[o + 1] = this.vel[o + 1]! * drag - 5 * dt;
        // Пір'я падає повільно: обмежуємо швидкість падіння.
        if (this.vel[o + 1]! < -0.75) this.vel[o + 1] = -0.75;
        // «Маятник»: пір'їна гойдається з боку в бік, поки падає.
        const sway = Math.sin(this.time * 3.1 + this.phase[i]!);
        this.pos[o]! += (this.vel[o]! + sway * 0.55) * dt;
        this.pos[o + 1]! += this.vel[o + 1]! * dt;
        this.pos[o + 2]! += (this.vel[o + 2]! + Math.cos(this.time * 2.3 + this.phase[i]!) * 0.35) * dt;
        this.rot[o]! += this.spin[o]! * dt;
        this.rot[o + 1]! += this.spin[o + 1]! * dt;
        this.rot[o + 2] = sway * 0.9 + this.spin[o + 2]! * 0.05;
        // Поверхня під пір'їною: рахуємо лише коли вона опускається нижче за останню відому.
        if (this.vel[o + 1]! < 0 && (this.floor[i] === -1e9 || (i + Math.floor(this.time * 60)) % 6 === 0)) {
          this.floor[i] = this.groundAt(this.pos[o]!, this.pos[o + 2]!, this.pos[o + 1]!);
        }
        if (this.vel[o + 1]! < 0 && this.pos[o + 1]! <= this.floor[i]! + 0.015) {
          // Лягла: пласко на поверхню, під випадковим кутом.
          this.landed[i] = 1;
          this.pos[o + 1] = this.floor[i]! + 0.012 + (i % 7) * 0.0012;
          this.rot[o] = -Math.PI / 2;
          this.rot[o + 1] = 0;
          this.rot[o + 2] = Math.random() * 6.28;
          this.life[i] = Math.min(this.life[i]!, 6 + Math.random() * 3);
        }
      }
      // Наприкінці життя тане (зменшується).
      const fade = Math.min(1, this.life[i]! / 1.2);
      const s = this.size[i]! * fade;
      d.position.set(this.pos[o]!, this.pos[o + 1]!, this.pos[o + 2]!);
      if (this.landed[i]) d.rotation.set(-Math.PI / 2, 0, this.rot[o + 2]!, 'YXZ');
      else d.rotation.set(this.rot[o]!, this.rot[o + 1]!, this.rot[o + 2]!);
      d.scale.set(s, s, s);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }

  private hide(i: number) {
    this.life[i] = 0;
    this.dummy.position.set(0, -999, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Біла пір'їна (колір дає інстанс): стрижень, пухнасті бородки, загнутий кінчик. */
function featherTexture() {
  const W = 64;
  const H = 160;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  // Опахало — витягнутий «листок», ширший унизу, загострений угорі.
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(W / 2, 6);
  g.bezierCurveTo(W - 4, 40, W - 2, 110, W / 2 + 4, H - 22);
  g.lineTo(W / 2 - 4, H - 22);
  g.bezierCurveTo(2, 110, 4, 40, W / 2, 6);
  g.fill();
  // Зубчики по краях — «розпушені» бородки.
  g.globalCompositeOperation = 'destination-out';
  for (let y = 24; y < H - 30; y += 9) {
    const side = (y / 9) % 2 ? 1 : -1;
    g.beginPath();
    g.moveTo(side > 0 ? W : 0, y - 6);
    g.lineTo(W / 2 + side * (W / 2 - 9), y + 4);
    g.lineTo(side > 0 ? W : 0, y + 10);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  // Пух біля основи.
  g.fillStyle = 'rgba(255,255,255,0.9)';
  for (let k = 0; k < 9; k++) {
    g.beginPath();
    g.arc(W / 2 + (Math.random() - 0.5) * 22, H - 30 + Math.random() * 10, 4 + Math.random() * 3, 0, Math.PI * 2);
    g.fill();
  }
  // Бородки — тонкі світліші/темніші лінії під кутом.
  g.strokeStyle = 'rgba(0,0,0,0.13)';
  g.lineWidth = 1;
  for (let y = 16; y < H - 30; y += 4) {
    g.beginPath();
    g.moveTo(W / 2, y + 6);
    g.lineTo(6, y - 6);
    g.moveTo(W / 2, y + 6);
    g.lineTo(W - 6, y - 6);
    g.stroke();
  }
  // Стрижень.
  g.strokeStyle = 'rgba(255,255,255,1)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(W / 2, 10);
  g.quadraticCurveTo(W / 2 + 3, H / 2, W / 2, H - 2);
  g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.18)';
  g.lineWidth = 1;
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
