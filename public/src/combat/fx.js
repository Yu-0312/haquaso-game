// 乙：特效。粒子、地面光圈、鏡頭震動、打擊停頓、屬性顏色。
import * as THREE from 'three';
import { createMeleeSpectacle, MELEE_SPECTACLE_LIMIT } from './melee-spectacle.js';

const MAX_PARTICLES = 640;
export const FX_LIMITS = Object.freeze({ particles: MAX_PARTICLES, rings: 24, trails: 12, accents: 12, projectileTrails: 16, meleeSpectacles: MELEE_SPECTACLE_LIMIT });

let game;
let points;
let posAttr;
let colAttr;
let next = 0;
// 每顆粒子的狀態（用陣列存，避免每格產生新物件）
const vel = new Float32Array(MAX_PARTICLES * 3);
const base = new Float32Array(MAX_PARTICLES * 3); // 原本的顏色，淡出時乘上剩餘壽命
const life = new Float32Array(MAX_PARTICLES);
const maxLife = new Float32Array(MAX_PARTICLES);
const gravity = new Float32Array(MAX_PARTICLES);
const shapes = new Float32Array(MAX_PARTICLES);
const sizes = new Float32Array(MAX_PARTICLES);
const angles = new Float32Array(MAX_PARTICLES);
const fades = new Float32Array(MAX_PARTICLES);
const rings = []; // { mesh, t, life, from, to }
const trails = [];
const accents = [];
const projectileTrails = [];
let nextRing = 0, nextTrail = 0;
let nextAccent = 0, nextProjectileTrail = 0;
let meleeSpectacle;
const RIBBON_STEPS = 24, HISTORY_POINTS = 14;
const trailPoint = new THREE.Vector3();
const ribbonSide = new THREE.Vector3();
const ribbonView = new THREE.Vector3();
const ribbonTangent = new THREE.Vector3();
const scratchColor = new THREE.Color();
const TRAIL_OPTIONS = { count: 2, speed: 0.5, up: 0.4, grav: 0, lifeTime: 0.3 };
let spawnDirty = false; // 形狀、大小只在粒子生成或覆寫時改變
let trauma = 0; // 鏡頭震動的強度，會自己慢慢變小
const shakeDirection = new THREE.Vector3();
let shakePhase = 0;
let shakeDecay = 2.8; // 每秒衰減多少；每次震動重新算，保證單次不超過約 0.25 秒
let motionPreference;
const reducedMotion = () => Boolean(motionPreference?.matches);
let forgeOpen = false;
let stopTimer = null;
const cinematicPauses = new Set();
let terminalPause = false;

