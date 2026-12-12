// 本機驗證：node public/src/audio/audio-check.cjs（需要時自動加上 VM 模組旗標）
// 以 DOM／Web Audio 替身檢查混音與事件行為；不能取代瀏覽器試聽。
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(name, fn, capture = false) {
    const list = this.listeners.get(name) || [];
    list.push({ fn, capture: capture === true || Boolean(capture?.capture) });
    this.listeners.set(name, list);
  }
  removeEventListener(name, fn) { this.listeners.set(name, (this.listeners.get(name) || []).filter((entry) => entry.fn !== fn)); }
  async dispatch(type, values = {}) {
    const event = { type, target: this, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...values };
    const list = [...this.listeners.get(type) || []].sort((a, b) => Number(b.capture) - Number(a.capture));
    for (const { fn } of list) { await fn(event); if (event.stopped) break; }
    return event;
  }
}

function reachableNodes(node, visited = new Set()) {
  if (!node || visited.has(node)) return visited;
  visited.add(node);
  for (const target of node.connections || []) reachableNodes(target, visited);
  return visited;
}

// 以開始播放時的路由判定通道，避免把測試綁死在固定濾波器層數或已清理的連線上。
const routedSources = (context, bus) => context.sources.filter((source) => source.routeAtStart?.has(bus));

function createModuleLoader(sandbox, baseDir = __dirname, sourceOverrides = new Map()) {
  if (!vm.SourceTextModule) throw new Error('匯入此測試工具時，請以 node --experimental-vm-modules 執行。');
  const modules = new Map();
  async function getModule(filename) {
    filename = path.resolve(filename);
    if (modules.has(filename)) return modules.get(filename);
    const source = sourceOverrides.has(filename) ? sourceOverrides.get(filename) : await fs.readFile(filename, 'utf8');
    const module = new vm.SourceTextModule(source, { context: sandbox, identifier: filename });
    modules.set(filename, module);
    await module.link((specifier, from) => {
      if (!specifier.startsWith('.')) throw new Error(`音效檢查不載入外部相依：${specifier}`);
      return getModule(path.resolve(path.dirname(from.identifier), specifier));
    });
    return module;
  }
  return async (relative) => {
    const module = await getModule(path.resolve(baseDir, relative));
    if (module.status !== 'evaluated') await module.evaluate();
    return module.namespace;
  };
}

async function makeAudioHarness(storage = new Map(), options = {}) {
  const errors = [], warnings = [], contexts = [];
  // 只替換網路與解碼邊界；預載、等待與勝利去重走真正產品模組。
  const assets = { entries: [], fetchCalls: [], decodeCalls: [], decodedBuffers: [], flush: () => new Promise((resolve) => setImmediate(resolve)) };
  const makeAsset = (name, url, duration, marker) => {
    const config = options.assets?.[name] || {};
    const record = { name, url, duration, fetchCalls: [], bodyCalls: 0, decodeCalls: [], decodedBuffers: [], bytes: new ArrayBuffer(16) };
    assets.entries.push(record);
    new Uint8Array(record.bytes)[0] = marker;
    let finishFetch, finishDecode;
    const fetched = config.fetch === 'deferred' ? new Promise((resolve) => { finishFetch = resolve; }) : null;
    const decoded = config.decode === 'deferred' ? new Promise((resolve) => { finishDecode = resolve; }) : null;
    record.finishFetch = () => finishFetch?.();
    record.finishDecode = () => finishDecode?.();
    record.fetch = async () => {
      record.fetchCalls.push(url);
      if (fetched) await fetched;
      if (config.fetch === 'reject') throw new Error(`測試${name}下載失敗`);
      return { ok: config.fetch !== 'http-error', status: config.fetch === 'http-error' ? 404 : 200,
        async arrayBuffer() {
          record.bodyCalls++;
          if (config.body === 'reject') throw new Error(`測試${name}內容讀取失敗`);
          return record.bytes;
        },
      };
    };
    record.decode = async (context, bytes) => {
      record.decodeCalls.push(bytes);
      if (decoded) await decoded;
      if (config.decode === 'reject') throw new Error(`測試${name}解碼失敗`);
      const buffer = context.createBuffer(2, Math.round(context.sampleRate * (config.duration || duration)));
      record.decodedBuffers.push(buffer); assets.decodedBuffers.push(buffer);
      return buffer;
    };
    return record;
  };
  assets.victory = makeAsset('victory', '/src/audio/assets/boss-victory-extended.mp3', 8, 1);
  assets.damage = makeAsset('damage', '/src/audio/assets/player-hurt.mp3', 3.056, 2);
  assets.defeat = makeAsset('defeat', '/src/audio/assets/player-defeat.mp3', 3.056, 3);
  assets.bladeSwing = makeAsset('bladeSwing', '/src/audio/assets/blade-swing.mp3', 0.45016, 4);
  assets.bladeHit = makeAsset('bladeHit', '/src/audio/assets/blade-hit.mp3', 0.42, 5);
  assets.bladeBlock = makeAsset('bladeBlock', '/src/audio/assets/blade-block.mp3', 0.6, 6);
  assets.monsterSkeleton = makeAsset('monsterSkeleton', '/src/audio/assets/monster-skeleton.mp3', 0.46, 7);
  assets.monsterFlyer = makeAsset('monsterFlyer', '/src/audio/assets/monster-flyer.mp3', 0.34066, 8);
  assets.monsterGhost = makeAsset('monsterGhost', '/src/audio/assets/monster-ghost.mp3', 0.62, 9);
  assets.monsterBlob = makeAsset('monsterBlob', '/src/audio/assets/monster-blob.mp3', 0.43, 10);
  assets.monsterBoss = makeAsset('monsterBoss', '/src/audio/assets/monster-boss.mp3', 0.68025, 11);
  assets.hammerImpact = makeAsset('hammerImpact', '/src/audio/assets/hammer-impact.mp3', 0.65, 12);
  assets.bowImpact = makeAsset('bowImpact', '/src/audio/assets/bow-impact.mp3', 0.32, 13);
  assets.gunImpact = makeAsset('gunImpact', '/src/audio/assets/gun-impact.mp3', 0.29, 14);
  assets.throwImpact = makeAsset('throwImpact', '/src/audio/assets/throw-impact.mp3', 0.38, 15);
  assets.magicImpact = makeAsset('magicImpact', '/src/audio/assets/magic-impact.mp3', 0.62, 16);
  const enabledMusic = Array.isArray(options.musicTracks) ? options.musicTracks : [];
  for (const [i, mode] of ['explore', 'combat', 'boss'].entries()) {
    if (enabledMusic.includes(mode)) assets[`music${mode[0].toUpperCase()}${mode.slice(1)}`]
      = makeAsset(`music${mode[0].toUpperCase()}${mode.slice(1)}`, `/src/audio/assets/music-${mode}.mp3`, 4 + i, 17 + i);
  }
  const fetch = async (url) => {
    assets.fetchCalls.push(String(url));
    const record = assets.entries.find((asset) => String(url) === asset.url);
    assert.ok(record, `測試只允許已知本機音檔，收到：${url}`);
    return record.fetch();
  };
  let notifyResume;
  const resumeStarted = new Promise((resolve) => { notifyResume = resolve; });
  const window = new Events();
  const document = new Events();
  class Element extends Events {
    constructor(tag) {
      super(); this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null;
      this.attributes = {}; this.hidden = false; this.className = ''; this.textContent = '';
    }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
    contains(child) { return Boolean(child) && (child === this || this.children.some((node) => node.contains(child))); }
    focus() {
      const before = document.activeElement;
      document.activeElement = this;
      for (let node = before; node; node = node.parentNode) void node.dispatch('focusout', { target: before, relatedTarget: this });
      for (let node = this; node; node = node.parentNode) void node.dispatch('focusin', { target: this });
    }
    blur() { if (document.activeElement === this) document.body.focus(); }
  }
  document.hidden = false;
  document.body = new Element('body'); document.activeElement = document.body;
  const hud = new Element('div'); hud.id = 'hud-audio'; document.body.appendChild(hud);
  document.createElement = (tag) => new Element(tag);
  const all = (root = document.body) => [root, ...root.children.flatMap((child) => all(child))];
  document.getElementById = (id) => all().find((node) => node.id === id);
  document.exitPointerLock = () => { document.pointerLockElement = null; };
  const parameter = (name, initial = 0, minimum = -Infinity, maximum = Infinity) => {
    let current = initial;
    const values = [];
    const writes = [];
    const validValue = (value) => {
      assert.ok(Number.isFinite(value), `${name}必須是有限數字`);
      assert.ok(value >= minimum && value <= maximum, `${name}超出有效範圍：${value}`);
    };
    const validTime = (at) => assert.ok(Number.isFinite(at) && at >= 0, `${name}時間必須有限且非負：${at}`);
    const schedule = (method, value, at, extra = {}) => {
      validValue(value); validTime(at);
      const event = { method, value, at, ...extra };
      values.push(event); writes.push(event);
    };
    return {
      name, values, writes,
      get value() { return current; },
      set value(value) { validValue(value); current = value; writes.push({ method: 'value', value }); },
      setValueAtTime(value, at) { schedule('set', value, at); current = value; },
      setTargetAtTime(value, at, timeConstant) {
        assert.ok(Number.isFinite(timeConstant) && timeConstant > 0, `${name}淡變時間必須大於零`);
        schedule('target', value, at, { timeConstant }); current = value;
      },
      exponentialRampToValueAtTime(value, at) {
        assert.ok(value > 0, `${name}指數淡變終點必須大於零`);
        schedule('exponential', value, at);
      },
      linearRampToValueAtTime(value, at) { schedule('linear', value, at); },
      cancelScheduledValues(at) { validTime(at); writes.push({ method: 'cancel', at }); },
      cancelAndHoldAtTime(at) { validTime(at); writes.push({ method: 'hold', at }); },
    };
  };
  class AudioContext {
    constructor() {
      this.currentTime = 0; this.state = 'suspended'; this.sampleRate = 48000;
      this.destination = {}; this.sources = []; this.gains = []; this.compressors = []; this.filters = [];
      this.nodes = []; this.buffers = []; this.maxActive = 0;
      contexts.push(this);
    }
    async resume() {
      if (!options.deferResume) { this.state = 'running'; return; }
      await new Promise((resolve) => {
        this.finishResume = () => { this.state = 'running'; resolve(); };
        notifyResume(this);
      });
    }
    async suspend() { this.state = 'suspended'; }
    node(kind, values) {
      const node = Object.assign({ kind, connections: [], disconnects: 0,
        connect(to) { assert.ok(to, '節點必須連到有效目的地'); this.connections.push(to); },
        disconnect() { this.connections = []; this.disconnects += 1; },
      }, values);
      this.nodes.push(node); return node;
    }
    createGain() { const node = this.node('gain', { gain: parameter('gain', 1, 0, 1) }); this.gains.push(node); return node; }
    createDynamicsCompressor() {
      const node = this.node('compressor', Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map((key) => [key, parameter(key)])));
      this.compressors.push(node); return node;
    }
    createBiquadFilter() {
      const node = this.node('filter', { frequency: parameter('filter.frequency', 350, 0, this.sampleRate / 2), Q: parameter('filter.Q', 1, 0) });
      this.filters.push(node); return node;
    }
    createBuffer(channels, length, sampleRate = this.sampleRate) {
      assert.ok(Number.isInteger(length) && length > 0 && Number.isFinite(sampleRate) && sampleRate > 0);
      const samples = Array.from({ length: channels }, () => new Float32Array(length));
      const buffer = { length, duration: length / sampleRate, sampleRate, samples, getChannelData: (i) => samples[i] };
      this.buffers.push(buffer); return buffer;
    }
    async decodeAudioData(bytes) {
      assert.ok(bytes instanceof ArrayBuffer && bytes.byteLength > 0, '解碼必須收到已下載的音檔資料');
      assets.decodeCalls.push(bytes);
      const record = assets.entries.find((asset) => new Uint8Array(asset.bytes)[0] === new Uint8Array(bytes)[0]);
      assert.ok(record, '解碼資料須來自對應音檔下載，不可共用錯誤緩存');
      return record.decode(this, bytes);
    }
    source(noise) {
      const context = this;
      const source = this.node(noise ? 'buffer-source' : 'oscillator', { noise, frequency: parameter('oscillator.frequency', 440, 0, this.sampleRate / 2),
        playbackRate: parameter('source.playbackRate', 1, 0.01, 16), loop: false, active: false, stopCalls: [],
        start(at = context.currentTime, offset = 0, duration) {
          assert.ok(Number.isFinite(at) && at >= 0, '聲源開始時間有效');
          assert.ok(Number.isFinite(offset) && offset >= 0, '雜訊取樣位移有效');
          if (noise) assert.ok(this.buffer && offset < this.buffer.duration, '雜訊取樣起點不得超出音訊資料');
          if (duration !== undefined) assert.ok(Number.isFinite(duration) && duration > 0 && offset + duration <= this.buffer.duration + 0.02, '取樣切片必須在有效音檔範圍內');
          this.startAt = at; this.offset = offset; this.duration = duration; this.routeAtStart = reachableNodes(this);
          if (noise) this.naturalEnd = this.loop && duration === undefined ? Infinity
            : at + (duration ?? this.buffer.duration - offset) / this.playbackRate.value;
          this.active = true;
          context.maxActive = Math.max(context.maxActive, context.sources.filter((s) => s.active).length);
        },
        stop(at = context.currentTime) {
          assert.ok(Number.isFinite(at) && at >= 0, '聲源停止時間有效');
          this.stopCalls.push(at); this.stopAt = at; if (at <= context.currentTime) this.finish();
        },
        finish() { if (!this.active) return; this.active = false; this.onended?.(); },
      });
      this.sources.push(source); return source;
    }
    createOscillator() { return this.source(false); }
    createBufferSource() { return this.source(true); }
    advance(seconds) {
      this.currentTime += seconds;
      for (const source of this.sources) if (source.stopAt <= this.currentTime || source.naturalEnd <= this.currentTime) source.finish();
    }
  }
  window.AudioContext = AudioContext;
  const listeners = new Map();
  const starterWeapon = { id: 'starter', name: '測試劍', attackStyle: 'slash' };
  // 舊混音測試不推進 game.time；互動測試才逐格推進，避免開始提示混入聲部斷言。
  const game = {
    time: 0, monsters: [], paused: false,
    player: { alive: true, grounded: true, currentAction: 'idle', position: { x: 0, y: 0, z: 0 } },
    inventory: { current: starterWeapon, weapons: [starterWeapon] },
    events: {
    on(name, fn) { const list = listeners.get(name) || []; list.push(fn); listeners.set(name, list); },
    emit(name, payload) { for (const fn of listeners.get(name) || []) fn(payload); },
  } };
  const testMath = Object.create(Math); testMath.random = options.random || Math.random;
  const sandbox = vm.createContext({ window, document, Math: testMath, Float32Array, fetch,
    addEventListener: window.addEventListener.bind(window),
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    console: { warn: (...args) => warnings.push(args.map(String).join(' ')), error: (...args) => errors.push(args.map(String).join(' ')) },
  });
  // 載入真正 ES 模組與相對相依，保留 index → music／victory 的產品模組邊界。
  const loadModule = createModuleLoader(sandbox, __dirname, new Map([
    [path.join(__dirname, 'music-manifest.js'), `export const ENABLED_MUSIC_TRACKS = ${JSON.stringify(enabledMusic)};`],
  ]));
  const audio = await loadModule('index.js');
  const { createInput } = await loadModule('../core/input.js');
  const canvas = new Element('canvas'); document.body.appendChild(canvas);
  game.input = createInput(canvas);
  await audio.init(game);
  return { game, audio, contexts, window, document, errors, warnings, storage, hud, canvas, sandbox, Element, resumeStarted, loadModule, assets,
    button: game.audio.toggleButton,
    mute: all().find((node) => node.className === 'c-audio-mute'),
    close: all().find((node) => node.className === 'c-audio-close'),
    panel: document.getElementById('c-audio-panel'),
    music: document.getElementById('c-audio-music'), effects: document.getElementById('c-audio-effects'),
  };
}

