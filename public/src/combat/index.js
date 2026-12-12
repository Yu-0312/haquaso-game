// 乙：戰鬥與怪物。怪物模型、動作、命中判定、特效、輸贏流程。
// 對外的介面（game.monsters、事件）要維持不變，定義在 docs/CONTRACT.md。
import * as THREE from 'three';
import { calcDamage, MELEE_STYLES } from '../core/rules.js';
import { MODEL_DEFS, preloadModels, createMonsterModel } from './models.js';
import { initFx, updateFx, burst, elementBurst, ring, shake, hitstop, elementColor, skillFx } from './fx.js';
import { createMonsterAttackFx } from './monster-attack-fx.js';
import { createUtilityVfx } from './utility-vfx.js';
import { initProjectiles, updateProjectiles, fire } from './projectiles.js';
import { initKillcam, playKill, updateKill, updateKillCamera, isFinalPresentationActive } from './killcam.js';
import { initHud, createLabel, updateLabel as drawLabel, showTip, showEndScreen, styleText } from './hud.js';
import { BOSS_DEF, createBossModel, updateBoss, syncBossWeakness, clearBossAttack } from './boss.js';
import { initEffects, updateEffects, useEffect, impactEffect, landEffect, guardDamage, THROWN_EFFECTS } from './effects.js';
import { initCombo, comboHit, updateCombo } from './combo.js';
import { initLaunch, startLaunch, updateLaunch, updateChunks } from './launch.js';
import { initStatus, beforeHit, afterHit, updateStatus, updateStatusClock, statusTimeScale, isRooted, isFeared, takeBlind } from './status.js';

// 三隻怪，弱點各不相同。模型設定在 models.js。
// windup：攻擊前搖秒數（播攻擊動作後多久才判定打到），玩家可以趁這段時間走開
const MONSTER_DEFS = [
  {
    type: 'skeleton', name: '骷髏兵', hp: 40, weak: 'smash', resist: 'slash', hover: 0,
    hint: '骨頭怕被敲碎，刀劍砍不太動',
    speed: 2.0, attackRange: 1.6, windup: 0.45, damage: 8, cooldown: 1.3, impactAt: 0.45,
  },
  {
    type: 'flyer', name: '吵死人飛蟲', hp: 40, weak: 'shoot', resist: 'smash', hover: 2.0,
    hint: '飛得很高，敲不太到，要用射的',
    speed: 2.4, attackRange: 1.7, windup: 0.5, damage: 7, cooldown: 1.6, impactAt: 0.5,
  },
  {
    type: 'ghost', name: '期末考幽靈', hp: 40, weak: 'magic', resist: 'shoot', hover: 0.4,
    hint: '沒有實體，射什麼都會穿過去，要用魔法',
    speed: 1.5, attackRange: 1.9, windup: 0.55, damage: 10, cooldown: 1.8, impactAt: 0.45,
  },
  {
    // 怕斬擊的怪：讓「劍」有非它不可的場合
    type: 'blob', name: '黏答答綠團子', hp: 40, weak: 'slash', resist: 'smash', hover: 0,
    hint: '軟軟的很有彈性，敲下去會彈回來，要用砍的',
    speed: 1.8, attackRange: 1.5, windup: 0.5, damage: 8, cooldown: 1.5, impactAt: 0.45,
  },
];

// 血量的算法：用對武器（攻擊 5～6、打中弱點兩倍，一下 10～12）四下打死一隻，一把耐久 20 的武器可以打五隻。
// 第一層是給人熟悉操作的：怪的攻擊力打對折，血量不打折。
const ZONE_EASE = { tier1: { hp: 1, damage: 0.5 } };
function easedDef(def, zoneId) {
  const ease = ZONE_EASE[zoneId];
  if (!ease || !def) return def;
  return { ...def, hp: Math.round(def.hp * ease.hp), damage: Math.round(def.damage * ease.damage) };
}

const ZONE_ROSTERS = {
  tier1: ['skeleton', 'skeleton'],
  // 每一層有一種非它不可的武器：一層鎚、二層射擊加斬擊、三層魔法（射擊、斬擊沿用），山頂四種都要
  tier2: ['flyer', 'flyer', 'blob'],
  tier3: ['ghost', 'ghost', 'flyer', 'blob'],
  tier4: ['boss'],
};

const MELEE_RANGE = 2.6; // 近戰打得到的距離
const MELEE_HALF_ANGLE = (70 * Math.PI) / 180; // 近戰的左右範圍
const AGGRO_RANGE = 8; // 主角進到這個距離內，怪物開始追（出生點要在甲留的空地上，見 world/arena.js）
const DEAGGRO_RANGE = 14; // 主角跑到這麼遠，怪物就放棄
const LEASH_RANGE = 15; // 怪物離原位這麼遠，就放棄追、走回去
const FLYER_HIGH_EXTRA = 0.4; // 飛蟲準備俯衝時再往上飛一點
const FLYER_LOW = 0.35; // 飛蟲俯衝到底的高度
const FLYER_MELEE_MAX_Y = 1.3; // 飛蟲低於這個高度，近戰才打得到
const FLYER_ORBIT = 3.2; // 飛蟲平常在主角附近盤旋的距離
const FLYER_DIVE_RANGE = 6; // 主角在這個距離內，飛蟲才會俯衝
const SWOOP_TIME = 0.5; // 俯衝花多久
const GROUNDED_TIME = 1.7; // 俯衝後停在低處多久（這段時間近戰打得到）
const MONSTER_HIT_HALF_ANGLE = (75 * Math.PI) / 180; // 怪物攻擊判定的左右範圍
const HURT_TIME = 0.45; // 被打中後硬直多久
const FLASH_TIME = 0.14; // 被打中閃色多久
const TURN_SPEED = 8; // 轉身速度（弧度/秒）
const KNOCKBACK_DECAY = 9; // 擊退速度每秒衰減的倍率；後退距離大約是 初速 / 這個數
const KNOCKBACK_MIN = 0.3; // 每被打一下至少退這麼遠（公尺）
const KNOCKBACK_MAX = 0.6; // 傷害 12 以上退到這麼遠
const LEAN_TIME = 0.28; // 受擊後仰再回正花多久
const LEAN_NORMAL = 0.3; // 後仰角度（弧度）
const LEAN_WEAK = 0.45;
const LEAN_BOSS = 0.05; // 魔王只微微一晃，不位移
const HITSTOP_WEAK = 0.11; // 打中弱點時畫面停頓幾秒（原本 0.07，加重打擊感）
const HITSTOP_NORMAL = 0.035; // 一般命中也頓一下，才有打到東西的重量
const RESIST_SPARK_COLOR = 0xcfd6e4; // 被擋住時彈開的火花顏色
const FOCUS_RANGE = 7; // 最近的怪在這個距離內，名牌多顯示一行「為什麼怕」
const RESIST_STREAK_TIP = 2; // 連續被擋幾下就提示換武器
const LOSE_DELAY = 1.8;
const CLEAR_SLOW_SCALE = 0.25; // 清場慢動作：戰鬥這一塊的時間流速
const CLEAR_SLOW_TIME = 0.55; // 慢多久（真實秒數，只在遊戲沒暫停時倒數）
const CLEAR_SLOW_LIMIT = 4000; // 保險：從觸發起算超過這麼多毫秒（例如中途開了鍛造台），一律恢復

