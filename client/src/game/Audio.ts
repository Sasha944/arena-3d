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

  private burst(dur: number, vol: number, freq: number, q = 0.8, pan = 0, delay = 0) {
    if (!this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime + delay;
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
  // ---------- Голос ----------
  private voices = new Map<string, AudioBuffer | null>();
  private voiceUntil = 0;
  private lastVoice = '';

  /** Підвантажити фрази заздалегідь (файлів, яких немає, просто не буде у списку). */
  preloadVoices(urls: string[]) {
    if (!this.ctx) return;
    for (const u of urls) {
      if (this.voices.has(u)) continue;
      this.voices.set(u, null);
      const ctx = this.ctx;
      fetch(u)
        .then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? r.arrayBuffer() : Promise.reject()))
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => this.voices.set(u, buf))
        .catch(() => this.voices.delete(u));
    }
  }

  private verbIr: AudioBuffer | null = null;
  /** Відлуння відкритої площі (згенерований імпульс ~0.9 с). */
  private reverb() {
    const ctx = this.ctx!;
    if (this.verbIr) {
      const c = ctx.createConvolver();
      c.buffer = this.verbIr;
      return c;
    }
    const len = Math.floor(ctx.sampleRate * 0.9);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate;
        // Ранні відбиття від будівель + м'який хвіст.
        const early = t > 0.035 && t < 0.12 && Math.random() < 0.02 ? 0.6 : 0;
        d[i] = ((Math.random() * 2 - 1) * Math.exp(-t * 5.5) + early * (Math.random() < 0.5 ? -1 : 1)) * 0.5;
      }
    }
    this.verbIr = ir;
    const c = ctx.createConvolver();
    c.buffer = ir;
    return c;
  }

  /** Чи є хоч одна завантажена фраза зі списку. */
  hasVoice(urls: string[]): boolean {
    this.preloadVoices(urls);
    return urls.some((u) => this.voices.get(u));
  }

  /** Випадкова фраза зі списку (не та сама двічі поспіль, не поверх іншої). true — якщо заграла. */
  voice(urls: string[], volume = 1, pan = 0): boolean {
    if (!this.ctx || !this.master) return false;
    this.preloadVoices(urls);
    const ready = urls.filter((u) => this.voices.get(u));
    if (!ready.length) return false;
    if (this.ctx.currentTime < this.voiceUntil) return true; // ще договорює попередню
    const pool = ready.length > 1 ? ready.filter((u) => u !== this.lastVoice) : ready;
    const url = pool[(Math.random() * pool.length) | 0]!;
    this.lastVoice = url;
    const buf = this.voices.get(url)!;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    // «Вбудовуємо» голос у гру: прибираємо гул і різкі верхи, стискаємо динаміку,
    // ставимо в простір (панорама + відлуння площі) і робимо тихішим за ефекти.
    const ctx = this.ctx;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 140;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5200;
    const body = ctx.createBiquadFilter(); // трохи «тіла» в середині, як у ігрових озвучках
    body.type = 'peaking';
    body.frequency.value = 1600;
    body.Q.value = 0.8;
    body.gain.value = 2.5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.15;
    const pn = ctx.createStereoPanner();
    pn.pan.value = pan;
    const dry = ctx.createGain();
    dry.gain.value = 1.15 * Math.max(0.25, volume);
    const wet = ctx.createGain();
    wet.gain.value = 0.32 * Math.max(0.25, volume);
    s.connect(hp).connect(lp).connect(body).connect(comp).connect(pn);
    pn.connect(dry).connect(this.master);
    pn.connect(this.reverb()).connect(wet).connect(this.master);
    s.start();
    this.voiceUntil = this.ctx.currentTime + buf.duration;
    return true;
  }

  /** Смерть Санича, 1-а фаза: «здувається» — свист униз і тремтіння. */
  shrink(volume = 1) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lg = this.ctx.createGain();
    const g = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(820, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.6);
    lfo.frequency.value = 22;
    lg.gain.value = 40;
    lfo.connect(lg).connect(o.frequency);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3000, t);
    f.frequency.exponentialRampToValueAtTime(400, t + 0.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * volume, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
    o.connect(f).connect(g).connect(this.master);
    o.start(t);
    lfo.start(t);
    o.stop(t + 0.65);
    lfo.stop(t + 0.65);
    this.burst(0.55, 0.12 * volume, 1800, 0.6);
  }

  /** Смерть Санича, 2-а фаза: шльоп у калюжу й булькання. `delay` — коли саме. */
  puddle(volume = 1, delay = 0) {
    this.tone(190, 55, 0.22, 0.4 * volume, 'sine', delay);
    this.burst(0.18, 0.3 * volume, 700, 0.9, 0, delay);
    for (let i = 0; i < 4; i++) {
      const d = delay + 0.18 + i * 0.13 + Math.random() * 0.05;
      const f = 380 + Math.random() * 300;
      this.tone(f, f * 2.2, 0.07, 0.12 * volume, 'sine', d);
    }
  }

  quack() {
    this.tone(700, 500, 0.08, 0.2, 'square');
  }
  impact() {
    this.burst(0.05, 0.2, 3500, 2);
  }
}