async function interactionHarness(started = true, options = {}) {
  // 關閉配樂，只觀察互動是否建立新聲部；不綁死音高、音符數或合成配方。
  const h = await makeAudioHarness(new Map([['handy-arsenal-music-volume', '0']]), options);
  h.tick = (dt = 0.05, advanceGame = true) => {
    h.contexts[0]?.advance(dt);
    if (advanceGame) h.game.time += dt;
    h.audio.update(dt);
  };
  h.frames = (count, change) => {
    for (let i = 0; i < count; i++) { change?.(h.game.player, i); h.tick(); }
  };
  h.count = () => h.contexts[0]?.sources.length || 0;
  h.settle = () => h.frames(24);
  h.game.paused = true;
  h.tick(0.05, false);
  if (started) {
    await h.window.dispatch('pointerdown', { target: h.canvas, button: 0, pointerType: 'mouse' });
    h.game.paused = false;
    h.tick();
    h.settle();
  }
  return h;
}

async function checkInteractions() {
  const results = [];
  const start = await interactionHarness(false);
  await start.window.dispatch('pointerdown', { target: start.button, button: 0, pointerType: 'mouse' });
  start.tick(0.05, false);
  assert.equal(start.count(), 0, '開場停留或調音量手勢不可播放開始音');
  start.game.paused = false;
  start.tick();
  assert.equal(start.count(), 0, '只有遊戲時間前進、沒有遊戲手勢時不可播放開始音');
  await start.window.dispatch('keydown', { target: start.canvas, code: 'Tab' }); start.tick();
  await start.window.dispatch('keydown', { target: start.canvas, code: 'KeyF', ctrlKey: true }); start.tick();
  assert.equal(start.count(), 0, '焦點移動與瀏覽器快捷鍵不可當成開始遊戲');
  await start.window.dispatch('pointerdown', { target: start.canvas, button: 0, pointerType: 'mouse' });
  start.tick();
  assert.ok(start.count() > 0, '首次有效遊戲手勢且時間開始前進應播放開始音');
  const once = start.count();
  start.settle();
  start.game.paused = true; start.tick(0.05, false);
  start.game.paused = false;
  await start.window.dispatch('keydown', { target: start.canvas, code: 'KeyJ' });
  start.settle();
  assert.equal(start.count(), once, '開始提示不可因持續遊玩、再操作或暫停恢復而重播');
  for (const mode of ['muted', 'hidden', 'paused', 'zero']) {
    const h = await interactionHarness(false);
    await h.window.dispatch('pointerdown', { target: h.canvas, button: 0, pointerType: 'mouse' });
    if (mode !== 'paused') h.game.paused = false;
    if (mode === 'muted') await h.mute.dispatch('click');
    if (mode === 'hidden') { h.document.hidden = true; await h.document.dispatch('visibilitychange'); }
    if (mode === 'zero') { h.effects.value = '0'; await h.effects.dispatch('input'); }
    h.tick();
    assert.equal(h.count(), 0, `${mode}開始時不應建立聲部`);
    if (mode === 'muted') await h.mute.dispatch('click');
    if (mode === 'hidden') { h.document.hidden = false; await h.document.dispatch('visibilitychange'); }
    if (mode === 'paused') h.game.paused = false;
    if (mode === 'zero') { h.effects.value = '100'; await h.effects.dispatch('input'); }
    const restored = h.count();
    h.settle();
    assert.equal(h.count(), restored, `${mode}解除後不能補播開始提示`);
  }
  for (const delayedFrames of [1, 20]) {
    const h = await interactionHarness(false, { deferResume: true });
    const activation = h.window.dispatch('pointerdown', { target: h.canvas, button: 0, pointerType: 'mouse' });
    const ctx = await h.resumeStarted;
    h.game.paused = false;
    h.frames(delayedFrames);
    assert.equal(ctx.state, 'suspended');
    assert.equal(h.count(), 0, 'resume未完成前不能建立聲部');
    ctx.finishResume(); await activation;
    h.tick();
    if (delayedFrames === 1) assert.ok(h.count() > 0, '正常晚一幀resume仍應播放首次開始提示');
    else assert.equal(h.count(), 0, '長時間無法resume後不可補播過期開始提示');
    const completed = h.count(); h.settle();
    assert.equal(h.count(), completed, '非同步啟動完成後仍只能播開始一次');
  }
  results.push('開始提示需有效遊戲手勢與遊戲時間，調音量不觸發，暫停恢復不重播');

  const events = await interactionHarness();
  const emit = (name, payload, audible, message) => {
    events.settle();
    const before = events.count();
    events.game.events.emit(name, payload);
    if (audible) assert.ok(events.count() > before, message);
    else assert.equal(events.count(), before, message);
  };
  const original = events.game.inventory.current;
  emit('weapon:changed', { weapon: original }, false, '重選目前武器不可播放換武器音');
  const sword = { id: 'new-sword', name: '新劍', attackStyle: 'slash' };
  events.game.inventory.weapons.push(sword); events.game.inventory.current = sword;
  emit('weapon:changed', { weapon: sword }, true, '真正換到另一把武器應有回饋');
  emit('weapon:changed', { weapon: { ...sword } }, false, '同ID重新整理不可重播換武器音');
  events.game.inventory.current = original;
  emit('weapon:changed', { weapon: original }, true, '切回前一把武器仍是有效換武器');
  emit('weapon:upgraded', { weapon: original }, false, '初始化已有武器載入不可誤播鍛造成形');
  sword.is3D = true;
  emit('weapon:upgraded', { weapon: sword }, true, '新武器從平面成立體應播放成形音');
  emit('weapon:upgraded', { weapon: sword }, false, '相同武器成形事件重送不可重播');
  const removed = { id: 'removed', name: '已移除', is3D: true };
  emit('weapon:upgraded', { weapon: removed }, false, '已不在武器欄的模型完成不可播放成形');

  events.game.paused = true;
  emit('altar:open', {}, true, '打開祭壇應有提示，即使遊戲已暫停');
  emit('altar:open', {}, false, '祭壇開啟狀態重送不可疊音');
  const forged = { id: 'forged', name: '完成品', attackStyle: 'smash' };
  events.game.inventory.weapons.push(forged);
  emit('weapon:added', { weapon: forged }, true, '交換到的武器加入背包應有提示');
  emit('altar:close', {}, true, '關閉祭壇應有提示');
  emit('altar:close', {}, false, '重複關閉不重播');
  events.game.paused = false;
  events.game.player.currentAction = 'fall'; events.game.player.grounded = false;
  events.frames(3, (p) => { p.position.y -= 0.4; });
  const beforeFell = events.count();
  events.game.player.position = { x: 20, y: 0, z: 20 };
  events.game.player.grounded = true; events.game.player.currentAction = 'idle';
  events.game.events.emit('player:fell', {});
  assert.ok(events.count() > beforeFell, '跌落回位應有回饋');
  const fellOnce = events.count();
  events.game.events.emit('player:fell', {}); events.tick(); events.settle();
  assert.equal(events.count(), fellOnce, '跌落回位不得疊出第二個落地或即時重送音');
  results.push('換武器依身分去重、鍛造開關／進度／失敗與成形、完成不雙播、跌落回位不疊落地音');

  const motion = await interactionHarness();
  const p = motion.game.player;
  let before = motion.count();
  p.grounded = false; p.currentAction = 'jump'; p.position.y = 0.15; motion.tick();
  assert.ok(motion.count() > before, '真正進入起跳應有聲音');
  const jumpOnce = motion.count();
  motion.frames(8, (player) => { player.position.y += 0.1; });
  assert.equal(motion.count(), jumpOnce, '持續jump動作不可逐幀重播');
  p.currentAction = 'fall';
  motion.frames(3, (player) => { player.position.y -= 0.15; });
  before = motion.count();
  p.grounded = true; p.currentAction = 'idle'; p.position.y = 0; motion.tick();
  assert.ok(motion.count() > before, '觀察到真實騰空與下降後落地應有回饋');
  const landOnce = motion.count(); motion.settle();
  assert.equal(motion.count(), landOnce, '站在地上不重複播放落地音');
  before = motion.count();
  p.currentAction = 'roll'; p.position.x += 0.3; motion.tick();
  assert.ok(motion.count() > before, '進入翻滾應有聲音');
  const rollOnce = motion.count();
  motion.frames(10, (player) => { player.position.x += 0.3; });
  assert.equal(motion.count(), rollOnce, '一段翻滾只播放一次，不能混入腳步');
  p.currentAction = 'idle'; motion.settle();
  p.currentAction = 'run'; before = motion.count(); motion.frames(20);
  assert.equal(motion.count(), before, '跑步動畫但位置不動時不可播放腳步');
  const runAt = motion.contexts[0].currentTime;
  motion.frames(30, (player) => { player.position.x += 0.18; });
  assert.ok(motion.count() > before, '實際在地面奔跑應有腳步');
  const stepFrames = new Set(motion.contexts[0].sources.slice(before).map((source) => Math.round((source.startAt - runAt) / 0.05)));
  assert.ok(stepFrames.size < 30, '腳步以移動節奏觸發，不可每幀發聲；同一步可包含多層音色');
  p.currentAction = 'idle'; motion.settle(); before = motion.count();
  p.currentAction = 'run'; p.position.x += 50; motion.tick();
  p.currentAction = 'idle'; motion.settle();
  assert.equal(motion.count(), before, '傳送位移不得當成奔跑腳步');
  p.currentAction = 'climb'; p.grounded = false;
  motion.frames(5, (player) => { player.position.y += 0.3; });
  before = motion.count(); p.grounded = true; p.currentAction = 'idle'; motion.tick();
  assert.equal(motion.count(), before, '攀爬到平台不應誤播跳躍落地');
  before = motion.count(); p.grounded = false; p.currentAction = 'fall'; motion.tick();
  p.grounded = true; p.currentAction = 'idle'; motion.tick();
  assert.equal(motion.count(), before, '單幀貼地抖動不應播放落地');
  motion.settle(); before = motion.count();
  motion.game.events.emit('item:used', { weapon: { use: 'bounce' } });
  assert.ok(motion.count() > before);
  const bounce = motion.count(); p.grounded = false; p.currentAction = 'jump'; p.position.y += 0.15; motion.tick();
  assert.equal(motion.count(), bounce, '彈跳道具同格起跳不可疊第二個跳躍音');
  results.push('跳躍／翻滾邊緣觸發、實際落地與步距、靜止／傳送／攀爬不誤響、道具起跳不雙播');

  const scoredWalk = await interactionHarness();
  const walkingContext = scoredWalk.contexts[0];
  const walkEffects = () => routedSources(walkingContext, walkingContext.gains[1]).length;
  const walker = scoredWalk.game.player;
  scoredWalk.music.value = '100'; await scoredWalk.music.dispatch('input');
  walker.currentAction = 'run';
  let walkBefore = walkEffects();
  for (const volume of ['100', '35', '1']) {
    scoredWalk.music.value = volume; await scoredWalk.music.dispatch('input');
    scoredWalk.frames(25, (player) => { player.position.x += 0.18; });
    assert.equal(walkEffects(), walkBefore, `音樂${volume}%時行走不疊腳步音效`);
  }
  assert.ok(routedSources(walkingContext, walkingContext.gains[2]).length > 0, '行走檢查確實有配樂播放，不是整個聲音系統被關閉');
  scoredWalk.music.value = '0'; await scoredWalk.music.dispatch('input');
  scoredWalk.tick();
  walker.position.x += 0.05; scoredWalk.tick();
  assert.equal(walkEffects(), walkBefore, '關閉配樂時不能補播先前移動積欠的步伐');
  scoredWalk.frames(16, (player) => { player.position.x += 0.18; });
  assert.ok(walkEffects() > walkBefore, '音樂0%後新的實際步伐恢復腳步聲');
  scoredWalk.music.value = '100'; await scoredWalk.music.dispatch('input');
  walkBefore = walkEffects();
  scoredWalk.frames(25, (player) => { player.position.x += 0.18; });
  assert.equal(walkEffects(), walkBefore, '重新開啟配樂後不再建立腳步聲');
  walker.currentAction = 'roll'; walker.position.x += 0.3; scoredWalk.tick();
  assert.ok(walkEffects() > walkBefore, '配樂只抑制腳步，翻滾等其他動作回饋仍保留');
  assert.deepEqual(scoredWalk.errors, []); assert.deepEqual(scoredWalk.warnings, []);
  results.push('配樂大於0%不疊腳步；關音樂後只播放新步伐、不補積欠，其他動作音效保留');

  for (const mode of ['muted', 'hidden', 'paused', 'zero']) {
    const h = await interactionHarness();
    const player = h.game.player;
    if (mode === 'muted') await h.mute.dispatch('click');
    if (mode === 'hidden') { h.document.hidden = true; await h.document.dispatch('visibilitychange'); }
    if (mode === 'paused') h.game.paused = true;
    if (mode === 'zero') { h.effects.value = '0'; await h.effects.dispatch('input'); }
    before = h.count();
    player.grounded = false; player.currentAction = 'jump'; player.position.y = 0.2; h.tick();
    h.frames(5, (q) => { q.position.y += 0.1; });
    player.currentAction = 'fall'; h.frames(3, (q) => { q.position.y -= 0.15; });
    player.grounded = true; player.currentAction = 'roll'; player.position.y = 0; h.tick();
    player.currentAction = 'run'; h.frames(15, (q) => { q.position.x += 0.2; });
    assert.equal(h.count(), before, `${mode}期間不能建立動作音效`);
    if (mode === 'muted') await h.mute.dispatch('click');
    if (mode === 'hidden') { h.document.hidden = false; await h.document.dispatch('visibilitychange'); }
    if (mode === 'paused') h.game.paused = false;
    if (mode === 'zero') { h.effects.value = '100'; await h.effects.dispatch('input'); }
    h.tick();
    assert.equal(h.count(), before, `${mode}恢復第一格不能補播積欠動作或腳步`);
    player.currentAction = 'idle'; h.settle();
    assert.equal(h.count(), before, `${mode}恢復後停在原地不可延後補播`);
    player.currentAction = 'roll'; player.position.x += 0.3; h.tick();
    assert.ok(h.count() > before, `${mode}恢復後的新動作仍須播放`);
    assert.deepEqual(h.errors, []); assert.deepEqual(h.warnings, []);
  }
  // 瀏覽器隱藏後可能完全停止畫格，不能只靠隱藏期間的update重建移動基準。
  const sleeping = await interactionHarness();
  const sleptBefore = sleeping.count();
  sleeping.document.hidden = true; await sleeping.document.dispatch('visibilitychange');
  sleeping.contexts[0].advance(2);
  sleeping.game.player.currentAction = 'roll';
  sleeping.game.player.position.x += 0.3;
  sleeping.document.hidden = false; await sleeping.document.dispatch('visibilitychange');
  sleeping.tick();
  assert.equal(sleeping.count(), sleptBefore, '分頁隱藏期間完全無update，恢復首格仍不可補播舊動作');
  sleeping.game.player.currentAction = 'idle'; sleeping.settle();
  sleeping.game.player.currentAction = 'roll'; sleeping.tick();
  assert.ok(sleeping.count() > sleptBefore, '恢復後下一個真正新動作仍應有聲');
  results.push('靜音／隱藏／暫停／音效0%消費動作狀態，恢復不補播，新的動作恢復聲音');
  for (const h of [start, events, motion]) { assert.deepEqual(h.errors, []); assert.deepEqual(h.warnings, []); }
  return results;
}

