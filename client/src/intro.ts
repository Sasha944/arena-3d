/**
 * Заставка перед грою: стартовий екран → відео intro.mp4 з епічним синтезованим саундтреком.
 * Esc (або клік «Пропустити») — одразу до вибору героя. Якщо відео немає — заставки теж немає.
 */
const VIDEO_URL = 'intro.mp4';
/** Звідки починати відео: перші 0.6 с у файлі — кадр-референс із чотирма героями. */
const VIDEO_START = 0.6;
/** Момент у відео, коли фламінго влучає в екран (для удару в музиці). */
const VIDEO_IMPACT = 4.05;
/** Мелодія-«труба» (синтезована з наспіваного мотиву). Фінальна фраза — на 5.05 с від старту. */
/** Мелодія-хор (синтезована з наспіваного мотиву, закінчується на влучанні фламінго). */
const MUSIC_URL = 'intro-choir.wav';
/** Мемна фраза (запис як є, без змін голосу) і коли вона звучить від старту. */
const LINE_URL = 'intro-line.wav';
const LINE_AT = 0;
/** Коли закінчується відео (від старту заставки) — тут з'являється назва гри. */
const TITLE_AT = 3.84;
/** Скільки триває вся заставка: відео + титр на останньому кадрі. */
const INTRO_LENGTH = 5.6;

export async function showIntro(): Promise<void> {
  // Заставку ставимо одразу, синхронно — щоб меню гри не мигнуло під нею, поки перевіряємо відео.
  const el = document.createElement('div');
  el.className = 'intro';
  el.innerHTML = `
    <video class="intro-video" src="${VIDEO_URL}" muted playsinline preload="auto"></video>
    <div class="intro-start">
      <div class="intro-title">ПОТУЖНА РАДА <span>3D</span></div>
      <button class="intro-play">Почати <i>→</i></button>
    </div>
    <div class="intro-logo">ПОТУЖНА РАДА <span>3D</span></div>
    <div class="intro-skip">Esc — пропустити</div>`;
  document.body.appendChild(el);
  document.getElementById('boot')?.remove();
  if (window.matchMedia('(pointer: coarse)').matches) el.querySelector('.intro-skip')!.textContent = 'Пропустити ⏭';

  const ok = await fetch(VIDEO_URL, { method: 'HEAD' }).then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('video')).catch(() => false);
  if (!ok) {
    el.remove();
    return;
  }

  return new Promise((resolve) => {
    const video = el.querySelector('video')!;
    const startBox = el.querySelector<HTMLElement>('.intro-start')!;
    video.addEventListener('loadedmetadata', () => (video.currentTime = VIDEO_START), { once: true });

    let music: EpicScore | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', onKey, true);
      music?.stop();
      el.classList.add('intro-out');
      setTimeout(() => {
        video.pause();
        el.remove();
        resolve();
      }, 600);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish();
      } else if (!started && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        e.stopPropagation();
        void play();
      }
    };
    window.addEventListener('keydown', onKey, true);
    el.querySelector('.intro-skip')!.addEventListener('click', finish);

    let started = false;
    // Мелодію вантажимо заздалегідь, поки висить стартовий екран.
    const load = (u: string) => fetch(u).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    const musicLoad = load(MUSIC_URL);
    const lineLoad = load(LINE_URL);
    const play = async () => {
      if (started) return;
      started = true;
      startBox.classList.add('hidden');
      video.currentTime = VIDEO_START;
      const ctx = new AudioContext(); // створюємо одразу в обробнику кліку — інакше браузер не дасть звуку
      void ctx.resume();
      const unlock = ctx.createBufferSource(); // iOS: беззвучний буфер у жесті «розблоковує» звук
      unlock.buffer = ctx.createBuffer(1, 1, 22050);
      unlock.connect(ctx.destination);
      unlock.start(0);
      const [buf, lineBuf] = await Promise.all([musicLoad, lineLoad]);
      const line = lineBuf ? await ctx.decodeAudioData(lineBuf).catch(() => null) : null;
      const decoded = buf ? await ctx.decodeAudioData(buf).catch(() => null) : null;
      if (done) return void ctx.close();
      music = new EpicScore(ctx, VIDEO_IMPACT - VIDEO_START, decoded, line);
      void video.play().catch(finish);
      setTimeout(finish, (decoded ? INTRO_LENGTH : video.duration - VIDEO_START + 0.7) * 1000);
    };
    el.querySelector('.intro-play')!.addEventListener('click', () => void play());
    // Відео скінчилось — тримаємо останній кадр і показуємо назву, поки догравє мелодія.
    video.addEventListener('ended', () => el.classList.add('intro-titled'));
  });
}

