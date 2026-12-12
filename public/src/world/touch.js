import { canPlace } from './props.js';

const TOUCH_STICK_TRAVEL = 30;

export function initTouchControls(game, root, dragCamera) {
  const { input } = game;
  const media = window.matchMedia('(pointer: coarse)');
  const forced = new URLSearchParams(window.location.search).get('touch') === '1';
  const { stick } = input;
  if (!stick || typeof input.press !== 'function' || typeof input.setHeld !== 'function') {
    if (forced || media.matches) console.warn('觸控操作需要共用輸入的 stick、press 和 setHeld 介面。');
    return;
  }

  const canvas = game.renderer.domElement;
  const controls = document.createElement('div');
  controls.className = 'w-touch-controls';
  controls.innerHTML = `
    <div class="w-touch-stick" aria-hidden="true"><div class="w-touch-thumb"></div></div>
    <div class="w-touch-actions" role="group" aria-label="觸控操作">
      <div class="w-touch-secondary">
        <button type="button" class="w-touch-button" data-code="Tab">鎖定</button>
        <button type="button" class="w-touch-button" data-code="ShiftLeft">翻滾</button>
        <button type="button" class="w-touch-button w-touch-jump" data-code="Space" aria-label="跳，按住滑翔">跳</button>
      </div>
      <button type="button" class="w-touch-button w-touch-attack" data-code="KeyJ">攻擊</button>
    </div>`;
  root.appendChild(controls);

  const base = controls.querySelector('.w-touch-stick');
  const thumb = controls.querySelector('.w-touch-thumb');
  const jumpButton = controls.querySelector('.w-touch-jump');
  const attackButton = controls.querySelector('.w-touch-attack');
  let stickPointer = null;
  let lookPointer = null;
  let jumpPointer = null;
  let lastX = 0;
  let lastY = 0;
  let ended = false;

  function canInteract() {
    return !controls.hidden && !game.paused && game.player.alive;
  }

  function resetStick() {
    if (stickPointer === null) return;
    const id = stickPointer;
    stickPointer = null;
    stick.x = stick.y = 0;
    thumb.style.removeProperty('--w-stick-x');
    thumb.style.removeProperty('--w-stick-y');
    if (base.hasPointerCapture(id)) base.releasePointerCapture(id);
  }

  function resetLook() {
    if (lookPointer === null) return;
    const id = lookPointer;
    lookPointer = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function resetPointers() {
    resetStick();
    resetLook();
    resetJump();
  }

  function resetJump() {
    if (jumpPointer === null) return;
    const id = jumpPointer;
    jumpPointer = null;
    input.setHeld('Space', false);
    if (jumpButton.hasPointerCapture(id)) jumpButton.releasePointerCapture(id);
  }

  function syncVisibility() {
    const enabled = forced || media.matches;
    controls.hidden = !enabled || game.paused || ended;
    root.classList.toggle('w-touch-enabled', enabled);
    canvas.classList.toggle('w-touch-camera', !controls.hidden);
    if (controls.hidden) resetPointers();
  }

  function moveStick(event) {
    const bounds = base.getBoundingClientRect();
    const dx = event.clientX - (bounds.left + bounds.width / 2);
    const dy = event.clientY - (bounds.top + bounds.height / 2);
    const scale = Math.max(TOUCH_STICK_TRAVEL, Math.hypot(dx, dy));
    stick.x = dx / scale;
    stick.y = -dy / scale;
    thumb.style.setProperty('--w-stick-x', `${stick.x * TOUCH_STICK_TRAVEL}px`);
    thumb.style.setProperty('--w-stick-y', `${-stick.y * TOUCH_STICK_TRAVEL}px`);
  }

  base.addEventListener('pointerdown', (event) => {
    if (!canInteract() || event.button !== 0 || stickPointer !== null) return;
    event.preventDefault();
    base.setPointerCapture(event.pointerId);
    stickPointer = event.pointerId;
    moveStick(event);
  });
  base.addEventListener('pointermove', (event) => {
    if (event.pointerId === stickPointer && canInteract()) moveStick(event);
  });

  canvas.addEventListener('pointerdown', (event) => {
    // 右半邊的空白處拖曳才轉鏡頭；左半邊留給搖桿，按鈕蓋在畫布上面不會進到這裡。
    if (!canInteract() || event.pointerType !== 'touch' || lookPointer !== null
      || event.clientX < window.innerWidth / 2) return;
    canvas.setPointerCapture(event.pointerId);
    lookPointer = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== lookPointer || !canInteract()) return;
    dragCamera(event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
  });

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    base.addEventListener(type, (event) => {
      if (event.pointerId === stickPointer) resetStick();
    });
    canvas.addEventListener(type, (event) => {
      if (event.pointerId === lookPointer) resetLook();
    });
    jumpButton.addEventListener(type, (event) => {
      if (event.pointerId === jumpPointer) resetJump();
    });
  }

  controls.addEventListener('contextmenu', (event) => event.preventDefault());
  for (const button of controls.querySelectorAll('button')) {
    button.addEventListener('pointerdown', (event) => {
      if (!canInteract() || event.button !== 0) return;
      event.preventDefault();
      if (button === jumpButton) {
        if (jumpPointer !== null) return;
        jumpPointer = event.pointerId;
        jumpButton.setPointerCapture(jumpPointer);
        input.setHeld('Space', true);
      }
      input.press(button.dataset.code);
    });
    button.addEventListener('click', (event) => {
      // 鍵盤或輔助技術觸發的點擊也送出按鍵。手指在按下時已送出。
      if (event.detail === 0 && !event.pointerType && canInteract()) input.press(button.dataset.code);
    });
  }

  media.addEventListener('change', syncVisibility);
  window.addEventListener('blur', resetPointers);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetPointers();
  });
  game.events.on('forge:open', syncVisibility);
  game.events.on('forge:close', syncVisibility);
  game.events.on('altar:open', syncVisibility);
  game.events.on('altar:close', syncVisibility);
  game.events.on('weapon:changed', ({ weapon }) => {
    const placing = canPlace(weapon);
    attackButton.textContent = placing ? '放' : '攻擊';
    attackButton.setAttribute('aria-label', placing ? '放置道具' : '攻擊');
    jumpButton.setAttribute('aria-label', weapon.use === 'bounce' && weapon.mode === 'back'
      ? '按住往上飛' : '跳，按住滑翔');
  });
  function endControls() {
    ended = true;
    syncVisibility();
  }
  game.events.on('game:won', endControls);
  game.events.on('game:lost', endControls);
  game.events.on('player:died', endControls);
  syncVisibility();
}