function assertVoiceCleanup(context, sources = context.sources) {
  const shared = new Set([...context.gains.slice(0, 4), ...context.compressors, context.destination]);
  for (const source of sources) {
    assert.equal(source.active, false, '短音結束後聲源必須停止');
    for (const node of source.routeAtStart || []) {
      if (shared.has(node)) continue;
      assert.equal(node.connections.length, 0, `${node.kind}聲部支路結束後必須斷線`);
      assert.ok(node.disconnects >= 1, `${node.kind}聲部支路必須確實執行清理`);
    }
  }
}

async function checkSoundDesign() {
  const results = [];
  let random = 0.5;
  const h = await interactionHarness(true, { random: () => random });
  await h.assets.flush();
  const context = h.contexts[0];
  const [master, effectsBus, musicBus] = context.gains;
  const variants = [];
  for (random of [0, 0.25, 0.5, 0.75, 0.999]) {
    context.advance(2);
    const first = context.sources.length;
    h.game.events.emit('monster:hit', { monster: { type: 'skeleton' }, multiplier: 1,
      weapon: { attackStyle: 'smash', element: '鋼' } });
    const sources = context.sources.slice(first);
    assert.ok(sources.length > 0, '每個獨立命中仍需有回饋');
    assert.ok(sources.every((source) => source.routeAtStart.has(effectsBus) && !source.routeAtStart.has(musicBus)), '命中必須走音效通道');
    variants.push(sources.map((source) => {
      const branch = [...source.routeAtStart];
      const filter = branch.find((node) => node.kind === 'filter');
      const envelope = branch.find((node) => node.kind === 'gain' && ![master, effectsBus, musicBus].includes(node));
      return {
        noise: source.noise, type: source.type, offset: source.offset,
        pitch: source.noise ? null : source.frequency.values[0]?.value,
        filter: filter?.frequency.values[0]?.value ?? filter?.frequency.value,
        rate: source.noise ? source.playbackRate.value : null,
        peak: Math.max(...envelope.gain.values.map((event) => event.value)),
      };
    }));
  }
  assert.ok(new Set(variants.map((variant) => JSON.stringify(variant))).size > 1, '重複命中必須有受控音色變化');
  // 比較同一設計的變體，不寫死一聲包含幾個振盪器或任何旋律音高。
  const layers = Math.max(...variants.map((variant) => variant.length));
  for (let layer = 0; layer < layers; layer++) for (const [key, ratio] of [['pitch', 1.1], ['filter', 1.1], ['peak', 1.13], ['rate', 1.1]]) {
    const values = variants.map((variant) => variant[layer]?.[key]).filter((value) => Number.isFinite(value) && value > 0);
    if (!values.length) continue;
    assert.ok(Math.max(...values) / Math.min(...values) <= ratio + 1e-9, `${key}隨機變化必須有界，不能改變命中的辨識度或突然放大`);
  }
  context.advance(5); assertVoiceCleanup(context);
  results.push('相同命中具有有界音色變化，保留音效通道路由與聲部清理');

  random = 0.5;
  const round = (value) => Math.round(value * 1e6) / 1e6;
  const describeSources = (sources, at) => sources.map((source) => {
      assert.ok(source.routeAtStart.has(effectsBus), '戰鬥回饋走音效通道');
      const branch = [...source.routeAtStart];
      const filter = branch.find((node) => node.kind === 'filter');
      const envelope = branch.find((node) => node.kind === 'gain' && ![master, effectsBus, musicBus].includes(node));
      const asset = h.assets.entries.find((record) => record.decodedBuffers.includes(source.buffer));
      return {
        kind: source.kind, waveform: source.type,
        sample: asset ? { url: asset.url, offset: round(source.offset), duration: round(source.duration), rate: round(source.playbackRate.value) } : null,
        pitch: source.noise ? [] : source.frequency.values.map((event) => round(event.value)),
        filter: filter?.frequency.values.map((event) => round(event.value)) || [], q: filter ? round(filter.Q.value) : null,
        delay: round(source.startAt - at), duration: round(source.stopCalls[0] - source.startAt),
        envelope: envelope.gain.values.map((event) => [event.method, round(event.at - source.startAt)]),
      };
    });
  const profile = (name, payload) => {
    context.advance(2);
    const at = context.currentTime;
    const first = context.sources.length;
    h.game.events.emit(name, payload);
    const sources = context.sources.slice(first);
    assert.ok(sources.length > 0, `${name}必須有音效`);
    const voiceProfiles = describeSources(sources, at);
    // 不含音量與雜訊offset；單純放大或換取樣起點不能假裝是另一種命中回饋。
    return { voices: voiceProfiles, signature: JSON.stringify(voiceProfiles), onsets: new Set(voiceProfiles.map((voice) => voice.delay)) };
  };
  const normalStyles = new Set();
  for (const style of ['smash', 'slash', 'shoot', 'magic']) {
    const sounds = new Map();
    for (const [kind, multiplier] of [['resist', 0.5], ['normal', 1], ['weak', 2]]) {
      sounds.set(kind, profile('monster:hit', { monster: { type: 'skeleton' }, multiplier,
        weapon: { attackStyle: style, element: '無' } }));
    }
    normalStyles.add(sounds.get('normal').signature);
    assert.equal(new Set([...sounds.values()].map((sound) => sound.signature)).size, 3, `${style}弱點／普通／抵抗必須有不同音色或節奏，不能只變音量`);
    assert.ok(sounds.get('weak').onsets.size > sounds.get('normal').onsets.size, `${style}弱點命中應有可辨認的額外節奏提示`);
  }
  assert.equal(normalStyles.size, 4, '敲擊、斬擊、射擊與魔法命中應有四種不同音色配方');
  const shooting = ['bow', 'gun', 'palm'].map((hold) => profile('player:attack', { weapon: { attackStyle: 'shoot', hold } }).signature);
  assert.equal(new Set(shooting).size, 3, '拉弓、槍械與投擲的出手音不能共用同一配方');
  context.advance(5); assertVoiceCleanup(context);
  results.push('四種武器命中音色獨立，弱點／普通／抵抗具不同配方與弱點節奏，弓／槍／投擲出手有區別');

  const hit = { monster: { type: 'skeleton' }, weapon: { attackStyle: 'smash', element: '無' } };
  // 三層識別提示是弱點訊息的保留配額；比較實際獨立播放的配方，不鎖死音高或包絡。
  const weakIdentity = profile('monster:hit', { ...hit, multiplier: 2 }).voices.slice(0, 3);
  assert.equal(weakIdentity.length, 3, '弱點必須具備完整識別提示');
  context.advance(2);
  h.game.events.emit('monster:hit', { ...hit, multiplier: 1 });
  let weakFirst = context.sources.length;
  h.game.events.emit('monster:hit', { ...hit, multiplier: 2 });
  assert.deepEqual(describeSources(context.sources.slice(weakFirst, weakFirst + 3), context.currentTime), weakIdentity,
    '同一揮擊先碰到一般怪，仍須完整播放其後的弱點提示');
  let afterWeak = context.sources.length;
  for (let i = 0; i < 100; i++) h.game.events.emit('monster:hit', { ...hit, multiplier: 2 });
  assert.equal(context.sources.length, afterWeak, '同格命中整群弱點怪不可重複灌入提示');
  context.advance(1);
  h.game.events.emit('monster:hit', { ...hit, multiplier: 2 });
  assert.ok(context.sources.length > afterWeak, '冷卻後的新弱點命中仍需有回饋');

  for (const style of ['smash', 'slash']) {
    const pressureHit = { ...hit, weapon: { ...hit.weapon, attackStyle: style } };
    const identity = profile('monster:hit', { ...pressureHit, multiplier: 2 }).voices.slice(0, 3);
    context.advance(2);
    for (const effect of ['pull', 'burn', 'trap']) h.game.audio.playEffect(effect);
    h.game.events.emit('player:attack', { weapon: { attackStyle: 'magic' } });
    h.game.events.emit('monster:died', { monster: { type: 'skeleton' } });
    h.game.events.emit('weapon:added', {});
    assert.equal(context.sources.filter((source) => source.active).length, 17, '一般音效飽和時須保留三個重要提示聲部');
    const fullNormal = context.sources.length;
    h.game.events.emit('monster:hit', { ...pressureHit, multiplier: 1 });
    assert.equal(context.sources.length, fullNormal, `${style}一般命中不能以音檔或合成聲搶佔弱點預留聲部`);
    weakFirst = context.sources.length;
    h.game.events.emit('monster:hit', { ...pressureHit, multiplier: 2 });
    assert.deepEqual(describeSources(context.sources.slice(weakFirst), context.currentTime), identity,
      `${style}飽和時先保留完整弱點識別提示，不能被刀刃錄音或武器本體聲搶走`);
    afterWeak = context.sources.length;
    for (let i = 0; i < 100; i++) h.game.events.emit('monster:hit', { ...pressureHit, multiplier: 2 });
    assert.equal(context.sources.length, afterWeak, '聲部飽和時重複弱點命中仍應去重');
  }
  assert.ok(context.maxActive <= 24, '弱點提示與密集一般音效不能超過總聲部上限');
  context.advance(5); assertVoiceCleanup(context);
  results.push('同格普通命中不吞弱點，群怪提示去重；刀刃錄音與合成聲飽和仍保留完整弱點識別提示');

  const burst = await makeAudioHarness();
  await burst.window.dispatch('pointerdown', { target: burst.canvas, button: 0, pointerType: 'mouse' });
  await burst.assets.flush();
  const dense = burst.contexts[0];
  const styles = ['smash', 'slash', 'shoot', 'magic'];
  const effects = ['explode', 'burn', 'pull', 'pull-end', 'trap', 'trap-trigger', 'heal', 'dud'];
  for (let i = 0; i < 120; i++) {
    dense.advance(0.08);
    const weapon = { id: `burst-${i}`, name: '密集事件測試', attackStyle: styles[i % styles.length], element: ['火', '水', '雷', '鋼'][i % 4] };
    burst.game.inventory.current = weapon; burst.game.inventory.weapons.push(weapon);
    for (const [name, data] of [
      ['player:attack', { weapon }], ['monster:hit', { monster: { type: 'skeleton' }, weapon, multiplier: [0.5, 1, 2][i % 3] }],
      ['monster:died', { monster: { type: 'skeleton' } }], ['player:hurt', {}], ['player:blocked', {}],
      ['weapon:changed', { weapon }], ['weapon:added', { weapon }], ['weapon:upgraded', { weapon }], ['weapon:broken', { weapon }],
      ['gate:hit', { weapon }], ['gate:opened', {}], ['item:used', { weapon: { use: i % 2 ? 'glide' : 'bounce' } }],
      ['zone:entered', { zone: { id: i % 2 ? 'tier2' : 'tier4' } }],
      ['altar:open', {}], ['altar:close', {}], ['player:fell', {}],
    ]) burst.game.events.emit(name, data);
    burst.game.audio.playForgeHammer(weapon.element);
    for (const effect of effects) burst.game.audio.playEffect(effect);
    burst.audio.update(0.016);
  }
  assert.ok(dense.maxActive <= 24, `全事件密集觸發連同預排音符最多24聲部，實際${dense.maxActive}`);
  assert.ok(dense.sources.length > 100, '壓力檢查應涵蓋持續建立與回收，而非只有首次飽和');
  for (const source of dense.sources) {
    assert.ok(source.routeAtStart.has(dense.destination), '所有聲部應有完整輸出路徑');
    assert.ok(source.stopCalls[0] >= source.startAt, '最初排定的短音停止時間不可早於起音；取消預排聲音可提早停止');
    if (source.noise) assert.ok(source.offset + (source.duration ?? source.stopCalls[0] - source.startAt) <= source.buffer.duration + 0.02,
      '雜訊與音檔切片不可讀過資料尾端；音檔切片使用素材秒數而非變速後牆鐘時間');
  }
  for (const buffer of dense.buffers) for (const samples of buffer.samples) {
    assert.ok(samples.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1), '合成雜訊資料必須有限且正規化');
  }
  dense.advance(5); assertVoiceCleanup(dense);
  assert.ok(routedSources(dense, dense.gains[1]).length > 0 && routedSources(dense, dense.gains[2]).length > 0, '壓力檢查需同時涵蓋音效及配樂通道');
  results.push('全事件加配樂密集觸發不超24聲部；音高、濾波、包絡、取樣與排程參數有效，聲部完整斷線');

  for (const mode of ['effects-zero', 'music-zero', 'muted', 'hidden']) {
    const quiet = await makeAudioHarness();
    await quiet.window.dispatch('pointerdown', { target: quiet.canvas, button: 0, pointerType: 'mouse' });
    const ctx = quiet.contexts[0];
    quiet.audio.update(0.016);
    quiet.game.audio.playEffect('heal'); quiet.game.audio.playEffect('pull');
    const previous = [...ctx.sources];
    const channel = mode === 'music-zero' ? ctx.gains[2] : ctx.gains[1];
    if (mode === 'effects-zero') { quiet.effects.value = '0'; await quiet.effects.dispatch('input'); }
    if (mode === 'music-zero') { quiet.music.value = '0'; await quiet.music.dispatch('input'); }
    if (mode === 'muted') await quiet.mute.dispatch('click');
    if (mode === 'hidden') { quiet.document.hidden = true; await quiet.document.dispatch('visibilitychange'); }
    ctx.advance(0.1);
    assert.equal((mode.endsWith('zero') ? channel : ctx.gains[0]).gain.value, 0, `${mode}必須靜音對應輸出`);
    const before = mode.endsWith('zero') ? routedSources(ctx, channel).length : ctx.sources.length;
    for (let i = 0; i < 10; i++) {
      quiet.game.audio.playEffect('explode'); quiet.game.audio.playEffect('heal');
      quiet.audio.update(0.05); ctx.advance(0.5);
    }
    const after = mode.endsWith('zero') ? routedSources(ctx, channel).length : ctx.sources.length;
    assert.equal(after, before, `${mode}期間不可建立被靜音通道的新聲部`);
    ctx.advance(5); assertVoiceCleanup(ctx, previous);
    if (mode === 'effects-zero') { quiet.effects.value = '100'; await quiet.effects.dispatch('input'); }
    if (mode === 'music-zero') { quiet.music.value = '100'; await quiet.music.dispatch('input'); }
    if (mode === 'muted') await quiet.mute.dispatch('click');
    if (mode === 'hidden') { quiet.document.hidden = false; await quiet.document.dispatch('visibilitychange'); }
    assert.ok(previous.every((source) => !source.active && source.connections.length === 0), `${mode}恢復不可復活已結束的尾音`);
    assert.deepEqual(quiet.errors, []); assert.deepEqual(quiet.warnings, []);
  }
  for (const event of ['game:won', 'player:died', 'monster:died']) {
    const terminal = await makeAudioHarness();
    await terminal.window.dispatch('pointerdown', { target: terminal.canvas, button: 0, pointerType: 'mouse' });
    terminal.audio.update(0.016);
    terminal.game.events.emit(event, { monster: { type: 'boss' } });
    const ctx = terminal.contexts[0];
    const lastEnd = Math.max(ctx.currentTime + 6, ...ctx.sources.map((source) => source.stopAt ?? source.naturalEnd ?? ctx.currentTime));
    ctx.advance(lastEnd - ctx.currentTime + 0.1); terminal.audio.update(0.05);
    assertVoiceCleanup(ctx);
    assert.deepEqual(terminal.errors, []);
  }
  results.push('音量0／靜音／隱藏切斷對應輸出且不排新音，恢復不復活舊尾音，勝敗音完成後完整清理');
  assert.deepEqual(h.errors, []); assert.deepEqual(burst.errors, []);
  return results;
}