let game;
let root;
let monsterAttackFx;
let utilityVfx;
let outcome = ''; // '' | 'won' | 'lost'：勝負一決定就不再改
let endScreen = null;
let pendingWin = null;
const stats = { startAt: 0, broken: 0, killed: 0, weakHits: 0, resistStreak: 0 };
const spawnedZones = new Set();
let startTier = 1;
let slowLeft = 0; // 清場慢動作還剩幾秒
let slowDeadline = 0;
const tmp = new THREE.Vector3();

export async function init(g) {
  game = g;
  root = document.getElementById('hud-combat');
  initHud(root);
  initFx(game);
  monsterAttackFx = createMonsterAttackFx(game);
  utilityVfx = createUtilityVfx(game);
  initKillcam(game, root);
  initLaunch(game);
  initCombo(game, root);
  initProjectiles(game, hitMonster, landEffect);
  game.monsters = [];
  startTier = Number(game.player.zone.id.slice(4));
  // 模型可以預先下載，實際怪物必須等甲發出第一次進層事件才建立。
  await preloadModels([...new Set(MONSTER_DEFS.map((d) => d.type))]);
  game.events.on('zone:entered', ({ zone }) => {
    spawnZone(zone).catch((error) => {
      console.error(`[combat] ${zone.id} 生怪失敗：`, error);
      showTip('怪物載入失敗，請重新整理頁面。', 10);
    });
    // 順便把下一層的怪先放好，爬上去時怪已經在那裡，不會踏上平台才突然冒出來。
    // 不在同一層的怪只會待在出生點，不會攻擊。
    const next = game.world.zones[game.world.zones.indexOf(zone) + 1];
    if (next) spawnZone(next).catch((error) => console.error(`[combat] ${next.id} 提早生怪失敗：`, error));
  });
  initStatus({
    showText,
    damage: statusDamage,
    monsters: () => game.monsters,
    healPlayer: (amount) => { if (game.player.alive) game.player.hp = Math.min(game.player.maxHp, game.player.hp + amount); },
  });
  initEffects(game, {
    showText,
    damage: statusDamage,
    hit: (m, weapon, dir) => hitMonster(m, weapon, null, dir, true),
    monsters: () => game.monsters,
    keepInBounds,
  });
  game.events.on('player:attack', onPlayerAttack);
  game.events.on('player:died', () => decideOutcome('lost'));
  game.events.on('game:won', () => decideOutcome('won', false));
  game.events.on('game:lost', () => decideOutcome('lost', false));
  game.events.on('weapon:broken', () => {
    stats.broken += 1;
  });
  stats.startAt = game.time;
  game.combatTimeScale = 1;
  // 復活、開鍛造台：慢動作直接結束，不留到之後
  for (const event of ['player:revived', 'player:died', 'forge:open', 'altar:open']) game.events.on(event, () => { slowLeft = 0; game.combatTimeScale = 1; });
  showTip('看名牌<b>「怕什麼」</b>', 4);
}

export function update(dt) {
  updateCombo(dt);
  // 清場慢動作：只放慢乙這一塊（怪物、粒子、碎塊、飛行物），主角與鏡頭照常，所以不會卡住別的模組。
  // 每一格都重新算流速：倒數完、超過保險時間、主角死亡或勝負已定，都立刻回到 1。
  const realDt = dt;
  if (slowLeft > 0) {
    slowLeft -= realDt;
    if (slowLeft <= 0 || performance.now() > slowDeadline || !game.player.alive || outcome) slowLeft = 0;
  }
  game.combatTimeScale = slowLeft > 0 ? CLEAR_SLOW_SCALE : 1;
  dt = realDt * game.combatTimeScale;
  utilityVfx.update(dt);
  updateStatusClock(dt);
  for (const m of game.monsters) {
    if (m.gone) continue;
    // 屬性狀態：倒數用真實時間；麻痺、冰凍、減速則是把這隻怪自己的時間放慢或停住
    if (m.alive) updateStatus(m, dt);
    const own = m.alive ? dt * statusTimeScale(m) : dt;
    m.model.mixer.update(own);
    updateFlash(m, dt);
    updateKnockback(m, dt);
    if (m.alive) { updateLean(m, dt); updateMonster(m, own); }
    else updateCorpse(m, dt);
  }
  separateMonsters();
  monsterAttackFx.update(dt);
  updateProjectiles(dt);
  updateEffects(dt); // 火、黑洞、陷阱
  updateChunks(dt); // 小怪炸開的碎塊
  updateLabels();
  updateKillCamera(dt); // 擊殺特寫：在甲擺好鏡頭之後推近
  updateFx(dt, realDt); // 放最後：鏡頭震動要加在甲設定好的鏡頭位置上
  // 屍體與完整魔王分鏡都完成才結算；分鏡長度由 killcam 管理，這裡不另設秒數。
  if (pendingWin && !isFinalPresentationActive() && game.monsters.filter((m) => m.type === 'boss').every((m) => m.gone)) {
    const { seconds } = pendingWin;
    pendingWin = null;
    game.events.emit('game:won', {});
    finishOutcome('won', seconds);
  }
  // 結束畫面出現後，R 鍵重來（R 是保留給乙的按鍵）
  if (endScreen && game.input.pressed('KeyR')) restart();
}

// ---------- 怪物 ----------
async function spawnZone(zone) {
  if (outcome || spawnedZones.has(zone.id) || Number(zone.id.slice(4)) < startTier) return;
  const roster = ZONE_ROSTERS[zone.id];
  if (!roster) throw new Error(`沒有 ${zone.id} 的怪物配置`);
  spawnedZones.add(zone.id);
  // 魔王選最靠近平台中央的出生點，六公尺寬的身體才不會壓在崖邊。
  const spawns = zone.id === 'tier4'
    ? [...zone.spawns].sort((a, b) => Math.hypot(a.x - zone.center.x, a.z - zone.center.z)
      - Math.hypot(b.x - zone.center.x, b.z - zone.center.z))
    : zone.spawns;
  const monsters = await Promise.all(roster.map((type, i) => createMonster(
    type === 'boss' ? BOSS_DEF : easedDef(MONSTER_DEFS.find((def) => def.type === type), zone.id), zone, spawns[i], i,
  )));
  game.monsters.push(...monsters);
}

