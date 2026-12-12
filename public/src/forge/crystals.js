// 魔晶：打倒怪物掉落、可以在祭壇換裝備。
// 這一支只負責「錢包 + 畫面 + 演出」，發武器與扣錢在 forge/index.js 的 buyItem。
import * as THREE from 'three';

export const CRYSTAL_DROP = {
  skeleton: 1,
  flyer: 1,
  blob: 2,
  ghost: 2,
  boss: 8,
};

export function crystalValue(monster) {
  const base = CRYSTAL_DROP[monster?.type] ?? 1;
  const bonus = monster?.tier ? Math.max(0, Number(monster.tier) - 1) : 0; // 越上面越好掉
  return base + bonus;
}

let game;
let root;
let walletEl;
let total = 0; // 這一場拿過的總數（結算用）
let balance = 0; // 現在身上有多少
let plunderEl;
let plunderText;
let plunderTimer = 0;
const flyers = [];
const bursts = [];
const projected = new THREE.Vector3();

export function initCrystals(g) {
  game = g;
  root = document.getElementById('hud-forge');
  buildWallet();
  buildPlunder();
  game.events.on('monster:died', ({ monster }) => drop(monster));
  // 魔晶飛出去的同時，腳下亮一圈光，一眼就知道這隻怪掉了東西
  game.events.on('monster:died', ({ monster }) => {
    if (monster?.position) burstAt(monster.position, monster.type === 'boss' ? 0xffd23f : 0x9be7ff);
  });
  game.events.on('game:won', hidePlunder);
}

export function getBalance() {
  return balance;
}

export function addCrystals(amount) {
  if (!amount) return;
  balance += amount;
  total += amount;
  syncWallet(true);
  game.events.emit('crystal:changed', { balance, delta: amount });
}

export function spendCrystals(amount) {
  if (amount > balance) return false;
  balance -= amount;
  syncWallet(false);
  game.events.emit('crystal:changed', { balance, delta: -amount });
  return true;
}

export function getTotalEarned() {
  return total;
}

function buildWallet() {
  walletEl = document.createElement('div');
  walletEl.className = 'f-wallet f-wallet-hud';
  walletEl.innerHTML = '<span class="f-gem">◆</span><b>0</b><small>魔晶</small>';
  root.appendChild(walletEl);
}

// 畫面中央右上：打怪掉落的「◆ +2」
function buildPlunder() {
  plunderEl = document.createElement('div');
  plunderEl.className = 'f-plunder';
  plunderEl.hidden = true;
  plunderText = document.createElement('span');
  plunderEl.appendChild(plunderText);
  root.appendChild(plunderEl);
}

function syncWallet(bump) {
  const b = walletEl.querySelector('b');
  b.textContent = String(balance);
  if (bump) {
    walletEl.classList.remove('f-wallet-bump');
    void walletEl.offsetWidth; // 重新觸發動畫
    walletEl.classList.add('f-wallet-bump');
  }
}

function hidePlunder() {
  plunderTimer = 0;
  plunderEl.hidden = true;
}

function drop(monster) {
  if (!monster) return;
  const amount = crystalValue(monster);
  addCrystals(amount);
  const at = new THREE.Vector3(monster.position.x, monster.position.y + Math.max(0.8, (monster.height || 1) * 0.8), monster.position.z);
  fliesOut(at, amount);
  showPlunder(amount);
  game.events.emit('crystal:gained', { amount, total: balance, monster });
}

// 魔晶從怪物身上飛到右上角的錢包：用一個 HTML 小圓片跟著鏡頭投影跑。
function fliesOut(at, amount) {
  const el = document.createElement('div');
  el.className = 'f-crystal-fly';
  el.textContent = '◆';
  root.appendChild(el);
  flyers.push({ el, from: at.clone(), amount, t: 0, life: 0.75 });
}

function showPlunder(amount) {
  plunderText.textContent = `◆ +${amount} 魔晶`;
  plunderEl.hidden = false;
  plunderEl.style.animation = 'none';
  void plunderEl.offsetWidth;
  plunderEl.style.animation = '';
  plunderTimer = 2.2;
}

// 每格更新：飛過去的魔晶、爆炸的光圈、右上角的提示倒數
export function updateCrystals(dt) {
  if (plunderTimer > 0) {
    plunderTimer -= dt;
    if (plunderTimer <= 0) plunderEl.hidden = true;
  }
  const camera = game.camera;
  const w = innerWidth;
  const h = innerHeight;
  for (let i = flyers.length - 1; i >= 0; i -= 1) {
    const f = flyers[i];
    f.t += dt;
    const k = Math.min(1, f.t / f.life);
    projected.copy(f.from).project(camera);
    const sx = (projected.x * 0.5 + 0.5) * w;
    const sy = (-projected.y * 0.5 + 0.5) * h;
    const tx = w - 120;
    const ty = 46;
    const x = sx + (tx - sx) * k;
    const y = sy + (ty - sy) * k - Math.sin(k * Math.PI) * 90; // 拋物線
    f.el.style.transform = `translate(${x}px, ${y}px) scale(${1 - k * 0.35})`;
    f.el.style.opacity = String(1 - k * k);
    if (k >= 1) {
      f.el.remove();
      flyers.splice(i, 1);
    }
  }
  for (let i = bursts.length - 1; i >= 0; i -= 1) {
    const b = bursts[i];
    b.t += dt;
    const k = Math.min(1, b.t / b.life);
    b.ring.scale.setScalar(0.5 + k * 3.2);
    b.ring.material.opacity = 0.8 * (1 - k);
    if (k >= 1) {
      b.ring.removeFromParent();
      b.ring.geometry.dispose();
      b.ring.material.dispose();
      bursts.splice(i, 1);
    }
  }
}

// 擊倒當下的地面光環：一眼就知道這隻怪掉了東西
export function burstAt(position, color = 0x9be7ff) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.35, 0.55, 32),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(position.x, position.y + 0.08, position.z);
  game.scene.add(ring);
  bursts.push({ ring, t: 0, life: 0.5 });
}
