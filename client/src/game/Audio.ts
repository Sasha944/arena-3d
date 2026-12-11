/** Синтезовані звуки через WebAudio — без файлів, нуль байтів асетів. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    this.ctx = new AudioContext();
    // iOS: «розблоковуємо» звук коротким беззвучним буфером прямо в жесті користувача.
    const silent = this.ctx.createBufferSource();
    silent.buffer = this.ctx.createBuffer(1, 1, 22050);
    silent.connect(this.ctx.destination);
    silent.start(0);
    void this.ctx.resume();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.35;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 0.5;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  private env(g: GainNode, t: number, peak: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  private tone(freq: number, to: number, dur: number, vol: number, type: OscillatorType = 'sine', delay = 0) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    this.env(g, t, vol, dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, vol: number, freq: number, q = 0.8, pan = 0) {
    if (!this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    this.env(g, t, vol, dur);
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(this.master);
    s.start(t, Math.random() * 0.3);
    s.stop(t + dur + 0.02);
  }

  shot(volume = 1, pan = 0) {
    this.burst(0.12, 0.9 * volume, 1800, 0.6, pan);
    this.tone(180, 50, 0.12, 0.6 * volume, 'triangle');
  }
  hit() {
    this.tone(1400, 1100, 0.06, 0.25, 'square');
  }
  kill() {
    this.tone(900, 900, 0.08, 0.25, 'square');
    this.tone(1350, 1350, 0.12, 0.25, 'square', 0.08);
  }
  hurt() {
    this.tone(220, 90, 0.18, 0.5, 'sawtooth');
  }
  jump() {
    this.tone(260, 420, 0.08, 0.12, 'sine');
  }
  land(strength: number) {
    this.burst(0.08, Math.min(0.5, strength / 20), 300, 1);
  }
  boom(volume = 1) {
    this.burst(0.5, 1.2 * volume, 200, 0.5);
    this.tone(120, 35, 0.45, 0.9 * volume, 'sine');
  }
  splat() {
    this.burst(0.12, 0.5, 900, 1.5);
    this.tone(500, 160, 0.1, 0.2, 'sine');
  }
  clang() {
    this.tone(1800, 1700, 0.25, 0.3, 'triangle');
    this.tone(2700, 2600, 0.18, 0.15, 'sine');
  }
  throwWhoosh(volume = 1) {
    this.burst(0.16, 0.4 * volume, 700, 0.7);
  }
  rocket(volume = 1) {
    this.burst(0.25, 0.7 * volume, 500, 0.5);
    this.tone(300, 900, 0.2, 0.2 * volume, 'sawtooth');
  }
  quack() {
    this.tone(700, 500, 0.08, 0.2, 'square');
  }
  impact() {
    this.burst(0.05, 0.2, 3500, 2);
  }
}
