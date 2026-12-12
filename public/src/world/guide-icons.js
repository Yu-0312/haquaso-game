// 甲：關卡需求圖示。走到還沒過的機關（裂石、岩壁、斷崖）前面，機關上方浮一個大圖示說它要哪一類東西：
// 敲擊＝錘子、上升＝彈簧加向上箭頭、滑翔＝傘。身上沒有對的東西→旁邊小小的「F＋祭壇」表示去換裝備；
// 有→改成該按的鍵帽（不在手上時先顯示它在第幾格）。圖示全部用 SVG 自己畫，沒有外部素材。
import * as THREE from 'three';

// 離機關這麼近才顯示（裂石、岩壁、斷崖）。斷崖的機關位置在起跳坡道的頂端，離平台遠，範圍放大。
const SHOW_RANGE = [11, 11, 24];
const LIFT = [3.4, 5.4, 2.6]; // 圖示浮在機關位置上方多高（裂石、岩壁、斷崖起跳點）
const STROKE = 'fill="none" stroke="#fff0c8" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';
const ICONS = {
  // 錘子：斜的握柄＋方錘頭
  smash: `<svg viewBox="0 0 48 48"><g ${STROKE}><path d="M14 40 30 19"/><rect x="20" y="6" width="22" height="13" rx="3" transform="rotate(37 31 12.5)" fill="#ffd23f" stroke="#fff0c8"/></g></svg>`,
  // 上升：彈簧＋向上箭頭
  bounce: `<svg viewBox="0 0 48 48"><g ${STROKE}><path d="M12 44h24M14 39l20-4-20-4 20-4"/><path d="M24 22V5M15 13l9-9 9 9" stroke="#ffd23f"/></g></svg>`,
  // 滑翔：傘面＋吊線
  glide: `<svg viewBox="0 0 48 48"><g ${STROKE}><path d="M5 22C7 4 41 4 43 22c-5-4-8-4-12.7 0-4-4-8.6-4-12.6 0-4-4-7.7-4-12.7 0Z" fill="#ffd23f"/><path d="M5 22 24 43 43 22M17.7 22 24 43l6.3-21"/></g></svg>`,
  // 熔爐：拱門＋火
  forge: `<svg viewBox="0 0 24 24"><path d="M3 22V11a9 9 0 0 1 18 0v11Z" fill="#b5653f" stroke="#fff0c8" stroke-width="1.6"/><path d="M12 21c-4 0-5-4-2-7 0 2 2 2 2-2 4 3 5 9 0 9Z" fill="#ffd23f"/></svg>`,
};

function fits(weapon, need) {
  const utility = weapon.use === 'bounce' || weapon.use === 'glide';
  if (need === 'smash') return weapon.attackStyle === 'smash' && !utility;
  return weapon.use === need;
}

// 這個東西要按哪個鍵用：[鍵盤上的字, 觸控按鈕上的字, 要不要按住]
function useKey(weapon, need) {
  if (need === 'smash') return ['J', '攻擊', false];
  if (need === 'glide') return ['Space', '跳', true];
  if (weapon.mode === 'place' || weapon.mode === 'climb') return ['J', weapon.mode === 'place' ? '放' : '攻擊', false];
  return ['Space', '跳', weapon.mode === 'back'];
}

export function createGuideIcons(game, player, root) {
  const { zones, gates } = game.world;
  const bubble = document.createElement('div');
  bubble.className = 'w-need';
  bubble.hidden = true;
  root.appendChild(bubble);
  const point = new THREE.Vector3();
  let shownKey = '';
  let suppressed = false;
  game.events.on('altar:open', () => { suppressed = true; });
  game.events.on('altar:close', () => { suppressed = false; });

  function render(need, weapon, slot, held) {
    const touch = root.classList.contains('w-touch-enabled');
    let action;
    if (!weapon) {
      action = `<kbd class="w-key">${touch ? '祭壇' : 'F'}</kbd><span class="w-need-forge">${ICONS.forge}</span>`;
    } else {
      const [key, touchKey, hold] = useKey(weapon, need);
      const slotCap = held ? '' : `<kbd class="w-key">${slot + 1}</kbd><i>›</i>`;
      action = `${slotCap}<kbd class="w-key w-key-go${hold ? ' w-key-hold' : ''}">${touch ? touchKey : key}</kbd>`;
    }
    bubble.innerHTML = `<span class="w-need-icon${weapon ? ' w-need-ok' : ''}">${ICONS[need]}</span><span class="w-need-act">${action}</span>`;
  }

  function update() {
    const index = zones.indexOf(player.zone);
    const gate = gates[index];
    if (suppressed || !player.alive || !gate || gate.open
      || Math.hypot(gate.position.x - player.position.x, gate.position.z - player.position.z) > SHOW_RANGE[index]) {
      bubble.hidden = true;
      return;
    }
    point.copy(gate.position);
    point.y += LIFT[index];
    point.project(game.camera);
    if (point.z > 1 || Math.abs(point.x) > 1.05 || point.y < -1.05) {
      bubble.hidden = true;
      return;
    }
    const weapons = game.inventory?.weapons ?? [];
    const current = game.inventory?.current;
    const held = Boolean(current && weapons.includes(current) && fits(current, gate.need));
    const weapon = held ? current : weapons.find((item) => fits(item, gate.need)) ?? null;
    const slot = weapon ? weapons.indexOf(weapon) : -1;
    const key = `${gate.id}|${slot}|${held}|${weapon?.mode ?? ''}|${root.classList.contains('w-touch-enabled')}`;
    if (key !== shownKey) {
      shownKey = key;
      render(gate.need, weapon, slot, held);
    }
    const width = root.clientWidth || window.innerWidth;
    const height = root.clientHeight || window.innerHeight;
    // 圖示留在畫面裡：上方讓開血條與名牌，下方讓開武器欄。
    const x = THREE.MathUtils.clamp((point.x + 1) / 2 * width, 60, width - 60);
    const y = THREE.MathUtils.clamp((1 - point.y) / 2 * height, 96, height - 230);
    bubble.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    bubble.hidden = false;
  }

  return { update };
}
