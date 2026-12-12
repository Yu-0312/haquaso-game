// 丙：武器與祭壇。武器物件、武器欄、手上的模型在這個檔案；祭壇交換所的畫面在 altar.js。
// 接進 LevelVest 之後不再拍照鍛造：玩家開場就帶著一套做好的裝備，打倒怪物掉「魔晶」，到祭壇按 F 換更好的裝備。
// 對外的介面（game.inventory、武器物件、事件）定義在 docs/CONTRACT.md。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DEFAULT_DURABILITY, MAX_WEAPONS, WEAPONS_BREAK, STYLE_ICON, STYLE_LABEL, EFFECT_ICON, EFFECT_LABEL, EFFECT_DURABILITY, EFFECT_TIP, healAmount } from '../core/rules.js';
import { STARTER_KIT, SHOP_ITEMS, CURRENCY } from './catalog.js';
import { createAltar } from './altar.js';
import { getBalance, spendCrystals, getTotalEarned, initCrystals, updateCrystals, burstAt } from './crystals.js';
import { initQuiz, quizOpen, quizStats } from '../quiz/index.js';
import { initRescue, updateRescue } from './rescue.js';
import { softType, softify, updateSoft, softPlaneGeometry, SOFT_LENGTH, SOFT_REACH } from './soft.js';

// 開發用的測試武器：四種攻擊方式各一把，讓甲、乙不用金鑰也能測。
const DEV_WEAPONS = [
  { name: '酸雷爆擊錘', kind: '戰錘', element: '雷', attackStyle: 'smash', attack: 6, skillName: '檸檬落雷', imageUrl: '/assets/weapons/dev-hammer.png', modelUrl: '/assets/weapons/dev-hammer.glb' },
  { name: '暴雨傘劍', kind: '長劍', element: '水', attackStyle: 'slash', attack: 6, skillName: '驟雨連斬', imageUrl: '/assets/weapons/dev-sword.png', modelUrl: '/assets/weapons/dev-sword.glb' },
  { name: '轉運金鏢', kind: '手裡劍', element: '鋼', attackStyle: 'shoot', attack: 5, skillName: '財神旋風', imageUrl: '/assets/weapons/dev-shuriken.png', modelUrl: '/assets/weapons/dev-shuriken.glb' },
  // 兩個測試道具（沒有圖檔，用符號代替）
  { name: '乘風滑翔傘', kind: '滑翔傘', element: '風', attackStyle: 'smash', attack: 1, skillName: '御風而行', use: 'glide', item: '雨傘', durability: 12 },
  { name: '彈力爆發靴', kind: '彈簧靴', element: '鋼', attackStyle: 'smash', attack: 1, skillName: '一飛沖天', use: 'bounce', mode: 'place', item: '彈簧', durability: 12, modelUrl: '/assets/weapons/dev-spring.glb' }, // 模型是 Ethan 做的
  { name: '登天竹梯', kind: '梯子', element: '草', attackStyle: 'smash', attack: 1, skillName: '步步高升', use: 'bounce', mode: 'climb', item: '尺', durability: 12 },
  { name: '衝天小火箭', kind: '火箭', element: '火', attackStyle: 'smash', attack: 1, skillName: '一飛沖天', use: 'bounce', mode: 'back', item: '寶特瓶', durability: 12 },
  { name: '星願筆杖', kind: '法杖', element: '魔法', attackStyle: 'magic', attack: 6, skillName: '許願流星', imageUrl: '/assets/weapons/dev-staff.png', modelUrl: '/assets/weapons/dev-staff.glb' },
];

// 開場就帶在身上的兩樣：一根很弱的木棒（不至於完全打不了），和一把敲三下就碎的石鎚（剛好夠敲開第一層的裂石）。
// 石鎚碎掉的那一刻就是在告訴玩家：去鍛造爐做一把自己的鎚子。網址帶 ?empty=1 可以完全空手開始。
const STARTER_WEAPONS = [
  { name: '路邊撿的木棒', kind: '木棒', element: '草', attackStyle: 'slash', attack: 2, skillName: '隨手一揮', durability: 30, breakable: true, // 開場的木棒照原本的設計會壞（打中 30 下）
    imageUrl: '/assets/weapons/starter-stick.png', modelUrl: '/assets/weapons/starter-stick.glb' },
  { name: '快碎掉的石鎚', kind: '石鎚', element: '土', attackStyle: 'smash', attack: 5, skillName: '最後三下', durability: 3,
    imageUrl: '/assets/weapons/starter-stonehammer.png', modelUrl: '/assets/weapons/starter-stonehammer.glb',
    breakTip: '💥 石鎚碎了 → 鍛造爐按 F' },
];

