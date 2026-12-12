import * as THREE from 'three';

const CAMERA_DISTANCE = 5.2;
const CAMERA_LOOK_HEIGHT = 1.2;
// 直式螢幕（高大於寬）：鏡頭拉遠、視線稍微抬高，才看得到主角周圍。
const PORTRAIT_DISTANCE_SCALE = 1.35;
const PORTRAIT_LOOK_LIFT = 0.35;
const CAMERA_DEFAULT_PITCH = 0.17;
const CAMERA_PITCH_LIMITS = { min: -0.1, max: 1.2 };
// 輔助轉向：玩家一段時間沒動鏡頭、主角又持續往前跑時，鏡頭才很慢地往移動方向靠。
const CAMERA_ASSIST_DELAY = 1.5;
const CAMERA_ASSIST_RUN_TIME = 0.4;
const CAMERA_ASSIST_RAMP = 0.6;
const CAMERA_ASSIST_RATE = 0.3;
const CAMERA_ASSIST_MIN_FORWARD = 0.3;
const CAMERA_RECENTER_RATE = 14;
const CAMERA_RECENTER_KEY = 'KeyC';
const CAMERA_POSITION_RATE = 12;
const CAMERA_HEIGHT_RATE = 9;
const CAMERA_CLEARANCE = 0.24;
const CAMERA_KEY_SPEED = 2.2;
const CAMERA_DRAG_SPEED = { yaw: 0.005, pitch: 0.004 };
// 鎖定指標後，滑鼠每移動一個像素轉多少弧度。
const CAMERA_MOUSE_SPEED = { yaw: 0.0026, pitch: 0.0022 };
const POINTER_LOCK_MAX_FAILURES = 3;
const POINTER_LOCK_PAUSE_RELEASE = 500;
const LOCK_CAMERA_PITCH = 0.38;
const LOCK_CAMERA_RATE = 8;
const LOCK_RELEASE_LOOK_RATE = 4;
const LOCK_SHOULDER_OFFSET = 1.2;
const LOCK_SHOULDER_HEIGHT = 0.55;
const LOCK_CLOSE_YAW = THREE.MathUtils.degToRad(56);
const LOCK_CLOSE_DISTANCE = { full: 1.7, start: 4.5 };
const LOCK_FRAME_FILL = 0.88;
const PLAYER_FRAME_HEIGHT = 1.7;
const LOCK_RING_COLOR = 0xffbf47;
const LOCK_RING_HEIGHT = 0.035;
const LOCK_RING_PADDING = 0.28;

