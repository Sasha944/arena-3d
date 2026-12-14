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
  const game = new Game(root);
  game.start().catch((err) => {
    console.error(err);
    root.textContent = 'Не вдалося запустити гру: ' + String(err);
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __game: Game }).__game = game;
  }
}