// 第二組測試道具（網址帶 ?dev=2）：七種特殊效果各一個，加一把錘子過第一關
const DEV_SPECIALS = [
  DEV_WEAPONS[0],
  { name: '轟隆隆爆裂彈', kind: '爆裂彈', element: '火', attackStyle: 'shoot', attack: 6, skillName: '一次炸一片', effect: 'explode', mode: 'palm', item: '鬧鐘' },
  { name: '辣到噴火瓶', kind: '燃燒瓶', element: '火', attackStyle: 'shoot', attack: 4, skillName: '地板好燙', effect: 'burn', mode: 'palm', item: '辣椒醬' },
  { name: '口袋小黑洞', kind: '迷你黑洞', element: '暗', attackStyle: 'magic', attack: 4, skillName: '通通過來', effect: 'pull', mode: 'palm', item: '吸塵器' },
  { name: '真的只是垃圾', kind: '紙團', element: '無', attackStyle: 'shoot', attack: 0, skillName: '隨手一丟', effect: 'dud', mode: 'palm', item: '揉掉的發票' },
  { name: '滑溜溜香蕉皮', kind: '香蕉皮陷阱', element: '草', attackStyle: 'shoot', attack: 3, skillName: '腳底抹油', effect: 'trap', mode: 'palm', item: '香蕉皮' },
  { name: '元氣雞腿便當', kind: '補血便當', element: '愛', attackStyle: 'magic', attack: 6, skillName: '吃飽再打', effect: 'heal', mode: 'palm', item: '便當' },
  { name: '鍋蓋守護盾', kind: '圓盾', element: '鋼', attackStyle: 'smash', attack: 3, skillName: '鏘的一聲', effect: 'guard', mode: 'palm', item: '鍋蓋' },
];

// 第三組測試道具（網址帶 ?dev=3）：三把會甩動的軟武器，加一把一般的劍對照
const DEV_SOFT = [
  { name: '閃電充電鞭', kind: '長鞭', element: '雷', attackStyle: 'slash', attack: 5, skillName: '快充一鞭', item: '充電線', imageUrl: '/assets/weapons/dev-whip.png', modelUrl: '/assets/weapons/dev-whip.glb' },
  { name: '鏗鏘鐵鎖鏈', kind: '鎖鏈', element: '鋼', attackStyle: 'slash', attack: 5, skillName: '橫掃千軍', item: '鐵鍊', imageUrl: '/assets/weapons/dev-chain.png', modelUrl: '/assets/weapons/dev-chain.glb' },
  { name: '滑鼠流星錘', kind: '流星錘', element: '雷', attackStyle: 'smash', attack: 7, skillName: '右鍵重擊', item: '有線滑鼠', imageUrl: '/assets/weapons/dev-flail.png', modelUrl: '/assets/weapons/dev-flail.glb' },
  // 同樣三把，但沒有立體模型：看平面圖甩起來的樣子
  { name: '平面充電鞭', kind: '長鞭', element: '雷', attackStyle: 'slash', attack: 5, skillName: '快充一鞭', item: '充電線', imageUrl: '/assets/weapons/dev-whip.png' },
  { name: '平面流星錘', kind: '流星錘', element: '雷', attackStyle: 'smash', attack: 7, skillName: '右鍵重擊', item: '有線滑鼠', imageUrl: '/assets/weapons/dev-flail.png' },
  DEV_WEAPONS[1],
];

// 身上沒有武器時用拳頭：打不壞，但很弱
const FIST = { id: 'fist', name: '拳頭', kind: '拳頭', element: '無', attackStyle: 'smash', attack: 1, durability: Infinity, maxDurability: Infinity, skillName: '', imageUrl: '', object3D: null };

let game;
let bar;
let altar;
let toasts;
let startHint;
const TOAST_MS = 4500;
let nextId = 1;
const backHolder = new THREE.Group(); // 掛在主角背上，背負型的道具放這裡
const holder = new THREE.Group(); // 掛在主角手上，裡面放目前武器的模型
const loader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();

// 拿在手上的武器大小。約定：握柄在原點，本體往 +Y 延伸。
const WEAPON_LENGTH = 1.15; // 長形武器（劍、錘、杖）的全長，公尺
const GRIP_RATIO = 0.12; // 手握在離底端多遠的位置（全長的比例）
const COMPACT_SIZE = 0.6; // 不是長形的武器（手裡劍、書、盾）的最大邊長
const LONG_ASPECT = 1.3; // 高度是寬度的幾倍以上才算長形