const sampleSources = (h, kind) => (h.contexts[0]?.sources || []).filter((source) => h.assets[kind].decodedBuffers.includes(source.buffer));

async function sampleHarness(options = {}, storage = new Map()) {
  const h = await makeAudioHarness(storage, options);
  await h.assets.flush();
  await h.window.dispatch('pointerdown', { target: h.canvas });
  await h.assets.flush();
  return h;
}

async function setQuiet(h, mode, active) {
  if (mode === 'muted' && (h.mute.attributes['aria-pressed'] === 'true') !== active) await h.mute.dispatch('click');
  if (mode === 'hidden') { h.document.hidden = active; await h.document.dispatch('visibilitychange'); }
  if (mode === 'zero') { h.effects.value = active ? '0' : '100'; await h.effects.dispatch('input'); }
}

async function checkVictorySample() {
  const results = [];
  const bossDied = (h) => h.game.events.emit('monster:died', { monster: { type: 'boss' } });
  const won = (h) => h.game.events.emit('game:won', {});
  const h = await makeAudioHarness();
  await h.assets.flush();
  assert.equal(h.assets.victory.fetchCalls.length, 1, '勝利音檔在初始化背景預載一次');
  assert.equal(h.assets.victory.bodyCalls, 1, '勝利音檔內容只讀一次');
  assert.equal(h.contexts.length, 0, '預載不應提前建立AudioContext');
  assert.equal(h.assets.victory.decodeCalls.length, 0, '手勢前只載資料，不提前解碼');
  for (let i = 0; i < 3; i++) await h.window.dispatch('pointerdown', { target: h.canvas });
  await h.assets.flush();
  assert.equal(h.assets.victory.fetchCalls.length, 1);
  assert.equal(h.assets.victory.decodeCalls.length, 1, '多次手勢不可重複解碼');
  assert.equal(h.assets.victory.decodedBuffers.length, 1);
  const ctx = h.contexts[0];
  h.game.events.emit('monster:died', { monster: { type: 'skeleton' } });
  assert.equal(sampleSources(h, 'victory').length, 0, '普通怪死亡不能播放勝利音檔');
  assert.ok(ctx.sources.length > 0, '普通怪原本的死亡回饋仍保留');
  ctx.advance(1); h.audio.update(0.016);
  bossDied(h);
  const played = sampleSources(h, 'victory');
  assert.equal(played.length, 1, '魔王死亡當下立即播放已解碼的勝利音檔');
  const clip = played[0];
  assert.equal(clip.startAt, ctx.currentTime);
  assert.ok(clip.routeAtStart.has(ctx.gains[1]) && !clip.routeAtStart.has(ctx.gains[2]), '勝利音檔走音效通道');
  assert.ok(clip.naturalEnd - clip.startAt >= 7.9, '勝利音檔需保留完整八秒，不受短合成音長度上限截斷');
  const stoppedAt = clip.stopAt;
  ctx.advance(2.8); h.game.paused = true; won(h); h.audio.update(0.05);
  assert.equal(sampleSources(h, 'victory').length, 1, '結算不能重播勝利音檔');
  assert.equal(clip.active, true, '結算暫停時原勝利音檔繼續播放');
  assert.equal(clip.stopAt, stoppedAt, 'game:won不能提早停止原勝利音檔');
  const once = ctx.sources.length;
  for (let i = 0; i < 10; i++) { bossDied(h); won(h); h.audio.update(0.05); }
  assert.equal(ctx.sources.length, once, '重複勝利事件不能疊音檔或合成備援');
  ctx.advance(clip.naturalEnd - ctx.currentTime + 0.1); h.audio.update(0.05);
  assertVoiceCleanup(ctx);
  won(h); assert.equal(ctx.sources.length, once, '音檔結束後也不能重播');
  assert.deepEqual(h.errors, []); assert.deepEqual(h.warnings, []);

  const direct = await sampleHarness({}, new Map([['handy-arsenal-music-volume', '0']]));
  direct.game.paused = true; won(direct);
  assert.equal(sampleSources(direct, 'victory').length, 1, '直接結算與音樂0%仍可播放音效通道勝利音檔');
  direct.contexts[0].advance(9); assertVoiceCleanup(direct.contexts[0]);
  results.push('勝利音檔獨立預載／解碼一次，魔王倒下立即播放八秒，結算暫停不中斷、不重播，普通怪不誤播');

  for (const [phase, outcome] of [['fetch', 'deferred'], ['decode', 'deferred'], ['fetch', 'reject'], ['fetch', 'http-error'], ['body', 'reject'], ['decode', 'reject']]) {
    const slow = await sampleHarness({ assets: { victory: { [phase]: outcome } } });
    const context = slow.contexts[0];
    const before = context.sources.length;
    bossDied(slow);
    assert.ok(context.sources.length > before, `${phase}/${outcome}時應立即有合成備援`);
    assert.equal(sampleSources(slow, 'victory').length, 0, `${phase}/${outcome}時不播放尚未可用的音檔`);
    const fallbackCount = context.sources.length;
    if (outcome === 'deferred') {
      slow.assets.victory.finishFetch(); slow.assets.victory.finishDecode();
      await slow.assets.flush();
      assert.equal(slow.assets.victory.decodedBuffers.length, 1, '延遲測試確實完成真正產品解碼流程');
      assert.equal(context.sources.length, fallbackCount, '音檔遲到不可補播或疊上已播放的備援');
    } else assert.ok(slow.warnings.length + slow.errors.length > 0, '下載或解碼失敗需留下可追查訊息');
    context.advance(2.8); won(slow); bossDied(slow); slow.audio.update(0.05);
    await slow.window.dispatch('pointerdown', { target: slow.canvas }); await slow.assets.flush();
    assert.equal(context.sources.length, fallbackCount, '備援勝利提示只播放一次，不因結算或重試手勢重播');
    assert.equal(slow.assets.victory.fetchCalls.length, 1, '下載失敗或等待中不可每次事件重抓音檔');
    assert.equal(slow.assets.victory.decodeCalls.length, phase === 'fetch' && outcome !== 'deferred' || phase === 'body' ? 0 : 1);
    context.advance(9); assertVoiceCleanup(context);
  }
  const locked = await makeAudioHarness();
  bossDied(locked); await locked.window.dispatch('pointerdown', { target: locked.canvas }); await locked.assets.flush();
  won(locked); assert.equal(locked.contexts[0].sources.length, 0, '未解鎖時的勝利不可在日後手勢補播');
  results.push('勝利下載／解碼延遲或失敗立即備援且只播一次，晚到音檔與解鎖手勢不補播');

  for (const mode of ['muted', 'hidden', 'zero']) {
    const quiet = await sampleHarness();
    await setQuiet(quiet, mode, true);
    const before = quiet.contexts[0].sources.length;
    bossDied(quiet); won(quiet);
    assert.equal(quiet.contexts[0].sources.length, before, `${mode}期間勝利不可建立音檔或備援`);
    await setQuiet(quiet, mode, false);
    const restored = quiet.contexts[0].sources.length;
    won(quiet); bossDied(quiet); quiet.audio.update(0.05);
    assert.equal(quiet.contexts[0].sources.length, restored, `${mode}恢復不補播已消費的勝利`);

    const interrupted = await sampleHarness();
    bossDied(interrupted);
    const [source] = sampleSources(interrupted, 'victory');
    interrupted.contexts[0].advance(1);
    await setQuiet(interrupted, mode, true); interrupted.contexts[0].advance(0.05);
    assertVoiceCleanup(interrupted.contexts[0], [source]);
    await setQuiet(interrupted, mode, false);
    interrupted.contexts[0].advance(2); won(interrupted); interrupted.audio.update(0.05);
    assert.equal(sampleSources(interrupted, 'victory').length, 1, `${mode}中斷勝利音檔後，結算不可恢復或重播`);
    assert.equal(source.active, false);
  }
  results.push('靜音／隱藏／音效0%消費未播勝利並停止已播尾音，恢復與結算不重播，所有聲部完整清理');
  return results;
}

