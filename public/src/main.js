// 共用檔案：只有隊長（丙）可以改。
// 啟動順序：world（甲）→ forge（丙）→ combat（乙）。每一格的更新順序也是這樣。
// 三個模組都只匯出 init(game) 和 update(dt)，彼此不直接 import，全部透過 game 物件和事件溝通。
import * as THREE from 'three';
import { game } from './core/game.js';
import { createInput } from './core/input.js';
import { initPause } from './core/pause.js';
import { initBridge } from './core/bridge.js';
import * as world from './world/index.js';
import * as forge from './forge/index.js';
import * as combat from './combat/index.js';
import * as quiz from './quiz/index.js';
import * as audio from './audio/index.js';
import * as intro from './intro/index.js';

const canvas = document.getElementById('game-canvas');

function showFatal(where, err) {
  console.error(`[${where}]`, err);
  const box = document.getElementById('fatal');
  box.hidden = false;
  box.textContent = `遊戲啟動失敗（${where}）\n\n${err && err.stack ? err.stack : err}`;
}

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  game.renderer.setSize(w, h, false);
  game.camera.aspect = w / h;
  game.camera.updateProjectionMatrix();
}

async function start() {
  game.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  game.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  game.renderer.shadowMap.enabled = true;
  // 電影式色調映射：把過亮、過鮮的顏色壓下來，暗部留得住，畫面不會像塑膠玩具
  game.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  game.renderer.toneMapping = THREE.AgXToneMapping;
  game.renderer.toneMappingExposure = 1.0;
  game.scene = new THREE.Scene();
  game.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500);
  game.input = createInput(canvas);
  resize();
  addEventListener('resize', resize);

  for (const [name, mod] of [['world', world], ['forge', forge], ['combat', combat]]) {
    try {
      await mod.init(game);
    } catch (err) {
      showFatal(`${name}.init`, err);
      return;
    }
  }

  // 回報進度給 LevelVest（打完一層、打贏魔王時寫 localStorage；單獨開遊戲時只是無害的寫入）
  initBridge(game);

  await audio.init(game);
  await intro.init(game);
  // 放在全部模組之後：這時 game.paused 已經是開場設好的值，暫停層也會蓋在其他介面上面
  initPause(game);

  // 方便在瀏覽器主控台和自動測試裡查看狀態
  window.game = game;

  let last = performance.now();
  let failed = false;
  game.renderer.setAnimationLoop((now) => {
    if (failed) return;
    // 分頁切走再回來時 dt 會很大，限制在 0.05 秒以內
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    try {
      intro.update(dt);
      // 打題的倒數要在暫停中繼續跑，所以放在 game.paused 外面（玩家自己按 Esc 的暫停不算）
      if (!game.userPaused) quiz.updateQuiz(dt);
      if (!game.paused) {
        game.time += dt;
        world.update(dt);
        combat.update(dt);
      }
      forge.update(dt);
      audio.update(dt);
      // 甲如果要加描邊之類的後製，設定 game.customRender 就會改用它來畫
      if (game.customRender) game.customRender();
      else game.renderer.render(game.scene, game.camera);
    } catch (err) {
      failed = true;
      showFatal('update', err);
    }
    game.input.endFrame();
  });
}

start().catch((err) => showFatal('start', err));