/**
 * Власний «трейлерний» саундтрек на Web Audio (без чужої музики):
 * мідні акорди, литаври, свист реактивної бочки, наростання і великий удар у момент влучання.
 */
class EpicScore {
  private out: GainNode;
  private noise: AudioBuffer;

  constructor(private ctx: AudioContext, impact: number, voice: AudioBuffer | null, line: AudioBuffer | null = null) {
    const c = this.ctx;
    this.out = c.createGain();
    this.out.gain.value = 0.55;
    // Легка компресія — щоб удари звучали «жирно» і не різали.
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.out.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const t0 = c.currentTime + 0.05;
    if (voice) {
      this.withVoice(t0, impact, voice, line);
      return;
    }
    const D2 = 73.42, F2 = 87.31, A2 = 110, Bb1 = 58.27, C2 = 65.41;
    // Акорди: ре мінор → сі-бемоль → до → (удар) ре мажор.
    this.brass(t0, 1.3, [D2, A2, D2 * 2, F2 * 2, A2 * 2], 0.9);
    this.timpani(t0, 1);
    this.cymbal(t0, 1.6, 0.25);
    this.brass(t0 + 1.15, 1.15, [Bb1, F2, Bb1 * 4, D2 * 2, F2 * 2], 0.85);
    this.timpani(t0 + 1.15, 0.8);
    this.brass(t0 + 2.3, impact - 2.3, [C2, 98, C2 * 4, 164.8, 196], 0.9);
    this.timpani(t0 + 2.3, 0.8);
    // Дроби литавр перед ударом.
    for (let k = 0; k < 6; k++) this.timpani(t0 + impact - 0.6 + k * 0.1, 0.35 + k * 0.08);
    // Реактивний свист бочки: шум зі смугою, що гуляє вгору-вниз.
    this.jet(t0 + 0.1, impact - 0.1);
    this.riser(t0 + impact - 1.1, 1.1);
    // УДАР.
    this.boom(t0 + impact);
    this.cymbal(t0 + impact, 2.2, 0.6);
    this.brass(t0 + impact, 2.2, [D2, A2, D2 * 2, 185, 220, D2 * 4], 1.25);
    this.flutter(t0 + impact + 0.1, 1.5);
  }

  /** Варіант із мелодією-«трубою»: вона веде, під нею литаври, свист бочки й удари. */
  private withVoice(t0: number, impact: number, voice: AudioBuffer, line: AudioBuffer | null) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = voice;
    const g = c.createGain();
    g.gain.value = 0.75;
    // Луна «як у кінотеатрі»: згенерований імпульс залу.
    const rev = c.createConvolver();
    const len = c.sampleRate * 2.2;
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    rev.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.35;
    src.connect(g).connect(this.out);
    g.connect(rev).connect(wet).connect(this.out);
    src.start(t0);
    if (line) {
      // Фраза поверх музики: музика приглушується, голос — як записаний, з легкою луною.
      const lt = t0 + LINE_AT;
      g.gain.setValueAtTime(0.75, lt - 0.05);
      g.gain.linearRampToValueAtTime(0.4, lt + 0.1);
      g.gain.setValueAtTime(0.4, lt + line.duration - 0.1);
      g.gain.linearRampToValueAtTime(0.75, lt + line.duration + 0.15);
      const ls = c.createBufferSource();
      ls.buffer = line;
      const lg = c.createGain();
      lg.gain.value = 1.1;
      ls.connect(lg).connect(this.out);
      const lw = c.createGain();
      lw.gain.value = 0.3;
      lg.connect(lw).connect(rev);
      ls.start(lt);
    }