export async function init(g) {
  game = g;
  game.inventory = createInventory();
  if (game.player) game.player.handSlot.add(holder);
  const query = new URLSearchParams(location.search);
  // 示範模式（網址帶 demo）：上台發表用。武器不會壞、血量不會掉到 30 以下
  demoMode = query.has('demo');
  // 測試模式（網址帶 dev）：直接給一整組測試武器，方便測戰鬥
  const devMode = query.has('dev');
  buildHud(devMode);
  // 耐久只在「打中怪」時扣，揮空不扣。一次揮擊掃到好幾隻、或一發打中好幾隻，都只算一下。
  // 例外：消耗品（爆裂彈、燃燒瓶、黑洞、垃圾、陷阱、補給品）用一次就少一個，不管有沒有打中。
  game.events.on('player:attack', ({ weapon }) => {
    weapon.swing = (weapon.swing || 0) + 1;
    if (CONSUMED_ON_USE.includes(weapon.effect)) {
      weapon.usedSwing = weapon.swing;
      game.inventory.use(weapon);
    }
  });
  game.events.on('monster:hit', ({ weapon }) => {
    if (!weapon || weapon.usedSwing === weapon.swing) return;
    weapon.usedSwing = weapon.swing;
    game.inventory.use(weapon);
  });
  // 敲裂石（甲發出）也算打中一下
  // 一次揮擊最多敲到裂石一下，所以不用像打怪那樣去重（而且甲的監聽可能比上面的 swing 計數先跑）
  game.events.on('gate:hit', ({ weapon }) => { if (weapon) game.inventory.use(weapon); });
  game.events.on('weapon:broken', ({ weapon }) => { if (weapon?.breakTip) toast(weapon.breakTip); });
  // 山頂的熔爐長在魔王背上：進場時提醒一次
  game.events.on('zone:entered', ({ zone }) => {
    if (zone?.id === 'tier4') toast(`🔥 祭壇在魔王背後，繞過去按 F 換裝備（身上 ◆ ${getBalance()}）`);
  });
  game.events.on('weapon:upgraded', renderBar);
  // 拿到魔晶就把右下角的入口重新畫一次（夠不夠換東西會跟著變）
  game.events.on('crystal:gained', renderBar);
  // 錢包一變（打怪掉晶、祭壇成交）就更新祭壇上的價格能不能買
  game.events.on('crystal:changed', () => altar?.refresh());
  // 打贏後會顯示圖鑑，把武器欄收起來才不會蓋住
  game.events.on('game:won', () => { bar.style.display = 'none'; });
  // 用了一次滑翔或彈跳道具：扣耐久
  game.events.on('item:used', ({ weapon }) => game.inventory.use(weapon));
  // 盾牌擋下一次攻擊：也扣一點耐久（乙發出）
  game.events.on('player:blocked', ({ weapon }) => game.inventory.use(weapon));
  if (devMode === '2') devSet = DEV_SPECIALS;
  else if (devMode === '3') devSet = DEV_SOFT;
  // 開場裝備：一套做好的武器與道具，直接拿在手上（不需要鍛造）
  if (devMode) giveWeapons(devSet);
  else if (!query.has('empty')) giveWeapons(STARTER_KIT);
  refresh();
  // 卡關保險（rescue.js）：在關卡前待太久又沒有能過關的東西，會掉一個下來
  initRescue(game, { makeWeapon, toast });
  // 打題（quiz/）：魔王開打前先抽一題，記下玩家熟不熟這幾條投資觀念
  initQuiz(game);
  game.events.on('game:won', () => {
    if (altar?.isOpen) altar.close();
  });
}

const CONSUMED_ON_USE = ['explode', 'burn', 'pull', 'dud', 'trap', 'heal'];
let devSet = DEV_WEAPONS;
let demoMode = false;
function giveWeapons(list) {
  for (const data of list) {
    if (game.inventory.weapons.length >= MAX_WEAPONS) break;
    if (game.inventory.weapons.some((w) => w.name === data.name)) continue;
    game.inventory.add(makeWeapon(data));
  }
}

// 祭壇成交：扣魔晶、把裝備做成武器放進武器欄並拿在手上。滿了就丟掉最弱的那一把一般武器。
// 回傳給祭壇畫面用的結果：{ ok, message }。
function buyItem(item) {
  const inv = game.inventory;
  if (!item.repeatable && inv.weapons.some((w) => w.name === item.name)) {
    return { ok: false, message: `${item.name} 已經在武器欄裡了` };
  }
  if (getBalance() < item.cost) return { ok: false, message: `魔晶不夠：還要 ◆ ${item.cost - getBalance()}` };
  if (!item.repeatable && inv.weapons.length >= MAX_WEAPONS) {
    const plain = inv.weapons.filter((w) => w.use === 'weapon' && !w.effect);
    const drop = (plain.length ? plain : inv.weapons).reduce((a, b) => (b.attack < a.attack ? b : a));
    inv.remove(drop);
    toast(`武器欄滿了，丟掉了最弱的「${drop.name}」`);
  }
  if (!spendCrystals(item.cost)) return { ok: false, message: '魔晶不夠' };
  const weapon = makeWeapon({ ...item });
  if (!inv.add(weapon)) {
    // 少了這個 bug 就會默默吃掉魔晶，所以留一條路把錢還回去
    console.error('祭壇：武器欄放不進新裝備', weapon);
    game.events.emit('altar:refund', { amount: item.cost });
    return { ok: false, message: '武器欄滿了，先丟掉一把再來' };
  }
  inv.select(inv.weapons.indexOf(weapon));
  altar?.refresh();
  // 提示交給祭壇畫面發（成交後它會自己 render 並依照結果顯示），這裡只回結果
  return { ok: true, message: `${CURRENCY.icon} 交換了「${item.name}」` };
}

function toast(text) {
  const item = document.createElement('div');
  item.className = 'f-toast';
  item.textContent = text;
  toasts.appendChild(item);
  setTimeout(() => item.remove(), TOAST_MS);
}

// 空手提示：每次變成空手時閃 3 秒就自己消失，不要一直擋在畫面中間。
// 開場畫面還在、或祭壇開著的時候不算時間也不顯示。
const START_HINT_MS = 3000;
let hintLeft = START_HINT_MS;
let hintTick = 0;
let wasEmpty = false;
function updateStartHint() {
  if (!startHint || !game.inventory) return;
  const nowMs = performance.now();
  const passed = hintTick ? nowMs - hintTick : 0;
  hintTick = nowMs;
  const empty = game.inventory.weapons.length === 0;
  if (empty && !wasEmpty) hintLeft = START_HINT_MS; // 剛變成空手（開場，或武器全壞了）：重新閃一次
  wasEmpty = empty;
  const busy = (altar && altar.isOpen) || quizOpen() || document.getElementById('hud-intro')?.childElementCount > 0;
  const show = empty && !busy && hintLeft > 0;
  if (show) hintLeft -= Math.min(passed, 100);
  startHint.hidden = !show;
}