async function checkDamageSample() {
  const results = [];
  let random = 0.5;
  const h = await sampleHarness({ random: () => random });
  const ctx = h.contexts[0];
  const hurt = (target) => target.game.events.emit('player:hurt', { amount: 10, hp: 80 });
  for (const { name: kind } of h.assets.entries) {
    assert.equal(h.assets[kind].fetchCalls.length, 1, `${kind}音檔各自下載一次`);
    assert.equal(h.assets[kind].decodeCalls.length, 1, `${kind}音檔各自解碼一次`);
  }
  assert.equal(new Set(h.assets.decodedBuffers).size, h.assets.entries.length, '各種音檔不可互用同一個解碼緩存');
  for (random of [0, 0.5, 0.999]) {
    ctx.advance(1); hurt(h);
    const source = sampleSources(h, 'damage').at(-1);
    assert.ok(source, '已備妥受擊音檔應立即使用原始人聲切片');
    assert.equal(source.startAt, ctx.currentTime);
    assert.ok(source.offset > 0 && source.duration > 0 && source.duration < 0.75, '一次受擊只取短切片，不能播放整串人聲');
    assert.ok(source.offset + source.duration <= source.buffer.duration, '受擊切片不可超出原始素材');
    assert.ok(source.playbackRate.value >= 0.97 && source.playbackRate.value <= 1.03, '受擊音高變化須保持自然且有界');
    assert.ok(Math.abs(source.naturalEnd - source.startAt - source.duration / source.playbackRate.value) < 1e-9, '切片壽命須依實際播放速度換算');
    assert.ok(source.routeAtStart.has(ctx.gains[1]) && !source.routeAtStart.has(ctx.gains[2]), '受擊人聲走音效通道');
  }
  const variants = sampleSources(h, 'damage');
  assert.equal(variants.length, 3);
  assert.equal(new Set(variants.map((source) => source.offset)).size, 3, '連續受擊輪替三段不同反應');
  assert.ok(new Set(variants.map((source) => source.playbackRate.value)).size > 1, '不同受擊具有受控播放速度變化');
  ctx.advance(1); assertVoiceCleanup(ctx);

  const dense = await sampleHarness();
  const dc = dense.contexts[0];
  hurt(dense); const first = dc.sources.length;
  for (let i = 0; i < 100; i++) hurt(dense);
  assert.equal(dc.sources.length, first, '同格受擊事件應由冷卻去重');
  dc.advance(0.16); hurt(dense);
  assert.equal(sampleSources(dense, 'damage').filter((source) => source.active).length, 2, '不同有效受擊可有兩個短反應並行');
  dc.advance(0.16); const beforeBusy = dc.sources.length; hurt(dense);
  assert.equal(dc.sources.length, beforeBusy, '兩個人聲尚未結束時不可加第三個，也不可用合成備援繞過併發上限');
  dc.advance(1); hurt(dense);
  assert.equal(sampleSources(dense, 'damage').at(-1).offset, variants[2].offset, '因聲部忙碌略過的事件不可消耗下一段人聲');
  for (let i = 0; i < 60; i++) {
    dc.advance(0.16); hurt(dense);
    assert.ok(sampleSources(dense, 'damage').filter((source) => source.active).length <= 2, '連續受擊永遠最多兩個人聲並行');
  }
  assert.ok(sampleSources(dense, 'damage').length > 10, '併發測試需持續回收並播放新的受擊，而非永久關閉');
  assert.ok(dc.maxActive <= 24); dc.advance(2); assertVoiceCleanup(dc);
  results.push('所有音檔獨立下載／解碼緩存；玩家受擊輪替三段短反應與有界音高，同格去重、最多兩個人聲並行且回收');

  for (const [phase, outcome] of [['fetch', 'deferred'], ['decode', 'deferred'], ['fetch', 'reject'], ['fetch', 'http-error'], ['body', 'reject'], ['decode', 'reject']]) {
    const slow = await sampleHarness({ assets: { damage: { [phase]: outcome } } });
    const context = slow.contexts[0];
    hurt(slow);
    assert.ok(context.sources.length > 0, `${phase}/${outcome}受擊當下需立即有合成回饋`);
    assert.equal(sampleSources(slow, 'damage').length, 0);
    const fallbackCount = context.sources.length;
    if (outcome === 'deferred') {
      slow.assets.damage.finishFetch(); slow.assets.damage.finishDecode(); await slow.assets.flush();
      assert.equal(slow.assets.damage.decodedBuffers.length, 1, '延遲受擊音檔確實完成解碼');
      assert.equal(context.sources.length, fallbackCount, '受擊音檔遲到不可補播先前的受擊');
      context.advance(1); hurt(slow);
      assert.equal(sampleSources(slow, 'damage').length, 1, '載入完成後下一次真正受擊才使用音檔');
    } else {
      assert.ok(slow.warnings.length + slow.errors.length > 0, '受擊音檔失敗需可追查');
      context.advance(1); hurt(slow);
      assert.ok(context.sources.length > fallbackCount, '音檔失敗後新的受擊仍保留備援回饋');
    }
    await slow.window.dispatch('pointerdown', { target: slow.canvas }); await slow.assets.flush();
    assert.equal(slow.assets.damage.fetchCalls.length, 1);
    assert.equal(slow.assets.damage.decodeCalls.length, phase === 'fetch' && outcome !== 'deferred' || phase === 'body' ? 0 : 1);
    assert.equal(slow.assets.victory.decodedBuffers.length, 1, '受擊載入失敗不可污染勝利素材');
    assert.equal(slow.assets.defeat.decodedBuffers.length, 1, '受擊載入失敗不可污染敗北素材');
    context.advance(2); assertVoiceCleanup(context);
  }
  results.push('受擊下載／解碼延遲或失敗立即備援，不晚補；載入完成後只供新受擊使用且不污染結算音檔');

  for (const mode of ['muted', 'hidden', 'zero']) {
    const quiet = await sampleHarness();
    await setQuiet(quiet, mode, true);
    const before = quiet.contexts[0].sources.length;
    hurt(quiet); quiet.contexts[0].advance(0.2); hurt(quiet);
    assert.equal(quiet.contexts[0].sources.length, before, `${mode}期間受擊不能建立音檔或備援`);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.equal(sampleSources(quiet, 'damage').length, 0, `${mode}恢復不可補播受擊`);
    quiet.contexts[0].advance(0.2); hurt(quiet);
    const [source] = sampleSources(quiet, 'damage'); assert.ok(source, `${mode}恢復後新受擊可出聲`);
    await setQuiet(quiet, mode, true); quiet.contexts[0].advance(0.05);
    assertVoiceCleanup(quiet.contexts[0], [source]);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.equal(sampleSources(quiet, 'damage').length, 1, `${mode}中斷後不重播舊人聲`);
  }
  for (const event of ['player:died', 'game:lost', 'game:won', 'monster:died']) {
    const ended = await sampleHarness();
    hurt(ended);
    const [source] = sampleSources(ended, 'damage');
    ended.game.events.emit(event, { monster: { type: 'boss' } });
    ended.contexts[0].advance(0.05);
    assertVoiceCleanup(ended.contexts[0], [source]);
    ended.contexts[0].advance(0.2); hurt(ended);
    assert.equal(sampleSources(ended, 'damage').length, 1, `${event}後不能再播放受擊人聲`);
    const ending = sampleSources(ended, event === 'player:died' || event === 'game:lost' ? 'defeat' : 'victory');
    assert.equal(ending.length, 1); assert.equal(ending[0].active, true, '停止受擊尾音不可一起截斷結算音檔');
    ended.contexts[0].advance(9); assertVoiceCleanup(ended.contexts[0]);
  }
  results.push('受擊遵守靜音／隱藏／音效0%，恢復不補播；勝敗均中止舊人聲且保留結算音檔');
  return results;
}

async function checkDefeatSample() {
  const results = [];
  const lose = (h, name = 'player:died') => {
    h.game.player.alive = false;
    h.game.events.emit(name, {});
  };
  for (const first of ['player:died', 'game:lost']) {
    const h = await sampleHarness();
    const ctx = h.contexts[0];
    h.game.paused = true; lose(h, first);
    const [source] = sampleSources(h, 'defeat');
    assert.ok(source, `${first}當下播放敗北音檔，已死亡／暫停不應阻擋結算音效`);
    assert.equal(source.buffer, h.assets.defeat.decodedBuffers[0]);
    assert.ok(source.routeAtStart.has(ctx.gains[1]) && !source.routeAtStart.has(ctx.gains[2]));
    const stop = source.stopAt, total = ctx.sources.length;
    ctx.advance(2.8); lose(h, first === 'player:died' ? 'game:lost' : 'player:died'); h.audio.update(0.05);
    assert.equal(ctx.sources.length, total, '死亡與失敗結算共用一次提示，不能重播或疊合成備援');
    assert.equal(source.active, true); assert.equal(source.stopAt, stop, '失敗結算不能截斷原敗北音檔');
    h.game.events.emit('game:won', {}); h.game.events.emit('monster:died', { monster: { type: 'boss' } });
    assert.equal(ctx.sources.length, total, '敗北先定案後不得再播勝利');
    assert.equal(sampleSources(h, 'victory').length, 0);
    ctx.advance(1); assertVoiceCleanup(ctx);
    lose(h); assert.equal(ctx.sources.length, total, '敗北音檔播完也不能重播');
  }
  const winFirst = await sampleHarness();
  winFirst.game.events.emit('game:won', {});
  const [winner] = sampleSources(winFirst, 'victory');
  const total = winFirst.contexts[0].sources.length;
  lose(winFirst); lose(winFirst, 'game:lost');
  assert.equal(winFirst.contexts[0].sources.length, total, '勝利先定案後不得再播敗北');
  assert.equal(sampleSources(winFirst, 'defeat').length, 0); assert.equal(winner.active, true);
  results.push('死亡／失敗結算共用一次敗北音檔，結算不中斷；勝敗由第一個結果定案，互斥且不重播');

  for (const config of [{ decode: 'deferred' }, { fetch: 'reject' }]) {
    const h = await sampleHarness({ assets: { defeat: config } });
    lose(h); const before = h.contexts[0].sources.length;
    assert.ok(before > 0, '敗北音檔未備妥時立即有合成備援');
    if (config.decode) { h.assets.defeat.finishDecode(); await h.assets.flush(); }
    h.contexts[0].advance(2.8); lose(h, 'game:lost'); h.game.events.emit('game:won', {});
    assert.equal(h.contexts[0].sources.length, before, '敗北備援不因晚到素材、結算或反向結果重播');
    assert.equal(sampleSources(h, 'defeat').length, 0);
    h.contexts[0].advance(2); assertVoiceCleanup(h.contexts[0]);
  }
  for (const mode of ['muted', 'hidden', 'zero']) {
    const quiet = await sampleHarness();
    await setQuiet(quiet, mode, true); const before = quiet.contexts[0].sources.length;
    lose(quiet); assert.equal(quiet.contexts[0].sources.length, before, `${mode}敗北不能建立音檔或備援`);
    await setQuiet(quiet, mode, false); const restored = quiet.contexts[0].sources.length;
    lose(quiet, 'game:lost'); quiet.game.events.emit('game:won', {});
    assert.equal(quiet.contexts[0].sources.length, restored, `${mode}恢復不能補播任何結算音檔`);
    const interrupted = await sampleHarness(); lose(interrupted);
    const [source] = sampleSources(interrupted, 'defeat');
    await setQuiet(interrupted, mode, true); interrupted.contexts[0].advance(0.05);
    assertVoiceCleanup(interrupted.contexts[0], [source]);
    await setQuiet(interrupted, mode, false); lose(interrupted, 'game:lost');
    assert.equal(sampleSources(interrupted, 'defeat').length, 1); assert.equal(source.active, false);
  }
  results.push('敗北延遲／失敗即時備援且不晚補；靜音／隱藏／音效0%中斷與恢復均不重播');

  for (const ready of [true, false]) for (const kind of ['victory', 'defeat']) {
    const saturated = await sampleHarness(ready ? {} : { assets: { [kind]: { fetch: 'reject' } } });
    const ctx = saturated.contexts[0];
    // 持續事件填滿聲部；不依賴任何一首配樂第一拍恰好包含幾個音符。
    for (let i = 0; i < 40 && ctx.sources.filter((source) => source.active).length < 23; i++) {
      if (i > 0) ctx.advance(0.16);
      for (const effect of ['explode', 'burn', 'pull', 'pull-end', 'trap', 'trap-trigger', 'heal']) saturated.game.audio.playEffect(effect);
      saturated.audio.update(0.016);
      saturated.game.events.emit('player:hurt', { amount: 10, hp: 80 });
    }
    assert.equal(ctx.sources.filter((source) => source.active).length, 23, '密集效果加配樂填滿一般聲部時保留一格結算音檔');
    const beforeEnding = ctx.sources.length;
    if (kind === 'victory') saturated.game.events.emit('game:won', {}); else lose(saturated);
    assert.equal(sampleSources(saturated, kind).length, ready ? 1 : 0, '滿載時已載入的勝敗音檔仍可立即播放');
    assert.ok(ctx.sources.length > beforeEnding, '滿載且音檔下載失敗時也必須保留至少一個終局識別備援音');
    assert.equal(ctx.maxActive, 24, '保留的結算聲部可用，但總上限仍為24');
    ctx.advance(9); assertVoiceCleanup(ctx);
  }
  results.push('密集配樂與音效保留一個結算音檔聲部，勝敗滿載可播且總聲部仍最多24');
  return results;
}

