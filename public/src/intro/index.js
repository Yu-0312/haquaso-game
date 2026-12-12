// 開場只控制自己的畫面、暫停與公開輸入介面，不改動世界或武器模組。
// 整段只有一張標題卡，按一下就開始玩：故事和操作說明都拿掉，只留一行按鍵提示。
// （試玩的人反映「前面太多說明」。下面故事卡、操作卡的程式留著但不會走到。）
const STORIES = [
  '魔王熔渣魔把世界上的武器全吞了。你是鍛造學徒，身上只剩幾把舊傢伙。',
];
const CHAPTERS = ['武器消失的夜晚'];
// 第二張故事（打怪掉魔晶、到祭壇交換裝備）和操作說明併在最後一張。
const FORGE_STORY = '打倒的怪物會掉下「魔晶」。走到發藍光的祭壇按 F，魔晶夠就能直接交換更好的裝備。';
const CARD_COUNT = STORIES.length + 1;
let game;
let overlay;
let card;
let active = false;
let step = -1;
let previousPaused = false;
let previousFocus;
let lastAdvance = -Infinity;

function clearInput() {
  game.input.endFrame();
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyJ', 'KeyF',
    'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']) {
    game.input.setHeld(code, false);
  }
  game.input.mouse.left = false;
  game.input.mouse.right = false;
  game.input.stick.x = game.input.stick.y = 0;
}