export function update(dt = 0) {
  updateStartHint();
  if (demoMode && game.player?.alive && game.player.hp < 30) game.player.hp = 30;
  // 魔晶的飛行動畫與右上角提示：暫停時也讓它跑完，不然會卡在半空中
  updateCrystals(dt);
  const { input } = game;
  // 祭壇開著的時候遊戲是暫停的，這裡仍然會被呼叫
  // 玩家按 Esc 暫停、或正在打題時不開祭壇，不然面板會蓋在暫停／題目底下
  if (input.pressed('KeyF') && !game.userPaused && !quizOpen()) toggleAltar();
  else if (input.pressed('Escape') && altar?.isOpen) altar.close();
  faceFlatToCamera();
  updateRescue(dt);
  if (game.paused) return;
  // 軟的武器（鞭子、鎖鏈、流星錘）：拿在手上的那一把每一格甩動
  const rig = game.inventory.current.object3D?.userData.softRig;
  if (rig) updateSoft(rig, dt);
  for (let i = 0; i < MAX_WEAPONS; i += 1) {
    if (input.pressed(`Digit${i + 1}`)) game.inventory.select(i);
  }
}

// 還是平面圖的武器（沒有立體模型）從側邊看只剩一條線，像是消失了。
// 每一格讓那片圖繞著握柄的軸轉向鏡頭，任何角度都看得到。
const flatLocal = new THREE.Vector3();
function faceFlatToCamera() {
  const current = game.inventory?.current;
  const flat = current?.object3D?.userData.flat;
  // 背在背上的道具要貼著背，不能跟著鏡頭轉（不然整張圖會繞著身體打轉、切進身體）
  if (!flat?.parent || !game.camera || current.mode === 'back') return;
  flat.parent.worldToLocal(flatLocal.copy(game.camera.position));
  const toCamera = Math.atan2(flatLocal.x - flat.position.x, flatLocal.z - flat.position.z);
  if (flat.userData.bowYaw === undefined) {
    flat.rotation.y = toCamera;
    return;
  }
  // 弓不能整片跟著鏡頭轉：那樣弓身朝前還是朝後就變成看鏡頭在哪一邊，有一半的機會是反的。
  // 改成以「弓身朝前」的擺法為準，最多只往鏡頭偏 60 度（正面或背面哪個近就用哪個），所以弓身永遠在前面。
  const base = flat.userData.bowYaw;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const front = wrap(toCamera - base);
  const back = wrap(toCamera + Math.PI - base);
  const turn = Math.abs(front) <= Math.abs(back) ? front : back;
  flat.rotation.y = base + Math.max(-BOW_FLAT_TURN, Math.min(BOW_FLAT_TURN, turn));
}

const LAUNCHER = /弓|弩|槍|砲|炮|銃|吹箭/;
const BOW = /弓/; // 弓握在弓身正中間；弩、槍、砲握在尾端，發射時指向前方
const GLIDER_SIZE = 1.5; // 不是長形的滑翔道具（降落傘、風箏）撐開的寬度
const BACK_WING_SIZE = 1.2; // 背在背上的滑翔道具（翅膀、滑翔翼、披風）最長的一邊，通常是翼展
const BACK_PACK_SIZE = 0.8; // 背在背上的飛行道具（火箭、噴射背包、竹蜻蜓）最長的一邊
// 拉弓動作拉滿時，「主角的正前方」在右手掛點座標裡的方向（demo-draw/hero-rig/rig.js 量出來的）
const BOW_FORWARD = new THREE.Vector3(0.86, 0, 0.52);
// 繞握柄軸轉這個角度，武器自己的 +X 會對到 BOW_FORWARD
const BOW_FLAT_TURN = Math.PI / 3; // 平面的弓最多往鏡頭偏幾度
const BOW_YAW = Math.atan2(-BOW_FORWARD.z, BOW_FORWARD.x);

// ---------- 武器 ----------
// 把鍛造結果（或測試資料）整理成遊戲裡的武器物件
export function makeWeapon(data) {
  // 特殊效果（爆裂彈、補給品、盾牌…）：只會出現在武器上，行為由乙負責
  const effect = (data.use || 'weapon') === 'weapon' && EFFECT_LABEL[data.effect] ? data.effect : '';
  const launcher = !effect && data.attackStyle === 'shoot' && LAUNCHER.test(`${data.kind || ''}${data.name || ''}`);
  const durability = data.durability ?? (effect ? EFFECT_DURABILITY[effect] : DEFAULT_DURABILITY);
  const weapon = {
    id: `w${nextId}`,
    name: data.name,
    kind: data.kind,
    element: data.element,
    attackStyle: data.attackStyle,
    // 射擊類分兩種：弓、弩、彈弓、槍是「拿在手上發射」（拉弓動作、射出箭矢）；其他是把武器本身丟出去
    attackAnim: launcher ? 'attack_bow' : undefined,
    // 拿法：bow＝握弓身中間、弓面對著前方；gun＝握尾端、發射時整把指向前方；其餘照一般握柄
    hold: launcher ? (BOW.test(data.kind || data.name || '') && !/弩/.test(data.kind || '') ? 'bow' : 'gun') : undefined,
    attack: data.attack,
    durability,
    maxDurability: durability,
    skillName: data.skillName || '',
    use: data.use || 'weapon', // 'weapon' 武器｜'glide' 滑翔道具｜'bounce' 上升道具
    breakTip: data.breakTip || '', // 壞掉時要跟玩家說的話（開場的石鎚用）
    breakable: Boolean(data.breakable || data.breakTip), // 會不會壞：只有開場送的木棒和石鎚會，鍛造出來的都不會
    effect, // '' 一般武器｜explode｜burn｜pull｜dud｜trap｜heal｜guard，見 core/rules.js
    soft: softType(data), // '' 硬的｜whip 鞭子｜chain 鎖鏈｜flail 流星錘：會甩動，見 soft.js
    // 怎麼拿、怎麼用：grip 握柄｜palm 手掌｜overhead 舉在頭上｜back 背在背上｜place 放在地上｜climb 靠牆攀爬
    mode: data.mode || (data.use === 'glide' ? 'overhead' : effect ? 'palm' : 'grip'),
    item: data.item || '', // 原本是什麼東西
    imageUrl: data.imageUrl || symbolImage(EFFECT_ICON[effect] || (data.use === 'bounce' && MODE_ICON[data.mode]) || USE_ICON[data.use] || STYLE_ICON[data.attackStyle]),
    modelUrl: data.modelUrl || '',
    is3D: false, // 立體模型載入完成後變成 true
    object3D: null,
  };
  nextId += 1;
  if (weapon.soft) weapon.reach = SOFT_REACH; // 比較長，近戰打得比較遠（乙會讀這個）
  weapon.object3D = buildWeaponObject(weapon);
  weapon.makeProp = () => makeProp(weapon);
  return weapon;
}

