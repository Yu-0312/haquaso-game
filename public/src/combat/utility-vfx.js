import * as THREE from 'three';

// 使用 CONTRACT 的 item:used、currentAction 與 grounded；不推估或改寫飛行物理。
export const UTILITY_FX_LIMITS = Object.freeze({ rings: 6, ribbons: 6, history: 14, rungs: 8 });
const COLORS = { bounce: 0xffcf63, glide: 0x8de8ef, rocket: 0xff8c35, climb: 0x8fddaf };
const STEPS = 32;
const vertexShader = `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const fragmentShader = `uniform vec3 tint;uniform float opacity;varying vec2 vUv;
void main(){float edge=smoothstep(0.,.15,vUv.y)*(1.-smoothstep(.8,1.,vUv.y));
float tip=smoothstep(0.,.045,vUv.x)*(1.-smoothstep(.88,1.,vUv.x));
gl_FragColor=vec4(mix(tint,vec3(1.),.25*(1.-abs(vUv.y-.5)*2.)),opacity*edge*tip);}`;

function ribbon(name) {
  const position = new Float32Array((STEPS + 1) * 6), uv = new Float32Array((STEPS + 1) * 4), index = new Uint16Array(STEPS * 6);
  for (let i = 0; i <= STEPS; i++) {
    uv.set([i / STEPS, 0, i / STEPS, 1], i * 4);
    if (i < STEPS) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader,
    uniforms: { tint: { value: new THREE.Color() }, opacity: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending, toneMapped: false });
  const mesh = new THREE.Mesh(geometry, material); mesh.name = name; mesh.frustumCulled = false; mesh.visible = false;
  return mesh;
}
function pair(mesh, i, x, y, z, dx, dy, dz) {
  const p = mesh.geometry.attributes.position.array, n = i * 6;
  p[n] = x - dx; p[n + 1] = y - dy; p[n + 2] = z - dz;
  p[n + 3] = x + dx; p[n + 4] = y + dy; p[n + 5] = z + dz;
}
function paint(mesh, color, opacity) {
  mesh.visible = opacity > 0.003; mesh.material.uniforms.tint.value.setHex(color); mesh.material.uniforms.opacity.value = opacity;
  mesh.geometry.attributes.position.needsUpdate = true;
}

export function createUtilityVfx(game, { reducedMotion } = {}) {
  const preference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = reducedMotion || (() => preference?.matches === true);
  const root = new THREE.Group(); root.name = 'c-utility-vfx'; game.scene.add(root);
  const flight = new THREE.Group(); flight.name = 'c-utility-flight'; flight.visible = false; root.add(flight);
  const ribbons = Array.from({ length: UTILITY_FX_LIMITS.ribbons }, () => ribbon('c-utility-ribbon'));
  flight.add(...ribbons);
  const rungs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({
    color: COLORS.climb, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false }), UTILITY_FX_LIMITS.rungs);
  rungs.name = 'c-utility-climb-rungs'; rungs.visible = false; rungs.frustumCulled = false; flight.add(rungs);
  const rings = Array.from({ length: UTILITY_FX_LIMITS.rings }, () => {
    const mesh = ribbon('c-utility-ground-ring'); root.add(mesh);
    return { mesh, age: 0, life: 0.5, kind: '', landing: false };
  });
  const history = new Float32Array(UTILITY_FX_LIMITS.history * 3), previous = new THREE.Vector3();
  const dummy = new THREE.Object3D(), offs = [];
  let ringCursor = 0, active = '', activeZone = null, observedZone = game.player?.zone, age = 0, airborne = false;
  let historyCount = 0, historyClock = 0, lastAction = game.player?.currentAction, hasPrevious = false, ended = false, disposed = false;
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const finite = (p) => p && Number.isFinite(p.x + p.y + p.z);
  const permitted = () => !ended && !disposed && !hidden() && game.player?.alive && finite(game.player.position);

  function clear() {
    active = ''; activeZone = null; observedZone = game.player?.zone; age = 0; airborne = false;
    historyCount = 0; historyClock = 0; flight.visible = false;
    for (const slot of rings) slot.mesh.visible = false;
    lastAction = game.player?.currentAction;
    if (finite(game.player?.position)) { previous.copy(game.player.position); hasPrevious = true; }
  }
  function groundRing(kind, landing = false) {
    const p = game.player, ground = game.world?.groundHeight?.(p.position.x, p.position.z);
    // 展傘、空中再點火不會在半空留下地面標記。
    if (!Number.isFinite(ground) || Math.abs(p.position.y - ground) > 0.65) return;
    const slot = rings[ringCursor++ % rings.length];
    slot.kind = kind; slot.landing = landing; slot.age = 0; slot.life = landing ? 0.32 : 0.48;
    slot.mesh.position.set(p.position.x, ground + 0.045, p.position.z); slot.mesh.visible = true;
    slot.mesh.userData.kind = kind; slot.mesh.userData.phase = landing ? 'landing' : 'launch'; drawRing(slot);
  }
  function drawRing(slot) {
    const t = Math.min(1, slot.age / slot.life), quiet = reduced();
    const compress = slot.landing ? 0.25 + t * 0.55 : t < 0.22 ? 0.72 - t * 1.4 : 0.41 + (t - 0.22) * 1.2;
    const radius = compress * (quiet ? 0.72 : 1), width = (quiet ? 0.025 : 0.055) * (1 - t * 0.65);
    for (let i = 0; i <= STEPS; i++) {
      const a = i / STEPS * Math.PI * 2, x = Math.sin(a), z = Math.cos(a);
      pair(slot.mesh, i, x * radius, 0, z * radius, x * width, 0, z * width);
    }
    paint(slot.mesh, COLORS[slot.kind], (quiet ? 0.20 : 0.64) * (1 - t));
  }
  function begin(kind, weapon, marker = true) {
    if (!permitted() || game.paused) return;
    active = kind; activeZone = game.player.zone; age = 0; airborne = !game.player.grounded;
    historyCount = 0; historyClock = 0; flight.userData.kind = kind;
    if (marker) groundRing(kind);
  }
  function itemUsed({ weapon } = {}) {
    if (!weapon || !permitted() || game.paused) return;
    if (weapon.use === 'glide') begin('glide', weapon, false);
    else if (weapon.use === 'bounce') {
      if (weapon.mode === 'climb') groundRing('climb'); // 成功架梯；還沒實際攀爬。
      else begin(weapon.mode === 'back' ? 'rocket' : 'bounce', weapon);
    }
  }
  function sample(dt) {
    historyClock += dt;
    if (!historyCount || historyClock >= 0.025) {
      history.copyWithin(3, 0, history.length - 3);
      const p = game.player.position; history[0] = p.x; history[1] = p.y; history[2] = p.z;
      historyCount = Math.min(UTILITY_FX_LIMITS.history, historyCount + 1); historyClock = 0;
    }
  }
  function trail(mesh, side, width, height, color, opacity) {
    const p = game.player.position, yaw = flight.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS, raw = u * Math.max(0, historyCount - 1), a = Math.floor(raw), b = Math.min(historyCount - 1, a + 1), f = raw - a;
      const dx = history[a * 3] * (1 - f) + history[b * 3] * f - p.x;
      const y = Math.max(-2.6, history[a * 3 + 1] * (1 - f) + history[b * 3 + 1] * f - p.y);
      const dz = history[a * 3 + 2] * (1 - f) + history[b * 3 + 2] * f - p.z;
      const curl = Math.sin(u * Math.PI * 2.5 + age * 3) * 0.09 * u, w = width * (1 - u);
      pair(mesh, i, c * dx - s * dz + side * (0.25 + curl), y + height, s * dx + c * dz,
        w, 0.04 * Math.sin(u * Math.PI), 0);
    }
    paint(mesh, color, opacity);
  }
  function drawFlight() {
    const p = game.player, quiet = reduced(), opacity = quiet ? 0.22 : 0.62;
    flight.visible = true; flight.position.copy(p.position);
    const facing = p.facing; flight.rotation.y = facing ? Math.atan2(facing.x, facing.z) : p.object3D?.rotation.y || 0;
    for (const mesh of ribbons) mesh.visible = false;
    rungs.visible = false;
    if (active === 'bounce') {
      for (let side = 0; side < (quiet ? 1 : 2); side++) trail(ribbons[side], side ? 1 : -1, quiet ? 0.055 : 0.12, 0.25, COLORS.bounce, opacity);
      if (!quiet) {
        for (let i = 0; i <= STEPS; i++) {
          const u = i / STEPS, angle = u * Math.PI * 3 - age * 4, r = 0.31 + u * 0.10, w = Math.sin(u * Math.PI) * 0.04;
          pair(ribbons[2], i, Math.sin(angle) * r, 0.12 + u * 0.9, Math.cos(angle) * r,
            Math.sin(angle) * w, 0.025, Math.cos(angle) * w);
        }
        paint(ribbons[2], COLORS.bounce, opacity * 0.6);
      }
    } else if (active === 'glide') {
      for (let side = 0; side < 2; side++) {
        const sign = side ? 1 : -1;
        for (let i = 0; i <= STEPS; i++) {
          const u = i / STEPS, w = Math.sin(u * Math.PI) * (quiet ? 0.035 : 0.085);
          pair(ribbons[side], i, sign * (0.38 + u * (quiet ? 0.7 : 1.25)), 1.18 + Math.sin(u * Math.PI) * 0.3,
            -u * 1.45, w * sign, w * 0.6, w * 0.4);
        }
        paint(ribbons[side], COLORS.glide, opacity * 0.85);
        if (!quiet) trail(ribbons[side + 2], sign * 1.8, 0.055, 1.1, COLORS.glide, opacity * 0.45);
      }
    } else if (active === 'rocket') {
      const length = quiet ? 0.42 : 1.05 + Math.sin(age * 24) * 0.08;
      for (let jet = 0; jet < (quiet ? 2 : 4); jet++) {
        const side = jet % 2 ? 1 : -1, inner = jet > 1;
        for (let i = 0; i <= STEPS; i++) {
          const u = i / STEPS, w = (inner ? 0.055 : 0.13) * (1 - u) * (0.85 + Math.sin(u * 8) * 0.15);
          pair(ribbons[jet], i, side * 0.19, 0.72 - u * length * (inner ? 0.65 : 1), -0.24,
            w, 0, inner ? w * 0.5 : w * -0.5);
        }
        paint(ribbons[jet], inner ? 0xffe4a6 : COLORS.rocket, opacity);
      }
      if (!quiet) trail(ribbons[4], 0, 0.10, 0.4, COLORS.rocket, opacity * 0.45);
    } else if (active === 'climb') {
      rungs.visible = true; rungs.material.opacity = quiet ? 0.17 : 0.42;
      for (let i = 0; i < UTILITY_FX_LIMITS.rungs; i++) {
        const y = (i * 0.27 + age * 0.65) % 2.16;
        dummy.position.set((i % 2 ? 1 : -1) * 0.32, y, 0.3);
        dummy.rotation.set(0, 0, 0); dummy.scale.set(quiet ? 0.10 : 0.18, 0.025, 0.035); dummy.updateMatrix();
        rungs.setMatrixAt(i, dummy.matrix);
      }
      rungs.instanceMatrix.needsUpdate = true;
    }
  }
  function update(dt) {
    if (!Number.isFinite(dt) || dt < 0 || disposed) return;
    const p = game.player;
    if (!permitted()) { clear(); return; }
    if (observedZone !== p.zone) { clear(); return; }
    if (activeZone && activeZone !== p.zone) { clear(); return; }
    if (game.paused) return;
    if (hasPrevious && (Math.hypot(p.position.x - previous.x, p.position.z - previous.z) > Math.max(1.2, dt * 18)
      || Math.abs(p.position.y - previous.y) > Math.max(1.8, dt * 45))) { clear(); return; }
    previous.copy(p.position); hasPrevious = true;
    const action = p.currentAction, weapon = game.inventory?.current;
    if (action !== lastAction) {
      if (action === 'fly' && weapon?.use === 'bounce' && weapon.mode === 'back') begin('rocket', weapon, false);
      else if (action === 'climb') begin('climb', weapon, false);
    }
    lastAction = action;
    for (const slot of rings) {
      if (!slot.mesh.visible) continue;
      slot.age += dt;
      if (slot.age >= slot.life) slot.mesh.visible = false;
      else drawRing(slot);
    }
    if (!active) return;
    age += dt; airborne ||= !p.grounded;
    const releasedGlide = active === 'glide' && game.input?.held && !game.input.held('Space');
    const leftAction = active === 'rocket' && action !== 'fly'
      || active === 'climb' && action !== 'climb'
      || active === 'glide' && action !== 'glide' && action !== 'fall' && age > 0.1;
    if ((p.grounded && (airborne || age > 0.14)) || releasedGlide || leftAction || action === 'die') {
      const landed = p.grounded && airborne, kind = active;
      active = ''; activeZone = null; flight.visible = false; historyCount = 0;
      if (landed) groundRing(kind, true);
      return;
    }
    sample(dt); drawFlight();
  }
  function listen(name, fn) { const off = game.events?.on(name, fn); if (typeof off === 'function') offs.push(off); }
  listen('item:used', itemUsed);
  for (const event of ['weapon:changed', 'zone:entered', 'player:fell', 'forge:open', 'altar:open']) listen(event, clear);
  for (const event of ['player:died', 'game:won', 'game:lost']) listen(event, () => { ended = true; clear(); });
  const onVisibility = () => { if (hidden()) clear(); };
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibility);
  return { root, update, clear,
    dispose() {
      if (disposed) return; disposed = true; clear();
      for (const off of offs) off();
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibility);
      root.traverse((node) => { node.geometry?.dispose(); node.material?.dispose(); }); root.removeFromParent();
    },
  };
}