async function checkBladeSamples() {
  const results = [];
  const weapon = { id: 'blade-test', attackStyle: 'slash', element: '無' };
  const bladeKinds = ['bladeSwing', 'bladeHit', 'bladeBlock'];
  const bladeSources = (h) => bladeKinds.flatMap((kind) => sampleSources(h, kind));
  const useBlade = (h, kind, selected = weapon) => {
    if (kind === 'bladeSwing') h.game.events.emit('player:attack', { weapon: selected });
    else h.game.events.emit('monster:hit', { monster: { type: 'weapon-check' }, weapon: selected, multiplier: kind === 'bladeBlock' ? 0.5 : 1 });
  };
  let random = 0.5;
  const h = await sampleHarness({ random: () => random });
  const ctx = h.contexts[0];
  for (const kind of bladeKinds) {
    ctx.advance(2); useBlade(h, kind);
    const [source] = sampleSources(h, kind);
    assert.ok(source, `${kind}斬擊事件必須使用對應真實刀刃音檔`);
    assert.equal(source.startAt, ctx.currentTime);
    assert.ok(source.routeAtStart.has(ctx.gains[1]) && !source.routeAtStart.has(ctx.gains[2]), '刀刃錄音走音效通道');
    assert.ok(source.offset + source.duration <= source.buffer.duration, '刀刃切片不可讀過素材尾端');
  }
  const beforeOther = bladeSources(h).length;
  for (const style of ['smash', 'shoot', 'magic']) {
    ctx.advance(2);
    const selected = { ...weapon, attackStyle: style };
    const before = ctx.sources.length;
    useBlade(h, 'bladeSwing', selected); useBlade(h, 'bladeHit', selected);
    assert.ok(ctx.sources.length > before, `${style}仍需保留自己的攻擊與命中聲`);
  }
  assert.equal(bladeSources(h).length, beforeOther, '敲擊／射擊／魔法不可誤用刀刃素材');

  const identity = (source) => {
    const filters = [...source.routeAtStart].filter((node) => node.kind === 'filter');
    return { filter: filters.map((node) => [node.type, node.frequency.values.map((event) => event.value)]), rate: source.playbackRate.value };
  };
  const distinct = new Set();
  for (const id of ['blade-a', 'blade-b', 'blade-c', 'blade-d', 'blade-e', 'blade-f']) {
    const selected = { ...weapon, id };
    ctx.advance(2); useBlade(h, 'bladeSwing', selected);
    const first = identity(sampleSources(h, 'bladeSwing').at(-1));
    ctx.advance(2); useBlade(h, 'bladeSwing', { ...selected });
    assert.deepEqual(identity(sampleSources(h, 'bladeSwing').at(-1)), first, '同把武器在相同隨機量下維持穩定材質身分');
    distinct.add(JSON.stringify(first.filter));
  }
  assert.ok(distinct.size > 1, '不同武器的刀刃材質不能只靠每次亂數或移調，濾波配方也需不同');
  for (random of [0, 0.5, 0.999]) for (const id of ['blade-a', 'blade-b', 'blade-c']) {
    ctx.advance(2); useBlade(h, 'bladeSwing', { ...weapon, id });
    const source = sampleSources(h, 'bladeSwing').at(-1);
    assert.ok(source.playbackRate.value >= 0.97 && source.playbackRate.value <= 1.03, '材質與隨機量合計的刀刃速度變化仍須有界');
  }
  ctx.advance(2); assertVoiceCleanup(ctx);
  for (let i = 0; i < 5; i++) await h.window.dispatch('pointerdown', { target: h.canvas });
  await h.assets.flush();
  for (const record of h.assets.entries) {
    assert.equal(record.fetchCalls.length, 1, `${record.name}多次攻擊與手勢不可重抓音檔`);
    assert.equal(record.decodeCalls.length, 1, `${record.name}多次攻擊與手勢不可重複解碼`);
  }
  results.push('斬擊揮刀／命中／抵抗各用真刀刃素材，其他武器音色保留；武器材質身分穩定且微變有界，各URL只載入一次');

  for (const kind of bladeKinds) for (const [phase, outcome] of [['fetch', 'deferred'], ['decode', 'deferred'], ['fetch', 'reject'], ['decode', 'reject']]) {
    const slow = await sampleHarness({ assets: { [kind]: { [phase]: outcome } } });
    const context = slow.contexts[0];
    useBlade(slow, kind);
    assert.ok(context.sources.length > 0, `${kind} ${phase}/${outcome}當下應有刀刃備援，不等待下載`);
    assert.equal(sampleSources(slow, kind).length, 0);
    const beforeReady = context.sources.length;
    if (outcome === 'deferred') {
      slow.assets[kind].finishFetch(); slow.assets[kind].finishDecode(); await slow.assets.flush();
      assert.equal(slow.assets[kind].decodedBuffers.length, 1, '延遲刀刃音檔確實完成產品解碼流程');
      assert.equal(context.sources.length, beforeReady, '刀刃錄音遲到不可補播過去的揮擊或命中');
      context.advance(2); useBlade(slow, kind);
      assert.equal(sampleSources(slow, kind).length, 1, '準備完成後下一次真正操作才使用刀刃錄音');
    } else {
      assert.ok(slow.warnings.length + slow.errors.length > 0, '刀刃載入失敗需可追查');
      context.advance(2); useBlade(slow, kind);
      assert.ok(context.sources.length > beforeReady, '刀刃載入失敗時後續操作仍有備援回饋');
    }
    assert.equal(slow.assets[kind].fetchCalls.length, 1);
    for (const other of slow.assets.entries.filter((record) => record.name !== kind)) assert.equal(other.decodedBuffers.length, 1, '單一刀刃素材失敗不可污染其他音檔');
    context.advance(3); assertVoiceCleanup(context);
  }
  results.push('三種刀刃錄音下載／解碼延遲或失敗都有即時備援，載入完成不補播舊事件，個別失敗不污染其他素材');

  for (const mode of ['muted', 'hidden', 'zero']) {
    const quiet = await sampleHarness();
    await setQuiet(quiet, mode, true); const before = quiet.contexts[0].sources.length;
    for (const kind of bladeKinds) useBlade(quiet, kind);
    assert.equal(quiet.contexts[0].sources.length, before, `${mode}期間刀刃錄音與備援均不可建立`);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.equal(bladeSources(quiet).length, 0, `${mode}恢復不補播刀刃錄音`);
    quiet.contexts[0].advance(2);
    for (const kind of bladeKinds) useBlade(quiet, kind);
    const sources = bladeSources(quiet); assert.equal(sources.length, 3, `${mode}恢復後新的刀刃操作可出聲`);
    await setQuiet(quiet, mode, true); quiet.contexts[0].advance(0.05);
    assertVoiceCleanup(quiet.contexts[0], sources);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.equal(bladeSources(quiet).length, 3, `${mode}中斷後不重播舊刀刃尾音`);
  }

  const dense = await sampleHarness({ assets: { bladeSwing: { duration: 2 }, bladeHit: { duration: 2 }, bladeBlock: { duration: 2 } } });
  const dc = dense.contexts[0];
  for (const kind of bladeKinds) useBlade(dense, kind);
  dc.advance(0.2); useBlade(dense, 'bladeSwing');
  assert.equal(bladeSources(dense).filter((source) => source.active).length, 4, '刀刃人為長尾測試確實填滿四個錄音聲部');
  const beforeBusy = dc.sources.length;
  useBlade(dense, 'bladeHit'); useBlade(dense, 'bladeBlock');
  assert.equal(dc.sources.length, beforeBusy, '刀刃四聲部已滿時不可加錄音或以備援繞過上限');
  for (let i = 0; i < 40; i++) {
    dc.advance(0.16);
    for (const kind of bladeKinds) useBlade(dense, kind);
    assert.ok(bladeSources(dense).filter((source) => source.active).length <= 4, '長時間連擊仍限制刀刃錄音四聲部');
  }
  assert.ok(bladeSources(dense).length > 4, '聲部回收後新的刀刃錄音仍能播放');
  dc.advance(3); assertVoiceCleanup(dc); assert.ok(dc.maxActive <= 24);
  results.push('刀刃錄音遵守靜音／隱藏／音效0%，不晚補；最多四個錄音並行、忙碌不疊備援，尾音完整清理');
  return results;
}

