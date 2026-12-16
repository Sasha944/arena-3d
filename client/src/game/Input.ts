import { CAMERA, SPIN, clamp } from '@arena/shared';

/** Клавіатура + миша з Pointer Lock. Поворот миші накопичується одразу (без затримки тику). */
const DIR_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const TAP_DIR: Record<string, number> = { KeyW: 1, ArrowUp: 1, KeyS: 2, ArrowDown: 2, KeyA: 3, ArrowLeft: 3, KeyD: 4, ArrowRight: 4 };

export class Input {
  private keys = new Set<string>();
  private lastTap = new Map<string, number>();
  private doubleTap = 0;

  /** Напрям подвійного натискання з минулого разу (0 — не було; 1 вперед, 2 назад, 3 ліво, 4 право) і скинути. */
  consumeDoubleTap() {
    const d = this.doubleTap;
    this.doubleTap = 0;
    return d;
  }
  fireHeld = false;
  locked = false;
  /** Накопичений поворот від миші з моменту останнього consumeLook(). */
  private dYaw = 0;
  private dPitch = 0;
  onLockChange: (locked: boolean) => void = () => {};
  /** Сенсорне керування: джойстик (x — вправо, y — вниз, −1..1) і кнопка стрибка. */
  touchMove = { x: 0, y: 0 };
  touchJump = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      // Подвійне натискання напрямку (не автоповтор утримуваної клавіші).
      if (!e.repeat && DIR_KEYS.includes(e.code)) {
        const now = performance.now();
        const prev = this.lastTap.get(e.code);
        if (prev !== undefined && now - prev < SPIN.doubleTap * 1000) {
          this.doubleTap = TAP_DIR[e.code] ?? 0;
          this.lastTap.delete(e.code);
        } else this.lastTap.set(e.code, now);
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.fireHeld = false;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.fireHeld = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.fireHeld = false;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.dYaw -= e.movementX * CAMERA.sensitivity;
      this.dPitch -= e.movementY * CAMERA.sensitivity;
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.fireHeld = false;
      this.onLockChange(this.locked);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  async lock() {
    try {
      // unadjustedMovement — «сирий» ввід миші без прискорення ОС, якщо браузер уміє.
      await (this.canvas.requestPointerLock as (o?: object) => Promise<void> | void).call(this.canvas, { unadjustedMovement: true });
    } catch {
      try {
        await this.canvas.requestPointerLock();
      } catch {
        /* браузер відмовив — грати можна лише клавіатурою */
      }
    }
  }

  down(code: string) {
    return this.keys.has(code);
  }

  axis(neg: string[], pos: string[]) {
    return (pos.some((k) => this.keys.has(k)) ? 1 : 0) - (neg.some((k) => this.keys.has(k)) ? 1 : 0);
  }

  get forward() {
    return clamp(this.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) - this.touchMove.y, -1, 1);
  }
  get right() {
    return clamp(this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + this.touchMove.x, -1, 1);
  }
  get jump() {
    return this.keys.has('Space') || this.touchJump;
  }

  /** Огляд гіроскопом: поворот вліво (+) і вгору (+), у радіанах. */
  addLookRad(yaw: number, up: number) {
    this.dYaw += yaw;
    this.dPitch += up;
  }

  /** Огляд пальцем: зсув у пікселях екрана. */
  addLook(dx: number, dy: number) {
    const k = 0.0058;
    this.dYaw -= dx * k;
    this.dPitch -= dy * k;
  }

  applyLook(yaw: number, pitch: number) {
    const ny = yaw + this.dYaw;
    const np = clamp(pitch + this.dPitch, CAMERA.minPitch, CAMERA.maxPitch);
    this.dYaw = this.dPitch = 0;
    return { yaw: ny, pitch: np };
  }
}