const USE_ICON = { glide: '🪂', bounce: '🌀' };
const MODE_ICON = { place: '🛝', climb: '🪜', back: '🚀' };
// 沒有武器圖時，用一個符號當圖
function symbolImage(symbol) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.font = '180px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol || '❓', 128, 140);
  return c.toDataURL('image/png');
}

// 祭壇：每一層都有一座（原本的鍛造爐換成祭壇），要走到旁邊才能換裝備。範圍內最近的祭壇，沒有就是 null。
const ALTAR_RANGE = 4.2;
function nearbyAltar() {
  const forges = game.world?.forges;
  if (!forges?.length || !game.player) return undefined;
  const p = game.player.position;
  let best = null;
  let bestDist = ALTAR_RANGE;
  for (const f of forges) {
    const d = Math.hypot(f.x - p.x, f.z - p.z, (f.y ?? 0) - p.y);
    if (d <= bestDist) {
      best = f;
      bestDist = d;
    }
  }
  return best;
}

function toggleAltar() {
  const near = nearbyAltar();
  if (!altar.isOpen && near === null) {
    toast('要到祭壇旁邊才能交換裝備，找發著藍光的祭壇');
    return;
  }
  altar.toggle();
}

// 武器的模型。先放一片貼著武器圖的平面（立刻就有），有立體模型的話載入完成後換上去。
function buildWeaponObject(weapon) {
  const group = new THREE.Group();
  const tex = loader.load(weapon.imageUrl, undefined, undefined, () => console.error(`武器圖載入失敗：${weapon.imageUrl}`));
  tex.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.2, side: THREE.DoubleSide });
  let flat;
  if (weapon.soft) {
    // 軟的武器：平面切成很多段，包在一個群組裡長骨頭（群組負責擺位置和轉向鏡頭）
    flat = new THREE.Group();
    flat.add(new THREE.Mesh(softPlaneGeometry(SOFT_LENGTH), material));
  } else {
    flat = new THREE.Mesh(new THREE.PlaneGeometry(WEAPON_LENGTH, WEAPON_LENGTH), material);
  }
  flat.rotation.y = Math.PI / 2; // 側面朝前，揮起來才看得到整把
  layoutFlat(weapon, flat);
  group.add(flat);
  group.userData.flat = flat;
  if (weapon.soft) group.userData.softRig = softify(flat, weapon.soft);
  if (weapon.modelUrl) setWeaponModel(weapon, weapon.modelUrl, group);
  return group;
}

// 把武器換成立體模型。url 可以是檔案路徑，也可以是 /api/model3d 回傳的 data URL。
// 鍛造時會先給平面版本讓玩家馬上能用，模型轉好之後再呼叫這個函式升級。
export async function setWeaponModel(weapon, url, group = weapon.object3D) {
  try {
    const gltf = await gltfLoader.loadAsync(url);
    const model = normalizeModel(gltf.scene, weapon);
    if (group.userData.flat) group.remove(group.userData.flat);
    group.userData.flat = null;
    if (group.userData.wrap) group.remove(group.userData.wrap);
    group.add(model);
    group.userData.wrap = model;
    group.userData.raw = gltf.scene;
    if (weapon.soft) group.userData.softRig = softify(model, weapon.soft);
    weapon.modelUrl = url;
    weapon.is3D = true;
    game.events.emit('weapon:upgraded', { weapon });
  } catch (err) {
    // 模型載入失敗時留著平面版本繼續用，但要印出原因
    console.error(`武器「${weapon.name}」的立體模型載入失敗，改用平面版本：`, err);
  }
}