async function checkMonsterSamples() {
  const results = [];
  const kinds = { skeleton: 'monsterSkeleton', flyer: 'monsterFlyer', ghost: 'monsterGhost', blob: 'monsterBlob', boss: 'monsterBoss' };
  const weapon = { id: 'monster-check-blade', attackStyle: 'slash', element: '無' };
  const hit = (h, type, multiplier = 1) => h.game.events.emit('monster:hit', {
    monster: { id: `check-${type}`, type, alive: true, weak: 'slash' }, weapon, multiplier,
  });
  const monsterSources = (h) => Object.values(kinds).flatMap((kind) => sampleSources(h, kind));
  const synthesized = (h, sources) => sources.filter((source) => !h.assets.entries.some((asset) => asset.decodedBuffers.includes(source.buffer)));
  const h = await sampleHarness();
  const ctx = h.contexts[0];
  for (const [type, kind] of Object.entries(kinds)) {
    ctx.advance(2); const beforeWeapon = sampleSources(h, 'bladeHit').length;
    hit(h, type);
    const [source] = sampleSources(h, kind);
    assert.ok(source, `${type}必須使用自己的受擊錄音`);
    assert.ok(Math.abs(source.startAt - ctx.currentTime - 0.028) < 1e-8, '怪物反應比武器瞬態晚28ms，保持接觸清晰');
    assert.equal(sampleSources(h, 'bladeHit').length, beforeWeapon + 1, '怪物反應必須和武器接觸聲分層，不能取代武器聲');
    assert.ok(source.routeAtStart.has(ctx.gains[1]) && !source.routeAtStart.has(ctx.gains[2]));
  }
  assert.equal(new Set(monsterSources(h).map((source) => source.buffer)).size, 5, '五種怪物不可共用同一段受擊素材');
  assert.equal(sampleSources(h, 'damage').length, 0, '怪物受擊不能混用玩家人聲');
  for (const multiplier of [0.5, 1, 2]) {
    ctx.advance(2); const before = ctx.sources.length, beforeMonster = monsterSources(h).length;
    hit(h, 'skeleton', multiplier);
    const sources = ctx.sources.slice(before);
    const monster = sampleSources(h, 'monsterSkeleton').at(-1);
    const body = sampleSources(h, multiplier < 1 ? 'bladeBlock' : 'bladeHit').at(-1);
    assert.equal(monsterSources(h).length, beforeMonster + 1, '抵抗、普通與弱點均保留怪物反應層');
    assert.ok(sources.indexOf(monster) > sources.indexOf(body), '弱點提示與武器本體先取得聲部，怪物反應排在其後');
    if (multiplier > 1) assert.ok(sources.indexOf(body) >= 3, '弱點的完整三聲部識別提示優先於武器與怪物素材');
  }
  ctx.advance(2); const beforeUnknown = monsterSources(h).length, beforeBody = sampleSources(h, 'bladeHit').length;
  hit(h, 'unknown-monster');
  assert.equal(monsterSources(h).length, beforeUnknown, '未知怪物型別略過自身反應層');
  assert.equal(sampleSources(h, 'bladeHit').length, beforeBody + 1, '未知怪物仍保留有效武器命中聲');
  ctx.advance(2); h.game.events.emit('player:hurt', {});
  assert.equal(sampleSources(h, 'damage').length, 1); assert.equal(monsterSources(h).length, beforeUnknown, '玩家受擊也不反向混入怪物素材');
  ctx.advance(2); assertVoiceCleanup(ctx);
  results.push('五種怪物各用獨立素材，與武器／弱點提示分層，未知怪型保留武器聲，玩家人聲完全分離');

  const dense = await sampleHarness();
  const dc = dense.contexts[0];
  hit(dense, 'skeleton'); hit(dense, 'flyer');
  assert.equal(sampleSources(dense, 'monsterSkeleton').length, 1);
  assert.equal(sampleSources(dense, 'monsterFlyer').length, 1, '同格不同怪型不能被武器或另一怪型的冷卻吞掉');
  let before = dc.sources.length;
  for (let i = 0; i < 100; i++) { hit(dense, 'skeleton'); hit(dense, 'flyer'); }
  assert.equal(dc.sources.length, before, '同格同怪型群怪受擊應去重');
  dc.advance(0.2); before = dc.sources.length;
  hit(dense, 'ghost');
  assert.equal(monsterSources(dense).filter((source) => source.active).length, 2, '怪物錄音總共最多兩個並行');
  assert.equal(sampleSources(dense, 'monsterGhost').length, 0, '兩個怪物錄音忙碌時不能加第三個');
  assert.equal(synthesized(dense, dc.sources.slice(before)).length, 0, '忙碌時不可用合成備援繞過怪物併發上限');
  dc.advance(1); hit(dense, 'ghost');
  assert.equal(sampleSources(dense, 'monsterGhost').length, 1, '聲部回收後新的怪物受擊仍可播放');
  const types = Object.keys(kinds);
  for (let i = 0; i < 50; i++) {
    dc.advance(0.16); hit(dense, types[i % types.length]);
    assert.ok(monsterSources(dense).filter((source) => source.active).length <= 2, '持續群怪事件仍維持兩聲部上限');
  }
  dc.advance(2); assertVoiceCleanup(dc); assert.ok(dc.maxActive <= 24);
  results.push('怪物冷卻獨立於武器與其他怪型，同型群怪去重，最多兩個反應並行且忙碌不疊備援');

  for (const [type, kind] of Object.entries(kinds)) for (const [phase, outcome] of [['decode', 'deferred'], ['fetch', 'reject']]) {
    const slow = await sampleHarness({ assets: { [kind]: { [phase]: outcome } } });
    const context = slow.contexts[0];
    hit(slow, type);
    assert.ok(synthesized(slow, context.sources).length > 0, `${type}錄音未就緒時立刻給怪物材質備援`);
    assert.equal(sampleSources(slow, kind).length, 0);
    const count = context.sources.length;
    if (outcome === 'deferred') {
      slow.assets[kind].finishDecode(); await slow.assets.flush();
      assert.equal(slow.assets[kind].decodedBuffers.length, 1);
      assert.equal(context.sources.length, count, '怪物錄音晚解碼不能補播舊命中');
      context.advance(2); hit(slow, type);
      assert.equal(sampleSources(slow, kind).length, 1, '載入完成後只為新命中播放怪物錄音');
    } else assert.ok(slow.warnings.length > 0, '怪物素材失敗應可追查');
    assert.equal(slow.assets[kind].fetchCalls.length, 1);
    assert.equal(sampleSources(slow, 'damage').length, 0, '怪物備援也不能混用玩家素材');
    context.advance(2); assertVoiceCleanup(context);
  }

  for (const mode of ['muted', 'hidden', 'zero']) {
    const quiet = await sampleHarness();
    await setQuiet(quiet, mode, true); const count = quiet.contexts[0].sources.length;
    for (const type of types) hit(quiet, type);
    assert.equal(quiet.contexts[0].sources.length, count, `${mode}怪物錄音與備援都不可建立`);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.equal(monsterSources(quiet).length, 0, `${mode}恢復不補播怪物反應`);
    quiet.contexts[0].advance(1); hit(quiet, 'skeleton'); hit(quiet, 'flyer');
    const old = monsterSources(quiet); assert.equal(old.length, 2);
    await setQuiet(quiet, mode, true); quiet.contexts[0].advance(0.05); assertVoiceCleanup(quiet.contexts[0], old);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.equal(monsterSources(quiet).length, 2, '恢復不可復活舊怪物尾音');
  }
  for (const fallback of [false, true]) for (const result of ['game:won', 'player:died']) {
    const ended = await sampleHarness(fallback ? { assets: { monsterGhost: { decode: 'deferred' } } } : {});
    hit(ended, 'ghost');
    const old = fallback ? synthesized(ended, ended.contexts[0].sources) : monsterSources(ended);
    assert.ok(old.length > 0);
    ended.game.events.emit(result, {}); ended.contexts[0].advance(0.05);
    assertVoiceCleanup(ended.contexts[0], old);
    const count = ended.contexts[0].sources.length;
    ended.assets.monsterGhost.finishDecode(); await ended.assets.flush();
    ended.contexts[0].advance(0.3); hit(ended, 'ghost');
    assert.equal(ended.contexts[0].sources.length, count, '結算後不重播怪物錄音或備援，晚載也不補播');
    ended.contexts[0].advance(9); assertVoiceCleanup(ended.contexts[0]);
  }
  assert.deepEqual(h.errors, []); assert.deepEqual(h.warnings, []);
  results.push('怪物錄音未就緒有即時材質備援但不晚補；靜音／隱藏／音效0%與勝敗完整清理錄音及備援尾音');
  return results;
}

async function checkWeaponImpactSamples() {
  const results = [];
  const families = [
    ['hammerImpact', { id: 'hammer', kind: '鐵鎚', attackStyle: 'smash' }],
    ['bowImpact', { id: 'bow', kind: '長弓', attackStyle: 'shoot', hold: 'bow' }],
    ['gunImpact', { id: 'gun', kind: '槍', attackStyle: 'shoot', hold: 'gun' }],
    ['throwImpact', { id: 'throw', kind: '投刃', attackStyle: 'shoot', hold: 'palm' }],
    ['magicImpact', { id: 'magic', kind: '魔法書', attackStyle: 'magic' }],
  ];
  const hit = (h, weapon, multiplier = 1) => h.game.events.emit('monster:hit', { monster: { type: 'weapon-check' }, weapon: { element: '無', ...weapon }, multiplier });
  const h = await sampleHarness({ random: () => 0.5 });
  const ctx = h.contexts[0];
  for (const [kind, weapon] of families) {
    for (const multiplier of [1, 2]) {
      ctx.advance(2); const before = sampleSources(h, kind).length;
      hit(h, weapon, multiplier);
      assert.equal(sampleSources(h, kind).length, before + 1, `${kind}普通與弱點命中都使用自己的素材`);
    }
    ctx.advance(2); const before = sampleSources(h, kind).length, allBefore = ctx.sources.length;
    hit(h, weapon, 0.5);
    assert.equal(sampleSources(h, kind).length, before, `${kind}抵抗不可誤用完整命中錄音`);
    assert.ok(ctx.sources.length > allBefore, `${kind}抵抗仍有獨立材質回饋`);
  }
  assert.equal(new Set(families.map(([kind]) => sampleSources(h, kind)[0].buffer)).size, 5, '錘／箭／彈／投刃／魔法五種命中不得共用素材');

  // 來自 forge/index.js 的起始武器／FIST欄位，及CONTRACT定義的soft/use，避免只看attackStyle。
  const semantic = [
    [{ id: 'fist', name: '拳頭', kind: '拳頭', element: '無', attackStyle: 'smash' }, null],
    [{ name: '路邊撿的木棒', kind: '木棒', element: '草', attackStyle: 'slash', attack: 2 }, null],
    [{ name: '快碎掉的石鎚', kind: '石鎚', element: '土', attackStyle: 'smash', attack: 5 }, 'hammerImpact'],
    [{ id: 'whip', kind: '皮鞭', soft: 'whip', attackStyle: 'slash' }, null],
    [{ id: 'chain', kind: '鎖鏈', soft: 'chain', attackStyle: 'slash' }, null],
    [{ id: 'flail', kind: '流星錘', soft: 'flail', attackStyle: 'smash' }, 'hammerImpact'],
    [{ id: 'umbrella', kind: '雨傘', use: 'glide', attackStyle: 'slash' }, null],
    [{ id: 'spring', kind: '彈簧鞋', use: 'bounce', attackStyle: 'smash' }, null],
    [{ id: 'bomb', kind: '炸彈', mode: 'palm', effect: 'explode', attackStyle: 'shoot' }, null],
  ];
  const weaponRecords = ['bladeSwing', 'bladeHit', 'bladeBlock', ...families.map(([kind]) => kind)];
  for (const [weapon, expected] of semantic) {
    ctx.advance(2); const before = ctx.sources.length;
    h.game.events.emit('player:attack', { weapon }); hit(h, weapon);
    const created = ctx.sources.slice(before);
    assert.ok(created.length > 0, `${weapon.kind}保留自身動作／接觸回饋`);
    const recorded = weaponRecords.filter((kind) => created.some((source) => h.assets[kind].decodedBuffers.includes(source.buffer)));
    assert.deepEqual(recorded, expected ? [expected] : [], `${weapon.kind}須依真實材質／用法分流，不能只依slash/smash分類`);
    if (weapon.soft === 'flail') assert.ok(created.some((source) => !h.assets.decodedBuffers.includes(source.buffer)), '流星錘除重擊錄音仍保留鏈條特徵');
  }
  for (const effect of ['explode', 'burn', 'pull', 'trap', 'guard', 'dud', 'heal']) for (const multiplier of [1, 2]) {
    ctx.advance(2); const before = ctx.sources.length;
    hit(h, { id: `effect-${effect}`, attackStyle: 'shoot', mode: 'palm', effect }, multiplier);
    const created = ctx.sources.slice(before);
    if (effect === 'dud' || effect === 'heal') assert.equal(created.length, 0, `${effect}不能因通用命中事件誤播攻擊或弱點提示`);
    else {
      assert.ok(created.length > 0, `${effect}保留特殊效果自己的命中聲`);
      assert.ok(created.every((source) => !h.assets.decodedBuffers.includes(source.buffer)), `${effect}不能因shoot分類誤用投刃或其他武器錄音`);
    }
  }
  ctx.advance(2); assertVoiceCleanup(ctx);
  results.push('錘／弓／槍／投刃／魔法各用獨立素材；拳頭、木棒、鞭鏈、道具與特殊效果語義分流，流星錘保留重擊及鏈條');

  for (const [kind, weapon] of families) for (const [phase, outcome] of [['decode', 'deferred'], ['fetch', 'reject']]) {
    const slow = await sampleHarness({ assets: { [kind]: { [phase]: outcome } } });
    hit(slow, weapon); assert.ok(slow.contexts[0].sources.length > 0, `${kind}未備妥時立即有材質備援`);
    assert.equal(sampleSources(slow, kind).length, 0);
    const beforeReady = slow.contexts[0].sources.length;
    if (outcome === 'deferred') {
      slow.assets[kind].finishDecode(); await slow.assets.flush();
      assert.equal(slow.contexts[0].sources.length, beforeReady, '武器命中素材晚載不可補播舊事件');
      slow.contexts[0].advance(2); hit(slow, weapon);
      assert.equal(sampleSources(slow, kind).length, 1, '新命中才使用完成解碼的錄音');
    } else assert.ok(slow.warnings.length > 0);
    assert.equal(slow.assets[kind].fetchCalls.length, 1);
    slow.contexts[0].advance(2); assertVoiceCleanup(slow.contexts[0]);
  }
  for (const mode of ['muted', 'hidden', 'zero']) {
    const quiet = await sampleHarness();
    await setQuiet(quiet, mode, true); const before = quiet.contexts[0].sources.length;
    for (const [, weapon] of families) { hit(quiet, weapon); quiet.contexts[0].advance(0.2); }
    assert.equal(quiet.contexts[0].sources.length, before, `${mode}五種武器命中錄音與備援均保持安靜`);
    await setQuiet(quiet, mode, false); await quiet.assets.flush();
    assert.ok(families.every(([kind]) => sampleSources(quiet, kind).length === 0), '恢復不補播任何積欠武器命中');
    for (const [kind, weapon] of families) { quiet.contexts[0].advance(2); hit(quiet, weapon); assert.equal(sampleSources(quiet, kind).length, 1); }
  }
  results.push('五種武器命中素材載入失敗或延遲有即時備援；靜音／隱藏／音效0%安靜，晚載及恢復不補播');
  return results;
}

