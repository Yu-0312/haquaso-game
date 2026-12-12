// 甲：目標指引。下一個該去的地方立一道柔和的光柱（加地面一圈光環），不在畫面裡時畫面邊緣有小箭頭指過去。
// 只讀 game.world、game.inventory、game.monsters；不改任何位置資料。
// 省效能：兩個網格、加法混合、不寫深度、不投影、沒有新光源。
import * as THREE from 'three';

const BEAM_HEIGHT = 16;
const BEAM_RADIUS = 0.42;
const FADE_NEAR = 1.8; // 走到這麼近光柱完全淡出
const FADE_FAR = 4.5; // 這麼遠以外光柱全亮
const ARROW_MIN_DISTANCE = 6; // 比這個近就不顯示邊緣箭頭
const BEAM_COLOR = new THREE.Color(0xffd98a);
const EDGE = { left: 44, right: 44, top: 48, bottom: 150 }; // 邊緣箭頭離畫面邊緣的距離（下方讓開武器欄）

// 這把武器或道具能不能過這一關
function fits(weapon, need) {
  const utility = weapon.use === 'bounce' || weapon.use === 'glide';
  if (need === 'smash') return weapon.attackStyle === 'smash' && !utility;
  return weapon.use === need;
}

export function hasNeeded(game, need) {
  return (game.inventory?.weapons ?? []).some((weapon) => fits(weapon, need));
}

export function createGuideBeacon(game, player, entries, root) {
  const { zones, forges, gates } = game.world;

  // 光柱：開口圓柱，頂點顏色由下往上漸暗（加法混合下黑色＝看不見），不用貼圖。
  const beamGeometry = new THREE.CylinderGeometry(BEAM_RADIUS * 0.55, BEAM_RADIUS, BEAM_HEIGHT, 14, 6, true);
  beamGeometry.translate(0, BEAM_HEIGHT / 2, 0);
  const position = beamGeometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const level = (1 - position.getY(i) / BEAM_HEIGHT) ** 1.6;
    colors.set([BEAM_COLOR.r * level, BEAM_COLOR.g * level, BEAM_COLOR.b * level], i * 3);
  }
  beamGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = () => new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
  });
  const beam = new THREE.Mesh(beamGeometry, material());
  beam.material.vertexColors = true;
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.32, 40), material());
  ring.material.color.copy(BEAM_COLOR);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  const group = new THREE.Group();
  group.name = '目標光柱';
  group.add(beam, ring);
  for (const mesh of [beam, ring]) {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 5;
  }
  group.visible = false;
  game.scene.add(group);

  const arrow = document.createElement('div');
  arrow.className = 'w-guide-arrow';
  arrow.hidden = true;
  root.appendChild(arrow);

  const target = { kind: null, position: new THREE.Vector3() };
  const projected = new THREE.Vector3();
  let time = 0;
  let ended = false;
  let suppressed = false;
  game.events.on('game:won', () => { ended = true; });
  game.events.on('altar:open', () => { suppressed = true; });
  game.events.on('altar:close', () => { suppressed = false; });

  // 依狀態決定現在該去哪：沒有能過關的東西→熔爐；有→機關；過關了→上一層入口；山頂→魔王。
  function pickTarget() {
    const index = zones.indexOf(player.zone);
    if (index === zones.length - 1) {
      const boss = (game.monsters ?? []).find((monster) => monster.alive && monster.type === 'boss');
      if (!boss) return null;
      target.kind = 'boss';
      target.position.copy(boss.position);
      return target;
    }
    const gate = gates[index];
    if (gate.open) {
      target.kind = 'entry';
      target.position.copy(entries[index + 1]);
    } else if (hasNeeded(game, gate.need)) {
      target.kind = 'gate';
      target.position.copy(gate.position);
    } else {
      const forge = forges[index];
      target.kind = 'forge';
      target.position.set(forge.x, forge.y, forge.z);
    }
    return target;
  }

  function placeArrow(distance) {
    const { camera } = game;
    projected.copy(target.position);
    projected.y += 1.4;
    projected.project(camera);
    // 在鏡頭後面時投影會左右上下顛倒，翻回來並推到畫面外。
    const behind = projected.z > 1;
    let x = behind ? -projected.x : projected.x;
    let y = behind ? -projected.y : projected.y;
    const onScreen = !behind && Math.abs(x) < 0.9 && y > -0.62 && y < 0.86;
    if (onScreen || distance < ARROW_MIN_DISTANCE) {
      arrow.hidden = true;
      return;
    }
    if (behind) {
      const length = Math.hypot(x, y) || 1;
      x = x / length * 4;
      y = y / length * 4;
    }
    const width = root.clientWidth || window.innerWidth;
    const height = root.clientHeight || window.innerHeight;
    const centerX = width / 2;
    const centerY = (EDGE.top + height - EDGE.bottom) / 2;
    const dx = x * width / 2;
    const dy = -y * height / 2 + (height / 2 - centerY);
    const halfX = width / 2 - EDGE.left;
    const halfY = (height - EDGE.top - EDGE.bottom) / 2;
    const scale = Math.min(halfX / Math.max(1e-6, Math.abs(dx)), halfY / Math.max(1e-6, Math.abs(dy)), 1);
    arrow.hidden = false;
    arrow.style.transform = `translate(${centerX + dx * scale}px, ${centerY + dy * scale}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }

  function update(dt) {
    time += dt;
    const picked = ended || suppressed || !player.alive ? null : pickTarget();
    if (!picked) {
      group.visible = false;
      arrow.hidden = true;
      target.kind = null;
      return;
    }
    const distance = Math.hypot(target.position.x - player.position.x, target.position.z - player.position.z);
    const near = THREE.MathUtils.smoothstep(distance, FADE_NEAR, FADE_FAR);
    group.visible = near > 0.01;
    group.position.copy(target.position);
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.6);
    beam.material.opacity = near * (0.5 + 0.14 * pulse);
    ring.material.opacity = near * (0.45 + 0.3 * pulse);
    ring.scale.setScalar(1 + 0.12 * pulse);
    placeArrow(distance);
  }

  return {
    update,
    // 目前的目標（測試與其他引導用）：{ kind: 'forge' | 'gate' | 'entry' | 'boss' | null, position }
    get target() { return target; },
  };
}