async function createMonster(def, zone, spawn, i) {
  const object3D = new THREE.Group();
  const model = def.type === 'boss' ? createBossModel() : await createMonsterModel(def.type);
  // 飛行怪的模型往上抬，object3D 本身留在地面（monster.position 是地面上的投影點）
  const body = new THREE.Group();
  body.position.y = def.hover;
  body.add(model.root);
  object3D.add(body);
  object3D.position.set(spawn.x, zone.center.y, spawn.z);
  object3D.rotation.y = def.type === 'boss'
    ? Math.atan2(game.player.position.x - spawn.x, game.player.position.z - spawn.z)
    : Math.random() * Math.PI * 2;
  game.scene.add(object3D);

  const size = def.targetHeight || MODEL_DEFS[def.type].targetHeight;
  const m = {
    // ----- 對外介面（docs/CONTRACT.md）-----
    id: `${zone.id}-${def.type}-${i}`,
    type: def.type,
    name: def.name,
    object3D,
    position: object3D.position, // 腳底的位置（飛行怪也是地面上的投影點）
    radius: def.radius || 0.8,
    height: size + def.hover, // 頭頂大約多高（名牌、鎖定鏡頭用）
    hp: def.hp,
    maxHp: def.hp,
    weak: def.weak,
    resist: def.resist,
    alive: true,
    zone,
    // ----- 乙內部使用 -----
    def,
    hint: def.hint,
    size,
    home: object3D.position.clone(), // 原本的位置，追丟了會走回來
    state: 'idle', // idle | chase | return | windup | recover | hurt；飛蟲還有 swoop | grounded
    timer: 0,
    cooldown: 0,
    flash: null, // { t, color }
    kill: null, // 擊殺特效的進度（killcam.js）
    gone: false, // 屍體已經消失
    label: null, // hud.js 的名牌
    model, // { root, mixer, play, materials }
    body, // 模型的外層，用來做飛行怪的上下浮動
    hover: def.hover,
    bobPhase: Math.random() * Math.PI * 2,
  };
  m.label = createLabel(m);
  return m;
}

function setState(m, state, timer = 0) {
  const previous = m.state;
  m.state = state;
  m.timer = timer;
  if (state === 'windup') monsterAttackFx.windup(m, timer);
  else if ((previous === 'windup' && state !== 'recover' && state !== 'swoop')
    || (previous === 'swoop' && state !== 'grounded')) monsterAttackFx.clear(m);
}

// 慢慢轉向某個方向
function turnToward(m, dx, dz, dt) {
  const want = Math.atan2(dx, dz);
  let diff = want - m.object3D.rotation.y;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  const step = TURN_SPEED * dt;
  m.object3D.rotation.y += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
}

