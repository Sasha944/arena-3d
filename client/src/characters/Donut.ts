import * as THREE from 'three';

/** Скільки укусів на один пончик. */
export const DONUT_BITES = 7;
const R = 0.34; // радіус кільця, м
const TUBE = 0.15;
const SPRINKLES = 46;
const SPRINKLE_COLORS = [0xffffff, 0x4fd1ff, 0xffe14a, 0x7cff6a, 0xff6b5b, 0xb47cff];

/**
 * Великий кольоровий пончик із джемом. Їсться по шматку: кожен укус «відкушує» дугу,
 * на зрізі видно червоний джем. Кільце лежить у площині XY (дивиться на −Z / +Z).
 */
export class Donut {
  readonly root = new THREE.Group();
  private dough: THREE.Mesh;
  private glaze: THREE.Mesh;
  private jam: THREE.Mesh;
  private jamEnd: THREE.Mesh;
  private sprinkles: THREE.InstancedMesh;
  private sprAng: number[] = [];
  bites = 0;

  constructor() {
    const doughMat = new THREE.MeshStandardMaterial({ color: 0xd99a55, roughness: 0.85 });
    const glazeMat = new THREE.MeshStandardMaterial({ color: 0xff5fae, roughness: 0.4, emissive: 0xff2f8f, emissiveIntensity: 0.18 });
    const jamMat = new THREE.MeshStandardMaterial({ color: 0xc2122a, roughness: 0.25, emissive: 0x6a0010, emissiveIntensity: 0.35 });
    this.dough = new THREE.Mesh(new THREE.BufferGeometry(), doughMat);
    this.glaze = new THREE.Mesh(new THREE.BufferGeometry(), glazeMat);
    // Джем усередині — видно на зрізі після першого укусу.
    this.jam = new THREE.Mesh(new THREE.CircleGeometry(TUBE * 0.62, 16), jamMat);
    this.jamEnd = new THREE.Mesh(new THREE.SphereGeometry(TUBE * 0.5, 12, 8), jamMat);
    this.jamEnd.scale.set(1, 1, 0.55);
    this.root.add(this.dough, this.glaze, this.jam, this.jamEnd);

    const sg = new THREE.CapsuleGeometry(0.012, 0.045, 2, 4);
    this.sprinkles = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ roughness: 0.5 }), SPRINKLES);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const c = new THREE.Color();
    for (let i = 0; i < SPRINKLES; i++) {
      const ang = Math.random() * Math.PI * 2;
      const tube = (Math.random() - 0.5) * 2.2; // по «верхній» половині трубки (до глядача)
      this.sprAng.push(ang);
      const rr = R + Math.sin(tube) * TUBE * 1.02;
      const z = -Math.cos(tube) * TUBE * 1.05;
      e.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      m.compose(new THREE.Vector3(Math.cos(ang) * rr, Math.sin(ang) * rr, z), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
      this.sprinkles.setMatrixAt(i, m);
      this.sprinkles.setColorAt(i, c.setHex(SPRINKLE_COLORS[i % SPRINKLE_COLORS.length]!));
    }
    this.root.add(this.sprinkles);
    this.rebuild();
  }

  /** Кут (у площині кільця), де зараз відкушений край — сюди наступний укус. */
  get biteAngle() {
    return -Math.PI / 2 + Math.PI * 2 * (1 - this.bites / DONUT_BITES);
  }

  /** Один укус. true — пончик доїдено. */
  bite() {
    this.bites = Math.min(DONUT_BITES, this.bites + 1);
    this.rebuild();
    return this.bites >= DONUT_BITES;
  }

  /** Новий, цілий пончик. */
  renew() {
    this.bites = 0;
    this.rebuild();
  }

  private rebuild() {
    const left = 1 - this.bites / DONUT_BITES;
    const arc = Math.max(0.001, Math.PI * 2 * left);
    // Відкушуємо з «верхнього» краю: кільце починається знизу (−π/2) і йде проти годинникової.
    const start = -Math.PI / 2;
    this.dough.geometry.dispose();
    this.dough.geometry = new THREE.TorusGeometry(R, TUBE, 14, 40, arc);
    this.glaze.geometry.dispose();
    // Глазур — трохи товща трубка, лише з боку глядача (півтрубки нахилені до −Z).
    this.glaze.geometry = new THREE.TorusGeometry(R, TUBE * 1.06, 10, 40, arc);
    this.glaze.scale.set(1, 1, 0.75);
    this.glaze.position.z = -TUBE * 0.28;
    this.dough.rotation.z = this.glaze.rotation.z = start;
    const eaten = this.bites > 0 && this.bites < DONUT_BITES;
    this.dough.visible = this.glaze.visible = this.bites < DONUT_BITES;
    // Зріз: червоний джем на торці відкушеного краю.
    const endA = start + arc;
    this.jam.visible = this.jamEnd.visible = eaten;
    this.jam.position.set(Math.cos(endA) * R, Math.sin(endA) * R, 0);
    this.jam.rotation.set(0, Math.PI / 2, 0);
    this.jam.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), endA);
    this.jamEnd.position.copy(this.jam.position);
    // Посипка — лише там, де пончик ще є (з'їдені — масштаб 0).
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    for (let i = 0; i < SPRINKLES; i++) {
      this.sprinkles.getMatrixAt(i, m);
      m.decompose(p, q, s);
      let a = this.sprAng[i]! - start;
      a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      s.setScalar(a <= arc && this.bites < DONUT_BITES ? 1 : 0);
      this.sprinkles.setMatrixAt(i, m.compose(p, q, s));
    }
    this.sprinkles.instanceMatrix.needsUpdate = true;
  }
}