// AI 看武器圖判斷出來的拿法：{ tip: 尖端在圖上朝哪, grip: 握的位置（從尾端算起的比例）, string: 弓弦在圖的哪一側（left|right|up|down|none） }
// 平面圖和立體模型哪個先到都可以，到了就重新擺一次。
const TIP_TURN = { up: 0, left: -Math.PI / 2, right: Math.PI / 2, down: Math.PI };
export function setHoldInfo(weapon, info) {
  weapon.holdInfo = info;
  const group = weapon.object3D;
  if (group.userData.flat) layoutFlat(weapon, group.userData.flat);
  if (group.userData.raw) {
    group.remove(group.userData.wrap);
    group.userData.raw.position.set(0, 0, 0);
    showRaw(group.userData.raw);
    group.userData.wrap = normalizeModel(group.userData.raw, weapon);
    group.add(group.userData.wrap);
    if (weapon.soft) group.userData.softRig = softify(group.userData.wrap, weapon.soft);
  }
}

// 軟的武器長骨頭時會把原本的網格藏起來；要重新擺的時候先讓它們回來
function showRaw(raw) {
  raw.traverse((o) => { if (o.isMesh) o.visible = true; });
}

// 握在武器長度的幾成處（從尾端算起）。手掌、背負、放置型不看這個。
function gripRatio(weapon) {
  if (weapon.holdInfo) return weapon.holdInfo.grip;
  return weapon.hold === 'bow' ? 0.5 : GRIP_RATIO;
}

// 平面圖：轉成尖端朝上，再把握的位置移到手上
function layoutFlat(weapon, flat) {
  if (weapon.mode === 'back') {
    // 背負型：圖保持原本的上下左右，正面朝後貼在背上，中心對準背部掛點；握法（尖端、握點）跟它無關
    flat.rotation.set(0, 0, 0);
    flat.position.y = 0;
    return;
  }
  // 軟的武器一律畫成握柄在下、筆直往上，不照 AI 說的方向轉（骨頭是沿著往上的方向排的）
  if (weapon.hold === 'bow') {
    // 弓：不看尖端（上下對稱），只看弦在圖的哪一側。先把圖轉成「弦在左或右」，再讓弦那一側朝向主角、弓身朝前。
    // 還沒有 AI 的判斷時，先當作弦在右邊（最常見的畫法）。
    // 弦在圖的右邊要多轉半圈、在左邊不用（實測：鍛造一把弓和它的鏡像，左右兩個面向拉弓截圖都是弓身在前）。
    const string = weapon.holdInfo?.string;
    flat.rotation.z = string === 'up' ? -Math.PI / 2 : string === 'down' ? Math.PI / 2 : 0;
    flat.userData.bowYaw = BOW_YAW + (string === 'left' ? 0 : Math.PI);
    flat.rotation.y = flat.userData.bowYaw;
    flat.position.y = 0;
    return;
  }
  flat.rotation.y = Math.PI / 2;
  flat.rotation.z = weapon.soft ? 0 : TIP_TURN[weapon.holdInfo?.tip] || 0;
  flat.position.y = (weapon.soft ? SOFT_LENGTH : WEAPON_LENGTH) * (0.5 - gripRatio(weapon));
}

// 放置型、攀爬型的道具要擺在場景裡：複製一份外觀，整理成「底部在原點、立在地上」。
// 放置型最寬 1.8 公尺；攀爬型高 5 公尺。甲拿到後自己決定放哪裡、轉哪個方向。
function makeProp(weapon) {
  const src = weapon.object3D.children[weapon.object3D.children.length - 1];
  const copy = src.clone(true);
  copy.position.set(0, 0, 0);
  copy.rotation.set(0, 0, 0);
  copy.scale.set(1, 1, 1);
  const wrap = new THREE.Group();
  wrap.add(copy);
  const box = new THREE.Box3().setFromObject(copy);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  copy.position.set(-center.x, -box.min.y, -center.z);
  const scale = weapon.mode === 'climb' ? 5 / Math.max(size.y, 0.001) : 1.8 / Math.max(size.x, size.z, 0.001);
  wrap.scale.setScalar(scale);
  wrap.userData.height = size.y * scale;
  return wrap;
}