// 怪物面向的方向和某個方向差幾度（弧度）
function angleTo(m, dx, dz) {
  const yaw = m.object3D.rotation.y;
  const d = Math.hypot(dx, dz) || 1;
  const dot = (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / d;
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

// 主角跳起或站在接往下一層的坡道時，不能只靠水平距離判定命中。
function playerInHeight(m) {
  const feet = game.player.position.y;
  return feet < m.position.y + m.height && feet + 1.7 > m.position.y + m.body.position.y;
}

function updateMonster(m, dt) {
  const p = game.player;
  m.position.y = m.zone.center.y;
  if (m.type === 'boss') {
    if (!outcome) updateBoss(m, dt, game);
    return;
  }
  // 離開這一層就取消前搖和俯衝，回出生點待機，不能隔層傷害主角。
  if (!p.alive || p.zone !== m.zone || outcome) {
    setState(m, 'return');
    m.swoop = null;
    if (m.type === 'flyer') updateAltitude(m, dt);
    const moved = moveToward(m, m.home.x, m.home.z, m.def.speed, dt, 0.3);
    m.model.play(moved ? 'move' : 'idle');
    if (!moved) setState(m, 'idle');
    return;
  }
  m.cooldown = Math.max(0, m.cooldown - dt);
  m.timer -= dt;

  const dx = p.position.x - m.position.x;
  const dz = p.position.z - m.position.z;
  const dist = Math.hypot(dx, dz);
  const homeDist = Math.hypot(m.home.x - m.position.x, m.home.z - m.position.z);

  if (m.type === 'flyer') updateAltitude(m, dt);
  else if (m.hover > 0) m.body.position.y = m.hover + Math.sin(game.time * 1.8 + m.bobPhase) * 0.12; // 幽靈飄浮

  // 恐懼：放下手邊的動作，背對主角逃開
  if (isFeared(m)) {
    m.swoop = null;
    setState(m, 'chase');
    const away = dist || 1;
    moveToward(m, m.position.x - (dx / away) * 4, m.position.z - (dz / away) * 4, m.def.speed * 1.3, dt, 0);
    m.model.play('move');
    return;
  }

  switch (m.state) {
    case 'hurt':
      if (m.timer <= 0) setState(m, 'chase');
      return;
    case 'windup':
      if (m.type === 'flyer') {
        // 飛蟲的前搖：在空中對準主角，時間到就俯衝
        turnToward(m, dx, dz, dt);
        if (m.timer <= 0) startSwoop(m);
        return;
      }
      // 前搖：動作已經在播，時間到才判定。主角這時已經走開就打不到。
      if (m.timer <= 0) {
        monsterAttackFx.swing(m);
        const reach = m.def.attackRange + p.radius;
        if (p.alive && playerInHeight(m) && dist <= reach && angleTo(m, dx, dz) <= MONSTER_HIT_HALF_ANGLE) {
          if (!takeBlind(m)) {
            const beforeHp = p.hp;
            p.takeDamage(guardDamage(m, m.def.damage));
            if (p.hp < beforeHp) monsterAttackFx.contact(m, p.position);
          }
        }
        setState(m, 'recover', m.recoverTime);
      }
      return;
    case 'swoop':
      updateSwoop(m, dt);
      return;
    case 'grounded':
      // 俯衝完停在低處喘氣，這段時間近戰打得到
      m.model.play('idle');
      if (m.timer <= 0) {
        m.cooldown = m.def.cooldown;
        setState(m, 'chase');
      }
      return;
    case 'recover':
      if (m.timer <= 0) {
        m.cooldown = m.def.cooldown;
        setState(m, 'chase');
      }
      return;
    default:
      break;
  }

  // 主角死了：怪物走回原位
  if (!p.alive && m.state === 'chase') setState(m, 'return');

  if (m.state === 'idle') {
    m.model.play('idle');
    if (p.alive && dist < AGGRO_RANGE) setState(m, 'chase');
    return;
  }

  if (m.state === 'return') {
    if (p.alive && dist < AGGRO_RANGE * 0.6 && homeDist < LEASH_RANGE * 0.5) {
      setState(m, 'chase');
      return;
    }
    const moved = moveToward(m, m.home.x, m.home.z, m.def.speed * 1.3, dt, 0.3);
    m.model.play(moved ? 'move' : 'idle');
    if (!moved) setState(m, 'idle');
    return;
  }

  // chase：追主角
  if (dist > DEAGGRO_RANGE || homeDist > LEASH_RANGE) {
    setState(m, 'return');
    return;
  }
  if (m.type === 'flyer') {
    chaseAsFlyer(m, dx, dz, dist, dt);
    return;
  }
  if (dist <= m.def.attackRange && m.cooldown === 0) {
    startAttack(m, dx, dz);
    return;
  }
  const moved = moveToward(m, p.position.x, p.position.z, m.def.speed, dt, m.def.attackRange * 0.8 + p.radius * 0.5);
  if (!moved) turnToward(m, dx, dz, dt);
  m.model.play(moved ? 'move' : 'idle');
}

// ---------- 移動 ----------
// 朝目標走一步，會繞開障礙物。走到 stopDist 以內就停，回傳這一格有沒有移動。
function moveToward(m, tx, tz, speed, dt, stopDist) {
  const dx = tx - m.position.x;
  const dz = tz - m.position.z;
  const d = Math.hypot(dx, dz);
  if (d <= stopDist) return false;
  if (isRooted(m)) return false; // 被纏住：走不動，但還能轉身和攻擊
  let dirX = dx / d;
  let dirZ = dz / d;
  // 避開障礙物：前方有樹或石頭時，往旁邊繞（幽靈沒有實體，直接穿過去）
  if (m.type !== 'ghost') {
    let ax = 0;
    let az = 0;
    for (const o of game.world.obstacles) {
      if (Math.abs(game.world.groundHeight(o.x, o.z) - m.zone.center.y) > 1) continue;
      const ox = m.position.x - o.x;
      const oz = m.position.z - o.z;
      const od = Math.hypot(ox, oz);
      const clear = o.r + m.radius + 1.0;
      if (od >= clear || od < 0.001) continue;
      const ahead = -(ox * dirX + oz * dirZ) / od; // > 0 表示障礙物在前面
      if (ahead < -0.2) continue;
      // 切線方向，選跟原本方向比較接近的那一邊
      let tX = -oz / od;
      let tZ = ox / od;
      if (tX * dirX + tZ * dirZ < 0) {
        tX = -tX;
        tZ = -tZ;
      }
      const w = ((clear - od) / clear) * 2.5;
      ax += (tX + (ox / od) * 0.5) * w;
      az += (tZ + (oz / od) * 0.5) * w;
    }
    dirX += ax;
    dirZ += az;
    const len = Math.hypot(dirX, dirZ) || 1;
    dirX /= len;
    dirZ /= len;
  }
  const step = Math.min(speed * dt, d - stopDist);
  m.position.x += dirX * step;
  m.position.z += dirZ * step;
  turnToward(m, dirX, dirZ, dt);
  keepInBounds(m);
  return true;
}

// 推出障礙物、限制在場地內
function keepInBounds(m) {
  if (m.type !== 'ghost') {
    for (const o of game.world.obstacles) {
      if (Math.abs(game.world.groundHeight(o.x, o.z) - m.zone.center.y) > 1) continue;
      const ox = m.position.x - o.x;
      const oz = m.position.z - o.z;
      const od = Math.hypot(ox, oz);
      const min = o.r + m.radius;
      if (od < min && od > 0.0001) {
        m.position.x = o.x + (ox / od) * min;
        m.position.z = o.z + (oz / od) * min;
      }
    }
  }
  const { center, radius: limit } = m.zone;
  const dx = m.position.x - center.x;
  const dz = m.position.z - center.z;
  const r = Math.hypot(dx, dz);
  if (r > limit) {
    m.position.x = center.x + dx * limit / r;
    m.position.z = center.z + dz * limit / r;
  }
  m.position.y = center.y;
}

// 怪物之間不要疊在一起，也不要擠進主角身體裡
function separateMonsters() {
  const list = game.monsters.filter((m) => m.alive);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      if (a.zone !== b.zone) continue;
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const d = Math.hypot(dx, dz);
      const min = a.radius + b.radius;
      if (d >= min) continue;
      const nx = d > 0.0001 ? dx / d : 1;
      const nz = d > 0.0001 ? dz / d : 0;
      const push = (min - d) / 2;
      a.position.x -= nx * push;
      a.position.z -= nz * push;
      b.position.x += nx * push;
      b.position.z += nz * push;
    }
  }
  const p = game.player;
  for (const m of list) {
    keepInBounds(m);
    if (m.zone !== p.zone) continue;
    if (m.type === 'boss') {
      // 魔王留在原地，把主角推出熔渣本體，避免躲在震波起點內不用跳。
      const dx = p.position.x - m.position.x;
      const dz = p.position.z - m.position.z;
      const distance = Math.hypot(dx, dz);
      const min = m.radius + p.radius;
      if (distance < min && p.position.y < m.position.y + m.height && p.position.y + 1.7 > m.position.y) {
        const nx = distance > 0.0001 ? dx / distance : -p.facing.x;
        const nz = distance > 0.0001 ? dz / distance : -p.facing.z;
        p.position.x = m.position.x + nx * min;
        p.position.z = m.position.z + nz * min;
      }
      continue;
    }
    // 飛在高處的飛蟲在主角頭上，不用推開
    if (m.type === 'flyer' && m.body.position.y > FLYER_MELEE_MAX_Y) continue;
    const dx = m.position.x - p.position.x;
    const dz = m.position.z - p.position.z;
    const d = Math.hypot(dx, dz);
    const min = m.radius + p.radius;
    if (d < min && d > 0.0001) {
      m.position.x = p.position.x + (dx / d) * min;
      m.position.z = p.position.z + (dz / d) * min;
    }
    keepInBounds(m);
  }
}