export function createCameraRig(game, player, { cameraSolids, boulder, fadeCanopies }) {
  const { camera, input, scene } = game;
  const focus = player.position.clone().add(new THREE.Vector3(0, CAMERA_LOOK_HEIGHT, 0));
  const playerCenter = new THREE.Vector3();
  const targetCenter = new THREE.Vector3();
  const focusGoal = new THREE.Vector3();
  const orbitBack = new THREE.Vector3();
  const back = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const cameraOffset = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const ideal = new THREE.Vector3();
  const sample = new THREE.Vector3();
  const rayOrigin = new THREE.Vector3();
  const sight = new THREE.Vector3();
  const lookOffset = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const obstructions = [];
  const gateSolids = boulder.children.filter((part) => part.isMesh);
  let yaw = Math.atan2(-player.facing.x, -player.facing.z);
  let pitch = CAMERA_DEFAULT_PITCH;
  let freePitch = pitch;
  let distance = CAMERA_DISTANCE * (camera.aspect < 1 ? PORTRAIT_DISTANCE_SCALE : 1);
  let shoulder = 0;
  let idleTime = CAMERA_ASSIST_DELAY;
  let recenterYaw = null;
  let forwardRunTime = 0;
  let lockOrder = [];
  let clearance = 1;
  const canvas = game.renderer.domElement;
  const coarsePointer = window.matchMedia('(pointer: coarse)');
  let lookX = 0;
  let lookY = 0;
  let swallowClick = false;
  let lockFailures = 0;
  let ended = false;
  let pausedSince = 0;
  // 玩家是否已經自己轉過視角（鎖定指標、拖曳、Q／E），給「第一次進遊戲」的提示判斷用。
  let looked = false;

  function pointerLocked() {
    return document.pointerLockElement === canvas;
  }

  function releasePointer() {
    lookX = lookY = 0;
    if (pointerLocked()) document.exitPointerLock();
  }

  function canLockPointer() {
    return !ended && !game.paused && player.alive && lockFailures < POINTER_LOCK_MAX_FAILURES
      && typeof canvas.requestPointerLock === 'function' && !coarsePointer.matches;
  }

  async function lockPointer() {
    try {
      await canvas.requestPointerLock();
    } catch (error) {
      // 失敗次數由 pointerlockerror 統計。這裡只留下原因，方便查為什麼鎖不住。
      console.warn('鎖定滑鼠指標失敗：', error);
    }
  }

  // 點在畫布上才會到這裡；介面按鈕蓋在畫布上面，點它們不會鎖定指標。
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || pointerLocked() || !canLockPointer()) return;
    // 為了鎖定而點的這一下不算攻擊。
    swallowClick = true;
    lockPointer();
  });
  document.addEventListener('pointerlockchange', () => {
    lookX = lookY = 0;
    if (pointerLocked()) {
      lockFailures = 0;
      looked = true;
    }
  });
  document.addEventListener('pointerlockerror', () => {
    lockFailures += 1;
    if (lockFailures === POINTER_LOCK_MAX_FAILURES) {
      console.warn('這個環境無法鎖定滑鼠指標，改用右鍵拖曳或 Q／E 轉鏡頭。');
    }
  });
  document.addEventListener('mousemove', (event) => {
    if (!pointerLocked() || game.paused) return;
    lookX += event.movementX || 0;
    lookY += event.movementY || 0;
  });
  // 需要游標的介面打開時放開指標。打擊停頓也會短暫暫停，所以暫停要持續一段時間才算。
  game.events.on('forge:open', releasePointer);
  game.events.on('altar:open', releasePointer);
  for (const name of ['game:won', 'game:lost', 'player:died']) {
    game.events.on(name, () => {
      ended = true;
      releasePointer();
    });
  }
  window.setInterval(() => {
    if (!game.paused || !pointerLocked() || keepPointer) pausedSince = 0;
    else if (!pausedSince) pausedSince = performance.now();
    else if (performance.now() - pausedSince >= POINTER_LOCK_PAUSE_RELEASE) releasePointer();
  }, 125);

  // 翻滾教學停住遊戲的那幾秒設成 true：暫停再久也不放開指標。
  let keepPointer = false;

  function canLock(monster) {
    return monster.alive && (monster.zone ? monster.zone === player.zone
      : Math.abs(monster.position.y - player.zone.center.y) < 2);
  }

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.83, 1, 48),
    new THREE.MeshBasicMaterial({ color: LOCK_RING_COLOR, toneMapped: false }),
  );
  ring.name = '鎖定標記';
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);

  function clearLock() {
    const wasLocked = player.lockTarget !== null;
    player.lockTarget = null;
    lockOrder = [];
    ring.visible = false;
    if (!wasLocked) return;
    // 解除鎖定後鏡頭留在原地：把當下的位置換算成一般視角的角度和距離，
    // 視線再從「兩者之間」平順移回主角身上，也不馬上啟動輔助轉向。
    eye.copy(player.position);
    eye.y += CAMERA_LOOK_HEIGHT;
    offset.subVectors(ideal, eye);
    const length = offset.length();
    if (length > 0.5) {
      yaw = Math.atan2(offset.x, offset.z);
      pitch = THREE.MathUtils.clamp(Math.asin(offset.y / length), CAMERA_PITCH_LIMITS.min, CAMERA_PITCH_LIMITS.max);
      distance = length;
      shoulder = 0;
      lookOffset.subVectors(focus, eye);
      focus.copy(eye);
    }
    freePitch = pitch;
    idleTime = 0;
    recenterYaw = null;
  }

  game.events.on('monster:died', ({ monster }) => {
    if (player.lockTarget === monster) clearLock();
  });
  game.events.on('player:died', clearLock);
  game.events.on('player:fell', () => {
    clearLock();
    focus.copy(player.position);
    focus.y += CAMERA_LOOK_HEIGHT;
    clearance = 1;
  });

  function updateControls(dt) {
    if (player.lockTarget && !canLock(player.lockTarget)) clearLock();
    if (player.alive && input.pressed('Tab')) {
      if (player.lockTarget) {
        // 自動鎖定的目標不在清單裡：先依距離排一次，Tab 才能從牠換到下一隻。
        if (!lockOrder.includes(player.lockTarget)) {
          lockOrder = game.monsters.filter(canLock)
            .sort((a, b) => a.position.distanceToSquared(player.position) - b.position.distanceToSquared(player.position));
        }
        const currentIndex = lockOrder.indexOf(player.lockTarget);
        const next = lockOrder.slice(currentIndex + 1).find(canLock);
        if (next && currentIndex >= 0) player.lockTarget = next;
        else clearLock();
      } else {
        lockOrder = game.monsters.filter(canLock)
          .sort((a, b) => a.position.distanceToSquared(player.position) - b.position.distanceToSquared(player.position));
        player.lockTarget = lockOrder[0] ?? null;
      }
    }

    const mouseX = lookX;
    const mouseY = lookY;
    lookX = lookY = 0;
    idleTime += dt;
    if (player.lockTarget) return;
    if (input.pressed(CAMERA_RECENTER_KEY)) {
      // 回正：快速轉到主角背後，俯仰角回到預設。
      recenterYaw = Math.atan2(-player.facing.x, -player.facing.z);
      freePitch = CAMERA_DEFAULT_PITCH;
      idleTime = 0;
    }
    const turn = Number(input.held('KeyE') || input.held('ArrowRight')) - Number(input.held('KeyQ') || input.held('ArrowLeft'));
    if (turn) {
      looked = true;
      yaw -= turn * CAMERA_KEY_SPEED * dt;
      manualInput();
    }
    if (pointerLocked()) rotate(mouseX, mouseY, CAMERA_MOUSE_SPEED);
    else if (input.mouse.right) rotate(input.mouse.dx, input.mouse.dy, CAMERA_DRAG_SPEED);
  }

  // 玩家一動鏡頭，輔助轉向和回正都立刻停止。
  function manualInput() {
    idleTime = 0;
    recenterYaw = null;
  }

  function rotate(dx, dy, speed) {
    if (player.lockTarget || (!dx && !dy)) return;
    looked = true;
    manualInput();
    yaw -= dx * speed.yaw;
    freePitch = THREE.MathUtils.clamp(freePitch + dy * speed.pitch,
      CAMERA_PITCH_LIMITS.min, CAMERA_PITCH_LIMITS.max);
  }

  // 觸控拖曳用。
  function drag(dx, dy) {
    rotate(dx, dy, CAMERA_DRAG_SPEED);
  }

  function shortestAngle(delta) {
    return Math.atan2(Math.sin(delta), Math.cos(delta));
  }

  function distanceToFrame(center, radius, tanX, tanY) {
    offset.subVectors(center, focus);
    const horizontal = (Math.abs(offset.dot(right)) + radius * Math.hypot(1, tanX)) / tanX;
    const vertical = (Math.abs(offset.dot(up)) + radius * Math.hypot(1, tanY)) / tanY;
    return offset.dot(back) + Math.max(horizontal, vertical, camera.near + radius);
  }

  // move 是這一格的移動輸入（以鏡頭為準）：forward 往前為正、side 往右為正；沒有在跑就是 null。
  function update(dt, move = null) {
    const target = player.lockTarget;
    swallowClick = false;
    const runningForward = !target && move !== null && move.forward > CAMERA_ASSIST_MIN_FORWARD;
    forwardRunTime = runningForward ? forwardRunTime + dt : 0;
    if (target) {
      let rearYaw = yaw;
      offset.subVectors(player.position, target.position).setY(0);
      const gap = offset.length();
      if (gap > 0) rearYaw = Math.atan2(offset.x, offset.z);
      // 貼身時逐漸繞到右側，讓兩個模型的輪廓拉開。
      const close = 1 - THREE.MathUtils.smoothstep(gap, LOCK_CLOSE_DISTANCE.full, LOCK_CLOSE_DISTANCE.start);
      rearYaw += LOCK_CLOSE_YAW * close;
      yaw += THREE.MathUtils.damp(0, shortestAngle(rearYaw - yaw), LOCK_CAMERA_RATE, dt);
    } else if (recenterYaw !== null) {
      const delta = shortestAngle(recenterYaw - yaw);
      yaw += THREE.MathUtils.damp(0, delta, CAMERA_RECENTER_RATE, dt);
      idleTime = 0;
      if (Math.abs(delta) < 0.01) recenterYaw = null;
    } else if (runningForward && idleTime > CAMERA_ASSIST_DELAY && forwardRunTime > CAMERA_ASSIST_RUN_TIME) {
      // 只在持續往前跑時輔助；往鏡頭跑或純橫向跑都不轉，方向才不會和按鍵對不上。
      const ramp = Math.min(1, (idleTime - CAMERA_ASSIST_DELAY) / CAMERA_ASSIST_RAMP,
        (forwardRunTime - CAMERA_ASSIST_RUN_TIME) / CAMERA_ASSIST_RAMP);
      yaw -= THREE.MathUtils.damp(0, Math.atan2(move.side, move.forward), CAMERA_ASSIST_RATE * ramp, dt);
    }
    pitch = THREE.MathUtils.damp(pitch, target ? LOCK_CAMERA_PITCH : freePitch, CAMERA_POSITION_RATE, dt);

    // 每一格都看當下的畫面比例，視窗改成直式或橫式時鏡頭會平順跟著變。
    const portrait = camera.aspect < 1;
    focusGoal.copy(player.position);
    focusGoal.y += CAMERA_LOOK_HEIGHT + (portrait ? PORTRAIT_LOOK_LIFT : 0);
    ring.visible = Boolean(target);
    if (target) {
      playerCenter.copy(player.position);
      playerCenter.y += PLAYER_FRAME_HEIGHT / 2;
      targetCenter.copy(target.position);
      targetCenter.y += target.height / 2;
      focusGoal.addVectors(playerCenter, targetCenter).multiplyScalar(0.5);
      ring.position.copy(target.position);
      const floor = game.world.groundHeight(ring.position.x, ring.position.z);
      ring.visible = Number.isFinite(floor);
      ring.position.y = floor + LOCK_RING_HEIGHT;
      ring.scale.setScalar(target.radius + LOCK_RING_PADDING);
    }
    const blend = 1 - Math.exp(-CAMERA_POSITION_RATE * dt);
    focus.x = THREE.MathUtils.lerp(focus.x, focusGoal.x, blend);
    focus.y = THREE.MathUtils.damp(focus.y, focusGoal.y, CAMERA_HEIGHT_RATE, dt);
    focus.z = THREE.MathUtils.lerp(focus.z, focusGoal.z, blend);
    shoulder = THREE.MathUtils.lerp(shoulder, target ? 1 : 0, blend);
    distance =THREE.MathUtils.damp(distance, CAMERA_DISTANCE * (portrait ? PORTRAIT_DISTANCE_SCALE : 1),
      CAMERA_POSITION_RATE, dt);

    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    const flat = Math.cos(pitch);
    orbitBack.set(sinYaw * flat, Math.sin(pitch), cosYaw * flat);
    cameraOffset.copy(orbitBack).multiplyScalar(distance);
    cameraOffset.x += cosYaw * LOCK_SHOULDER_OFFSET * shoulder;
    cameraOffset.y += LOCK_SHOULDER_HEIGHT * shoulder;
    cameraOffset.z -= sinYaw * LOCK_SHOULDER_OFFSET * shoulder;
    if (target) {
      const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * LOCK_FRAME_FILL / camera.zoom;
      const tanX = tanY * camera.aspect;
      const playerBounds = Math.hypot(player.radius, PLAYER_FRAME_HEIGHT / 2);
      const targetBounds = Math.hypot(target.radius, target.height / 2);
      // 越肩後鏡頭仍朝向兩者之間。拉遠會稍微改變視線角度，所以用新的鏡頭方向重新取景。
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const lookDistance = cameraOffset.length();
        back.copy(cameraOffset).divideScalar(lookDistance);
        right.set(back.z, 0, -back.x).normalize();
        up.crossVectors(back, right);
        const required = Math.max(
          distanceToFrame(playerCenter, playerBounds, tanX, tanY),
          distanceToFrame(targetCenter, targetBounds, tanX, tanY));
        if (required <= lookDistance) break;
        const pullBack = required - lookDistance;
        distance += pullBack;
        cameraOffset.addScaledVector(orbitBack, pullBack);
      }
    }
    eye.copy(player.position);
    eye.y += CAMERA_LOOK_HEIGHT;
    ideal.copy(focus).add(cameraOffset);
    // 視線和近裁切面兩側都查場景實體，碰到障礙就立即拉近。
    sight.subVectors(ideal, eye);
    const reach = sight.length();
    sight.normalize();
    right.set(sight.z, 0, -sight.x).normalize();
    let available = reach;
    for (const side of [0, -1, 1]) {
      rayOrigin.copy(eye).addScaledVector(right, side * 0.13);
      raycaster.set(rayOrigin, sight);
      raycaster.far = available;
      obstructions.length = 0;
      raycaster.intersectObjects(cameraSolids, false, obstructions);
      if (boulder.visible) raycaster.intersectObjects(gateSolids, false, obstructions);
      if (obstructions.length) available = Math.max(0, obstructions[0].distance - CAMERA_CLEARANCE);
    }
    const clear = reach > 0 ? available / reach : 1;
    clearance = Math.min(clear, THREE.MathUtils.damp(clearance, clear, 6, dt));
    camera.position.lerpVectors(eye, ideal, clearance);
    if (camera.position.distanceToSquared(focus) < 0.3 ** 2) {
      sample.subVectors(focus, ideal).add(camera.position);
      camera.lookAt(sample);
    } else {
      camera.lookAt(sample.copy(focus).add(lookOffset));
    }
    lookOffset.multiplyScalar(Math.exp(-LOCK_RELEASE_LOOK_RATE * dt));
    camera.updateMatrixWorld();
    fadeCanopies(eye, camera.position, dt);
  }

  update(0);
  return {
    drag, updateControls, update, clearLock,
    get yaw() { return yaw; },
    get keepPointer() { return keepPointer; },
    set keepPointer(value) { keepPointer = Boolean(value); },
    // 這一格的滑鼠點擊是不是用來鎖定指標的（是的話不算攻擊）。
    get swallowClick() { return swallowClick; },
    // 玩家有沒有自己轉過視角。
    get looked() { return looked; },
    // 這個環境不能用滑鼠指標鎖定（觸控裝置、瀏覽器不支援、或已經失敗太多次）。
    get cannotLockPointer() {
      return coarsePointer.matches || typeof canvas.requestPointerLock !== 'function'
        || lockFailures >= POINTER_LOCK_MAX_FAILURES;
    },
    recenterKey: CAMERA_RECENTER_KEY,
  };
}
