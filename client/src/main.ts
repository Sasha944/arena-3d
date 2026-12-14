import './style.css';
import { Game } from './game/Game';
import { showIntro } from './intro';
import { IS_MOBILE, MOBILE_ENABLED } from './game/TouchControls';

const root = document.getElementById('app')!;

if (IS_MOBILE && !MOBILE_ENABLED) {
  // Телефон/планшет: гру не запускаємо зовсім (і не вантажимо 3D), лише пояснюємо.
  document.getElementById('boot')?.remove();
  const el = document.createElement('div');
  el.className = 'desktop-only';
  el.innerHTML = `
    <div class="intro-title">ПОТУЖНА РАДА <span>3D</span></div>
    <div class="desktop-only-icon">🖥️</div>
    <p><b>Гра поки доступна лише на комп'ютері.</b></p>
    <p>Відкрий це посилання на ноутбуці чи ПК — потрібні клавіатура й миша.<br>Мобільна версія буде згодом.</p>`;
  document.body.appendChild(el);
} else {
  // Заставка поверх меню (ставиться першою, щоб меню не мигнуло); гра тим часом вантажиться під нею.
  // Після тихого перезапуску в безпечному режимі графіки — заставку вдруге не показуємо.
  if (sessionStorage.getItem('skipIntro')) sessionStorage.removeItem('skipIntro');
  else void showIntro();
  // Тільки в розробці: ?nogl — імітація браузера без WebGL.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('nogl')) {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, ...a: unknown[]) {
      return /webgl/.test(t) ? null : (orig as (...x: unknown[]) => unknown).call(this, t, ...a);
    } as typeof orig;
  }
  try {
    const game = new Game(root);
    game.start().catch((err) => bootFailed(err));
    if (import.meta.env.DEV) {
      (window as unknown as { __game: Game }).__game = game;
    }
  } catch (err) {
    bootFailed(err);
  }
}

/** Гра не стартувала — показуємо причину на екрані, а не сірий фон. */
function bootFailed(err: unknown) {
  console.error(err);
  const probe = document.createElement('canvas');
  const gl2 = !!probe.getContext('webgl2');
  const gl1 = gl2 || !!probe.getContext('webgl');
  const noGl = !gl1;
  document.querySelector('.menu')?.remove();
  const el = document.createElement('div');
  el.className = 'overlay boot-fail';
  el.innerHTML = `<div class="card"><div class="pause-left">
    <small class="pause-kicker">Не вдалося запустити</small>
    <h1>${noGl ? 'Немає 3D' : 'Помилка'}</h1>
    <p class="tut-text">${
      noGl
        ? 'Браузер не дає грі 3D-графіку (WebGL). Найчастіше — вимкнене «графічне прискорення» в налаштуваннях браузера або браузер заблокував його після збою. Перезапусти браузер; якщо не допоможе — увімкни прискорення.'
        : 'Гра впала на старті. Онови сторінку; якщо повторюється — скинь скрін цього екрана.'
    }</p>
    <div class="pause-btns"><button class="btn btn-primary">Оновити <i>→</i></button></div>
  </div>
  <pre class="boot-err">WebGL2: ${gl2} · WebGL: ${gl1}
${String((err as Error)?.stack ?? err).slice(0, 600)}
${navigator.userAgent}</pre></div>`;
  el.querySelector('button')!.addEventListener('click', () => location.reload());
  document.body.appendChild(el);
}