// ---------- 飛蟲 ----------
// 飛蟲的高度：俯衝以外的時候，慢慢飛向該有的高度，並且上下浮動
function updateAltitude(m, dt) {
  if (m.state === 'swoop') return;
  let target = m.hover + Math.sin(game.time * 2.2 + m.bobPhase) * 0.15;
  if (m.state === 'grounded') target = FLYER_LOW;
  else if (m.state === 'windup') target = m.hover + FLYER_HIGH_EXTRA;
  const y = m.body.position.y;
  const rate = m.state === 'grounded' ? 8 : 2.2;
  m.body.position.y = y + (target - y) * Math.min(1, rate * dt);
  m.height = m.body.position.y + m.size;
}

// 飛蟲平常在主角附近盤旋，冷卻好了就準備俯衝
function chaseAsFlyer(m, dx, dz, dist, dt) {
  const p = game.player;
  if (dist < FLYER_DIVE_RANGE && m.cooldown === 0) {
    // 前搖：先往上飛、播攻擊動作，再衝下來
    m.model.play('attack', { restart: true, timeScale: 0.6 });
    setState(m, 'windup', m.def.windup);
    return;
  }
  // 盤旋點：主角身邊 FLYER_ORBIT 公尺，隨時間慢慢繞圈
  const away = Math.atan2(-dx, -dz) + dt * 0.6;
  const tx = p.position.x + Math.sin(away) * FLYER_ORBIT;
  const tz = p.position.z + Math.cos(away) * FLYER_ORBIT;
  const moved = moveToward(m, tx, tz, m.def.speed, dt, 0.4);
  turnToward(m, dx, dz, dt); // 一直盯著主角
  m.model.play(moved ? 'move' : 'idle');
}

function startSwoop(m) {
  const p = game.player;
  const dx = p.position.x - m.position.x;
  const dz = p.position.z - m.position.z;
  const d = Math.hypot(dx, dz) || 1;
  // 衝向主角「現在」的位置，停在前面一點。主角之後走開就撲空。
  const stop = Math.max(0, d - 0.9);
  m.swoop = {
    fromX: m.position.x,
    fromZ: m.position.z,
    toX: m.position.x + (dx / d) * stop,
    toZ: m.position.z + (dz / d) * stop,
    fromY: m.body.position.y,
    t: 0,
  };
  m.object3D.rotation.y = Math.atan2(dx, dz);
  m.model.play('run');
  setState(m, 'swoop', SWOOP_TIME);
  monsterAttackFx.swoopStart(m);
}

function updateSwoop(m, dt) {
  const s = m.swoop;
  s.t = Math.min(1, s.t + dt / SWOOP_TIME);
  const e = s.t * s.t * (3 - 2 * s.t); // 頭尾慢、中間快
  m.position.x = s.fromX + (s.toX - s.fromX) * e;
  m.position.z = s.fromZ + (s.toZ - s.fromZ) * e;
  m.body.position.y = s.fromY + (FLYER_LOW - s.fromY) * e;
  m.height = m.body.position.y + m.size;
  keepInBounds(m);
  monsterAttackFx.swoopMove(m, dt);
  if (s.t < 1) return;
  // 衝到底才判定
  const p = game.player;
  const dist = Math.hypot(p.position.x - m.position.x, p.position.z - m.position.z);
  if (p.alive && p.zone === m.zone && playerInHeight(m) && dist <= m.def.attackRange + p.radius && !takeBlind(m)) {
    const beforeHp = p.hp;
    p.takeDamage(guardDamage(m, m.def.damage));
    if (p.hp < beforeHp) monsterAttackFx.contact(m, p.position);
  }
  m.model.play('attack', { restart: true });
  setState(m, 'grounded', GROUNDED_TIME);
  monsterAttackFx.swoopEnd(m);
}

// 開始攻擊：先播動作，前搖結束才判定
function startAttack(m, dx, dz) {
  m.object3D.rotation.y = Math.atan2(dx, dz);
  const full = m.model.duration('attack') || 1;
  // 讓動作「打下去」的那一格剛好落在前搖結束的時候
  const timeScale = (full * m.def.impactAt) / m.def.windup;
  const length = m.model.play('attack', { restart: true, timeScale });
  m.recoverTime = Math.max(0.25, length - m.def.windup);
  setState(m, 'windup', m.def.windup);
}

// 被打中的反應。multiplier < 1（被抵抗）時不會硬直，攻擊也不會被打斷。
function reactToHit(m, multiplier, weapon) {
  const tinted = weapon.id !== 'fist' && weapon.element && weapon.element !== '無';
  if (multiplier < 1) {
    m.flash = { t: FLASH_TIME, color: tinted ? elementColor(weapon.element) : new THREE.Color(m.type === 'boss' ? 0xffffff : 0x8892a6) };
    return;
  }
  m.flash = { t: FLASH_TIME, color: tinted ? elementColor(weapon.element) : new THREE.Color(m.type === 'boss' ? 0xffffff : multiplier > 1 ? 0xffd23f : 0xffffff) };
  // 魔王攻擊不被硬直中斷，預告出現後必須有一致、可預測的落招時間。
  if (m.type === 'boss') return;
  const attacking = ['windup', 'recover', 'swoop'].includes(m.state);
  // 攻擊中只有打中弱點才會被打斷，普通命中硬吃
  if (attacking && multiplier <= 1) return;
  if (attacking) m.cooldown = m.def.cooldown;
  m.model.play('hit', { restart: true });
  // 飛蟲停在低處時被打，只播動作，不會提早飛走
  if (m.state === 'grounded') return;
  // 原本沒在追的怪被打，也會開始追
  setState(m, 'hurt', HURT_TIME);
}

// 受擊後退加後仰：沿攻擊方向退 0.3～0.6 公尺（依傷害），身體往後倒一下再回正。
// 位移走 updateKnockback，裡面每格都 keepInBounds，不會被推出平台或推進障礙物。
function flinch(m, dir, damage, weak) {
  const boss = m.type === 'boss';
  if (!boss) {
    const k = Math.min(1, damage / 12);
    const dist = Math.max(weak ? 0.5 : 0, KNOCKBACK_MIN + (KNOCKBACK_MAX - KNOCKBACK_MIN) * k);
    m.knock = { x: dir.x * dist * KNOCKBACK_DECAY, z: dir.z * dist * KNOCKBACK_DECAY };
  }
  // 攻擊方向換算到怪物自己的座標（object3D 有 yaw），身體才會往「被打的反方向」倒
  const yaw = m.object3D.rotation.y;
  m.lean = {
    t: 0,
    x: dir.x * Math.sin(yaw) + dir.z * Math.cos(yaw),
    z: -(dir.x * Math.cos(yaw) - dir.z * Math.sin(yaw)),
    amp: boss ? LEAN_BOSS : weak ? LEAN_WEAK : LEAN_NORMAL,
  };
}

