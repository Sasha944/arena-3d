import { CAMERA, clamp } from '@arena/shared';

/** Клавіатура + миша з Pointer Lock. Поворот миші накопичується одразу (без затримки тику). */
export class Input {
  private keys = new Set<string>();
  fireHeld = false;
  locked = false;
  /** Накопичений поворот від миші з моменту останнього consumeLook(). */
  private dYaw = 0;
  private dPitch = 0;
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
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
    return this.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
  }
  get right() {
    return this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
  }
  get jump() {
    return this.keys.has('Space');
  }

  applyLook(yaw: number, pitch: number) {
    const ny = yaw + this.dYaw;
    const np = clamp(pitch + this.dPitch, CAMERA.minPitch, CAMERA.maxPitch);
    this.dYaw = this.dPitch = 0;
    return { yaw: ny, pitch: np };
  }
}
