import type * as THREE from 'three';

export interface AnimInput {
  /** Горизонтальна швидкість, м/с. */
  speed: number;
  /** Швидкість у локальних координатах персонажа: вперед (+) / праворуч (+). */
  localForward: number;
  localRight: number;
  grounded: boolean;
  vy: number;
  alive: boolean;
  pitch: number;
  /** 0..1 — готовність зброї (1 = можна стріляти). Предмет у руці «вискакує» при перезарядці. */
  ready: number;
  /** Зараз працює тяга польоту. */
  flying?: boolean;
  /** Кувирок: k — 0…1 від початку до кінця, f/r — напрям (вперед/вправо). */
  roll?: { k: number; f: number; r: number };
}

/** Спільний інтерфейс для блокової та .glb-моделі. */
export interface CharacterView {
  /** Чи може герой сам щось робити «між справами» (Пінгвінатор їсть пончик). На подіумі меню — ні. */
  idleEating?: boolean;
  /** Видимий зріст моделі, м (якщо відрізняється від стандартних 1.8). Камера відсувається пропорційно. */
  readonly visualHeight?: number;
  /** Висота й ширина «тіла» для влучань (модель вища за стандартні 1.8 м). */
  readonly hitHeight?: number;
  readonly hitRadius?: number;
  readonly root: THREE.Object3D;
  update(dt: number, a: AnimInput): void;
  /** kick — кидок «з ноги» (якщо персонаж уміє). */
  shoot(kick?: boolean): void;
  /** Лінія розсипання на попіл під час смерті (світові координати) або null. */
  /** Заряджає удар ногою: нога замахнута назад, тремтить (k 0…1); null — відпустити. */
  holdKick?(k: number | null): void;
  ashLine?(): { x: number; z: number; y0: number; y1: number } | null;
  /** Скільки триває підкидання перед ударом ногою, с (нема — не вміє). */
  readonly kickWindup?: number;
  /** Від відпускання зарядженого удару до вильоту, с. */
  readonly kickStrike?: number;
  /** Де зараз стопа, що б'є (світові координати). */
  getKickPoint?(out: THREE.Vector3): THREE.Vector3;
  /** Рука, що підкидає яйце (світові координати). */
  getTossHand?(out: THREE.Vector3): THREE.Vector3;
  /** Замах перед кидком, с: снаряд вилітає після нього (0/нема — одразу). */
  readonly windup?: number;
  hit(): void;
  die(): void;
  /** Висота землі під персонажем (світова) — щоб калюжа/тінь лягали на підлогу, навіть якщо він у повітрі. */
  groundY?: number;
  respawn(): void;
  jump(): void;
  land(strength: number): void;
  /** Світова позиція дула зброї. */
  getMuzzle(out: THREE.Vector3): THREE.Vector3;
  /** Відкусив пончик цього кадру: true і точка рота (для крихт). */
  popBite?(out: THREE.Vector3): boolean;
  /** Радість після вбивства. */
  celebrate?(): void;
  /** Світова точка вихлопу (сопло бочки) — звідти йде дим. null — диму немає. */
  getExhaust?(out: THREE.Vector3): THREE.Vector3 | null;
  /** Напрям, куди б'є струмінь із сопла (світові координати, нормований). */
  getExhaustDir?(out: THREE.Vector3): THREE.Vector3;
}

export const damp = (current: number, target: number, rate: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-rate * dt));