// 形狀編號供同一批次的粒子著色器使用；每種元素各有主色、副色與移動方式。
function profile(key, primary, secondary, shape, match) {
  return Object.freeze({ key, primary: new THREE.Color(primary), secondary: new THREE.Color(secondary), shape, match });
}
export const ELEMENTS = Object.freeze([
  profile('火', 0xff5a1f, 0xffdc69, 1, /火|炎|焰|熱|爆|fire|flame/i),
  profile('水', 0x359aff, 0xc0f5ff, 2, /水|海|潮|water/i),
  profile('雷', 0xffdc3d, 0xf9f1ff, 3, /雷|電|thunder|lightning|electric/i),
  profile('風', 0x93ffd0, 0xe8fff5, 4, /風|氣|wind|air/i),
  profile('草', 0x62d64a, 0xd7f582, 5, /草|木|花|葉|植|grass|plant|wood/i),
  profile('鋼', 0xc8d9ed, 0xffffff, 6, /鋼|鐵|金屬|銀|steel|metal|iron/i),
  profile('冰', 0x8bdfff, 0xe8fbff, 7, /冰|雪|霜|凍|ice|frost/i),
  profile('毒', 0x9be33a, 0x7a3fd0, 8, /毒|poison|toxic/i),
  profile('酸', 0xd6f03a, 0xfaffb0, 2, /酸|蝕|acid/i),
  profile('暗', 0x6a3fc4, 0x1d1238, 8, /暗|影|夜|dark|shadow/i),
  profile('光', 0xfff3a8, 0xffffff, 3, /光|閃耀|聖|light|holy/i),
  profile('音', 0xff8fd0, 0xfff0fa, 4, /音|聲|響|sound|sonic/i),
  profile('土', 0xb98a52, 0xe6cfa0, 6, /土|岩|石|沙|砂|earth|rock|sand/i),
  profile('時', 0x4fd8c8, 0xe0fffa, 4, /時間|時空|鐘|錶|time/i),
  profile('黏', 0xff9ec4, 0xfff0c8, 2, /甜|糖|黏|膠|蜜|sweet|sticky/i),
  profile('星', 0x7f8cff, 0xfff6c0, 8, /星|宇宙|隕|銀河|star|cosmic/i),
  profile('幸運', 0xffc928, 0xfff4b8, 6, /幸運|好運|財|錢|幣|luck|fortune/i),
  profile('愛', 0xff6f9c, 0xffd8e6, 8, /愛|療|癒|暖心|love|heal/i),
  profile('輕巧', 0x9fe4ff, 0xffffff, 4, /輕|巧|swift|nimble/i),
  profile('魔法', 0xb879ff, 0xffb7ef, 8, /魔|咒|magic/i),
]);
const GENERIC = profile('通用', 0xffffff, 0xe4eaff, 0, /$^/);
const BARE = profile('無', 0xfff4d6, 0xfff4d6, 0, /$^/);
export function elementProfile(element) {
  const text = String(element || '');
  if (!text || text === '無') return BARE;
  // 精確名稱優先；複合屬性採表中第一個符合的關鍵字。
  return ELEMENTS.find((entry) => entry.key === text) || ELEMENTS.find((entry) => entry.match.test(text)) || GENERIC;
}
export function elementColor(element) { return elementProfile(element).primary; }
export function elementBurst(at, element, options) {
  const entry = elementProfile(element);
  burst(at, entry.primary, options, entry);
}

// 畫一張中間亮、邊緣透明的圓形貼圖（粒子和魔法球共用）
let glowTexture = null;
export function getGlowTexture() {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.8)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