// 把外部來的模型整理成約定的樣子：握柄在原點、本體往 +Y 延伸、大小固定
function normalizeModel(model, weapon) {
  const wrap = new THREE.Group();
  const oriented = new THREE.Group();
  oriented.add(model);
  const sourceBox = new THREE.Box3().setFromObject(oriented);
  const sourceSize = sourceBox.getSize(new THREE.Vector3());
  const sourceMax = Math.max(sourceSize.x, sourceSize.y, sourceSize.z);
  const sourceOtherMax = sourceSize.x === sourceMax
    ? Math.max(sourceSize.y, sourceSize.z)
    : sourceSize.y === sourceMax ? Math.max(sourceSize.x, sourceSize.z) : Math.max(sourceSize.x, sourceSize.y);
  const isLong = sourceMax >= Math.max(sourceOtherMax, 0.001) * LONG_ASPECT;
  const mode = weapon.mode || 'grip';
  let stringSide = weapon.holdInfo?.string || 'none';

  // 轉模型服務有時會把長軸放在 X 或 Z；握柄模式統一轉成沿 +Y。
  // 背負型（翅膀、滑翔翼）本來就是橫向展開的，照圖的方向掛，不能立起來。
  if (isLong && mode !== 'palm' && mode !== 'back') {
    const alongX = sourceSize.x >= sourceSize.y && sourceSize.x >= sourceSize.z;
    if (alongX) oriented.rotation.z = Math.PI / 2;
    else if (sourceSize.z > sourceSize.y) oriented.rotation.x = -Math.PI / 2;
    // AI 說尖端在圖的下方（或橫放時在左邊）：整把倒過來，讓尖端朝上。圖的右邊是模型的 +X、上面是 +Y。
    // 弓上下對稱，翻過來只會讓弦跑到另一側，所以不翻。
    const tip = weapon.holdInfo?.tip;
    if (weapon.hold !== 'bow' && ((!alongX && tip === 'down') || (alongX && tip === 'left'))) oriented.rotation.z += Math.PI;
    // 橫放的弓被立起來之後：原本在上面的弦會跑到（圖的）右邊，在下面的跑到左邊
    if (alongX) stringSide = { up: 'right', down: 'left' }[stringSide] || 'none';
    else if (stringSide === 'up' || stringSide === 'down') stringSide = 'none';
  }

  oriented.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(oriented);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxEdge = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(maxEdge) || maxEdge < 0.001) throw new Error('模型沒有可用的尺寸');

  // 手掌、背負與放置型道具以中心對準；握柄型模型則讓底端落在手掌心。
  const centerOnHand = ['palm', 'back', 'place'].includes(mode);
  const gripY = centerOnHand ? center.y : box.min.y + size.y * gripRatio(weapon);
  // 背負型：貼身的那一面（模型的背面）對齊掛點，整個模型都在背的外側，不會插進身體。
  oriented.position.set(-center.x, -gripY, mode === 'back' ? -box.min.z : -center.z);
  wrap.add(oriented);
  if (mode === 'back') {
    wrap.scale.setScalar((weapon.use === 'glide' ? BACK_WING_SIZE : BACK_PACK_SIZE) / maxEdge);
  } else {
    const compact = weapon.use === 'glide' ? GLIDER_SIZE : COMPACT_SIZE;
    wrap.scale.setScalar(isLong ? (weapon.soft ? SOFT_LENGTH : WEAPON_LENGTH) / size.y : compact / maxEdge);
  }
  if (weapon.hold === 'bow') wrap.rotation.y = bowYaw(oriented, size, center, stringSide);

  model.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return wrap;
}

// 弓要讓「弓身和弦所在的那個面」對著前方，而且弓身（比較厚重的那一側）在前、弦在後。
// 回傳要繞握柄軸轉幾度。
function bowYaw(oriented, size, center, stringSide) {
  const alongX = size.x >= size.z; // 弓面比較寬的那個水平軸
  // AI 看過圖：弦在圖的右邊（模型 +X）就不用轉，在左邊就轉半圈。這比下面用頂點分布去猜可靠得多。
  if (alongX && (stringSide === 'left' || stringSide === 'right')) {
    return BOW_YAW + (stringSide === 'left' ? Math.PI : 0);
  }
  // 頂點平均位置偏向哪一側，那一側就是弓身（弦很細，頂點少）
  const sum = new THREE.Vector3();
  const point = new THREE.Vector3();
  let count = 0;
  oriented.traverse((o) => {
    const pos = o.isMesh && o.geometry.attributes.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 2000));
    for (let i = 0; i < pos.count; i += step) {
      sum.add(point.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
      count += 1;
    }
  });
  const lean = count ? (alongX ? sum.x / count - center.x : sum.z / count - center.z) : 0;
  const base = alongX ? BOW_YAW : Math.atan2(BOW_FORWARD.x, BOW_FORWARD.z);
  return base + (lean > 0 ? Math.PI : 0);
}

function createInventory() {
  const inv = {
    weapons: [],
    forged: [], // 這一場得到過的全部武器和道具，壞掉的也留著（結算的圖鑑用）
    index: 0,
    get current() {
      return inv.weapons[inv.index] || FIST;
    },
    add(weapon) {
      if (inv.weapons.length >= MAX_WEAPONS) return false;
      inv.weapons.push(weapon);
      inv.forged.push(weapon);
      game.events.emit('weapon:added', { weapon });
      if (inv.weapons.length === 1) inv.select(0);
      else renderBar();
      return true;
    },
    select(i) {
      if (i < 0 || i >= inv.weapons.length) return;
      inv.index = i;
      refresh();
    },
    // 丟掉一把（武器欄滿了要換新的時候用）
    remove(weapon) {
      const at = inv.weapons.indexOf(weapon);
      if (at === -1) return;
      inv.weapons.splice(at, 1);
      if (at < inv.index) inv.index -= 1;
      if (inv.index >= inv.weapons.length) inv.index = Math.max(0, inv.weapons.length - 1);
      refresh();
    },
    // 用一下：扣耐久，用完就壞掉
    use(weapon) {
      // 武器不會壞（core/rules.js 的 WEAPONS_BREAK 是 false）：耐久不扣。只有開場送的兩把（breakable）照原本的設計會壞：石鎚 3 下、木棒 30 下
      if (weapon === FIST || (demoMode && !weapon.breakTip) || (!WEAPONS_BREAK && !weapon.breakable)) return;
      weapon.durability -= 1;
      if (weapon.durability > 0) {
        renderBar();
        return;
      }
      const at = inv.weapons.indexOf(weapon);
      if (at === -1) return;
      inv.weapons.splice(at, 1);
      if (inv.index >= inv.weapons.length) inv.index = Math.max(0, inv.weapons.length - 1);
      game.events.emit('weapon:broken', { weapon });
      refresh();
    },
  };
  return inv;
}