    this.timpani(t0, 1);
    this.cymbal(t0, 1.6, 0.25);
    this.jet(t0 + 0.1, impact - 0.1);
    for (let k = 0; k < 6; k++) this.timpani(t0 + impact - 0.6 + k * 0.1, 0.35 + k * 0.08);
    this.riser(t0 + impact - 1.1, 1.1);
    this.boom(t0 + impact);
    this.cymbal(t0 + impact, 2.2, 0.6);
    this.flutter(t0 + impact + 0.1, 1.5);
    // Фінальна фраза — під назву гри.
    // Назва гри на останньому кадрі.
    this.timpani(t0 + TITLE_AT, 0.7);
    this.cymbal(t0 + TITLE_AT, 1.2, 0.3);
  }

  stop() {
    const c = this.ctx;
    this.out.gain.cancelScheduledValues(c.currentTime);
    this.out.gain.setTargetAtTime(0, c.currentTime, 0.12);
    setTimeout(() => void c.close(), 800);
  }

  /** Мідь: кілька розстроєних пилок через фільтр, що «розкривається». */
  private brass(t: number, dur: number, freqs: number[], vol: number) {
    const c = this.ctx;
    const g = c.createGain();
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(300, t);
    f.frequency.linearRampToValueAtTime(2400, t + 0.25);
    f.frequency.exponentialRampToValueAtTime(900, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09 * vol, t + 0.12);
    g.gain.setValueAtTime(0.09 * vol, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.25);
    f.connect(g).connect(this.out);
    for (const fr of freqs)
      for (const det of [-8, 7]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = fr;
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.3);
      }
  }

  /** Литавра: синус, що падає по висоті, + глухий шум. */
  private timpani(t: number, vol: number) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.5);
    g.gain.setValueAtTime(0.9 * vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 1);
    this.noiseHit(t, 0.25, 400, 'lowpass', 0.4 * vol);
  }

  /** Великий удар: суббас + тріск. */
  private boom(t: number) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(32, t + 1.2);
    g.gain.setValueAtTime(1.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 1.9);
    this.noiseHit(t, 0.6, 1800, 'lowpass', 0.9);
  }

  private cymbal(t: number, dur: number, vol: number) {
    this.noiseHit(t, dur, 6000, 'highpass', vol);
  }

  private noiseHit(t: number, dur: number, freq: number, type: BiquadFilterType, vol: number) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.out);
    s.start(t);
    s.stop(t + dur + 0.05);
  }

  /** Свист реактивної бочки з кренами (смуга гуляє, звук панорамується). */
  private jet(t: number, dur: number) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 3;
    const p = c.createStereoPanner();
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.4);
    g.gain.setValueAtTime(0.35, t + dur - 0.6);
    g.gain.linearRampToValueAtTime(0.6, t + dur - 0.05);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    for (let k = 0; k <= 10; k++) {
      const tt = t + (dur * k) / 10;
      f.frequency.linearRampToValueAtTime(700 + Math.sin(k * 1.3) * 400 + k * 120, tt);
      p.pan.linearRampToValueAtTime(Math.sin(k * 1.1) * 0.8, tt);
    }
    s.connect(f).connect(p).connect(g).connect(this.out);
    s.start(t);
    s.stop(t + dur + 0.1);
  }

  /** Наростання перед ударом. */
  private riser(t: number, dur: number) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(7000, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + dur);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.02);
    s.connect(f).connect(g).connect(this.out);
    s.start(t);
    s.stop(t + dur + 0.05);
  }

  /** Шурхіт пір'я після удару. */
  private flutter(t: number, dur: number) {
    for (let k = 0; k < 14; k++) this.noiseHit(t + Math.random() * dur, 0.12, 2500 + Math.random() * 2500, 'bandpass', 0.12);
  }
}