async function checkAudio() {
  const results = [];
  const h = await makeAudioHarness();
  h.audio.update(0.016);
  h.game.audio.playEffect('explode');
  assert.equal(h.contexts.length, 0, '手勢前不可啟用 AudioContext');
  await h.window.dispatch('pointerdown', { target: h.canvas });
  const ctx = h.contexts[0];
  const [master, effectsBus, musicBus] = ctx.gains;
  const defaultMaster = master.gain.value;
  const defaultEffects = effectsBus.gain.value;
  const defaultMusic = musicBus.gain.value;
  for (const value of [defaultMaster, defaultEffects, defaultMusic]) assert.ok(Number.isFinite(value) && value > 0 && value <= 1, '預設通道音量必須有效且非靜音');
  const closeTo = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-10, message);
  assert.equal(h.game.audio.toggleButton, h.button);
  assert.equal(typeof h.game.audio.playForgeHammer, 'function');
  const musicAutomation = musicBus.gain.values.length;
  const effectsAutomation = effectsBus.gain.values.length;
  for (let i = 0; i < 60; i++) h.audio.update(0.016);
  assert.equal(musicBus.gain.values.length, musicAutomation, '同音量不可每幀堆疊 BGM 淡變');
  assert.equal(effectsBus.gain.values.length, effectsAutomation, '同音量不可每幀堆疊 SFX 淡變');
  h.music.value = '35'; await h.music.dispatch('input');
  h.effects.value = '60'; await h.effects.dispatch('input');
  closeTo(musicBus.gain.value, defaultMusic * 0.35, '音樂滑桿依預設混音等比例調整');
  closeTo(effectsBus.gain.value, defaultEffects * 0.6, '音效滑桿依預設混音等比例調整');
  assert.equal(h.music.attributes['aria-valuetext'], '35%');
  assert.equal(h.storage.get('handy-arsenal-music-volume'), '35');
  h.game.paused = true; h.audio.update(0.016);
  const pausedAt35 = musicBus.gain.value;
  h.music.value = '100'; await h.music.dispatch('input');
  assert.ok(musicBus.gain.value > 0 && musicBus.gain.value < defaultMusic, '暫停時配樂應適度降低');
  closeTo(pausedAt35, musicBus.gain.value * 0.35, '暫停混音仍保留使用者音量比例');
  h.music.value = '35'; await h.music.dispatch('input');
  assert.equal(h.button.hidden, false, '短命中停頓不應讓喇叭閃動');
  for (let i = 0; i < 11; i++) h.audio.update(0.05);
  assert.equal(h.button.hidden, false, '開場暫停仍可調整音量');
  h.game.paused = false; h.audio.update(0.016);
  h.music.value = '0'; await h.music.dispatch('input');
  assert.equal(musicBus.gain.value, 0, '可單獨關閉音樂');
  closeTo(effectsBus.gain.value, defaultEffects * 0.6, '音樂音量不影響音效');
  ctx.advance(2);
  const noMusic = ctx.sources.length;
  for (let i = 0; i < 10; i++) { h.audio.update(0.05); ctx.advance(0.42); }
  assert.equal(ctx.sources.length, noMusic, '音樂 0% 不應建立無聲 BGM 聲部');
  h.effects.value = '0'; await h.effects.dispatch('input');
  h.game.audio.playEffect('explode');
  assert.equal(ctx.sources.length, noMusic, '音效 0% 不應建立無聲聲部');
  h.effects.value = '60'; await h.effects.dispatch('input'); ctx.advance(1);
  results.push('預設混音有效、音樂／音效獨立0–100%、百分比、儲存、暫停比例、避免每幀重排音量');

  ctx.advance(2);
  for (const effect of ['explode', 'burn', 'pull', 'pull-end', 'trap', 'trap-trigger', 'heal', 'dud']) {
    const before = ctx.sources.length;
    h.game.audio.playEffect(effect);
    assert.ok(ctx.sources.length > before, `${effect} 應發出效果音`);
    const once = ctx.sources.length;
    h.game.audio.playEffect(effect);
    assert.equal(ctx.sources.length, once, `${effect} 同時重複呼叫應去重`);
    ctx.advance(1);
    h.game.audio.playEffect(effect);
    assert.ok(ctx.sources.length > once, `${effect} 冷卻後可重播`);
    ctx.advance(1);
  }
  const beforeBlock = ctx.sources.length;
  h.game.events.emit('player:blocked', {});
  assert.ok(ctx.sources.length > beforeBlock, '盾擋事件應播放金屬音');
  const beforeUnknown = ctx.sources.length;
  h.game.audio.playEffect('unknown');
  h.game.audio.playEffect('toString'); h.game.audio.playEffect('__proto__');
  assert.equal(ctx.sources.length, beforeUnknown, '未知效果不應報錯或誤播');
  const weapon = { attackStyle: 'smash' };
  for (let i = 0; i < 100; i++) {
    ctx.currentTime += 0.08;
    h.game.events.emit('player:attack', { weapon });
    h.game.events.emit('monster:hit', { monster: {}, multiplier: 2, weapon });
    h.audio.update(0.016);
  }
  assert.ok(ctx.maxActive <= 24, `最多 24 聲部，目前 ${ctx.maxActive}`);
  await h.mute.dispatch('click'); ctx.advance(0.03);
  assert.equal(master.gain.value, 0);
  assert.equal(ctx.sources.filter((s) => s.active).length, 0, '靜音應停止並清除所有聲部');
  const mutedCount = ctx.sources.length;
  h.game.audio.playEffect('heal'); h.audio.update(1);
  assert.equal(ctx.sources.length, mutedCount, '靜音期間不建立新聲部');
  await h.mute.dispatch('click');
  assert.equal(master.gain.value, defaultMaster, '取消靜音恢復目前設計的主音量');
  closeTo(effectsBus.gain.value, defaultEffects * 0.6, '取消靜音保留通道音量');
  results.push('八種效果、盾擋事件、效果冷卻、24 聲部上限、靜音清理與還原');

  h.game.input.setHeld('KeyW', true); h.game.input.press('KeyJ'); h.game.input.mouse.right = true;
  h.document.pointerLockElement = h.canvas;
  await h.button.dispatch('click');
  assert.equal(h.panel.hidden, false); assert.equal(h.document.activeElement, h.mute);
  assert.equal(h.button.attributes['aria-expanded'], 'true');
  assert.equal(h.button.attributes['aria-pressed'], undefined, '喇叭是設定入口，不可宣稱為靜音切換');
  assert.equal(h.mute.attributes['aria-pressed'], 'false');
  assert.equal(h.document.pointerLockElement, null);
  assert.equal(h.game.paused, false, '音量面板不可暫停遊戲');
  assert.equal(h.game.input.held('KeyW'), false); assert.equal(h.game.input.pressed('KeyJ'), false);
  assert.equal(h.game.input.mouse.right, false);
  h.game.paused = true; h.audio.update(0.05);
  assert.equal(h.panel.hidden, false, '短打擊停頓不應關閉已開音量面板');
  h.game.paused = false; h.audio.update(0.016);
  h.music.focus();
  for (const code of ['KeyJ', 'KeyF', 'Space', 'Digit1', 'ArrowLeft']) {
    const key = await h.window.dispatch('keydown', { code, target: h.music });
    assert.equal(h.game.input.pressed(code), false, `${code} 不可穿透`);
    assert.equal(key.defaultPrevented, false, `${code} 保留原生控制操作`);
  }
  await h.window.dispatch('keydown', { code: 'Tab', target: h.music });
  assert.equal(h.document.activeElement, h.effects);
  await h.window.dispatch('keydown', { code: 'Tab', target: h.effects });
  assert.equal(h.document.activeElement, h.button, 'Tab 在設定面板與喇叭內循環');
  assert.equal(h.panel.hidden, false);
  h.music.focus();
  h.game.input.setHeld('KeyW', true);
  await h.window.dispatch('keyup', { code: 'KeyW', target: h.music });
  assert.equal(h.game.input.held('KeyW'), false, 'keyup 不可阻止釋放舊按鍵');
  await h.window.dispatch('keydown', { code: 'Escape', target: h.music });
  assert.equal(h.panel.hidden, true); assert.equal(h.document.activeElement, h.button);
  await h.button.dispatch('click'); h.canvas.focus();
  assert.equal(h.panel.hidden, true, '焦點離開應收起面板');
  await h.button.dispatch('click'); await h.window.dispatch('blur');
  assert.equal(h.panel.hidden, true, '離開視窗應收起面板');
  await h.button.dispatch('click'); h.game.events.emit('altar:open', {});
  assert.equal(h.panel.hidden, true); assert.equal(h.button.hidden, true);
  h.game.events.emit('altar:close', {}); h.audio.update(0.016);
  assert.equal(h.button.hidden, false);
  h.game.paused = true; h.audio.update(0.016); h.button.focus();
  let introTab = 0;
  h.window.addEventListener('keydown', (event) => { introTab++; event.stopImmediatePropagation(); }, true);
  await h.window.dispatch('keydown', { code: 'Tab', target: h.button });
  assert.equal(introTab, 1, '開場 Tab 留給原本焦點管理');
  await h.window.dispatch('keydown', { code: 'Enter', target: h.button });
  assert.equal(introTab, 1, '靜音 Enter 不可穿透開場');
  await h.button.dispatch('click');
  assert.equal(h.panel.hidden, false, '開場暫停時仍可開設定');
  assert.equal(h.game.paused, true, '調音量不能開始遊戲');
  await h.window.dispatch('keydown', { code: 'Tab', target: h.mute });
  assert.equal(h.document.activeElement, h.music);
  assert.equal(introTab, 1, '面板 Tab 不能被開場接走');
  await h.mute.dispatch('click');
  assert.equal(h.button.textContent, '🔇'); assert.equal(h.mute.attributes['aria-pressed'], 'true');
  await h.mute.dispatch('click');
  results.push('面板焦點、Escape／失焦／祭壇收起、解除滑鼠鎖定、真實 core.input 不穿透、開場按鈕相容');

  h.document.hidden = true; await h.document.dispatch('visibilitychange'); ctx.advance(0.03);
  assert.equal(ctx.state, 'suspended'); assert.equal(master.gain.value, 0);
  assert.equal(ctx.sources.filter((s) => s.active).length, 0);
  h.document.hidden = false; await h.document.dispatch('visibilitychange');
  assert.equal(ctx.state, 'running');
  for (const endEvent of ['game:won', 'player:died', 'monster:died']) {
    const ended = await makeAudioHarness(); await ended.window.dispatch('pointerdown', { target: ended.canvas });
    ended.audio.update(0.016);
    ended.game.events.emit(endEvent, { monster: { type: 'boss' } });
    const afterEnd = ended.contexts[0].sources.length;
    ended.contexts[0].advance(3); ended.audio.update(1);
    assert.equal(ended.contexts[0].sources.length, afterEnd, `${endEvent} 後停止 BGM`);
    assert.equal(ended.errors.length, 0);
  }
  results.push('分頁 suspend／resume、勝利／死亡／魔王死亡停樂');

  const restored = await makeAudioHarness(new Map([
    ['handy-arsenal-muted', '1'], ['handy-arsenal-music-volume', '35'], ['handy-arsenal-effects-volume', '0'],
  ]));
  await restored.window.dispatch('pointerdown', { target: restored.canvas });
  assert.equal(restored.contexts[0].gains[0].gain.value, 0);
  assert.equal(restored.music.value, '35'); assert.equal(restored.effects.value, '0');
  const invalid = await makeAudioHarness(new Map([
    ['handy-arsenal-music-volume', 'garbage'], ['handy-arsenal-effects-volume', '150'],
  ]));
  assert.equal(invalid.music.value, '100'); assert.equal(invalid.effects.value, '100');
  const denied = await makeAudioHarness({ get() { throw new Error('禁止儲存'); }, set() { throw new Error('禁止儲存'); } });
  await denied.window.dispatch('pointerdown', { target: denied.canvas });
  const deniedEffectsDefault = denied.contexts[0].gains[1].gain.value;
  denied.effects.value = '25'; await denied.effects.dispatch('input');
  closeTo(denied.contexts[0].gains[1].gain.value, deniedEffectsDefault * 0.25, '儲存失敗也必須即時套用音量比例');
  assert.ok(denied.warnings.length >= 4, '儲存錯誤需可追蹤');
  assert.ok(denied.panel.children.at(-1).textContent.includes('無法儲存'));
  assert.equal(h.errors.length, 0); assert.equal(denied.errors.length, 0);
  results.push('重新載入靜音／通道音量、無效偏好回退、儲存失敗仍套用並顯示原因');
  results.push(...await checkInteractions());
  results.push(...await checkSoundDesign());
  results.push(...await checkVictorySample());
  results.push(...await checkDamageSample());
  results.push(...await checkDefeatSample());
  results.push(...await checkBladeSamples());
  results.push(...await checkMonsterSamples());
  results.push(...await checkWeaponImpactSamples());
  results.push(...await require('./utility-audio-check.cjs').checkUtilityMix());
  results.push(...await require('./music-loop-check.cjs').checkMusicLoops(makeAudioHarness));
  results.push(...await require('./utility-world-check.cjs').checkUtilityWorld());
  results.push(...await require('./ui-audio-check.cjs').checkUiAudio());
  results.push(...await require('./boss-audio-check.cjs').checkBossAudio());
  return results;
}

module.exports = { makeAudioHarness, checkAudio, checkInteractions, checkSoundDesign, checkVictorySample, checkDamageSample, checkDefeatSample, checkBladeSamples, checkMonsterSamples, checkWeaponImpactSamples, routedSources, createModuleLoader };
if (require.main === module) {
  if (!vm.SourceTextModule) {
    const result = require('node:child_process').spawnSync(process.execPath, ['--experimental-vm-modules', __filename], { stdio: 'inherit' });
    if (result.error) console.error(result.error);
    process.exitCode = result.status ?? 1;
  } else checkAudio().then((results) => console.log(JSON.stringify({ audio: results }, null, 2))).catch((error) => { console.error(error); process.exitCode = 1; });
}
