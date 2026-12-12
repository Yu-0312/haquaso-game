// 甲：畫面左下角的按鍵說明（鍵帽圖示），以及第一次進遊戲時的鏡頭操作提示。
// 兩者都只在遊戲真的在跑（world.update 有被呼叫）時才計時，開場動畫和暫停不算。

const KEYS_DIM_AFTER = 12;
const LOOK_TIP_AFTER = 8;
// 鏡頭提示：一個小圖（滑鼠／手指）加三四個字。
const LOOK_TIP_HTML = {
  mouse: '<span class="w-ico-mouse"></span>點一下　轉視角',
  touch: '<span class="w-ico-finger"></span>右邊拖曳　轉視角',
};
// 按鍵說明：鍵帽＋一個字，排成兩欄收在左下角。
const KEY_ROWS = [
  ['WASD', '走'], ['<span class="w-ico-mouse"></span>', '轉'],
  ['Space', '跳'], ['Shift', '滾'],
  ['J', '打'], ['Tab', '鎖'],
  ['1–8', '換'], ['<span class="w-ico-mouse w-ico-wheel"></span>', '換'],
  ['F', '鍛'], ['H', '收'],
];

export function createHudTips(game, root, cameraRig) {
  const keys = document.createElement('div');
  keys.className = 'w-keys';
  keys.innerHTML = `${KEY_ROWS.map(([key, label]) =>
    `<span class="w-keys-line"><kbd class="w-key">${key}</kbd><b>${label}</b></span>`).join('')}
    <span class="w-keys-more"><kbd class="w-key">H</kbd><b>鍵</b></span>`;
  const lookTip = document.createElement('div');
  lookTip.className = 'w-look-tip';
  lookTip.setAttribute('role', 'status');
  lookTip.hidden = true;
  root.append(keys);
  (root.querySelector('.w-notes') ?? root).append(lookTip);

  let playTime = 0;
  let keysShownAt = 0;
  let tipDone = false;
  let tipSuppressed = false;

  const isTouch = () => root.classList.contains('w-touch-enabled');

  function syncKeys() {
    // 觸控裝置完全不顯示鍵盤說明（CSS 也有同樣的保險）。
    keys.hidden = isTouch();
    keys.classList.toggle('w-keys-dim', playTime - keysShownAt >= KEYS_DIM_AFTER);
  }

  function endTip() {
    tipDone = true;
    lookTip.hidden = true;
  }

  // 鍛造台打開或遊戲結束時，提示不要留在畫面上。
  game.events.on('altar:open', () => {
    tipSuppressed = true;
    lookTip.hidden = true;
  });
  game.events.on('altar:close', () => {
    tipSuppressed = false;
  });
  for (const name of ['game:won', 'game:lost', 'player:died']) game.events.on(name, endTip);

  syncKeys();
  return {
    update(dt) {
      playTime += dt;
      if (game.input.pressed('KeyH') && !isTouch()) {
        // 已經收成一行就展開（再過 12 秒自己收起來），展開中就立刻收起來。
        const collapsed = playTime - keysShownAt >= KEYS_DIM_AFTER;
        keysShownAt = collapsed ? playTime : -KEYS_DIM_AFTER;
      }
      syncKeys();

      if (tipDone) return;
      if (cameraRig.looked || (!isTouch() && cameraRig.cannotLockPointer)) {
        endTip();
        return;
      }
      if (tipSuppressed || playTime < LOOK_TIP_AFTER) return;
      lookTip.innerHTML = isTouch() ? LOOK_TIP_HTML.touch : LOOK_TIP_HTML.mouse;
      lookTip.hidden = false;
    },
  };
}
