// 甲：場景、主角、鏡頭。與其他模組只透過 game 和事件溝通。
import * as THREE from 'three';
import { MELEE_STYLES } from '../core/rules.js';
import { buildMountain } from './mountain.js';
import { createCameraRig } from './camera.js';
import { JUMP_START_TIME, loadHero, RUN_REFERENCE_SPEED } from './hero.js';
import { canPlace, createProps } from './props.js';
import { initTouchControls } from './touch.js';
import { createHudTips } from './hud-tips.js';
import { findBlocking, slideAlong } from './slide.js';
import { createAutoLock } from './auto-lock.js';
import { initWheelSelect } from './wheel-select.js';
import { createGuideBeacon } from './guide-beacon.js';
import { createGuideIcons } from './guide-icons.js';
import { createRollLesson } from './roll-lesson.js';

const MOVE_SPEED = 5;
const MOVE_ACCELERATION = MOVE_SPEED / 0.1;
// 空中只能小幅修正方向，不能急轉彎。
const AIR_CONTROL = 0.3;
const TURN_SPEED = Math.PI / 0.1;
const PLAYER_RADIUS = 0.5;
const GRAVITY = 24;
const JUMP_HEIGHT = 1.3;
const BOUNCE_HEIGHT = 5;
const PAD_BOUNCE_HEIGHT = 6;
const CLIMB_SPEED = 2.5;
const FLIGHT_SPEED = 4; // 噴射時往上的速度
const FLIGHT_FORWARD_SPEED = 8; // 噴射時水平移動的速度（比走路快，才飛得過去）
const FLIGHT_DURATION = 2.2;
const GLIDE_SPEED = 7;
const GLIDE_SINK = 1.6;
const STEP_HEIGHT = 0.46;
const ROLL_TIME = 0.55;
const ROLL_DISTANCE = 4;
const ROLL_INVULNERABLE = 0.4;
const ROLL_COOLDOWN = 0.8;
const MELEE_STEP_DISTANCE = 0.5;
const ACTION_FADE = 0.12;
const HIT_COLOR = new THREE.Color(0xff2929);
// 掉落重生：安全落腳點四周這麼遠都要有地面，重生後這段時間再掉不扣血、這段時間不吃移動輸入。
const SAFE_MARGIN = 1.8;
const SAFE_DROP = 1.5;
const FALL_GRACE = 1.5;
const RESPAWN_LOCK = 0.5;
// 紀錄點：離鍛造爐這麼近就記錄；第一次踏上新的一層補一次「致命傷改成回紀錄點」的機會。
const CHECKPOINT_RANGE = 3.5;
const REVIVE_HP_RATIO = 0.5;
const REVIVE_INVULNERABLE = 2;
const SAFE_RING = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]);
// 道具用法：鍵帽＋一兩個字，不寫句子。[攻]、[跳]、[前] 會換成鍵帽（鍵盤是 J／Space／W，觸控是按鈕上的字）。
const ITEM_HINTS = {
  place: '[攻] 放　→ 踩上去',
  climb: '[攻] 架梯　[前] 爬',
  back: '按住 [跳] 飛',
};
const HINT_KEYS = { keyboard: { 攻: 'J', 跳: 'Space', 前: 'W' }, touch: { 攻: '攻擊', 跳: '跳', 前: '↑' } };

let game;
let player;
let mountain;
let props;
let cameraRig;
let hpFill;
let fuel;
let fuelBar;
let zoneLabel;
let hint;
let tips;
let autoLock;
let guide;
let needIcons;
let rollLesson;
let hintTime = 0;
let toast;
let toastTime = 0;

export async function init(g) {
  game = g;
  const tier = new URLSearchParams(location.search).get('tier');
  const startIndex = /^[1-4]$/.test(tier) ? Number(tier) - 1 : 0;
  const hero = await loadHero();
  mountain = buildMountain(game, startIndex, showHint);
  game.world = mountain.world;
  props = createProps(game, mountain.rockMass, showItemHint);
  player = createPlayer(hero, startIndex);
  game.player = player;
  game.scene.add(player.object3D);
  cameraRig = createCameraRig(game, player, mountain);
  autoLock = createAutoLock(game, player, cameraRig);
  initWheelSelect(game);
  buildHud();
  // 要在 buildHud 之後：它會把箭頭放進 #hud-world（buildHud 會整個重寫容器）。
  guide = createGuideBeacon(game, player, mountain.entries, document.getElementById('hud-world'));
  // 對外只多一個唯讀欄位：目前的引導目標（CONTRACT 有寫）。
  Object.defineProperty(game.world, 'guideTarget', { get: () => guide.target, configurable: true });
  needIcons = createGuideIcons(game, player, document.getElementById('hud-world'));
  rollLesson = createRollLesson(game, player, cameraRig, document.getElementById('hud-world'));
  // 測試用：game.world.rollLesson.reset() 可以再教一次；.active 是現在是不是停在教學。
  game.world.rollLesson = rollLesson;
  game.events.on('weapon:changed', ({ weapon }) => {
    const message = weapon.use === 'bounce' && ITEM_HINTS[weapon.mode];
    if (message) showItemHint(message);
    else if (hint.classList.contains('w-hint-item')) {
      hintTime = 0;
      hint.hidden = true;
    }
  });
  mountain.update(0, player);
}