// 目前的武器換了：更新手上的模型和下方的武器欄
function refresh() {
  const { current } = game.inventory;
  holder.clear();
  backHolder.clear();
  // 背負型的道具掛在背上，其他的拿在手上
  const onBack = current.mode === 'back' && game.player?.backSlot;
  if (onBack && backHolder.parent !== game.player.backSlot) game.player.backSlot.add(backHolder);
  if (current.object3D) (onBack ? backHolder : holder).add(current.object3D);
  renderBar();
  game.events.emit('weapon:changed', { weapon: current });
}

// ---------- 畫面上的資訊 ----------
function buildHud(devMode) {
  const root = document.getElementById('hud-forge');
  // 魔晶錢包、打怪掉落的提示（crystals.js）
  initCrystals(game);
  bar = document.createElement('div');
  bar.className = 'f-bar';
  // 武器欄可以用點的（手機沒有數字鍵）
  bar.addEventListener('click', (e) => {
    const slot = e.target.closest('[data-i]');
    if (slot) game.inventory.select(Number(slot.dataset.i));
    else if (e.target.closest('.f-forgebtn')) toggleAltar();
  });
  root.appendChild(bar);

  startHint = document.createElement('div');
  startHint.className = 'f-starthint';
  startHint.innerHTML = '<span class="f-title">隨手神兵 <small>Handy Arsenal</small></span>赤手空拳打不贏的！<br>'
    + (matchMedia('(pointer: coarse)').matches ? '點右下角的 <b>祭壇</b>，用魔晶交換裝備' : '打倒怪物掉 <b>魔晶</b>，到祭壇按 <b>F</b> 交換裝備');
  root.appendChild(startHint);

  toasts = document.createElement('div');
  toasts.className = 'f-toasts';
  root.appendChild(toasts);

  // 祭壇交換所：走過去按 F 打開，選裝備、扣魔晶（altar.js）
  altar = createAltar({
    root,
    items: SHOP_ITEMS,
    getCrystals: getBalance,
    isOwned: (item) => game.inventory.weapons.some((w) => w.name === item.name),
    onBuy: buyItem,
    onToggle(open) {
      game.paused = open;
      game.events.emit(open ? 'altar:open' : 'altar:close', {});
      if (!open) {
        // 關掉面板後焦點如果還留在輸入框或按鈕上，鍵盤會被當成在打字、主角不會動，所以把焦點還給遊戲畫面
        document.activeElement?.blur?.();
        const canvas = game.renderer?.domElement;
        // 電腦上順便把滑鼠鎖回畫面（關面板的那一下點擊或按鍵就是瀏覽器要求的使用者操作）；不支援或被拒絕就算了
        if (canvas && !matchMedia('(pointer: coarse)').matches) {
          try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* 不支援指標鎖定 */ }
        }
      }
      renderBar();
    },
    toast,
  });
}

function renderBar() {
  const inv = game.inventory;
  bar.innerHTML = '';
  for (let i = 0; i < MAX_WEAPONS; i += 1) {
    const w = inv.weapons[i];
    const slot = document.createElement('div');
    slot.className = `f-slot${w && i === inv.index ? ' f-on' : ''}`;
    if (w) {
      slot.dataset.i = i;
      slot.innerHTML = `<img alt=""><div class="f-style"></div><div class="f-dur"><div></div></div>`;
      slot.querySelector('img').src = w.imageUrl;
      slot.querySelector('.f-style').textContent = w.effect ? (w.effect === 'heal' ? `+${healAmount(w)}` : EFFECT_LABEL[w.effect])
        : w.use === 'weapon' ? String(w.attack) : '道具';
      // 不會壞的武器不顯示耐久條（只有會碎的石鎚看得到）
      if (!WEAPONS_BREAK && !w.breakable) slot.querySelector('.f-dur').hidden = true;
      slot.querySelector('.f-dur > div').style.width = `${(w.durability / w.maxDurability) * 100}%`;
      slot.title = w.effect ? `${w.name}（${EFFECT_LABEL[w.effect]}）` : `${w.name}（${STYLE_LABEL[w.attackStyle]}，攻擊 ${w.attack}）`;
    }
    const key = document.createElement('span');
    key.className = 'f-key';
    key.textContent = String(i + 1);
    slot.appendChild(key);
    bar.appendChild(slot);
  }
  const name = document.createElement('div');
  name.className = 'f-name';
  const cur = inv.current;
  name.textContent = cur.effect === 'heal' ? `${cur.name}｜補給品｜回復 ${healAmount(cur)}`
    : cur.effect === 'dud' ? `${cur.name}｜垃圾｜沒有傷害`
    : cur.effect ? `${cur.name}｜${EFFECT_LABEL[cur.effect]}｜攻擊 ${cur.attack}`
    : `${cur.name}｜${STYLE_LABEL[cur.attackStyle]}｜攻擊 ${cur.attack}`;
  bar.appendChild(name);
  const btn = document.createElement('button');
  btn.type = 'button';
  const cheapest = Math.min(...SHOP_ITEMS.filter((it) => it.repeatable || !inv.weapons.some((w) => w.name === it.name)).map((it) => it.cost));
  btn.className = `f-forgebtn${getBalance() >= cheapest ? ' f-ready' : ''}`;
  btn.innerHTML = `<b>祭壇</b><span>${CURRENCY.icon} ${getBalance()}</span>`;
  bar.appendChild(btn);
  // 身上沒有武器、祭壇也沒開的時候，提醒玩家去換裝備
  updateStartHint();
}