function finish(blockedCode) {
  active = false;
  clearInput();
  game.paused = previousPaused;
  overlay.remove();
  window.removeEventListener('keydown', onKeyDown, true);
  if (blockedCode) {
    // 最後一張用 J／F／Space 關閉時，等手指放開才接受這顆鍵的新操作。
    const swallowRepeat = (event) => {
      if (event.code !== blockedCode) return;
      event.preventDefault(); event.stopImmediatePropagation();
    };
    const release = (event) => {
      if (event.type !== 'blur' && event.code !== blockedCode) return;
      window.removeEventListener('keydown', swallowRepeat, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('blur', release);
    };
    window.addEventListener('keydown', swallowRepeat, true);
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', release);
  }
  // 回到開場前的焦點，不讓已移除的按鈕留下不可見焦點。
  previousFocus?.focus?.({ preventScroll: true });
}

function render() {
  if (step < 0) {
    card.innerHTML = `
      <div class="c-intro-emblem" aria-hidden="true"><span></span></div>
      <p class="c-intro-eyebrow">一件日常物品，一場山頂冒險</p>
      <h1 id="c-intro-heading" class="c-intro-title">隨手神兵</h1>
      <p class="c-intro-subtitle" lang="en">Handy Arsenal</p>
      <p class="c-intro-tagline">打怪掉魔晶，到祭壇換裝備，帶口神兵上山</p>
      <button class="c-intro-primary" type="button" data-action="play">開始<span aria-hidden="true"> →</span></button>
      <p class="c-intro-footnote">${matchMedia('(pointer: coarse)').matches ? '左搖桿移動・右邊按鈕攻擊・點「祭壇」' : 'WASD 移動・J 或左鍵攻擊・1–8 換武器・F 祭壇'}</p>`;
  } else if (step < STORIES.length) {
    card.innerHTML = `
      <div class="c-intro-chapter"><span class="c-intro-number">0${step + 1}</span><span>${CHAPTERS[step]}</span></div>
      <h1 id="c-intro-heading" class="c-intro-story"></h1>
      <div class="c-intro-progress" aria-label="第 ${step + 1} 張，共 ${CARD_COUNT} 張">${Array.from({ length: CARD_COUNT }, (_, i) => `<i class="${i <= step ? 'c-intro-lit' : ''}"></i>`).join('')}</div>
      <button class="c-intro-next" type="button" data-action="next">點一下或按任意鍵繼續 <span aria-hidden="true">→</span></button>`;
    card.querySelector('h1').textContent = STORIES[step];
  } else {
    card.innerHTML = `
      <div class="c-intro-chapter"><span class="c-intro-number">0${CARD_COUNT}</span><span>輪到你了</span></div>
      <h1 id="c-intro-heading" class="c-intro-help-title"></h1>
      <div class="c-intro-controls">
        <section><h2>鍵盤與滑鼠</h2><dl>
          <div><dt>W A S D</dt><dd>移動</dd></div>
          <div><dt>滑鼠</dt><dd>轉視角</dd></div>
          <div><dt>Space ／ Shift</dt><dd>跳 ／ 翻滾</dd></div>
          <div><dt>J ／ 左鍵</dt><dd>攻擊</dd></div>
          <div><dt>F</dt><dd>在祭壇旁交換裝備</dd></div>
          <div><dt>1–8</dt><dd>換武器或道具</dd></div>
        </dl></section>
        <section><h2>手機與平板</h2><p>左搖桿移動，右半邊拖曳轉視角。</p><p>右邊按鈕攻擊、跳、翻滾；靠近祭壇點祭壇按鈕。</p></section>
      </div>
      <button class="c-intro-primary" type="button" data-action="play">出發，上山！<span aria-hidden="true"> →</span></button>`;
    card.querySelector('h1').textContent = FORGE_STORY;
  }
  overlay.dataset.stage = step < 0 ? 'title' : step < STORIES.length ? 'story' : 'controls';
  overlay.querySelector('.c-intro-skip').hidden = step < 0;
  card.classList.remove('c-intro-enter');
  void card.offsetWidth;
  card.classList.add('c-intro-enter');
  card.querySelector('button').focus({ preventScroll: true });
  overlay.scrollTop = 0;
}

function advance(blockedCode) {
  // 避免觸控後的合成 click、長按與雙擊瞬間跳過多張。
  const now = performance.now();
  if (now - lastAdvance < 180) return;
  lastAdvance = now;
  if (step < 0 || step >= STORIES.length) finish(blockedCode);
  else { step += 1; render(); }
}

function onKeyDown(event) {
  if (!active) return;
  // 在捕捉階段擋住 core.input，F、J 和 Space 不會穿透到遊戲。
  // keyup 不攔截，讓進入開場前已按住的鍵仍然可以釋放。
  event.stopImmediatePropagation();
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.code === 'Tab') {
    event.preventDefault();
    const focusable = [...overlay.querySelectorAll('button')].filter((node) => !node.hidden);
    const muteButton = game.audio?.toggleButton;
    if (muteButton && !muteButton.hidden && !muteButton.disabled) focusable.push(muteButton);
    const index = focusable.indexOf(document.activeElement);
    focusable[(index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length].focus();
    return;
  }
  // 聲音按鈕仍可以用 Enter／Space 操作；不因調音量而翻故事。
  if (document.activeElement?.classList.contains('c-audio-toggle')) {
    if (!['Enter', 'Space'].includes(event.code)) event.preventDefault();
    return;
  }
  event.preventDefault();
  if (event.repeat || ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(event.code)) return;
  if (step < 0 && !['Enter', 'Space'].includes(event.code)) return;
  if (document.activeElement?.dataset.action === 'skip' && ['Enter', 'Space'].includes(event.code)) {
    finish(event.code);
  } else advance(event.code);
}

export async function init(g) {
  game = g;
  const query = new URLSearchParams(location.search);
  if (query.get('dev') === '1' || query.get('skip') === '1' || query.has('demo') || query.has('tier')) return;
  previousPaused = game.paused;
  previousFocus = document.activeElement;
  game.paused = true;
  active = true;
  clearInput();
  overlay = document.createElement('div');
  overlay.className = 'c-intro';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'c-intro-heading');
  overlay.innerHTML = '<div class="c-intro-frame"><div class="c-intro-card" aria-live="polite"></div></div><button class="c-intro-skip" type="button" data-action="skip" hidden>跳過</button>';
  document.getElementById('hud-intro').appendChild(overlay);
  card = overlay.querySelector('.c-intro-card');
  overlay.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="skip"]')) {
      // 跳過：一鍵直接開始遊戲（操作說明在遊戲裡左上角也看得到）。
      finish();
    } else if (step >= 0 && step < STORIES.length || event.target.closest('[data-action="next"], [data-action="play"]')) advance();
  });
  window.addEventListener('keydown', onKeyDown, true);
  render();
}

export function update(dt) {
  if (!active) return;
  game.paused = true;
  // 防止外部測試或輔助輸入在開場期間留下下一格的攻擊／鍛造指令。
  clearInput();
}
