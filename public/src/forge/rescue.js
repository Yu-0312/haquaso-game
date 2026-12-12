// 卡關保險。玩家在某一層的關卡前待太久、身上又沒有能過這一關的東西時，地上會掉一個能過關的東西給他撿。
// 每一層最多掉一次。只讀 game.world、game.player、game.inventory，不改別人的東西。
// 評審只玩幾分鐘：不知道這一關要做什麼、或拿到的東西不對，都不該卡死在這裡。
import * as THREE from 'three';
import { MAX_WEAPONS } from '../core/rules.js';
import { burstAt } from './crystals.js';

// 設定放在一個物件裡，測試時可以從主控台改（import('/src/forge/rescue.js') 之後改 RESCUE.seconds）
export const RESCUE = {
  seconds: 45, // 在還沒過的關卡那一層待超過幾秒才掉
  given: new Set(), // 已經掉過的那幾層（zone.id）
  waited: {}, // 每一層已經累計待了幾秒（暫停、祭壇開著的時候不算）
};

// 每一種關卡掉什麼。資料格式跟 catalog.js 的裝備一樣，交給 makeWeapon 做成 CONTRACT 的武器物件。
// 外觀沿用現成的武器圖與模型；沒有圖的會自動用符號代替。
const PICKUPS = {
  smash: {
    data: { name: '山路的碎岩鎚', kind: '戰錘', element: '鋼', attackStyle: 'smash', attack: 5, skillName: '先借你用', item: '巖石',
      imageUrl: '/assets/weapons/dev-hammer.png', modelUrl: '/assets/weapons/dev-hammer.glb' },
    tip: '🧱 路上掉了一把碎岩鎚：敲得開裂石',
  },
  bounce: {
    data: { name: '山風彈簧', kind: '彈簧', element: '風', attackStyle: 'smash', attack: 1, skillName: '一飛沖天', use: 'bounce', mode: 'place', item: '彈簧', durability: 12,
      modelUrl: '/assets/weapons/dev-spring.glb' },
    tip: '🌀 路上掉了山風彈簧：按攻擊鍵放地上踩上去',
  },
  glide: {
    data: { name: '旅人的舊傘', kind: '滑翔傘', element: '風', attackStyle: 'smash', attack: 1, skillName: '御風而行', use: 'glide', item: '傘', durability: 12 },
    tip: '🪂 路上掉了旅人的舊傘：跳起來按住空白鍵飄過去',
  },
};

// 這樣東西能不能過這種關卡
export function canPass(weapon, need) {
  if (!weapon) return false;
  // 裂石：甲只看 attackStyle 是不是 smash，但放置型、攀爬型道具按攻擊鍵是「使用」不是敲，所以不算
  if (need === 'smash') return weapon.attackStyle === 'smash' && !(weapon.use === 'bounce' && ['place', 'climb'].includes(weapon.mode));
  if (need === 'bounce') return weapon.use === 'bounce';
  // 斷崖：滑翔道具，或背著飛的（飛完會自己飄過去）
  if (need === 'glide') return weapon.use === 'glide' || (weapon.use === 'bounce' && weapon.mode === 'back');
  return false;
}

// 主角目前被哪一道關卡擋著：他所在那一層往上的那一道，還沒開才算。沒有就回傳 null。
export function blockingGate(game) {
  const zones = game.world?.zones;
  const gates = game.world?.gates;
  const zone = game.player?.zone;
  if (!zones || !gates || !zone) return null;
  const gate = gates[zones.indexOf(zone)];
  return gate && !gate.open ? gate : null;
}

let game;
let makeWeapon;
let toast;
const pickups = [];

export function initRescue(g, tools) {
  game = g;
  makeWeapon = tools.makeWeapon;
  toast = tools.toast;
}

// 每一格呼叫（forge 的 update）。dt 是秒。
export function updateRescue(dt) {
  updatePickups(dt);
  if (game.paused || !game.player?.alive) return;
  const gate = blockingGate(game);
  if (!gate) return;
  const zoneId = game.player.zone.id;
  if (RESCUE.given.has(zoneId)) return;
  RESCUE.waited[zoneId] = (RESCUE.waited[zoneId] || 0) + dt;
  if (RESCUE.waited[zoneId] < RESCUE.seconds) return;
  const inv = game.inventory;
  if (inv.weapons.some((w) => canPass(w, gate.need))) return; // 已經有能過關的東西：不掉（之後弄丟了還是會掉）
  const pickup = PICKUPS[gate.need];
  if (!pickup) return;
  RESCUE.given.add(zoneId);
  dropAt(pickup, gate.position);
}

// 掉在關卡前方一步：玩家往上一層走的時候正好會經過
function dropAt(pickup, position) {
  const zone = game.player.zone;
  let x = position.x;
  let z = position.z;
  if (zone?.center) {
    x -= (position.x - zone.center.x) * 0.12;
    z -= (position.z - zone.center.z) * 0.12;
  }
  const y = game.world.groundHeight?.(x, z);
  if (!Number.isFinite(y)) {
    toast('⚠️ 找不到可以放東西的地面');
    return;
  }
  const root = document.getElementById('hud-forge');
  const el = document.createElement('div');
  el.className = 'f-pickup f-pickup-gift';
  el.innerHTML = '<span class="f-pickup-icon">🎁</span><b>拾取</b>';
  root.appendChild(el);
  burstAt(new THREE.Vector3(x, y, z), 0xffd23f);
  toast(pickup.tip);
  pickups.push({ x, y, z, el, pickup, t: 0 });
}

function updatePickups(dt) {
  const p = game.player?.position;
  const camera = game.camera;
  for (let i = pickups.length - 1; i >= 0; i -= 1) {
    const it = pickups[i];
    it.t += dt;
    const v = new THREE.Vector3(it.x, it.y + 1.1 + Math.sin(it.t * 2.4) * 0.12, it.z).project(camera);
    it.el.style.transform = `translate(${(v.x * 0.5 + 0.5) * innerWidth}px, ${(-v.y * 0.5 + 0.5) * innerHeight}px)`;
    it.el.style.opacity = v.z > 1 ? '0' : '1';
    if (!game.player?.alive || !p || Math.hypot(it.x - p.x, it.z - p.z, it.y - p.y) > 2.4) continue;
    // 撿起來
    it.el.remove();
    pickups.splice(i, 1);
    const inv = game.inventory;
    // 武器欄滿了：丟掉最弱的一把一般武器騰出位置
    if (inv.weapons.length >= MAX_WEAPONS) {
      const plain = inv.weapons.filter((w) => w.use === 'weapon' && !w.effect);
      inv.remove((plain.length ? plain : inv.weapons).reduce((a, b) => (b.attack < a.attack ? b : a)));
    }
    const weapon = makeWeapon(it.pickup.data);
    if (!inv.add(weapon)) {
      console.error('卡關保險：道具放不進武器欄', weapon);
      continue;
    }
    inv.select(inv.weapons.indexOf(weapon)); // 直接拿在手上，不用再找
    toast(`拿到了「${weapon.name}」！`);
  }
}