export function update(dt) {
  cameraRig.updateControls(dt);
  autoLock.update();
  props.update(dt);
  const move = player.update(dt);
  mountain.update(dt, player);
  cameraRig.update(dt, move);
  tips.update(dt);
  guide.update(dt);
  needIcons.update();
  rollLesson.update();
  hpFill.style.width = `${100 * player.hp / player.maxHp}%`;
  zoneLabel.textContent = player.zone.name;
  if (hintTime > 0) {
    hintTime = Math.max(0, hintTime - dt);
    hint.hidden = hintTime === 0;
  }
  if (toastTime > 0) {
    toastTime = Math.max(0, toastTime - dt);
    toast.hidden = toastTime === 0;
  }
}

function createPlayer({ model, handSlot, backSlot, poseEquipment, mixer, actions, bodyMaterials }, startIndex) {
  const object3D = new THREE.Group();
  object3D.add(model);
  object3D.rotation.y = Math.PI;
  object3D.position.copy(mountain.entries[startIndex]);
  const facing = new THREE.Vector3(0, 0, -1);
  const desiredFacing = facing.clone();
  const direction = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const velocityChange = new THREE.Vector3();
  const previousPosition = new THREE.Vector3();
  const wallRay = new THREE.Raycaster();
  const slideNormal = { x: 0, z: 0 };
  const glideDirection = new THREE.Vector3();
  const exhaust = new THREE.Vector3();
  const cameraMove = { forward: 0, side: 0 };
  const lastGrounded = object3D.position.clone();
  // 最後一個「離邊緣夠遠」的落腳點，以及當時所在的層；掉落重生優先回這裡。
  const lastSafe = { position: object3D.position.clone(), zone: game.world.zones[startIndex] };
  // 紀錄點：每一層的入口（就在鍛造爐旁）。踏上新的一層或走近鍛造爐時更新。
  const checkpoint = { position: mountain.entries[startIndex].clone(), zone: game.world.zones[startIndex] };
  let reviveReady = true;
  let fallGrace = 0;
  let fallingAnnounced = false; // 這次墜落已經叫過了
  let respawnLock = 0;
  let invulnerable = 0;
  const entered = new Set();
  const originalColors = new Map([...bodyMaterials].map((mat) => [mat, [mat.color.clone(), mat.emissive.clone()]]));
  let verticalSpeed = 0;
  let glide = false;
  let glideOnBack = false;
  let climb = null;
  let climbDistance = 0;
  let flying = false;
  let flightFuel = FLIGHT_DURATION;
  let exhaustCooldown = 0;
  let attack = null;
  let roll = null;
  let rollCooldown = 0;
  let flashTime = 0;
  let currentAction = null;
  let transition = null;

  function flash(on) {
    for (const [mat, [color, emissive]] of originalColors) {
      mat.color.copy(color);
      mat.emissive.copy(emissive);
      if (on) {
        mat.color.lerp(HIT_COLOR, 0.75);
        mat.emissive.lerp(HIT_COLOR, 0.4);
      }
    }
  }

  function announceZone(zone) {
    if (entered.has(zone)) return;
    entered.add(zone);
    game.events.emit('zone:entered', { zone });
  }

  // 四周一圈都有地面、而且沒有往下的落差，才算離邊緣夠遠。
  function isSafeSpot(x, y, z) {
    for (const [cx, cz] of SAFE_RING) {
      const floor = game.world.groundHeight(x + cx * SAFE_MARGIN, z + cz * SAFE_MARGIN);
      if (!(floor >= y - SAFE_DROP)) return false;
    }
    return true;
  }

  function setCheckpoint(zone, refill = false) {
    // 只有第一次踏上某一層才補復活機會，來回走不能一直補。
    if (refill) reviveReady = true;
    if (checkpoint.zone === zone) return;
    checkpoint.zone = zone;
    checkpoint.position.copy(mountain.entries[game.world.zones.indexOf(zone)]);
    showToast('紀錄點 ✓');
  }

  function updateCheckpoint() {
    if (!p.grounded) return;
    const { x, y, z } = p.position;
    if (isSafeSpot(x, y, z)) {
      lastSafe.position.copy(p.position);
      lastSafe.zone = p.zone;
    }
    for (const forge of game.world.forges) {
      if (Math.hypot(x - forge.x, y - forge.y, z - forge.z) <= CHECKPOINT_RANGE) setCheckpoint(forge.zone);
    }
  }

  // 把主角放到指定位置並清掉所有移動狀態，不會帶著原本的速度衝出去。
  function placeAt(position, zone) {
    p.position.copy(position);
    lastGrounded.copy(position);
    p.zone = zone;
    verticalSpeed = 0;
    velocity.set(0, 0, 0);
    p.grounded = true;
    glide = false;
    flying = false;
    climb = null;
    flightFuel = FLIGHT_DURATION;
    poseEquipment(0, 0);
    attack = null;
    roll = null;
    respawnLock = RESPAWN_LOCK;
  }

  function faceToward(position) {
    aim.subVectors(position, p.position).setY(0);
    if (aim.lengthSq() > 0) desiredFacing.copy(aim).normalize();
  }

  function turnTowardDesired(dt) {
    const yawDelta = Math.atan2(desiredFacing.x, desiredFacing.z) - object3D.rotation.y;
    const turn = Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta));
    object3D.rotation.y += THREE.MathUtils.clamp(turn, -TURN_SPEED * dt, TURN_SPEED * dt);
    facing.set(Math.sin(object3D.rotation.y), 0, Math.cos(object3D.rotation.y));
  }

  function advanceAnimation(dt) {
    if (transition) {
      const { from, next } = transition;
      transition.elapsed += dt;
      const mix = Math.min(1, transition.elapsed / ACTION_FADE);
      for (const [action, weight] of from) {
        action.setEffectiveWeight(THREE.MathUtils.lerp(weight, Number(action === next), mix));
        if (mix === 1 && action !== next) action.stop();
      }
      if (mix === 1) transition = null;
    }
    mixer.update(dt);
  }

  function canMoveTo(x, z) {
    const { position } = p;
    const feet = position.y;
    const floor = game.world.groundHeight(x, z);
    const maxY = feet + (p.grounded ? STEP_HEIGHT : 0.035);
    if (floor > maxY) return false;
    const dx = x - position.x;
    const dz = z - position.z;
    const length = Math.hypot(dx, dz);
    const lead = PLAYER_RADIUS / length;
    const ahead = game.world.groundHeight(x + dx * lead, z + dz * lead);
    // 斜坡能貼地通過，高低差突變的岩壁則用角色半徑提早擋住。
    if (ahead > maxY && ahead - Math.max(floor, feet) > STEP_HEIGHT) return false;
    if (!Number.isFinite(floor) && !p.grounded) {
      wallRay.ray.direction.set(dx / length, 0, dz / length);
      wallRay.far = length + PLAYER_RADIUS;
      for (const height of [0.08, 0.85, 1.6]) {
        wallRay.ray.origin.copy(position);
        wallRay.ray.origin.y += height;
        if (wallRay.intersectObject(mountain.rockMass, false).length) return false;
      }
    }
    return !findBlocking(mountain.colliders, x, z, position.x, position.z, feet, PLAYER_RADIUS);
  }

  // 整步被方形障礙擋住時，沿著障礙滑過去（細節和不穿牆的保證見 slide.js）；沒滑動回傳 false。
  function slideAlongObstacles(dx, dz) {
    const { position } = p;
    const slide = slideAlong(mountain.colliders, position.x, position.z, dx, dz, position.y, PLAYER_RADIUS,
      canMoveTo, slideNormal);
    if (!slide) return false;
    position.x += slide.x;
    position.z += slide.z;
    return true;
  }

  function bounceFromPad(prop) {
    const height = prop.object.position.y + PAD_BOUNCE_HEIGHT - p.position.y;
    verticalSpeed = Math.sqrt(2 * GRAVITY * height);
    p.grounded = false;
    glide = false;
    mountain.bounce(prop.object.position);
    props.rebound(prop);
  }

  function stepPhysics(dx, dz, dt) {
    const { position } = p;
    const steps = Math.max(1, Math.ceil(dt * 120), Math.ceil(Math.hypot(dx, dz) / 0.13));
    const tick = dt / steps;
    dx /= steps;
    dz /= steps;
    for (let i = 0; i < steps; i += 1) {
      if (dx || dz) {
        if (canMoveTo(position.x + dx, position.z + dz)) {
          position.x += dx;
          position.z += dz;
        } else if (!slideAlongObstacles(dx, dz)) {
          // 不是被方形障礙擋住（例如岩壁、斷崖）：照舊試著只走單一軸。
          if (dx && canMoveTo(position.x + dx, position.z)) position.x += dx;
          if (dz && canMoveTo(position.x, position.z + dz)) position.z += dz;
        }
      }

      const floor = game.world.groundHeight(position.x, position.z);
      if (p.grounded && Math.abs(position.y - floor) <= STEP_HEIGHT) {
        position.y = floor;
        lastGrounded.copy(position);
        const pad = props.findPad(position, floor, true);
        if (pad) bounceFromPad(pad);
        continue;
      }
      p.grounded = false;
      let fallTime = tick;
      if (flying) {
        const thrustTime = Math.min(tick, flightFuel);
        position.y += FLIGHT_SPEED * thrustTime;
        flightFuel = Math.max(0, flightFuel - thrustTime);
        fallTime -= thrustTime;
        if (flightFuel < 1e-8) {
          flightFuel = 0;
          flying = false;
        }
        if (fallTime <= 0) continue;
      }
      const y = glide
        ? position.y - GLIDE_SINK * fallTime
        : position.y + verticalSpeed * fallTime - GRAVITY * fallTime * fallTime / 2;
      verticalSpeed = glide ? -GLIDE_SINK : verticalSpeed - GRAVITY * fallTime;
      const pad = verticalSpeed <= 0 && y <= position.y && props.findPad(position, y, false);
      if (pad && (position.y >= floor || pad.object.position.y >= floor)) {
        position.y = Math.max(y, pad.object.position.y);
        bounceFromPad(pad);
      } else if (verticalSpeed <= 0 && y <= floor && position.y >= floor - 0.035) {
        position.y = floor;
        p.grounded = true;
        verticalSpeed = 0;
        glide = false;
        flightFuel = FLIGHT_DURATION;
        lastGrounded.copy(position);
      } else {
        position.y = y;
      }
    }
  }

  function respawn() {
    // 最後安全落腳點和主角最後站的是同一層就回那裡；否則（例如飛上新的一層、還沒站穩就掉下去）回紀錄點。
    const target = lastSafe.zone !== p.zone && checkpoint.zone === p.zone ? checkpoint : lastSafe;
    const protectedFall = fallGrace > 0;
    placeAt(target.position, target.zone);
    fallGrace = FALL_GRACE;
    // 剛重生的保護時間內再掉一次不扣血。
    if (!protectedFall) p.takeDamage(10);
    // 這次扣血若觸發了「回紀錄點」，位置已經改到紀錄點，照樣通知鏡頭。
    game.events.emit('player:fell', {});
  }

  function updateZone() {
    if (!p.grounded) return;
    const zone = mountain.zoneAt(p.position.x, p.position.z);
    if (!zone) return;
    p.zone = zone;
    if (zone.id === 'tier3') mountain.openGate(1);
    if (zone.id === 'tier4') mountain.openGate(2);
    const first = !entered.has(zone);
    announceZone(zone);
    if (first) setCheckpoint(zone, true);
  }

  function locomotion(moving) {
    if (flying) return 'fly';
    if (glide) return glideOnBack || game.inventory?.current?.mode === 'back' ? 'fall' : 'glide';
    if (!p.grounded) return verticalSpeed > 0 ? 'jump' : 'fall';
    return moving ? 'run' : 'idle';
  }

  function stepClimb(forward, dt) {
    const speed = THREE.MathUtils.clamp(forward, -1, 1);
    climbDistance = THREE.MathUtils.clamp(climbDistance + speed * CLIMB_SPEED * dt, 0, climb.length);
    p.position.lerpVectors(climb.base, climb.top, climbDistance / climb.length);
    desiredFacing.copy(climb.facing);
    turnTowardDesired(dt);
    p.grounded = false;
    velocity.set(0, 0, 0);
    verticalSpeed = 0;
    if (climbDistance >= climb.length || (climbDistance === 0 && speed < 0)) {
      p.position.copy(speed > 0 ? climb.landing : climb.base);
      lastGrounded.copy(p.position);
      p.grounded = true;
      flightFuel = FLIGHT_DURATION;
      climb = null;
      p.playAction('idle');
      updateZone();
    } else {
      p.playAction('climb');
      actions.get('climb').action.setEffectiveTimeScale(speed);
    }
    advanceAnimation(dt);
    poseEquipment(0, 0);
  }

  function actionWeight(name) {
    const { action } = actions.get(name);
    return action.isScheduled() ? action.getEffectiveWeight() : 0;
  }

  function updateFuel(hasRocket) {
    fuel.hidden = !hasRocket && !flying;
    if (!fuel.hidden) fuelBar.value = flightFuel / FLIGHT_DURATION;
  }

  const p = {
    object3D, handSlot, backSlot, position: object3D.position, facing,
    radius: PLAYER_RADIUS, hp: 100, maxHp: 100, alive: true, lockTarget: null,
    grounded: true, zone: game.world.zones[startIndex],
    get isAttacking() { return attack !== null; },
    get currentAction() { return currentAction; },
    playAction(name) {
      const data = actions.get(name);
      if (!data) throw new Error(`未知的主角動作：${name}`);
      const { action: next, hitFraction } = data;
      const clipDuration = next.getClip().duration;
      const timeScale = name === 'roll' ? clipDuration / ROLL_TIME : data.timeScale ?? 1;
      const startAt = name === 'jump' ? JUMP_START_TIME : 0;
      const duration = (clipDuration - startAt) / timeScale;
      if (currentAction === 'die' || ((attack || roll) && name !== 'die')) return duration;
      if (currentAction === name && ['idle', 'run', 'jump', 'fall', 'glide', 'climb', 'fly'].includes(name)) return duration;

      if (hitFraction !== undefined) {
        const hitAt = clipDuration * hitFraction;
        attack = {
          weapon: game.inventory?.current, hitAt, stepUntil: hitAt * 0.85, emitted: false,
          stepDirection: MELEE_STYLES.includes(name.slice(7)) ? desiredFacing.clone() : null,
        };
      } else {
        attack = null;
      }
      if (name === 'die') {
        roll = null;
        glide = false;
        flying = false;
        climb = null;
      }
      // 途中再切動作時，從當下的混合權重繼續，避免骨架露出綁定姿勢。
      const from = new Map();
      for (const { action } of actions.values()) {
        if (action.isScheduled()) from.set(action, action.getEffectiveWeight());
      }
      const nextWeight = from.get(next) ?? 0;
      if (nextWeight === 0 || next.loop === THREE.LoopOnce) {
        next.reset();
        next.time = startAt;
      }
      next.setEffectiveTimeScale(timeScale).setEffectiveWeight(currentAction ? nextWeight : 1).play();
      if (currentAction) {
        from.set(next, nextWeight);
        transition = { from, next, elapsed: 0 };
      }
      currentAction = name;
      return duration;
    },
    // 打題答錯的「看破」時效：幾秒內魔王擋不住翻滾，但這一下照樣會痛
    grantInvulnerable(seconds = 0) {
      invulnerable = Math.max(invulnerable, Math.max(0, Number(seconds) || 0));
    },
    takeDamage(amount) {
      if (!p.alive) return;
      // 打題答錯時的懲罰：無敵時間（翻滾、復活保護）擋不住這一下
      const piercing = game?.quizPierce === true;
      if (!piercing && roll && roll.elapsed < ROLL_INVULNERABLE) return;
      if (!piercing && invulnerable > 0 && amount > 0) return;
      if (amount > 0 && p.hp - amount <= 0) {
        // 致命傷：在這一層的紀錄點復活、血量回滿，不發 player:died（隊長 12/6 決定：不限次數，展示時不讓人卡關）。
        reviveReady = false;
        invulnerable = REVIVE_INVULNERABLE;
        p.hp = p.maxHp;
        placeAt(checkpoint.position, checkpoint.zone);
        fallGrace = FALL_GRACE;
        p.lockTarget = null;
        flashTime = 0.15;
        flash(true);
        showToast('復活 ♥ 血量回滿', 3);
        game.events.emit('player:revived', { zone: checkpoint.zone });
        game.events.emit('player:hurt', { amount, hp: p.hp });
        p.playAction('hit');
        return;
      }
      p.hp = Math.max(0, p.hp - amount);
      if (amount > 0) {
        flashTime = 0.15;
        flash(true);
      }
      game.events.emit('player:hurt', { amount, hp: p.hp });
      if (p.hp === 0) {
        p.alive = false;
        p.playAction('die');
        game.events.emit('player:died', {});
      } else {
        p.playAction('hit');
      }
    },
    update(dt) {
      // 開場事件等乙初始化完畢後，在第一次更新時送出。
      announceZone(p.zone);
      if (flashTime > 0) {
        flashTime = Math.max(0, flashTime - dt);
        if (flashTime === 0) flash(false);
      }
      if (!p.alive) {
        advanceAnimation(dt);
        poseEquipment(0, 0);
        updateFuel(false);
        return null;
      }

      // 保護時間只在站著時倒數：重生後 1.5 秒內離開地面的那一次掉落，落到底才判定也不扣血。
      if (p.grounded) fallGrace = Math.max(0, fallGrace - dt);
      respawnLock = Math.max(0, respawnLock - dt);
      invulnerable = Math.max(0, invulnerable - dt);
      const { input } = game;
      const weapon = game.inventory?.current;
      const hasRocket = weapon?.use === 'bounce' && weapon.mode === 'back';
      const keyForward = Number(input.held('KeyW') || input.held('ArrowUp')) - Number(input.held('KeyS') || input.held('ArrowDown'));
      const keySide = Number(input.held('KeyD')) - Number(input.held('KeyA'));
      const stickX = input.stick?.x ?? 0;
      const stickY = input.stick?.y ?? 0;
      // 剛被放回場上的半秒不吃移動輸入，按著的方向鍵不會讓主角立刻又衝出去。
      const forward = respawnLock > 0 ? 0 : keyForward + stickY;
      const side = respawnLock > 0 ? 0 : keySide + stickX;
      const strength = Math.min(1, Math.hypot(forward, side));
      const moving = strength > 0;
      let lockPull = 0;
      if (moving) {
        // 每一格都以當下的鏡頭方向算前後左右；鎖定敵人時改成對著目標前進後退、左右橫移。
        let fx = -Math.sin(cameraRig.yaw);
        let fz = -Math.cos(cameraRig.yaw);
        if (p.lockTarget) {
          aim.subVectors(p.lockTarget.position, p.position).setY(0);
          const gap = aim.length();
          if (gap > 0.3) {
            aim.divideScalar(gap);
            fx = aim.x;
            fz = aim.z;
            // 橫移是沿著切線走，每一格會稍微遠離目標；補一點向內的量，繞圈時距離才不變。
            lockPull = Math.abs(side) * MOVE_SPEED * dt / (2 * gap);
          }
        }
        direction.set(fx * (forward + lockPull) - fz * side, 0, fz * (forward + lockPull) + fx * side).normalize();
      }

      rollCooldown = Math.max(0, rollCooldown - dt);
      if (climb && !props.hasLadder(climb)) climb = null;
      if (!climb && p.grounded && !attack && !roll && forward > 0.15) {
        climb = props.findLadder(p, direction);
        climbDistance = 0;
      }
      if (climb) {
        stepClimb(Math.abs(forward) > 0.15 ? forward : 0, dt);
        updateFuel(hasRocket);
        return null;
      }

      const jumpPressed = input.pressed('Space');
      const jumpHeld = input.held('Space');
      // 放開空白鍵只是熄火，剩下的燃料留著；落地才會加滿
      if (flying && !jumpHeld) flying = false;
      const canJump = p.grounded && !attack && !roll && jumpPressed;
      // 在地上或空中都能點火：空中再按一次空白鍵，只要還有燃料就再噴一次
      const canIgnite = hasRocket && jumpPressed && !flying && !attack && !roll && flightFuel > 0.05;
      if (canIgnite) {
        // 從地上起飛才算用一次道具；空中再點火用的是同一趟的燃料
        if (p.grounded) game.events.emit('item:used', { weapon });
        flying = true;
        glide = false;
        exhaustCooldown = 0;
        p.grounded = false;
        verticalSpeed = 0;
        p.playAction('fly');
      }
      const jump = canJump && !hasRocket;
      if (jump) {
        const bounce = weapon?.use === 'bounce' && (weapon.mode ?? 'grip') === 'grip';
        verticalSpeed = Math.sqrt(2 * GRAVITY * (bounce ? BOUNCE_HEIGHT : JUMP_HEIGHT));
        p.grounded = false;
        p.playAction('jump');
        if (bounce) {
          mountain.bounce(p.position);
          game.events.emit('item:used', { weapon });
        }
      }
      if (!jumpHeld) glide = false;
      // 飛行道具（火箭、直升機）燃料用完後，繼續按住空白鍵就改成滑翔慢慢飄下來，不會直接摔下去
      const spentRocket = hasRocket && flightFuel <= 0.05;
      if (!glide && !flying && !p.grounded && !jump && !attack && !roll && (weapon?.use === 'glide' || spentRocket)
        && jumpHeld && (verticalSpeed <= 0 || jumpPressed)) {
        glideDirection.copy(moving ? direction : facing);
        glide = true;
        glideOnBack = weapon.mode === 'back';
        // 飛行道具起飛時已經算過一次使用，轉成滑翔不再多扣耐久
        if (!spentRocket) game.events.emit('item:used', { weapon });
      }
      const moveSpeed = flying ? FLIGHT_FORWARD_SPEED : MOVE_SPEED;
      const airborne = !p.grounded && !flying;
      // 空中沒有輸入時保留起跳的水平速度；有輸入時只用三成的加速度修正。
      if (!airborne || moving) {
        const acceleration = MOVE_ACCELERATION * (airborne ? AIR_CONTROL : 1);
        velocityChange.copy(direction).multiplyScalar(moveSpeed * strength).sub(velocity);
        velocity.add(velocityChange.clampLength(0, acceleration * dt));
      }
      velocity.clampLength(0, moveSpeed);

      if (!roll && !attack) {
        if (p.lockTarget && !glide && !flying) faceToward(p.lockTarget.position);
        else if (moving) desiredFacing.copy(direction);

        const attackPressed = input.pressed('KeyJ') || (input.mouse.clicked && !cameraRig.swallowClick);
        if (!glide && !flying && !jump && weapon && attackPressed) {
          if (canPlace(weapon)) {
            props.place(weapon, p);
          } else {
            if (!p.lockTarget && !mountain.aimsAtGate(p.position, desiredFacing)) {
              const target = findAttackTarget(p, weapon.attackStyle);
              if (target) faceToward(target.position);
            }
            // 弓、弩這類「東西留在手上、射出去的是箭」的武器，forge 會標 attackAnim
            p.playAction(weapon.attackAnim || `attack_${weapon.attackStyle}`);
          }
        } else if (p.grounded && rollCooldown === 0 && (input.pressed('ShiftLeft') || input.pressed('ShiftRight'))) {
          if (moving) desiredFacing.copy(direction);
          p.playAction('roll');
          roll = { direction: (moving ? direction : facing).clone(), elapsed: 0 };
          rollCooldown = ROLL_COOLDOWN;
        }
      } else if (attack && p.lockTarget) {
        faceToward(p.lockTarget.position);
      }

      const stride = dt * (attack ? 0.35 : 1);
      let dx = velocity.x * stride;
      let dz = velocity.z * stride;
      if (roll) {
        const travel = Math.min(dt, ROLL_TIME - roll.elapsed) * ROLL_DISTANCE / ROLL_TIME;
        dx = roll.direction.x * travel;
        dz = roll.direction.z * travel;
        roll.elapsed = Math.min(ROLL_TIME, roll.elapsed + dt);
      } else if (glide) {
        if (moving) {
          const start = Math.atan2(glideDirection.x, glideDirection.z);
          const target = Math.atan2(direction.x, direction.z);
          const delta = Math.atan2(Math.sin(target - start), Math.cos(target - start));
          const turn = start + THREE.MathUtils.clamp(delta, -6 * dt, 6 * dt);
          glideDirection.set(Math.sin(turn), 0, Math.cos(turn));
        }
        desiredFacing.copy(glideDirection);
        dx = glideDirection.x * GLIDE_SPEED * dt;
        dz = glideDirection.z * GLIDE_SPEED * dt;
      }

      if (!p.grounded && !attack && !roll && currentAction !== 'hit') p.playAction(locomotion(false));
      const { action } = actions.get(currentAction);
      const previousTime = action.time;
      advanceAnimation(dt);
      if (attack?.stepDirection) {
        const advance = Math.min(action.time, attack.stepUntil) - Math.min(previousTime, attack.stepUntil);
        const travel = MELEE_STEP_DISTANCE * advance / attack.stepUntil;
        dx += attack.stepDirection.x * travel;
        dz += attack.stepDirection.z * travel;
      }
      const wasGrounded = p.grounded;
      previousPosition.copy(p.position);
      stepPhysics(dx, dz, dt);
      turnTowardDesired(dt);

      // 確定會掉到底（腳下沒有能站的地方）而且已經往下掉了一段：大叫一聲，每次墜落只叫一次
      if (p.grounded) fallingAnnounced = false;
      else if (!fallingAnnounced && !glide && verticalSpeed < 0 && p.position.y < lastGrounded.y - 1.2
        && game.world.groundHeight(p.position.x, p.position.z) < Math.max(-5.35, lastGrounded.y - 9) + 0.5) {
        fallingAnnounced = true;
        game.events.emit('player:falling', {});
      }
      if (!p.grounded && p.position.y < Math.max(-5.35, lastGrounded.y - 9)) {
        fallingAnnounced = false;
        respawn();
        return null;
      }
      updateZone();
      updateCheckpoint();

      // 以動畫時間為準，跨過命中點只發一次。
      if (attack && !attack.emitted && action.time >= attack.hitAt) {
        attack.emitted = true;
        if (attack.weapon) {
          game.events.emit('player:attack', { weapon: attack.weapon, origin: p.position.clone(), facing: facing.clone() });
        }
      }
      const finishedRoll = roll?.elapsed >= ROLL_TIME - 1e-8;
      if (finishedRoll || (!roll && action.paused)) {
        attack = null;
        roll = null;
      }
      if (!wasGrounded) previousPosition.y = p.position.y;
      const runSpeed = p.grounded && dt > 0 ? p.position.distanceTo(previousPosition) / dt : 0;
      if (p.alive && !attack && !roll && (currentAction !== 'hit' || action.paused)) {
        p.playAction(locomotion(finishedRoll ? velocity.lengthSq() > 0.04 : runSpeed > 0.2));
      }
      actions.get('run').action.setEffectiveTimeScale(runSpeed / RUN_REFERENCE_SPEED);
      const overhead = game.inventory?.current?.use === 'glide' && game.inventory.current.mode !== 'back';
      const aimForward = game.inventory?.current?.hold === 'gun' ? actionWeight('attack_bow') : 0;
      poseEquipment(actionWeight('roll'), overhead ? actionWeight('glide') : 0, aimForward, overhead);
      if (flying) {
        exhaustCooldown -= dt;
        if (exhaustCooldown <= 0) {
          exhaustCooldown += 0.05;
          mountain.rocketExhaust(backSlot.localToWorld(exhaust.set(0, -0.3, 0.23)));
        }
      }
      updateFuel(hasRocket);
      // 回傳以鏡頭為準的移動輸入，給鏡頭的輔助轉向用；鎖定、翻滾、滑翔、飛行時不輔助。
      if (!moving || !p.grounded || roll || p.lockTarget) return null;
      const length = Math.max(1, Math.hypot(forward, side));
      cameraMove.forward = forward / length;
      cameraMove.side = side / length;
      return cameraMove;
    },
  };
  p.playAction('idle');
  mixer.update(0);
  poseEquipment(0, 0);
  return p;
}