export function initFx(g) {
  clearTimeout(stopTimer); stopTimer = null; stopUntil = 0;
  cinematicPauses.clear(); terminalPause = false; forgeOpen = false;
  game = g;
  motionPreference = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const geo = new THREE.BufferGeometry();
  posAttr = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3).fill(-1000), 3);
  colAttr = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', colAttr);
  geo.setAttribute('shape', new THREE.BufferAttribute(shapes, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('size', new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('angle', new THREE.BufferAttribute(angles, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('fade', new THREE.BufferAttribute(fades, 1).setUsage(THREE.DynamicDrawUsage));
  points = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { pointScale: { value: 400 } },
      vertexShader: `attribute vec3 color; attribute float shape; attribute float size; attribute float angle; attribute float fade;
        uniform float pointScale; varying vec3 tint; varying float kind; varying float turn; varying float alpha;
        void main(){tint=color;kind=shape;turn=angle;alpha=fade;vec4 p=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*p;gl_PointSize=clamp(size*pointScale/max(1.,-p.z),1.,72.);}`,
      fragmentShader: `varying vec3 tint; varying float kind; varying float turn; varying float alpha;
        void main(){vec2 q=(gl_PointCoord-.5)*2.;q=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*q;
        float r=length(q);float a=1.-smoothstep(.15,1.,r);
        if(kind>.5&&kind<1.5){a=1.-smoothstep(.25,.7,length(q*vec2(2.,.8)));}
        else if(kind<2.5&&kind>1.5){a=1.-smoothstep(.45,.65,length(vec2(q.x*(1.4+q.y*.5),q.y)));}
        else if(kind<3.5&&kind>2.5){float zig=abs(fract((q.y+1.)*1.5)*2.-1.)*.6-.3;a=(1.-smoothstep(.07,.16,abs(q.x-zig)))*step(abs(q.y),.92);}
        else if(kind<4.5&&kind>3.5){a=(1.-smoothstep(.06,.15,abs(r-.72)))*smoothstep(-.5,.1,q.x);}
        else if(kind<5.5&&kind>4.5){a=1.-smoothstep(.45,.6,abs(q.x)*1.5+q.y*q.y);}
        else if(kind<6.5&&kind>5.5){a=(1.-smoothstep(.06,.16,abs(q.x)))*(1.-smoothstep(.6,.95,abs(q.y)));}
        else if(kind<7.5&&kind>6.5){a=1.-smoothstep(.65,.82,abs(q.x)*1.4+abs(q.y));}
        else if(kind>7.5){float star=.48+.27*cos(5.*atan(q.y,q.x));a=1.-smoothstep(star,star+.09,r);}
        gl_FragColor=vec4(tint,a*alpha);
        #include <colorspace_fragment>
        }`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 10;
  game.scene.add(points);
  const ringGeometry = new THREE.RingGeometry(0.82, 1, 40);
  for (let i = 0; i < FX_LIMITS.rings; i += 1) {
    const mesh = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    mesh.visible = false; mesh.renderOrder = 11; game.scene.add(mesh);
    rings.push({ mesh, t: 0, life: 0, from: 0, to: 0, opacity: 0 });
  }
  for (let i = 0; i < FX_LIMITS.trails; i += 1) {
    const mesh = makeRibbon(RIBBON_STEPS);
    mesh.name = 'c-melee-ribbon';
    mesh.visible = false; mesh.renderOrder = 10; game.scene.add(mesh);
    trails.push({ mesh, origin: new THREE.Vector3(), age: 1, life: 0.4, yaw: 0, element: '', next: 0, smash: false, radius: 2.4 });
  }
  initAccents();
  game.events.on('player:attack', ({ weapon, origin, facing }) => {
    if (weapon.id === 'fist' || weapon.effect === 'heal') return;
    if (weapon.attackStyle === 'magic') {
      trailPoint.set(origin.x + facing.x * 0.8, origin.y + 0.9, origin.z + facing.z * 0.8);
      skillFx(trailPoint, weapon.element || '魔法', { kind: 'cast', scale: 0.8 });
      return;
    }
    if (!['smash', 'slash'].includes(weapon.attackStyle)) return;
    meleeSpectacle.attack(weapon, origin, facing);
    const trail = trails[nextTrail]; nextTrail = (nextTrail + 1) % trails.length;
    trail.origin.copy(origin); trail.yaw = Math.atan2(facing.x, facing.z); trail.element = weapon.element;
    trail.smash = weapon.attackStyle === 'smash'; trail.age = 0; trail.next = 0;
    trail.life = reducedMotion() ? 0.2 : trail.smash ? 0.34 : 0.42;
    trail.radius = 2.4 + Math.min(0.6, Math.max(0, weapon.reach || 0));
    trail.mesh.material.uniforms.tint.value.copy(elementColor(weapon.element)); trail.mesh.visible = true;
    trail.mesh.material.uniforms.opacity.value = 0;
  });
  game.events.on('altar:open', () => {
    forgeOpen = true;
  });
  game.events.on('altar:close', () => {
    forgeOpen = false;
  });
  for (const event of ['game:won', 'game:lost', 'player:died']) {
    game.events.on(event, () => { terminalPause = true; });
  }
}

function makeRibbon(steps) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((steps + 1) * 6), 3).setUsage(THREE.DynamicDrawUsage));
  const uv = new Float32Array((steps + 1) * 4), indices = [];
  for (let i = 0; i <= steps; i += 1) {
    uv.set([i / steps, 0, i / steps, 1], i * 4);
    if (i < steps) { const n = i * 2; indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { tint: { value: new THREE.Color() }, opacity: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 tint;uniform float opacity;varying vec2 vUv;
      void main(){float edge=1.-abs(vUv.y*2.-1.);float core=pow(edge,9.);
      float tail=smoothstep(0.,.22,vUv.x);gl_FragColor=vec4(mix(tint,vec3(1.),core*.7),pow(edge,.65)*tail*opacity);
      #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

// 所有新演出幾何只在初始化建立；池滿時覆寫最舊展示，不影響傷害或飛行物。
function initAccents() {
  const root = new THREE.Group(); root.name = 'c-spectacle'; game.scene.add(root);
  const columnGeometry = new THREE.CylinderGeometry(0.22, 0.8, 1, 18, 1, true);
  const haloGeometry = new THREE.TorusGeometry(1, 0.025, 4, 48);
  const path = [];
  for (let i = 0; i <= 48; i += 1) {
    const u = i / 48, a = u * Math.PI * 3;
    path.push(new THREE.Vector3(Math.sin(a) * (0.9 - u * 0.35), u, Math.cos(a) * (0.9 - u * 0.35)));
  }
  const spiralGeometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path), 64, 0.035, 4, false);
  for (let i = 0; i < FX_LIMITS.accents; i += 1) {
    const group = new THREE.Group(); group.name = 'c-element-accent'; group.visible = false;
    const body = new THREE.Mesh(columnGeometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { tint: { value: new THREE.Color() }, opacity: { value: 0 }, time: { value: 0 } },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 tint;uniform float opacity;uniform float time;varying vec2 vUv;
        void main(){float streak=.4+.6*pow(.5+.5*sin(vUv.x*37.7+vUv.y*11.-time*12.),3.);
        float fade=sin(vUv.y*3.14159);gl_FragColor=vec4(mix(tint,vec3(1.),(1.-vUv.y)*.2),streak*fade*opacity);
        #include <colorspace_fragment>
        }`,
    }));
    const materials = [];
    for (let j = 0; j < 4; j += 1) materials.push(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    const helix = new THREE.Mesh(spiralGeometry, materials[0]);
    const echo = new THREE.Mesh(spiralGeometry, materials[1]);
    const halo = new THREE.Mesh(haloGeometry, materials[2]);
    const crown = new THREE.Mesh(haloGeometry, materials[3]);
    halo.rotation.x = crown.rotation.x = -Math.PI / 2;
    group.add(body, helix, echo, halo, crown);
    group.traverse((node) => { node.renderOrder = 10; });
    root.add(group);
    accents.push({ group, body, helix, echo, halo, crown, materials, age: 0, life: 0, charge: 0, scale: 1, element: '', kind: '', fired: false });
  }
  for (let i = 0; i < FX_LIMITS.projectileTrails; i += 1) {
    const mesh = makeRibbon(HISTORY_POINTS - 1);
    mesh.name = 'c-projectile-ribbon'; mesh.visible = false; mesh.renderOrder = 10; root.add(mesh);
    projectileTrails.push({ mesh, history: new Float32Array(HISTORY_POINTS * 3), generation: 0, active: false, fade: 0, width: 0.15 });
  }
  meleeSpectacle = createMeleeSpectacle({ parent: root, groundHeight: (x, z) => game.world.groundHeight(x, z), elementProfile, reducedMotion });
}

export function skillFx(at, element, { kind = 'impact', scale = 1, direction } = {}) {
  if (!accents.length) return; // 純規則 harness 未初始化畫面時維持原有測試入口。
  const slot = accents[nextAccent]; nextAccent = (nextAccent + 1) % accents.length;
  slot.group.position.copy(at);
  if (kind !== 'cast') {
    const y = game.world.groundHeight(at.x, at.z);
    if (Number.isFinite(y)) slot.group.position.y = y + 0.06;
  }
  slot.group.visible = true; slot.group.userData.kind = kind;
  slot.kind = kind; slot.element = element; slot.scale = Math.min(2.5, Math.max(0.35, scale));
  slot.age = 0; slot.life = kind === 'finish' ? 1.05 : kind === 'vortex' ? 0.9 : kind === 'cast' ? 0.45 : 0.62;
  slot.charge = kind === 'finish' ? 0.16 : kind === 'weak' ? 0.055 : 0.025; slot.fired = false;
  const profile = elementProfile(element);
  slot.body.material.uniforms.tint.value.copy(profile.primary);
  slot.body.material.uniforms.opacity.value = 0;
  for (let i = 0; i < slot.materials.length; i += 1) {
    slot.materials[i].color.copy(i % 2 ? profile.secondary : profile.primary);
    slot.materials[i].opacity = 0;
  }
  if (direction) shake(kind === 'weak' ? 0.5 : 0.2, direction);
}

function updateAccents(dt) {
  const reduced = reducedMotion();
  for (const slot of accents) {
    if (!slot.group.visible) continue;
    slot.age += dt;
    if (slot.age >= slot.life) { slot.group.visible = false; continue; }
    const charge = slot.age < slot.charge;
    const t = Math.max(0, (slot.age - slot.charge) / (slot.life - slot.charge));
    const bloom = charge ? 0.18 : Math.min(1, t * 9);
    const fade = charge ? 0.5 : (1 - t) * (1 - t);
    const vortex = slot.kind === 'vortex', cast = slot.kind === 'cast';
    const strong = slot.kind === 'finish' ? 2.1 : slot.kind === 'weak' || slot.kind === 'burst' ? 1.4 : 1;
    const width = slot.scale * (0.3 + bloom * (vortex ? 1.6 : strong));
    const height = reduced ? 0.25 : slot.scale * (cast ? 1.5 : vortex ? 2.7 : 3.4 * strong) * (0.15 + bloom * 0.85);
    slot.body.visible = !reduced;
    slot.body.scale.set(width, height, width); slot.body.position.y = height * 0.5;
    slot.body.material.uniforms.opacity.value = fade * (cast || vortex ? 0.2 : 0.55);
    slot.body.material.uniforms.time.value = slot.age;
    slot.helix.visible = slot.echo.visible = !reduced;
    slot.helix.scale.set(width, height, width); slot.echo.scale.copy(slot.helix.scale);
    slot.helix.rotation.y = slot.age * (vortex ? -8 : 7);
    slot.echo.rotation.y = slot.helix.rotation.y + Math.PI;
    slot.halo.scale.setScalar(width * (1 + t * 0.6)); slot.halo.position.y = 0.03;
    slot.crown.scale.setScalar(width * (charge ? 1.5 : 0.6 + t));
    slot.crown.position.y = reduced ? 0.08 : height * (cast ? 0.55 : 0.35);
    for (let i = 0; i < slot.materials.length; i += 1) slot.materials[i].opacity = fade * (reduced ? 0.24 : i < 2 ? 0.75 : 0.9);
    if (!charge && !slot.fired) {
      slot.fired = true;
      if (slot.kind !== 'cast' && !reduced) {
        trailPoint.copy(slot.group.position); trailPoint.y += 0.35;
        elementBurst(trailPoint, slot.element, { count: slot.kind === 'finish' ? 36 : 16, speed: 3.8 * strong, up: 3, lifeTime: 0.5 });
        ring(slot.group.position, elementColor(slot.element), { from: 0.25, to: width * 2.3, lifeTime: 0.45, opacity: 0.6 });
      }
    }
  }
}

export function beginProjectileTrail(at, element, magic = false) {
  if (!projectileTrails.length) return -1;
  const index = nextProjectileTrail; nextProjectileTrail = (nextProjectileTrail + 1) % projectileTrails.length;
  const slot = projectileTrails[index]; slot.generation += 1; slot.active = true; slot.fade = 1;
  slot.width = magic ? 0.24 : 0.13; slot.mesh.visible = !reducedMotion();
  slot.mesh.material.uniforms.tint.value.copy(elementColor(element || (magic ? '魔法' : '無')));
  slot.mesh.material.uniforms.opacity.value = 0;
  for (let i = 0; i < HISTORY_POINTS; i += 1) slot.history.set([at.x, at.y, at.z], i * 3);
  return slot.generation * FX_LIMITS.projectileTrails + index;
}

export function moveProjectileTrail(handle, at, ended = false) {
  if (handle < 0) return;
  const index = handle % FX_LIMITS.projectileTrails, slot = projectileTrails[index];
  if (!slot || Math.floor(handle / FX_LIMITS.projectileTrails) !== slot.generation) return;
  slot.history.copyWithin(3, 0, slot.history.length - 3);
  slot.history[0] = at.x; slot.history[1] = at.y; slot.history[2] = at.z;
  if (ended) slot.active = false;
}

function updateProjectileTrails(dt) {
  for (const slot of projectileTrails) {
    if (slot.fade <= 0) continue;
    if (!slot.active) slot.fade = Math.max(0, slot.fade - dt * 5);
    slot.mesh.visible = slot.fade > 0 && !reducedMotion();
    if (!slot.mesh.visible) continue;
    const p = slot.mesh.geometry.attributes.position, history = slot.history;
    for (let i = 0; i < HISTORY_POINTS; i += 1) {
      const j = (HISTORY_POINTS - 1 - i) * 3, neighbor = Math.max(0, j - 3);
      ribbonTangent.set(history[neighbor] - history[j], history[neighbor + 1] - history[j + 1], history[neighbor + 2] - history[j + 2]);
      if (ribbonTangent.lengthSq() < 0.00001) ribbonTangent.set(0, 0, 1);
      ribbonView.set(game.camera.position.x - history[j], game.camera.position.y - history[j + 1], game.camera.position.z - history[j + 2]);
      ribbonSide.crossVectors(ribbonTangent, ribbonView);
      if (ribbonSide.lengthSq() < 0.00001) ribbonSide.set(1, 0, 0);
      ribbonSide.normalize().multiplyScalar(slot.width * (0.12 + i / HISTORY_POINTS * 0.88) * slot.fade);
      p.setXYZ(i * 2, history[j] - ribbonSide.x, history[j + 1] - ribbonSide.y, history[j + 2] - ribbonSide.z);
      p.setXYZ(i * 2 + 1, history[j] + ribbonSide.x, history[j + 1] + ribbonSide.y, history[j + 2] + ribbonSide.z);
    }
    p.needsUpdate = true; slot.mesh.material.uniforms.opacity.value = slot.fade * 0.9;
  }
}

// 從某一點噴出一團粒子
export function burst(at, color, { count = 18, speed = 4, up = 1.5, spread = 1, grav = 9, lifeTime = 0.55, dir = null } = {}, element = null) {
  const c = color instanceof THREE.Color ? color : scratchColor.set(color);
  for (let n = 0; n < Math.min(count, reducedMotion() ? 12 : MAX_PARTICLES); n += 1) {
    spawnDirty = true;
    const i = next;
    next = (next + 1) % MAX_PARTICLES;
    // 隨機方向；有給 dir 的話偏向那個方向（被彈開的火花用）
    let x = Math.random() * 2 - 1;
    let y = Math.random() * 2 - 1;
    let z = Math.random() * 2 - 1;
    const len = Math.hypot(x, y, z) || 1;
    x /= len;
    y /= len;
    z /= len;
    if (dir) {
      x = dir.x + x * spread;
      y = dir.y + y * spread;
      z = dir.z + z * spread;
    }
    const s = speed * (0.4 + Math.random() * 0.8);
    vel[i * 3] = x * s;
    vel[i * 3 + 1] = y * s + up;
    vel[i * 3 + 2] = z * s;
    posAttr.setXYZ(i, at.x, at.y, at.z);
    // 顏色稍微亂一點，看起來比較自然
    const k = 0.75 + Math.random() * 0.4;
    const tint = element && n % 3 === 0 ? element.secondary : c;
    base[i * 3] = tint.r * k;
    base[i * 3 + 1] = tint.g * k;
    base[i * 3 + 2] = tint.b * k;
    maxLife[i] = lifeTime * (0.6 + Math.random() * 0.8);
    life[i] = maxLife[i];
    gravity[i] = grav;
    shapes[i] = element?.shape || 0;
    sizes[i] = shapes[i] === 3 || shapes[i] === 4 ? 0.75 : shapes[i] ? 0.38 : 0.28;
    angles[i] = Math.random() * Math.PI * 2;
    fades[i] = 1;
    if (shapes[i] === 1) { vel[i * 3] *= 0.35; vel[i * 3 + 2] *= 0.35; vel[i * 3 + 1] = Math.abs(y * s) * 0.4 + 1.5; gravity[i] = -0.7; angles[i] = 0; }
    if (shapes[i] === 4 || shapes[i] === 5 || shapes[i] === 8) gravity[i] *= 0.12;
  }
}

// 地上或空中一圈往外擴散的光環
export function ring(at, color, { from = 0.3, to = 2.2, lifeTime = 0.35, flat = true, opacity = 0.9 } = {}) {
  const r = rings[nextRing]; nextRing = (nextRing + 1) % rings.length;
  const mesh = r.mesh;
  mesh.visible = true; mesh.material.color.set(color); mesh.material.opacity = opacity;
  mesh.rotation.set(0, 0, 0);
  mesh.position.copy(at);
  if (flat) mesh.rotation.x = -Math.PI / 2;
  else mesh.lookAt(game.camera.position);
  mesh.scale.setScalar(from);
  mesh.renderOrder = 11;
  r.t = 0; r.life = lifeTime; r.from = from; r.to = to; r.opacity = opacity;
}

// 鏡頭震動。amount 大約 0.2（輕）到 0.6（重）
export function shake(amount, direction) {
  if (reducedMotion()) return;
  if (amount >= trauma) {
    if (direction) shakeDirection.set(direction.x, direction.y || 0, direction.z).normalize();
    else shakeDirection.set(0, 0, 0);
    shakePhase = 0;
  }
  trauma = Math.min(0.9, Math.max(trauma, amount));
  shakeDecay = Math.max(2.8, trauma / 0.24);
}

// 打擊停頓：讓整個遊戲停一下下。用 game.paused（鍛造台開著時不動它）。
// 已經在停頓中又叫一次（例如打中弱點同時打死），就延長到比較晚結束的那個。
let stopUntil = 0;
// 完整短演出持有暫停權；弱點 hitstop 到期不能提前解除，鍛造與結算仍優先。
export function acquireCinematicPause() {
  if (forgeOpen || terminalPause) return null;
  const now = performance.now();
  if (game.paused && stopUntil <= now && cinematicPauses.size === 0) return null;
  const owner = game;
  const token = Symbol('finisher');
  cinematicPauses.add(token);
  game.paused = true;
  return () => {
    if (!cinematicPauses.delete(token) || game !== owner) return;
    if (!cinematicPauses.size && !forgeOpen && !terminalPause && stopUntil <= performance.now()) game.paused = false;
  };
}

export function hitstop(seconds) {
  if (forgeOpen || terminalPause || cinematicPauses.size) return;
  const now = performance.now();
  const stoppedByUs = stopUntil > now;
  if (game.paused && !stoppedByUs) return; // 別人暫停的（例如鍛造台），不要碰
  const until = Math.max(stopUntil, now + seconds * 1000);
  if (until === stopUntil) return;
  stopUntil = until;
  game.paused = true;
  clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    stopUntil = 0;
    // 停頓期間如果玩家打開了鍛造台，就不要幫它解除暫停
    if (!forgeOpen && !terminalPause && !cinematicPauses.size) game.paused = false;
  }, until - now);
}

// realDt：沒被清場慢動作放慢的時間，只給鏡頭震動用（慢動作時震動不能跟著拖長）
export function updateFx(dt, realDt = dt) {
  points.material.uniforms.pointScale.value = (typeof innerHeight === 'number' ? innerHeight : 800) * Math.min(game.renderer?.getPixelRatio?.() || 1, 2) * 0.5;
  // 曲線帶直接改預配置頂點，留下連續刀光；不是每格新增獨立扇形或 geometry。
  for (const trail of trails) {
    if (trail.age >= trail.life) continue;
    trail.age += dt;
    const t = Math.min(1, trail.age / trail.life);
    const head = Math.min(1, t / 0.64), span = (reducedMotion() ? 0.55 : 1.65) * Math.min(1, t * 8);
    const positions = trail.mesh.geometry.attributes.position;
    for (let i = 0; i <= RIBBON_STEPS; i += 1) {
      const u = i / RIBBON_STEPS, angle = -1.2 + head * 2.55 - (1 - u) * span;
      const width = (reducedMotion() ? 0.12 : 0.32) * Math.sin(Math.PI * (0.08 + u * 0.84));
      for (let edge = 0; edge < 2; edge += 1) {
        const r = trail.radius + (edge ? width : -width);
        let x, y, z;
        if (trail.smash) {
          const pitch = 0.2 + head * 2.1 - (1 - u) * span;
          const forward = 0.6 + Math.sin(pitch) * r * 0.7;
          x = Math.sin(trail.yaw) * forward; z = Math.cos(trail.yaw) * forward;
          y = 1.7 + Math.cos(pitch) * r * 0.65;
        } else {
          x = Math.sin(trail.yaw + angle) * r; z = Math.cos(trail.yaw + angle) * r;
          y = 1.15 + Math.sin(angle) * 0.48 + (edge ? 0.045 : -0.045);
        }
        positions.setXYZ(i * 2 + edge, trail.origin.x + x, trail.origin.y + y, trail.origin.z + z);
        if (i === RIBBON_STEPS && edge === 0) trailPoint.set(trail.origin.x + x, trail.origin.y + y, trail.origin.z + z);
      }
    }
    positions.needsUpdate = true;
    trail.mesh.material.uniforms.opacity.value = (1 - t * t) * (reducedMotion() ? 0.4 : 0.95);
    if (trail.age >= trail.next) { trail.next = trail.age + 0.025; elementBurst(trailPoint, trail.element, TRAIL_OPTIONS); }
    if (t >= 1) trail.mesh.visible = false;
  }
  updateAccents(dt);
  meleeSpectacle.update(dt);
  updateProjectileTrails(dt);
  // 閒置時不重傳粒子資料；到期那一格仍須傳送透明與藏起的位置。
  let particlesChanged = spawnDirty;
  let anglesChanged = spawnDirty;
  for (let i = 0; i < MAX_PARTICLES; i += 1) {
    if (life[i] <= 0) continue;
    particlesChanged = true;
    life[i] -= dt;
    if (life[i] <= 0) {
      posAttr.setXYZ(i, 0, -1000, 0);
      colAttr.setXYZ(i, 0, 0, 0);
      fades[i] = 0;
      continue;
    }
    vel[i * 3 + 1] -= gravity[i] * dt;
    if (shapes[i] === 4 || shapes[i] === 5) {
      const x = vel[i * 3], z = vel[i * 3 + 2];
      vel[i * 3] -= z * dt * 2; vel[i * 3 + 2] += x * dt * 2;
    }
    if (shapes[i] > 1 && dt !== 0) {
      angles[i] += dt * (shapes[i] === 3 ? 12 : 2.5);
      anglesChanged = true;
    }
    // 一點空氣阻力
    const drag = 1 - Math.min(1, 2.2 * dt);
    vel[i * 3] *= drag;
    vel[i * 3 + 2] *= drag;
    const x = posAttr.getX(i) + vel[i * 3] * dt;
    const z = posAttr.getZ(i) + vel[i * 3 + 2] * dt;
    let y = posAttr.getY(i) + vel[i * 3 + 1] * dt;
    const ground = game.world.groundHeight(x, z);
    if (Number.isFinite(ground) && y < ground + 0.03) {
      // 碰到所在平台或石階的地面彈一下；懸崖外繼續掉落
      y = ground + 0.03;
      vel[i * 3 + 1] *= -0.35;
    }
    posAttr.setXYZ(i, x, y, z);
    const k = life[i] / maxLife[i];
    fades[i] = k;
    colAttr.setXYZ(i, base[i * 3] * k, base[i * 3 + 1] * k, base[i * 3 + 2] * k);
  }
  if (particlesChanged) {
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    points.geometry.attributes.fade.needsUpdate = true;
  }
  if (spawnDirty) {
    points.geometry.attributes.shape.needsUpdate = true;
    points.geometry.attributes.size.needsUpdate = true;
  }
  if (anglesChanged) points.geometry.attributes.angle.needsUpdate = true;
  spawnDirty = false;

  // 光環
  for (let i = rings.length - 1; i >= 0; i -= 1) {
    const r = rings[i];
    if (!r.mesh.visible) continue;
    r.t += dt;
    const k = Math.min(1, r.t / r.life);
    r.mesh.scale.setScalar(r.from + (r.to - r.from) * (1 - (1 - k) * (1 - k)));
    r.mesh.material.opacity = r.opacity * (1 - k);
    if (k >= 1) {
      r.mesh.visible = false;
    }
  }

  // 鏡頭震動：甲每一格都會重新設定鏡頭位置，所以這裡直接加上偏移就好，不會累積
  if (reducedMotion()) trauma = 0;
  if (trauma > 0) {
    shakePhase += realDt;
    const s = Math.min(0.22, trauma * trauma * 0.4); // 幅度加大（原本 0.2 / 0.28），一般命中也看得出來
    const recoil = Math.cos(shakePhase * 42) * s;
    game.camera.position.x += shakeDirection.x * recoil + Math.sin(shakePhase * 73) * s * 0.32;
    game.camera.position.y += shakeDirection.y * recoil + Math.sin(shakePhase * 91 + 1) * s * 0.45;
    game.camera.position.z += shakeDirection.z * recoil + Math.cos(shakePhase * 67) * s * 0.32;
    trauma = Math.max(0, trauma - realDt * shakeDecay);
  }
}
