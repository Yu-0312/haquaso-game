// 甲：翻滾只教一次。第一次有怪物「正在出招、而且打得到主角」的那一刻，把遊戲停住，
// 主角頭上亮一顆閃爍的 Shift 鍵帽（觸控則指著「翻滾」鈕）；玩家按了翻滾就恢復並真的滾出去，最多等 4 秒自動恢復。
// 怎麼知道怪物在出招：只讀乙的 monster.state／timer／def（combat/index.js：前搖是 'windup'，飛蟲俯衝是 'swoop'）。
// 停住時間用 game.paused（main.js 只認這個開關）；解除一定會發生：按鍵、4 秒計時、以及每 200 毫秒一次的保險檢查。
import * as THREE from 'three';

const STORAGE_KEY = 'w-roll-lesson-done';
const MAX_WAIT = 4000; // 毫秒；最多停這麼久
const WINDUP_LEFT = 0.34; // 前搖剩這麼少才停住：翻滾的無敵時間（0.4 秒）蓋得住這一下
const FALLBACK_RANGE = 3; // 怪物沒有 state 欄位時：第一次靠近到這個距離就教
const ROLL_ICON = '<svg viewBox="0 0 28 28"><path d="M5 17a9 9 0 1 1 9 7" fill="none" stroke="#ffd23f" stroke-width="3" stroke-linecap="round"/><path d="M9 20l5 4-5 4" fill="none" stroke="#ffd23f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function createRollLesson(game, player, cameraRig, root) {
  // ?dev=… 測試時每次載入都能重新觸發；正式遊玩用 localStorage 記住，整場只教一次。
  const dev = new URLSearchParams(location.search).has('dev');
  let done = false;
  try {
    done = !dev && localStorage.getItem(STORAGE_KEY) === '1';
  } catch (error) {
    console.warn('讀不到翻滾教學的紀錄，這次照樣教一次：', error);
  }
  let active = false;
  let timer = 0;
  let watchdog = 0;
  let touchButton = null;
  const head = new THREE.Vector3();

  const tip = document.createElement('div');
  tip.className = 'w-roll-tip';
  tip.hidden = true;
  root.appendChild(tip);

  function remember() {
    done = true;
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch (error) {
      console.warn('存不了翻滾教學的紀錄：', error);
    }
  }

  // 這隻怪現在出的這一招打不打得到主角
  function threatens(monster) {
    if (!monster.alive || (monster.zone && monster.zone !== player.zone)) return false;
    const distance = Math.hypot(monster.position.x - player.position.x, monster.position.z - player.position.z);
    if (monster.state === undefined) return distance <= FALLBACK_RANGE;
    if (monster.state === 'swoop') return distance <= 3.5;
    if (monster.state !== 'windup' || monster.type === 'flyer') return false;
    const reach = (monster.def?.attackRange ?? 1.8) + player.radius + 0.3;
    return distance <= reach && monster.timer <= WINDUP_LEFT && monster.timer > 0.03;
  }

  function forgeOpen() {
    return Boolean(document.querySelector('.f-panel:not([hidden])'));
  }

  function onKey(event) {
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') finish(true);
  }

  function onTouch(event) {
    event.preventDefault();
    finish(true);
  }

  function start() {
    active = true;
    remember();
    const touch = root.classList.contains('w-touch-enabled');
    touchButton = touch ? root.querySelector('.w-touch-button[data-code="ShiftLeft"]') : null;
    if (touchButton) {
      // 觸控：字條放在「翻滾」鈕左邊，箭頭指著它，按鈕本身也閃。
      const bounds = touchButton.getBoundingClientRect();
      const rootBounds = root.getBoundingClientRect();
      tip.innerHTML = `${ROLL_ICON}<span class="w-roll-point"></span>`;
      tip.classList.add('w-roll-touch');
      tip.style.transform = `translate(${bounds.left - rootBounds.left - 8}px, ${bounds.top - rootBounds.top + bounds.height / 2}px) translate(-100%, -50%)`;
      touchButton.classList.add('w-touch-pulse');
      touchButton.addEventListener('pointerdown', onTouch);
    } else {
      head.copy(player.position);
      head.y += 2.35;
      head.project(game.camera);
      const width = root.clientWidth || window.innerWidth;
      const height = root.clientHeight || window.innerHeight;
      const x = THREE.MathUtils.clamp((head.x + 1) / 2 * width, 70, width - 70);
      const y = THREE.MathUtils.clamp((1 - head.y) / 2 * height, 90, height - 220);
      tip.innerHTML = `<kbd class="w-key w-key-big">Shift</kbd>${ROLL_ICON}`;
      tip.classList.remove('w-roll-touch');
      tip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    tip.hidden = false;
    cameraRig.keepPointer = true; // 停住期間不要放開滑鼠指標（不然會被當成玩家按了暫停）
    game.paused = true;
    game.events.emit('lesson:roll', { phase: 'start' });
    window.addEventListener('keydown', onKey, true);
    timer = window.setTimeout(() => finish(false), MAX_WAIT);
    // 保險：別的模組先解除了暫停（例如打擊停頓到期）、玩家按了 Esc、或鍛造台被打開，就收掉教學，不留任何殘局。
    watchdog = window.setInterval(() => {
      if (!game.paused || game.userPaused || forgeOpen()) finish(false);
    }, 200);
  }

  function finish(rolled) {
    if (!active) return;
    active = false;
    window.clearTimeout(timer);
    window.clearInterval(watchdog);
    window.removeEventListener('keydown', onKey, true);
    if (touchButton) {
      touchButton.removeEventListener('pointerdown', onTouch);
      touchButton.classList.remove('w-touch-pulse');
      touchButton = null;
    }
    tip.hidden = true;
    cameraRig.keepPointer = false;
    // 鍛造台開著時暫停是它的，不能幫它解除。
    if (!forgeOpen()) game.paused = false;
    // 玩家按了翻滾：下一格 world.update 會看到這顆鍵，真的滾出去。
    if (rolled) game.input.press('ShiftLeft');
    game.events.emit('lesson:roll', { phase: rolled ? 'rolled' : 'timeout' });
  }

  game.events.on('forge:open', () => finish(false));
  game.events.on('altar:open', () => finish(false));
  game.events.on('quiz:open', () => finish(false));
  for (const name of ['game:won', 'game:lost', 'player:died']) game.events.on(name, () => finish(false));

  return {
    // world.update 每格呼叫（暫停時不會被呼叫，所以這裡只負責「什麼時候開始」）。
    update() {
      if (done || active) return;
      // 玩家自己已經會滾了，就不用教。
      if (player.currentAction === 'roll') {
        remember();
        return;
      }
      if (!player.alive || !player.grounded || player.isAttacking || game.paused) return;
      if ((game.monsters ?? []).some(threatens)) start();
    },
    get active() { return active; },
    get done() { return done; },
    // 測試用：清掉紀錄，下一次怪物出招再教一次。
    reset() {
      done = false;
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (error) {
        console.warn('清不掉翻滾教學的紀錄：', error);
      }
    },
  };
}
