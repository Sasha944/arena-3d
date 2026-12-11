import type { Input } from './Input';

/** Телефон/планшет: основний ввід — палець. */
export const IS_TOUCH = typeof window !== 'undefined' && (window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);

/**
 * Сенсорне керування:
 * - лівий нижній кут — плаваючий джойстик руху (з'являється там, де торкнувся);
 * - права половина екрана — свайп для огляду;
 * - кнопки «кинути» (утримання — автопостріл), «стрибок/політ» і пауза.
 */
export class TouchControls {
  readonly el = document.createElement('div');
  private stick: HTMLElement;
  private knob: HTMLElement;
  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private lookIds = new Map<number, { x: number; y: number }>();
  onPause: () => void = () => {};
  onAnyTouch: () => void = () => {};

  constructor(parent: HTMLElement, private input: Input) {
    this.el.className = 'touch-ui';
    this.el.innerHTML = `
      <div class="t-zone t-left"></div>
      <div class="t-zone t-right"></div>
      <div class="t-stick"><div class="t-knob"></div></div>
      <button class="t-btn t-fire">🎯</button>
      <button class="t-btn t-jump">⤒</button>
      <button class="t-btn t-pause">❚❚</button>`;
    parent.appendChild(this.el);
    this.stick = this.el.querySelector('.t-stick')!;
    this.knob = this.el.querySelector('.t-knob')!;

    const left = this.el.querySelector<HTMLElement>('.t-left')!;
    const right = this.el.querySelector<HTMLElement>('.t-right')!;

    left.addEventListener('pointerdown', (e) => {
      this.onAnyTouch();
      if (this.stickId !== null) return;
      this.stickId = e.pointerId;
      capture(left, e.pointerId);
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stick.style.left = `${e.clientX}px`;
      this.stick.style.top = `${e.clientY}px`;
      this.stick.classList.add('on');
      this.moveStick(e.clientX, e.clientY);
    });
    left.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickId) this.moveStick(e.clientX, e.clientY);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      this.input.touchMove.x = this.input.touchMove.y = 0;
      this.stick.classList.remove('on');
      this.knob.style.transform = '';
    };
    left.addEventListener('pointerup', endStick);
    left.addEventListener('pointercancel', endStick);

    right.addEventListener('pointerdown', (e) => {
      this.onAnyTouch();
      capture(right, e.pointerId);
      this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    right.addEventListener('pointermove', (e) => {
      const p = this.lookIds.get(e.pointerId);
      if (!p) return;
      this.input.addLook(e.clientX - p.x, e.clientY - p.y);
      p.x = e.clientX;
      p.y = e.clientY;
    });
    const endLook = (e: PointerEvent) => this.lookIds.delete(e.pointerId);
    right.addEventListener('pointerup', endLook);
    right.addEventListener('pointercancel', endLook);

    this.hold('.t-fire', (v) => (this.input.fireHeld = v));
    this.hold('.t-jump', (v) => (this.input.touchJump = v));
    this.el.querySelector('.t-pause')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onPause();
    });
    // Кнопка вогню теж крутить камеру, якщо вести пальцем (як у мобільних шутерах).
    const fire = this.el.querySelector<HTMLElement>('.t-fire')!;
    let fp: { id: number; x: number; y: number } | null = null;
    fire.addEventListener('pointerdown', (e) => (fp = { id: e.pointerId, x: e.clientX, y: e.clientY }));
    fire.addEventListener('pointermove', (e) => {
      if (!fp || fp.id !== e.pointerId) return;
      this.input.addLook(e.clientX - fp.x, e.clientY - fp.y);
      fp.x = e.clientX;
      fp.y = e.clientY;
    });
    fire.addEventListener('pointerup', () => (fp = null));
    fire.addEventListener('pointercancel', () => (fp = null));

    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.show(false);
  }

  show(v: boolean) {
    this.el.style.display = v ? 'block' : 'none';
    if (!v) {
      this.input.fireHeld = false;
      this.input.touchJump = false;
      this.input.touchMove.x = this.input.touchMove.y = 0;
      this.stickId = null;
      this.lookIds.clear();
      this.stick.classList.remove('on');
    }
  }

  private moveStick(x: number, y: number) {
    const R = 52;
    let dx = x - this.stickOrigin.x;
    let dy = y - this.stickOrigin.y;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      dx = (dx / d) * R;
      dy = (dy / d) * R;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // Мертва зона 15% — щоб персонаж не «повзав» від тремтіння пальця.
    const k = Math.max(0, Math.min(1, (d - R * 0.15) / (R * 0.85)));
    const len = Math.hypot(dx, dy) || 1;
    this.input.touchMove.x = (dx / len) * k;
    this.input.touchMove.y = (dy / len) * k;
  }

  private hold(sel: string, set: (v: boolean) => void) {
    const b = this.el.querySelector<HTMLElement>(sel)!;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onAnyTouch();
      capture(b, e.pointerId);
      b.classList.add('down');
      set(true);
    });
    const up = () => {
      b.classList.remove('down');
      set(false);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  }
}

function capture(el: HTMLElement, id: number) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* деякі браузери не дають захопити — тоді просто без захоплення */
  }
}