function findAttackTarget(player, attackStyle) {
  const melee = MELEE_STYLES.includes(attackStyle);
  const minDot = Math.cos(THREE.MathUtils.degToRad(melee ? 75 : 45));
  let nearest = null;
  let nearestDistance = melee ? 4 : 14;
  for (const monster of game.monsters) {
    if (!monster.alive || (monster.zone && monster.zone !== player.zone)
      || Math.abs(monster.position.y - player.position.y) > 3.5) continue;
    const dx = monster.position.x - player.position.x;
    const dz = monster.position.z - player.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > nearestDistance || dx * player.facing.x + dz * player.facing.z < distance * minDot) continue;
    nearest = monster;
    nearestDistance = distance;
  }
  return nearest;
}

function showHint(message, ambient = false) {
  // 走近岩壁、斷崖的文字提示不再顯示：改由機關上方的圖示說明（world/guide-icons.js）。
  if (ambient) return;
  hint.classList.remove('w-hint-item');
  revealHint(message);
}

function showItemHint(message) {
  hint.classList.add('w-hint-item');
  revealHint(message);
}

function revealHint(message) {
  // 訊息裡的 [攻]、[跳]、[前] 畫成鍵帽；其他文字照原樣（沒有鍵帽的訊息 textContent 不變，檢查腳本照舊比對得到）。
  const keys = HINT_KEYS[document.getElementById('hud-world').classList.contains('w-touch-enabled') ? 'touch' : 'keyboard'];
  hint.textContent = '';
  for (const part of message.split(/(\[[攻跳前]\])/)) {
    const key = /^\[[攻跳前]\]$/.test(part) && keys[part[1]];
    if (!key) {
      hint.append(part);
      continue;
    }
    const cap = document.createElement('kbd');
    cap.className = 'w-key';
    cap.textContent = key;
    hint.append(cap);
  }
  hint.hidden = false;
  hintTime = 2;
}

function showToast(message, seconds = 2.5) {
  toast.textContent = message;
  toast.hidden = false;
  toastTime = seconds;
}

function buildHud() {
  const root = document.getElementById('hud-world');
  root.innerHTML = `
    <div class="w-hp"><div class="w-hp-fill"></div><span>HP</span></div>
    <div class="w-zone"></div>
    <div class="w-fuel" hidden><label>燃料 <progress max="1" value="1"></progress></label></div>
    <div class="w-notes">
      <div class="w-hint" role="status" hidden></div>
      <div class="w-toast" role="status" hidden></div>
    </div>`;
  hpFill = root.querySelector('.w-hp-fill');
  zoneLabel = root.querySelector('.w-zone');
  zoneLabel.textContent = player.zone.name;
  hint = root.querySelector('.w-hint');
  toast = root.querySelector('.w-toast');
  fuel = root.querySelector('.w-fuel');
  fuelBar = fuel.querySelector('progress');
  initTouchControls(game, root, cameraRig.drag);
  // 要在觸控控制之後建立：它要看 w-touch-enabled 判斷是不是觸控裝置。
  tips = createHudTips(game, root, cameraRig);
}