function updateLean(m, dt) {
  const l = m.lean;
  if (!l) return;
  l.t += dt;
  const k = Math.min(1, l.t / LEAN_TIME);
  // 很快倒過去（前三成），再慢慢回正
  const a = l.amp * (k < 0.3 ? k / 0.3 : 1 - (k - 0.3) / 0.7);
  m.body.rotation.x = l.x * a;
  m.body.rotation.z = l.z * a;
  if (k >= 1) {
    m.body.rotation.x = 0;
    m.body.rotation.z = 0;
    m.lean = null;
  }
}

// 被打退：有初速，慢慢減速停下來
function updateKnockback(m, dt) {
  if (!m.knock) return;
  m.position.x += m.knock.x * dt;
  m.position.z += m.knock.z * dt;
  const decay = Math.max(0, 1 - KNOCKBACK_DECAY * dt);
  m.knock.x *= decay;
  m.knock.z *= decay;
  keepInBounds(m);
  if (Math.hypot(m.knock.x, m.knock.z) < 0.1) m.knock = null;
}

// 閃色：把每個材質的自發光暫時換成指定顏色，時間到就還原
function updateFlash(m, dt) {
  if (!m.flash) return;
  m.flash.t -= dt;
  const on = m.flash.t > 0;
  const k = on ? m.flash.t / FLASH_TIME : 0;
  for (const mat of m.model.materials) {
    if (!mat.emissive) continue;
    const base = mat.userData.baseEmissive;
    if (on) {
      mat.emissive.copy(m.flash.color);
      mat.emissiveIntensity = 0.4 + 1.2 * k;
    } else if (base) {
      mat.emissive.copy(base.color);
      mat.emissiveIntensity = base.intensity;
    }
  }
  if (!on) m.flash = null;
}

function killMonster(m, weapon, dir, multiplier = 1) {
  m.alive = false; // 血量歸零立刻設成 false
  monsterAttackFx.clear(m);
  m.state = 'dead';
  m.model.play('die', { restart: true });
  m.label.el.remove();
  const isLast = m.type === 'boss';
  if (isLast) clearBossAttack(m);
  stats.killed += 1;
  playKill(m, weapon, isLast); // 定格、慢動作特寫、倒地、化成光點（killcam.js）
  shake(0.9, dir); // 擊殺震最大
  if (m.type !== 'boss') {
    // 小怪不走「倒地、化成光點」，改成被轟飛再炸開（launch.js）。定格與「擊破！」大字照舊。
    m.kill = null;
    m.knock = null;
    m.lean = null;
    // 「擊破！」大字移到畫面上方、縮小，中央留給飛出去與炸開的怪
    const texts = root.querySelectorAll('.c-kill-text');
    if (texts.length) texts[texts.length - 1].classList.add('c-kill-fly');
    m.model.setSpeed(1);
    const p = game.player.position;
    const away = dir ? tmp.set(dir.x, 0, dir.z) : tmp.set(m.position.x - p.x, 0, m.position.z - p.z);
    if (away.lengthSq() < 0.0001) away.set(game.player.facing?.x || 0, 0, game.player.facing?.z || 1);
    away.normalize();
    // 這一層最後一隻小怪：轟得更遠、炸得更大，戰鬥放慢一下
    const cleared = !game.monsters.some((x) => x.alive && x.type !== 'boss' && x.zone === m.zone);
    startLaunch(m, away, cleared ? 1.5 : multiplier > 1 ? 1.25 : 1);
    if (cleared) {
      slowLeft = CLEAR_SLOW_TIME;
      slowDeadline = performance.now() + CLEAR_SLOW_LIMIT;
      const c = new THREE.Vector3(m.position.x, m.position.y + m.height - m.size * 0.5, m.position.z);
      burst(c, 0xffe27a, { count: 90, speed: 13, up: 2.5, grav: 6, lifeTime: 0.9 });
      burst(c, 0xffffff, { count: 50, speed: 16, up: 1, dir: away, spread: 0.7, grav: 3, lifeTime: 0.5 });
      ring(c, 0xffe27a, { from: 0.4, to: 6.5, lifeTime: 0.55, flat: false });
      ring(new THREE.Vector3(m.position.x, m.position.y + 0.06, m.position.z), 0xffffff, { from: 0.6, to: 7, lifeTime: 0.6 });
      game.events.emit('combat:cleared', { zone: m.zone });
    }
  }
  game.events.emit('monster:died', { monster: m });
  if (isLast) decideOutcome('won');
}

// 屍體：擊殺特效播完就消失
function updateCorpse(m, dt) {
  if (m.launch) {
    if (!updateLaunch(m, dt)) return;
    // 炸開了：本體連同掛在骨頭上的配件一起從場景拿掉
    m.object3D.visible = false;
    m.object3D.removeFromParent();
    m.gone = true;
    return;
  }
  if (updateKill(m, dt)) {
    m.object3D.visible = false;
    if (m.type === 'boss') {
      clearBossAttack(m);
      m.model.dispose();
      m.object3D.removeFromParent();
    }
    m.gone = true;
  }
}

// ---------- 主角攻擊 ----------
// 近戰：揮到的那一刻判定範圍內的怪。遠程：發射飛行物，碰到才算（projectiles.js）。
function onPlayerAttack({ weapon, origin, facing }) {
  if (outcome || !game.player.alive) return;
  // 補給品：吃掉補血，不算攻擊
  if (weapon.effect && useEffect({ weapon, origin, facing })) return;
  if (!MELEE_STYLES.includes(weapon.attackStyle)) {
    fire(weapon, origin, facing);
    return;
  }
  const inReach = [];
  for (const m of game.monsters) {
    if (!m.alive || m.zone !== game.player.zone) continue;
    const dx = m.position.x - origin.x;
    const dz = m.position.z - origin.z;
    const dist = Math.hypot(dx, dz);
    if (dist > MELEE_RANGE + (weapon.reach || 0) + m.radius) continue; // 鞭子、鎖鏈這類比較長的武器打得比較遠
    // 夾角：怪物的方向和主角面向的方向差多少
    const angle = dist < 0.001 ? 0 : Math.acos(Math.min(1, Math.max(-1, (dx * facing.x + dz * facing.z) / dist)));
    if (angle > MELEE_HALF_ANGLE) continue;
    if (m.type === 'flyer' && m.position.y + m.body.position.y - origin.y > FLYER_MELEE_MAX_Y) {
      showText(m, '太高了！打不到', 'c-miss');
      continue;
    }
    if (origin.y > m.position.y + m.height || origin.y + 2 < m.position.y + m.body.position.y) continue;
    inReach.push({ m, dist });
  }
  // 近戰打到怪之前要先打一題：答對這一下照常命中，答錯（或沒答）這一下落空，而且吃一點傷害。
  // 冷卻時間內不再跳題，連續揮擊不會被題目卡住。
  if (quizBlocking()) return;
  const dirOf = (m) => new THREE.Vector3(m.position.x - origin.x, 0, m.position.z - origin.z).normalize();
  if (inReach.length && attackQuizReady() && game.quiz?.askAttack) {
    const first = inReach[0].m;
    const handled = game.quiz.askAttack(first, (right) => {
      attackQuiz = { right, at: performance.now() };
      if (!right) {
        showText(first, '打題沒過，這一下落空', 'c-miss');
        return;
      }
      for (const { m } of inReach) {
        if (m.alive && m.zone === game.player.zone) hitMonster(m, weapon, null, dirOf(m));
      }
    });
    if (handled) return;
  }
  for (const { m } of inReach) hitMonster(m, weapon, null, dirOf(m));
}

// 打題的節奏：剛答完的 1.2 秒內不再跳題（免得連按兩下又彈一題）；沒過的 0.5 秒內不再多扣血。
const ATTACK_QUIZ_GRACE = 1200;
const ATTACK_QUIZ_COOLDOWN = 500;
let attackQuiz = { at: -Infinity, right: true };
function attackQuizReady() {
  return performance.now() - attackQuiz.at > ATTACK_QUIZ_GRACE;
}
function quizBlocking() {
  return !attackQuiz.right && performance.now() - attackQuiz.at < ATTACK_QUIZ_COOLDOWN;
}


// 打中一隻怪。point：打到的位置（沒有就用怪物身體中間），dir：攻擊的方向（水平）
// fromEffect：這一下是特殊效果自己算出來的傷害（爆炸的範圍、火焰瓶砸中），不要再轉回去觸發效果
function hitMonster(m, weapon, point, dir, fromEffect = false) {
  if (!m.alive || outcome || m.zone !== game.player.zone) return;
  // 丟出去的特殊道具直接打到怪：交給 effects.js（爆炸、起火、吸過去、滑倒、或什麼都沒發生）
  if (!fromEffect && THROWN_EFFECTS.includes(weapon.effect)) {
    impactEffect(m, weapon, point, dir);
    return;
  }
  const at = point || new THREE.Vector3(m.position.x, m.position.y + m.height - m.size * 0.5, m.position.z);
  const flat = new THREE.Vector3(dir ? dir.x : 0, 0, dir ? dir.z : 1);
  if (flat.lengthSq() < 0.0001) flat.set(0, 0, 1);
  flat.normalize();
  // 一般怪物照共用規則；魔王把所有非弱點方式都視為抵抗，仍沿用相同取整規則。
  const target = m.type === 'boss' ? { weak: m.weak, resist: weapon.attackStyle } : m;
  // 屬性效果會改這一下的傷害（破甲、暴擊、碎冰、標記引爆、腐蝕）
  const { damage, multiplier, notes } = beforeHit(m, weapon, calcDamage(weapon, target));
  m.hp = Math.max(0, m.hp - damage);
  if (m.type === 'boss' && m.hp > 0 && syncBossWeakness(m)) {
    // 換殼會吼叫、取消還沒落下的攻擊；這個空檔順便打一題，答對取得幾秒「看破」
    game.events.emit('boss:quiz', { monster: m });
  }
  playHitFx(m, weapon, multiplier, at, flat, damage);
  showDamage(m, damage, multiplier);
  trackStreak(m, multiplier);
  comboHit();
  game.events.emit('monster:hit', { monster: m, damage, multiplier, weapon });
  for (const note of notes) showText(m, note, 'c-status');
  if (m.hp <= 0) {
    killMonster(m, weapon, flat, multiplier);
    return;
  }
  reactToHit(m, multiplier, weapon);
  afterHit(m, weapon, damage, flat); // 放在擊退之後：風的吹飛要蓋過一般的擊退
}

// 屬性狀態造成的傷害（燃燒、中毒、流星、連擊的第二下）：不算一次命中，不觸發弱點和硬直
function statusDamage(m, amount, weapon, text) {
  if (!m.alive || outcome) return;
  m.hp = Math.max(0, m.hp - amount);
  if (m.type === 'boss' && m.hp > 0) syncBossWeakness(m);
  showText(m, `${text} -${amount}`, 'c-status');
  if (m.hp <= 0) killMonster(m, weapon);
}

// 連續被擋住兩下：提示玩家換武器，並告訴他這隻怕什麼
function trackStreak(m, multiplier) {
  if (multiplier > 1) stats.weakHits += 1;
  if (multiplier >= 1) {
    stats.resistStreak = 0;
    return;
  }
  stats.resistStreak += 1;
  if (stats.resistStreak >= RESIST_STREAK_TIP) {
    stats.resistStreak = 0;
    showTip(`換武器，或 <b>F</b> 鍛造<br><small>${escapeHtml(m.name)} 怕 ${styleText(m.weak)}</small>`, 3);
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// 三種命中要一眼分得出來：弱點（大、亮、停頓、打退）、普通、被擋住（灰、彈開、怪物不痛不癢）
function playHitFx(m, weapon, multiplier, at, dir, damage = 0) {
  const element = weapon.id === 'fist' ? '' : weapon.element;
  const color = elementColor(element);
  if (multiplier > 1) {
    skillFx(at, element, { kind: 'weak', direction: dir });
    elementBurst(at, element, { count: 70, speed: 10, up: 2.4 });
    burst(at, 0xffe27a, { count: 34, speed: 7, up: 1.4 });
    burst(at, 0xffffff, { count: 14, speed: 13, up: 0.6, dir, spread: 0.45, grav: 4, lifeTime: 0.28 }); // 順著揮擊方向噴出去的白色火花
    ring(at, 0xffffff, { from: 0.15, to: 1.6, lifeTime: 0.16, flat: false });
    ring(at, 0xffd23f, { from: 0.3, to: 3.4, lifeTime: 0.4, flat: false });
    ring(new THREE.Vector3(m.position.x, m.position.y + 0.06, m.position.z), color, { from: 0.5, to: 4.2, lifeTime: 0.5 });
    screenFlash(at, 0xffd23f, true);
    flinch(m, dir, damage, true);
    shake(Math.min(0.9, 0.78 + damage * 0.01), dir); // 震動跟傷害成比例
    hitstop(HITSTOP_WEAK);
  } else if (multiplier < 1) {
    // 彈開：灰色火花往攻擊的反方向、往上噴
    const back = new THREE.Vector3(-dir.x, 0.9, -dir.z).normalize();
    burst(at, RESIST_SPARK_COLOR, { count: 16, speed: 6, up: 1, dir: back, spread: 0.6, grav: 14, lifeTime: 0.45 });
    if (element && element !== '無') elementBurst(at, element, { count: 8, speed: 3, dir: back, lifeTime: 0.3 });
    ring(at, 0x9aa4b8, { from: 0.2, to: 1.0, lifeTime: 0.2, flat: false, opacity: 0.6 });
    shake(0.2, back);
  } else {
    elementBurst(at, element, { count: 36, speed: 6.5, up: 1.6 });
    burst(at, 0xffffff, { count: 10, speed: 9, up: 0.5, dir, spread: 0.5, grav: 6, lifeTime: 0.22 });
    ring(at, color, { from: 0.2, to: 1.7, lifeTime: 0.22, flat: false, opacity: 0.8 });
    flinch(m, dir, damage, false);
    if (weapon.attackStyle === 'magic') skillFx(at, element || '魔法', { kind: 'cast', scale: 0.9 });
    screenFlash(at, color, false);
    shake(Math.min(0.7, 0.45 + damage * 0.025), dir); // 一般命中也要明顯感覺得到，傷害越高越大
    hitstop(HITSTOP_NORMAL);
  }
}

// 命中的那一格，以打中的位置為中心在畫面上閃一下光（弱點比較大、比較亮）
function screenFlash(at, color, strong) {
  const hud = document.getElementById('hud-combat');
  if (!hud) return;
  tmp.copy(at).project(game.camera);
  if (tmp.z >= 1) return;
  const el = document.createElement('div');
  el.className = strong ? 'c-hit-flash c-hit-flash-strong' : 'c-hit-flash';
  el.style.setProperty('--x', `${(tmp.x * 0.5 + 0.5) * 100}%`);
  el.style.setProperty('--y', `${(-tmp.y * 0.5 + 0.5) * 100}%`);
  el.style.setProperty('--c', `#${new THREE.Color(color).getHexString()}`);
  hud.appendChild(el);
  setTimeout(() => el.remove(), 320);
}

// ---------- 畫面上的資訊 ----------
// 怪物頭上（名牌）或身上某個高度在螢幕上的位置。y 沒給就是頭頂上方。
function toScreen(m, y = m.height + 0.6) {
  tmp.set(m.position.x, m.position.y + y, m.position.z).project(game.camera);
  return { x: (tmp.x * 0.5 + 0.5) * innerWidth, y: (-tmp.y * 0.5 + 0.5) * innerHeight, visible: tmp.z < 1 };
}

// 名牌：玩家正在看的那隻（鎖定的，或最近的）多顯示一行「為什麼」
function updateLabels() {
  const p = game.player;
  let focus = p.lockTarget?.alive && p.lockTarget.zone === p.zone ? p.lockTarget : null;
  if (!focus) {
    let best = FOCUS_RANGE;
    for (const m of game.monsters) {
      if (!m.alive || m.zone !== p.zone) continue;
      const d = Math.hypot(m.position.x - p.position.x, m.position.z - p.position.z);
      if (d < best) {
        best = d;
        focus = m;
      }
    }
  }
  const style = game.inventory?.current?.attackStyle;
  for (const m of game.monsters) {
    if (!m.alive) continue;
    const screen = toScreen(m);
    if (m.type === 'boss') screen.visible = m.zone === p.zone;
    else screen.visible = screen.visible && m.zone === p.zone && screen.x > -30 && screen.x < innerWidth + 30;
    drawLabel(m, m.label, screen, m === focus, style);
  }
}

// 傷害數字出現在怪物胸口，不要蓋住頭上的名牌
const chestY = (m) => m.height - m.size * 0.35;

function showText(m, text, cls) {
  const s = toScreen(m, chestY(m));
  const el = document.createElement('div');
  el.className = `c-dmg ${cls}`;
  el.textContent = text;
  // 狀態的字往上、左右錯開，才不會和傷害數字疊在一起
  const status = cls === 'c-status';
  el.style.left = `${s.x + (status ? (Math.random() * 2 - 1) * 46 : 0)}px`;
  el.style.top = `${s.y - (status ? 34 + Math.random() * 22 : 0)}px`;
  root.appendChild(el);
  setTimeout(() => el.remove(), 900);
}

function showDamage(m, damage, multiplier) {
  const s = toScreen(m, chestY(m));
  const el = document.createElement('div');
  // 左右錯開一點，連續打的時候數字才不會疊在一起
  el.style.left = `${s.x + (Math.random() * 2 - 1) * 24}px`;
  el.style.top = `${s.y}px`;
  if (multiplier > 1) {
    el.className = 'c-dmg c-weak';
    el.innerHTML = '<b>弱點！</b><span></span>';
  } else if (multiplier < 1) {
    el.className = 'c-dmg c-resist';
    el.innerHTML = '<b>被擋住</b><span></span>';
  } else {
    el.className = 'c-dmg';
    el.innerHTML = '<span></span>';
  }
  el.querySelector('span').textContent = `-${damage}`;
  root.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}

// 先固定勝負防止重複結算；魔王的勝利事件等擊殺特效真正播完。
function decideOutcome(result, announce = true) {
  if (outcome) return;
  outcome = result;
  monsterAttackFx.end();
  const seconds = game.time - stats.startAt;
  for (const m of game.monsters) if (m.type === 'boss') clearBossAttack(m);
  if (result === 'won') {
    if (announce) pendingWin = { seconds };
    else finishOutcome(result, seconds);
    return;
  }
  setTimeout(() => {
    if (announce) game.events.emit('game:lost', {});
    finishOutcome(result, seconds);
  }, LOSE_DELAY * 1000);
}

function finishOutcome(result, seconds) {
  endScreen = showEndScreen({
    won: result === 'won',
    seconds,
    forged: game.inventory?.forged || [],
    killed: stats.killed,
    remaining: game.monsters.filter((m) => m.alive),
  }, restart);
}

// 重來：主角的復活由甲負責、武器欄由丙負責，目前最穩的做法是重新載入頁面
let restartPending = false;
function restart() {
  if (restartPending) return;
  restartPending = true;
  if (game.audio?.playInteraction?.('restart')) setTimeout(() => location.reload(), 80);
  else location.reload();
}
