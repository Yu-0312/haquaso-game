// 使用者操作後啟用合成器與本機音檔；所有聲音共用音量、限聲部及清理流程。
import { createMusicDirector } from './music.js';
import { createMusicTrackPlayer } from './music-tracks.js';
import { ENABLED_MUSIC_TRACKS } from './music-manifest.js';
import { createVictoryPlayer } from './victory.js';
import { createDamagePlayer } from './damage.js';
import { createWeaponPlayer, weaponMaterial, weaponProfile } from './weapon.js';
import { createMonsterPlayer } from './monster.js';
import { createImpactPlayer } from './impact.js';
import { createUtilityAudio } from './utility-audio.js';
import { createFinisherAudio } from './finisher-audio.js';
import { initUiAudio } from './ui-audio.js';

const STORAGE_KEY = 'handy-arsenal-muted';
const VOLUME_KEYS = { music: 'handy-arsenal-music-volume', effects: 'handy-arsenal-effects-volume' };
const DEFAULT_VOLUME = { music: 60, effects: 100 }; // 玩家沒調過時的音量；配樂退到音效後面
const MAX_VOICES = 24;
const MASTER_LEVEL = 0.60;
const MUSIC_RECORDING_TRIM = 0.55;
let game;
let context;
let master;
let musicBus;
let effectsBus;
let musicDuck;
let duckState = null;
let noiseBuffer;
let button;
let muteButton;
let panel;
let panelStatus;
let musicVolume = 60;
let effectsVolume = 100;
let lastMusicLevel;
let lastEffectsLevel;
let muted = false;
let ended = false;
let musicDirector;
let musicTracks;
let victoryPlayer;
let defeatPlayer;
let damagePlayer;
let weaponPlayer;
let monsterPlayer;
let impactPlayer;
let utilityAudio;
let finisherAudio;
let lastLockTarget = null;
let lastTargetTab = false;
let outcome = null;
let resuming = false;
let audioHud;
let startingGameTime = 0;
let gameplayGesture = false;
let startHandled = false;
let startWait = 0.25;
let selectedWeapon;
let currentZone;
let altarOpened = false;
let motionSample = null;
let motionReady = false;
let motionSuppressedUntil = 0;
let itemMotionUntil = 0;
let stepDistance = 0;
let stepElapsed = 0;
let stepParity = 0;
let stepStarted = false;
let airTime = 0;
let airPeak = 0;
const voices = new Set();
const cooldowns = new Map();
const bossWeaknesses = new Map();
const upgradedWeapons = new Set();
const weaponKey = (weapon) => weapon?.id ?? weapon;

const hz = (note) => 440 * 2 ** ((note - 69) / 12);

function refreshButton() {
  button.textContent = muted ? '🔇' : '🔊';
  button.setAttribute('aria-label', muted ? '聲音設定，目前已靜音' : '聲音設定');
  button.title = muted ? '聲音設定（已靜音）' : '聲音設定';
  muteButton.setAttribute('aria-pressed', String(muted));
  muteButton.textContent = muted ? '已靜音' : '全部靜音';
  if (panelStatus) panelStatus.textContent = muted ? '目前已靜音；開啟聲音後套用音量。' : '音量會自動儲存。調整時遊戲持續進行。';
}

function readVolume(kind) {
  try {
    const saved = localStorage.getItem(VOLUME_KEYS[kind]);
    if (saved == null || String(saved).trim() === '') return DEFAULT_VOLUME[kind];
    const value = Number(saved);
    return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value))) : 100;
  } catch (error) {
    console.warn('[音效] 無法讀取音量偏好，使用預設音量：', error);
    return 100;
  }
}

function mixVolumes() {
  if (!context) return;
  const level = (game.paused ? 0.18 : 0.45) * musicVolume / 100;
  // 只有音量或暫停狀態改變才排淡變，不在每幀堆疊自動化事件。
  if (level !== lastMusicLevel) {
    if (level === 0 && lastMusicLevel > 0) { musicTracks?.stop(); stopVoices(true); }
    musicBus.gain.cancelScheduledValues(context.currentTime);
    musicBus.gain.setTargetAtTime(level, context.currentTime, 0.2);
    lastMusicLevel = level;
  }
  const effectsLevel = 0.8 * effectsVolume / 100;
  if (effectsLevel !== lastEffectsLevel) {
    if (effectsLevel === 0 && lastEffectsLevel > 0) stopVoices(false, true);
    if (effectsLevel === 0) { resetDucking(); utilityAudio?.reset(); }
    effectsBus.gain.cancelScheduledValues(context.currentTime);
    effectsBus.gain.setTargetAtTime(effectsLevel, context.currentTime, 0.025);
    lastEffectsLevel = effectsLevel;
  }
}

function duckValue(time) {
  const state = duckState;
  if (!state || time >= state.end) return 1;
  if (time < state.attackEnd) return state.from + (state.target - state.from) * Math.max(0, (time - state.start) / (state.attackEnd - state.start));
  if (time < state.holdEnd) return state.target;
  return state.target + (1 - state.target) * (time - state.holdEnd) / (state.end - state.holdEnd);
}

function resetDucking() {
  if (!musicDuck || !duckState) return;
  musicDuck.gain.cancelScheduledValues(context.currentTime);
  musicDuck.gain.setValueAtTime(1, context.currentTime);
  duckState = null;
}

function duckMusic(kind) {
  if (!musicDuck || context.state !== 'running' || muted || document.hidden || ended || effectsVolume === 0 || musicVolume === 0) return;
  const now = context.currentTime;
  const hurt = kind === 'hurt';
  const utility = kind === 'utility';
  const level = 10 ** ((hurt ? -6 : utility ? -2.5 : -4) / 20);
  // 持續風聲不能每隔一小段把先前受傷的強duck延長成永久壓低。
  if (utility && duckState && duckState.target < level && now < duckState.end) return;
  const from = duckValue(now);
  const held = duckState && now < duckState.holdEnd;
  const target = Math.min(level, held ? duckState.target : from);
  const attackEnd = now + (hurt ? 0.01 : utility ? 0.035 : 0.015);
  const holdEnd = Math.max(held ? duckState.holdEnd : now, attackEnd + (hurt ? 0.08 : utility ? 0.22 : 0.035));
  const end = holdEnd + (utility ? 0.32 : hurt || held && duckState.target < level ? 0.25 : 0.2);
  const gain = musicDuck.gain;
  gain.cancelScheduledValues(now); gain.setValueAtTime(from, now);
  gain.linearRampToValueAtTime(target, attackEnd);
  gain.setValueAtTime(target, holdEnd);
  gain.linearRampToValueAtTime(1, end);
  duckState = { start: now, attackEnd, holdEnd, end, from, target };
}

function releaseInput() {
  const input = game.input;
  if (!input) return;
  input.endFrame();
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyJ', 'KeyF', 'KeyR', 'KeyC',
    'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab',
    'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8']) input.setHeld(code, false);
  input.mouse.left = input.mouse.right = false;
  input.stick.x = input.stick.y = 0;
}

function closeSettings(restoreFocus = false, feedback = false) {
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  if (feedback) interaction('ui-close');
  button.setAttribute('aria-expanded', 'false');
  if (restoreFocus && !button.hidden) button.focus({ preventScroll: true });
  else if (panel.contains(document.activeElement)) document.activeElement.blur();
}

function initSettings(hud) {
  button.setAttribute('aria-controls', 'c-audio-panel');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-haspopup', 'dialog');
  panel = document.createElement('section');
  panel.id = 'c-audio-panel';
  panel.className = 'c-audio-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'c-audio-heading');
  const heading = document.createElement('h2');
  heading.id = 'c-audio-heading';
  heading.textContent = '聲音設定';
  panel.appendChild(heading);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'c-audio-close';
  close.textContent = '關閉';
  close.setAttribute('aria-label', '關閉聲音設定');
  close.addEventListener('click', () => closeSettings(true, true));
  panel.appendChild(close);
  muteButton = document.createElement('button');
  muteButton.type = 'button';
  muteButton.className = 'c-audio-mute';
  muteButton.setAttribute('aria-label', '全部靜音');
  muteButton.addEventListener('click', async () => {
    muted = !muted;
    refreshButton();
    try { localStorage.setItem(STORAGE_KEY, muted ? '1' : '0'); }
    catch (error) {
      console.warn('[音效] 無法儲存靜音偏好：', error);
      panelStatus.textContent = '無法儲存靜音偏好；本次遊戲仍會套用。';
    }
    if (muted) { musicTracks?.stop(); stopVoices(); resetDucking(); utilityAudio?.reset(); finisherAudio?.end(); }
    await unlock();
    setVolume();
    if (!muted && !panel.hidden) interaction('ui-confirm');
  });
  panel.appendChild(muteButton);
  const ranges = [];
  for (const [kind, title] of [['music', '音樂'], ['effects', '音效']]) {
    const row = document.createElement('div');
    row.className = 'c-audio-channel';
    const label = document.createElement('label');
    label.htmlFor = `c-audio-${kind}`;
    label.textContent = title;
    const output = document.createElement('output');
    output.setAttribute('for', label.htmlFor);
    output.setAttribute('aria-hidden', 'true');
    const range = document.createElement('input');
    range.id = label.htmlFor;
    range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1';
    range.value = String(kind === 'music' ? musicVolume : effectsVolume);
    const showValue = () => {
      output.textContent = `${range.value}%`;
      range.setAttribute('aria-valuetext', `${range.value}%`);
    };
    showValue();
    range.addEventListener('input', () => {
      const volume = Number(range.value);
      if (kind === 'music') {
        if ((musicVolume > 0) !== (volume > 0)) {
          stepDistance = stepElapsed = 0;
          stepStarted = false;
        }
        musicVolume = volume;
      }
      else effectsVolume = volume;
      showValue(); mixVolumes();
      try { localStorage.setItem(VOLUME_KEYS[kind], String(volume)); }
      catch (error) {
        console.warn('[音效] 無法儲存音量偏好：', error);
        panelStatus.textContent = '無法儲存音量；本次遊戲仍會套用。';
      }
    });
    row.appendChild(label); row.appendChild(output); row.appendChild(range);
    panel.appendChild(row); ranges.push(range);
  }
  panelStatus = document.createElement('p');
  panelStatus.className = 'c-audio-note';
  panelStatus.setAttribute('role', 'status');
  panel.appendChild(panelStatus);
  hud.appendChild(panel);
  button.addEventListener('click', async () => {
    if (button.hidden) return;
    if (!panel.hidden) { closeSettings(true, true); return; }
    releaseInput();
    if (document.pointerLockElement) document.exitPointerLock();
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    muteButton.focus({ preventScroll: true });
    await unlock();
    if (!panel.hidden) interaction('ui-open');
  });
  hud.addEventListener('focusin', releaseInput);
  hud.addEventListener('focusout', (event) => {
    if (!hud.contains(event.relatedTarget)) closeSettings();
  });
  hud.addEventListener('pointerdown', releaseInput);
  hud.addEventListener('pointermove', (event) => event.stopPropagation());
  window.addEventListener('pointerdown', (event) => {
    if (!hud.contains(event.target)) closeSettings();
  }, true);
  window.addEventListener('blur', () => closeSettings());
  window.addEventListener('keydown', (event) => {
    if (!hud.contains(document.activeElement)) return;
    // 面板關閉時，開場仍管理喇叭的 Tab；開啟時由音效自己管理焦點。
    if (panel.hidden && game.paused && document.activeElement === button && event.code === 'Tab') return;
    event.stopImmediatePropagation();
    if (!panel.hidden && event.code === 'Tab') {
      event.preventDefault();
      const focusable = [button, close, muteButton, ...ranges];
      const index = focusable.indexOf(document.activeElement);
      focusable[(index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length].focus();
      return;
    }
    if (event.code === 'Escape') {
      event.preventDefault();
      if (!panel.hidden) closeSettings(true, true);
      else button.blur();
    }
  }, true);
}

function setVolume() {
  if (!context) return;
  master.gain.cancelScheduledValues(context.currentTime);
  master.gain.setTargetAtTime(muted || document.hidden ? 0 : MASTER_LEVEL, context.currentTime, 0.025);
}

async function unlock(event) {
  // 手勢只解除播放限制；真正開始仍由遊戲時間前進確認，調音量不算開始。
  // pointerdown 的預設焦點轉移還沒發生，不能用上一個喇叭焦點擋掉「開始」點擊。
  if (event && !audioHud.contains(event.target)
    && (event.type !== 'keydown' || !audioHud.contains(document.activeElement))
    && !event.metaKey && !event.ctrlKey && !event.altKey
    && !['Tab', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(event.code)) gameplayGesture = true;
  if (resuming) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) {
    button.disabled = true;
    button.title = '這個瀏覽器不支援 Web Audio';
    console.warn('[音效] 這個瀏覽器不支援 Web Audio。');
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    return;
  }
  resuming = true;
  try {
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = 0;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.knee.value = 8;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.18;
      effectsBus = context.createGain();
      musicBus = context.createGain();
      musicDuck = context.createGain();
      musicDuck.gain.value = 1;
      effectsBus.gain.value = 0.8 * effectsVolume / 100;
      musicBus.gain.value = (game.paused ? 0.18 : 0.45) * musicVolume / 100;
      lastMusicLevel = musicBus.gain.value;
      lastEffectsLevel = effectsBus.gain.value;
      effectsBus.connect(limiter);
      musicBus.connect(musicDuck);
      musicDuck.connect(limiter);
      limiter.connect(master);
      master.connect(context.destination);
      noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    if (context.state !== 'running') await context.resume();
    void victoryPlayer.prepare(context);
    void defeatPlayer.prepare(context);
    void damagePlayer.prepare(context);
    void weaponPlayer.prepare(context);
    void monsterPlayer.prepare(context);
    void impactPlayer.prepare(context);
    void musicTracks.prepare(context);
    setVolume();
    updateStart(0);
  } catch (error) {
    console.error('[音效] 無法啟用聲音，可再點擊聲音按鈕重試：', error);
    button.title = '聲音啟動失敗，點擊重試';
  } finally {
    resuming = false;
  }
}

function stopVoices(musicOnly = false, effectsOnly = false, category, excludedCategory) {
  for (const voice of voices) {
    if (musicOnly && !voice.music || effectsOnly && voice.music) continue;
    if (category && voice.category !== category) continue;
    if (excludedCategory && voice.category === excludedCategory) continue;
    if (voice.stop) { voice.stop(0.018); continue; }
    // 切曲和靜音也走短淡出，避免直接切斷非零振幅而產生喀聲。
    const now = context.currentTime;
    const gain = voice.envelope.gain;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else {
      const value = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(value, now);
    }
    gain.linearRampToValueAtTime(0, now + 0.012);
    voice.source.stop(now + 0.018);
  }
}

// 錄製配樂也登記在相同聲部池；切曲最多兩條，淡出或結算均能確實回收。
function playMusicBuffer(buffer, { fadeIn = 0.25 } = {}) {
  if (!context || context.state !== 'running' || muted || document.hidden || ended || musicVolume === 0) return false;
  if (!buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0 || voices.size >= MAX_VOICES - 1) return false;
  if ([...voices].filter((voice) => voice.category === 'music-track').length >= 2) return false;
  const source = context.createBufferSource(), envelope = context.createGain();
  const at = context.currentTime;
  source.buffer = buffer; source.loop = true;
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(MUSIC_RECORDING_TRIM, at + Math.max(0.01, Math.min(3, fadeIn)));
  source.connect(envelope); envelope.connect(musicBus);
  let cleaned = false, stopAt = Infinity;
  const voice = { source, envelope, music: true, category: 'music-track',
    cleanup() {
      if (cleaned) return;
      cleaned = true; source.disconnect(); envelope.disconnect(); voices.delete(voice);
    },
    stop(seconds = 0) {
      if (cleaned) return;
      const now = context.currentTime;
      const fade = Number.isFinite(seconds) ? Math.max(0, Math.min(3, seconds)) : 0;
      if (now + fade >= stopAt) return;
      stopAt = now + fade;
      if (fade === 0) { source.stop(now); voice.cleanup(); return; }
      const param = envelope.gain;
      if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
      else { const value = param.value; param.cancelScheduledValues(now); param.setValueAtTime(value, now); }
      param.linearRampToValueAtTime(0, stopAt); source.stop(stopAt);
    },
  };
  voices.add(voice); source.onended = voice.cleanup;
  try { source.start(at); }
  catch (error) { voice.cleanup(); throw error; }
  return { stop: voice.stop, get ended() { return cleaned; } };
}

// 乾聲直接混音，不用長殘響累積聲部；日常提示先讓出重要命中與受傷的空間。
function sound({ frequency = 220, end = frequency, duration = 0.2, volume = 0.1,
  type = 'sine', noise = false, filter = 1500, filterEnd = filter, q = noise ? 0.7 : 0.3,
  delay = 0, music = false, attack = 0.004, hold = 0, variation = 0, priority = 1, category, pitchBend } = {}) {
  if (!context || context.state !== 'running' || muted || document.hidden) return;
  if ((music ? musicVolume : effectsVolume) === 0) return;
  // 最後一格留給勝利音檔，密集戰鬥結束時也能立即播放完整的一聲部素材。
  const limit = priority >= 3 ? MAX_VOICES : music ? MAX_VOICES - 1 : priority >= 2 ? MAX_VOICES - 4 : priority >= 1 ? 17 : 14;
  if (voices.size >= limit) return;
  if (category === 'monster' && (ended || [...voices].filter((voice) => voice.category === 'monster').length >= 2)) return;
  if (category === 'utility' && (ended || [...voices].filter((voice) => voice.category === 'utility').length >= 4)) return;
  if (category === 'weapon-tail' && (ended || [...voices].filter((voice) => voice.category === 'weapon-tail').length >= 2)) return;
  if (category === 'finisher' && (ended || [...voices].filter((voice) => voice.category === 'finisher').length >= 6)) return;
  if (category === 'boss-finisher' && (outcome !== 'won' || [...voices].filter((voice) => voice.category === 'boss-finisher').length >= 6)) return;
  const at = context.currentTime + Math.max(0, delay);
  const length = Math.max(0.025, Math.min(0.95, duration));
  const rise = Math.max(0.001, Math.min(attack, length * 0.4));
  const heldUntil = at + rise + Math.max(0, Math.min(hold, length - rise - 0.008));
  const varied = Math.max(0, Math.min(0.04, variation));
  const pitch = 1 + (Math.random() * 2 - 1) * varied;
  const level = Math.min(0.18, volume * (1 + (Math.random() * 2 - 1) * Math.min(0.06, varied * 2)));
  const source = noise ? context.createBufferSource() : context.createOscillator();
  if (noise) source.buffer = noiseBuffer;
  else {
    source.type = type;
    source.frequency.setValueAtTime(Math.max(20, frequency * pitch), at);
    // 撞擊的音高只在起音短促鬆開；其餘尾韻保持共鳴，不拉成電子滑音。
    if (Array.isArray(pitchBend)) {
      let previous = 0;
      for (const [time, value] of pitchBend) {
        if (!Number.isFinite(time) || !Number.isFinite(value) || time <= previous || time >= length) continue;
        source.frequency.exponentialRampToValueAtTime(Math.max(20, value * pitch), at + time); previous = time;
      }
    } else if (end !== frequency) source.frequency.exponentialRampToValueAtTime(Math.max(20, end * pitch), at + Math.min(length * 0.4, 0.06));
  }
  const envelope = context.createGain();
  const tone = context.createBiquadFilter();
  tone.type = noise ? 'bandpass' : 'lowpass';
  const cutoff = (value) => Math.max(40, Math.min(context.sampleRate * 0.45, value * pitch));
  tone.frequency.setValueAtTime(cutoff(filter), at);
  if (filterEnd !== filter) tone.frequency.exponentialRampToValueAtTime(cutoff(filterEnd), at + length);
  tone.Q.value = Math.max(0.1, Math.min(8, q));
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(level, at + rise);
  if (heldUntil > at + rise) envelope.gain.setValueAtTime(level, heldUntil);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
  source.connect(tone);
  tone.connect(envelope);
  envelope.connect(music ? musicBus : effectsBus);
  const voice = { source, envelope, music, priority, category, cleanup() {
    source.disconnect(); tone.disconnect(); envelope.disconnect(); voices.delete(voice);
  } };
  voices.add(voice);
  source.onended = voice.cleanup;
  if (noise) source.start(at, Math.random() * Math.max(0, 1 - length - 0.02));
  else source.start(at);
  source.stop(at + length + 0.015);
}

function playSampleBuffer(buffer, { gain = 0.45, category = 'ending', playbackRate = 1,
  offset = 0, duration = buffer.duration - offset, priority = 2, filter, filterEnd = filter,
  attack = 0.012, release = 0.075, delay = 0, highpass, onEnded } = {}) {
  if (!context || context.state !== 'running' || muted || document.hidden || effectsVolume === 0) return false;
  const limit = category === 'ending' ? MAX_VOICES : category === 'monster' ? 17 : ['finisher', 'boss-finisher'].includes(category) ? 20
    : category === 'weapon' ? priority >= 2 ? 20 : 17 : MAX_VOICES - 1;
  if (voices.size >= limit) return false;
  if (category === 'hurt' && [...voices].filter((voice) => voice.category === 'hurt').length >= 2) return false;
  if (category === 'weapon' && (ended || [...voices].filter((voice) => voice.category === 'weapon').length >= 4)) return false;
  if (category === 'monster' && (ended || [...voices].filter((voice) => voice.category === 'monster').length >= 2)) return false;
  if (category === 'finisher' && (ended || [...voices].filter((voice) => voice.category === 'finisher').length >= 6)) return false;
  if (category === 'boss-finisher' && (outcome !== 'won' || [...voices].filter((voice) => voice.category === 'boss-finisher').length >= 6)) return false;
  const rate = Math.max(0.5, Math.min(2, playbackRate));
  const segment = Math.min(duration, buffer.duration - offset);
  if (!Number.isFinite(segment) || segment <= 0 || !Number.isFinite(offset) || offset < 0) return false;
  const at = context.currentTime + Math.max(0, Math.min(category === 'boss-finisher' ? 8 : 1.3, delay));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const envelope = context.createGain();
  const length = segment / rate;
  const fade = Math.min(Math.max(0.008, release), length * 0.2);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(gain, at + Math.min(Math.max(0.001, attack), length * 0.1));
  envelope.gain.setValueAtTime(gain, at + length - fade);
  envelope.gain.linearRampToValueAtTime(0, at + length);
  let tone, lowCut;
  let output = source;
  if (Number.isFinite(highpass) && highpass > 0) {
    lowCut = context.createBiquadFilter(); lowCut.type = 'highpass'; lowCut.Q.value = 0.7;
    lowCut.frequency.setValueAtTime(Math.min(3000, highpass), at);
    source.connect(lowCut); output = lowCut;
  }
  if (Number.isFinite(filter)) {
    tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 0.55;
    tone.frequency.setValueAtTime(Math.max(40, Math.min(context.sampleRate * 0.45, filter)), at);
    tone.frequency.exponentialRampToValueAtTime(Math.max(40, Math.min(context.sampleRate * 0.45, filterEnd)), at + length);
    output.connect(tone); tone.connect(envelope);
  } else output.connect(envelope);
  envelope.connect(effectsBus);
  const voice = { source, envelope, music: false, priority, category, cleanup() {
    source.disconnect(); lowCut?.disconnect(); tone?.disconnect(); envelope.disconnect(); voices.delete(voice);
    onEnded?.();
  } };
  voices.add(voice);
  source.onended = voice.cleanup;
  source.start(at, offset, segment);
  source.stop(at + length + 0.015);
  return true;
}

function victoryFallback() {
  cue('won', () => {
    // 素材失敗且戰鬥聲部滿載時，保留格仍先給一個可辨識的勝利共鳴。
    sound({ frequency: hz(74), duration: 0.5, volume: 0.085, filter: 2200, filterEnd: 1000, hold: 0.03, priority: 3 });
    notes([62, 69, 74, 78, 81], 0.14, 0.075, 'sine', 2);
    sound({ frequency: hz(50), duration: 0.55, volume: 0.045, filter: 900, attack: 0.02, priority: 2 });
  }, 2);
}

function defeatFallback() {
  cue('lost', () => {
    sound({ frequency: hz(50), duration: 0.55, volume: 0.075, filter: 900, hold: 0.025, priority: 3 });
    notes([62, 57, 50], 0.19, 0.065, 'sine', 2);
    grain(580, 0.38, 0.032, { attack: 0.06, filterEnd: 180, priority: 2 });
  }, 1);
}

function finishAudio(result) {
  // Boss 倒下與結算分開發生；首個結果定案後不截斷，也不因另一事件播第二首。
  if (outcome) return;
  outcome = result;
  ended = true;
  resetDucking(); utilityAudio?.reset(); finisherAudio?.end();
  musicTracks?.stop();
  stopVoices(true);
  stopVoices(false, false, 'hurt');
  stopVoices(false, false, 'monster');
  closeSettings(); button.hidden = true;
  (result === 'won' ? victoryPlayer : defeatPlayer).playOnce();
}

function cue(key, play, gap = 0.07) {
  if (!context || context.state !== 'running' || muted || document.hidden) return;
  const now = context.currentTime;
  if (now - (cooldowns.get(key) ?? -Infinity) < gap) return;
  cooldowns.set(key, now);
  play();
}

// 同一材質使用固定泛音關係；每次只改一點點力道與噪聲切片。
function grain(filter = 900, duration = 0.12, volume = 0.04, options = {}) {
  sound({ noise: true, filter, filterEnd: filter * 0.62, duration, volume,
    attack: 0.002, variation: 0.035, ...options });
}

function thud(frequency = 105, volume = 0.07, duration = 0.18, options = {}) {
  sound({ frequency, end: frequency * 0.78, duration, volume, filter: 650,
    attack: 0.003, variation: 0.035, ...options });
}

function metal(frequency = 640, volume = 0.055, duration = 0.28, options = {}) {
  sound({ frequency, volume, duration, filter: 5200, filterEnd: 1800,
    attack: 0.002, variation: 0.018, ...options });
  sound({ frequency: frequency * 2.756, volume: volume * 0.27, duration: duration * 0.62,
    filter: 7500, filterEnd: 2800, attack: 0.001, variation: 0.018, ...options });
}

function notes(pitches, step = 0.11, volume = 0.06, type = 'sine', priority = 1) {
  pitches.forEach((pitch, i) => sound({ frequency: hz(pitch), duration: 0.32,
    delay: i * step, volume, type, filter: 1900, filterEnd: 750, attack: 0.006, hold: 0.009, priority }));
}

// D–A–D 是鍛造學徒的辨識動機：啟程溫暖、成品明亮、治癒輕柔。
function motif(kind) {
  const heal = kind === 'heal';
  const acquired = kind === 'acquired';
  const timing = heal ? [0, 0.17, 0.36] : acquired ? [0, 0.08, 0.2] : [0, 0.12, 0.29];
  const pitches = heal ? [74, 81, 86] : [62, 69, 74];
  const level = heal ? 0.055 : acquired ? 0.065 : 0.06;
  const priority = heal ? 2 : 1;
  pitches.forEach((note, i) => sound({ frequency: hz(note), delay: timing[i],
    volume: level * (i === 2 ? 0.9 : 1), duration: heal ? 0.42 : 0.33,
    filter: acquired ? 3200 : 1600, filterEnd: 900, attack: heal ? 0.022 : 0.004,
    hold: heal ? 0.035 : 0.012, priority }));
  sound({ frequency: hz(pitches[2]) * (acquired ? 2.756 : 2), delay: timing[2],
    volume: level * 0.18, duration: 0.22, filter: 6200, filterEnd: 1800, priority });
  if (heal) grain(2100, 0.3, 0.025, { attack: 0.06, filterEnd: 900, priority });
  else if (acquired) grain(2400, 0.045, 0.04, { priority });
  else thud(hz(50), 0.045, 0.24, { variation: 0, priority });
}

function bladeFallback(kind, weapon, priority = 1) {
  const material = weaponMaterial(weapon);
  if (kind === 'swing') {
    grain([4400, 3200, 5700][material], 0.17, 0.075, { attack: 0.025, filterEnd: 1700, q: 0.45, priority });
    sound({ frequency: [1620, 1230, 2050][material], duration: 0.08, volume: 0.018, filter: 5400,
      attack: 0.004, delay: 0.035, variation: 0.02, priority });
  } else {
    grain(kind === 'block' ? 5100 : 4200, 0.035, 0.08, { filterEnd: 1800, priority });
    metal(kind === 'block' ? [740, 560, 920][material] : [1480, 1090, 1820][material],
      kind === 'block' ? 0.075 : 0.055, kind === 'block' ? 0.24 : 0.16, { priority });
  }
}

function monsterFallback(type) {
  const options = { category: 'monster', priority: 0, delay: 0.028 };
  // 一種怪物只用一個備援聲部，骨響、蟲嘶、氣聲、黏液與低吼不套同一撞擊音。
  if (type === 'skeleton') grain(2650, 0.13, 0.055, { ...options, filterEnd: 950, q: 3.5 });
  else if (type === 'flyer') sound({ ...options, frequency: 920, end: 760, type: 'sawtooth',
    duration: 0.15, volume: 0.035, filter: 2400, filterEnd: 1200, attack: 0.007 });
  else if (type === 'ghost') grain(1200, 0.32, 0.05, { ...options, attack: 0.035, filterEnd: 2800, q: 2.8 });
  else if (type === 'blob') sound({ ...options, frequency: 390, end: 125, type: 'triangle',
    duration: 0.13, volume: 0.07, filter: 950, filterEnd: 340, hold: 0.006 });
  else if (type === 'boss') sound({ ...options, frequency: 88, end: 70, type: 'sawtooth',
    duration: 0.4, volume: 0.055, filter: 660, filterEnd: 260, attack: 0.025, hold: 0.035 });
}

function weaponAccent(weapon, priority) {
  const element = weapon.element || '';
  if (/火|炎/.test(element) || weapon.effect === 'burn') {
    grain(2100, 0.16, 0.028, { delay: 0.02, filterEnd: 650, q: 0.45, priority });
  } else if (/雷|電/.test(element)) {
    grain(6800, 0.025, 0.032, { delay: 0.025, filterEnd: 2800, q: 2.5, priority });
  } else if (/冰|鋼|鐵/.test(element)) {
    sound({ frequency: 2440, duration: 0.16, volume: 0.023, filter: 6200, delay: 0.014, variation: 0.02, priority });
  } else if (/水|風|草/.test(element) || weapon.effect === 'pull') {
    grain(1250, 0.2, 0.026, { delay: 0.018, attack: 0.025, filterEnd: 2600, q: 1.8, priority });
  }
}

function semanticWeaponSound(profile, weapon, impact, priority = 1, resisted = false) {
  const options = { priority };
  if (profile === 'fist') {
    if (impact) {
      thud(resisted ? 205 : 150, 0.065, 0.09, options);
      grain(650, 0.04, 0.035, { ...options, filterEnd: 280 });
    } else grain(850, 0.075, 0.035, { ...options, attack: 0.014, filterEnd: 400 });
  } else if (profile === 'wood') {
    if (impact) {
      sound({ ...options, frequency: resisted ? 430 : 225, end: resisted ? 390 : 205,
        duration: 0.13, volume: 0.085, type: 'triangle', filter: 1800, filterEnd: 750 });
      grain(1400, 0.055, 0.055, { ...options, filterEnd: 550 });
    } else grain(1250, 0.14, 0.06, { ...options, attack: 0.023, filterEnd: 480, q: 0.5 });
  } else if (profile === 'whip') {
    grain(impact ? 6200 : 1800, impact ? 0.03 : 0.13, impact ? 0.095 : 0.06,
      { ...options, attack: impact ? 0.001 : 0.018, filterEnd: impact ? 2500 : 6500, q: 0.5 });
    grain(impact ? 1900 : 7200, impact ? 0.09 : 0.025, impact ? 0.045 : 0.055,
      { ...options, delay: impact ? 0.01 : 0.085, filterEnd: impact ? 850 : 3100 });
  } else if (profile === 'chain') {
    metal(impact ? 510 : 820, impact ? 0.065 : 0.028, impact ? 0.23 : 0.11, options);
    grain(2800, impact ? 0.045 : 0.12, impact ? 0.055 : 0.04,
      { ...options, delay: impact ? 0 : 0.025, filterEnd: 1100 });
  } else if (profile === 'utility') {
    // 道具的實際爆炸、燃燒與治癒另有事件；這裡只給輕放、布料或彈簧的動作聲。
    if (weapon.effect === 'guard') metal(520, impact ? 0.05 : 0.025, 0.16, options);
    else if (weapon.use === 'glide') grain(1200, 0.2, 0.035, { ...options, attack: 0.035, filterEnd: 500 });
    else if (weapon.use === 'bounce') sound({ ...options, frequency: 290, end: 250,
      duration: 0.1, volume: 0.035, type: 'triangle', filter: 1500 });
    else grain(impact ? 850 : 1400, impact ? 0.07 : 0.1, 0.035,
      { ...options, attack: 0.008, filterEnd: 450 });
  } else return false;
  return true;
}

function swing(weapon) {
  if (!weapon || ended || game.player?.alive === false) return;
  const style = weapon.attackStyle;
  const material = weaponMaterial(weapon);
  const profile = weaponProfile(weapon);
  cue('swing', () => {
    if (semanticWeaponSound(profile, weapon, false)) return;
    if (profile === 'flail') metal(720, 0.025, 0.12, { delay: 0.035 });
    if (style === 'smash') {
      // 慣性掠風與武器本體輕震，揮空沒有命中的爆裂低頻。
      grain([520, 380, 700][material], [0.22, 0.26, 0.18][material], 0.075,
        { attack: 0.035, filterEnd: 190, q: 0.45 });
      sound({ frequency: [168, 118, 215][material], duration: 0.12, volume: 0.027,
        type: 'triangle', filter: 1100, delay: 0.055, variation: 0.025 });
    } else if (style === 'slash') {
      if (weaponPlayer.play('swing', weapon)) sound({ frequency: [1870, 1450, 2360][material],
        duration: 0.085, volume: 0.018, filter: 5200, filterEnd: 2500, delay: 0.02,
        variation: 0.018, priority: 0, category: 'weapon-tail' });
    } else if (style === 'shoot') {
      if (weapon.hold === 'bow') {
        // 弓弦鬆開的短撥弦，接箭羽劃過空氣；不混進火器爆音。
        sound({ frequency: [294, 220, 392][material], end: [270, 204, 365][material], duration: 0.16,
          volume: 0.07, type: 'triangle', filter: 3100, filterEnd: 850, variation: 0.02 });
        sound({ frequency: [590, 470, 785][material], duration: 0.075, volume: 0.025,
          filter: 3600, delay: 0.006, variation: 0.02 });
        grain(3900, 0.105, 0.055, { attack: 0.009, filterEnd: 1300, delay: 0.014, q: 0.45 });
      } else if (weapon.hold === 'gun') {
        grain([3600, 2400, 4700][material], 0.04, 0.09, { filterEnd: 850, q: 0.45 });
        thud([125, 92, 165][material], 0.09, [0.12, 0.18, 0.09][material], { delay: 0.003 });
        sound({ frequency: 1780, duration: 0.06, volume: 0.025, filter: 4500, delay: 0.045, variation: 0.025 });
      } else {
        // 薄刃旋轉由兩次短擦風組成，與直線射出的箭羽不同。
        grain([3400, 2800, 4400][material], 0.045, 0.055, { attack: 0.004, filterEnd: 1900 });
        grain(4500, 0.045, 0.045, { delay: 1 / 28, filterEnd: 2300, attack: 0.004 });
        sound({ frequency: [1760, 1310, 2320][material], duration: 0.095, volume: 0.018, filter: 5400, delay: 0.018 });
      }
    } else {
      const root = [294, 247, 349][material];
      sound({ frequency: root, duration: [0.28, 0.34, 0.24][material], volume: 0.05,
        type: material === 1 ? 'triangle' : 'sine', attack: 0.025, hold: 0.035, filter: 1700, filterEnd: 650 });
      sound({ frequency: root * [2.01, 2.756, 1.5][material], duration: 0.21, volume: 0.034,
        attack: 0.035, delay: 0.018, filter: 2800, filterEnd: 1200 });
      grain(1500, 0.2, 0.03, { attack: 0.045, filterEnd: 3600, q: 1.7 });
    }
  });
}

function weaponImpact(weapon, kind) {
  const profile = weaponProfile(weapon);
  const priority = kind === 'weak' ? 2 : 1;
  const resisted = kind === 'resist';
  if (effectImpact(weapon.effect, priority)) return;
  if (semanticWeaponSound(profile, weapon, true, priority, resisted)) return;
  if (profile === 'blade') weaponPlayer.play(resisted ? 'block' : 'hit', weapon, priority);
  else if (resisted) synthWeaponImpact(weapon, kind);
  else weaponPlayer.play(profile === 'flail' ? 'hammer' : profile, weapon, priority);
  if (profile === 'flail') metal(610, 0.025, 0.12, { delay: 0.035, priority });
  if (!resisted) weaponAccent(weapon, priority);
}

function weakImpact(weapon) {
  let profile = weaponProfile(weapon);
  if (weapon.effect === 'explode') profile = 'hammer';
  else if (weapon.effect === 'burn' || weapon.effect === 'pull') profile = 'magic';
  else if (weapon.effect === 'trap') profile = 'throw';
  const important = { priority: 2 };
  // 固定保留三個聲部，但每種武器的破防語彙不同；先接觸，再於約20ms顯現材質破裂。
  if (profile === 'hammer' || profile === 'flail') {
    sound({ ...important, frequency: 125, end: 38, duration: 0.23, volume: 0.15, filter: 650 });
    grain(1450, 0.08, 0.115, { ...important, filterEnd: 550, delay: 0.02 });
    sound({ ...important, frequency: 550, duration: 0.12, volume: 0.065, type: 'triangle', filter: 1900, delay: 0.032 });
  } else if (profile === 'bow') {
    grain(5500, 0.023, 0.11, { ...important, filterEnd: 3100 });
    sound({ ...important, frequency: 3100, duration: 0.055, volume: 0.065, type: 'triangle', filter: 6800, delay: 0.02 });
    grain(1850, 0.075, 0.075, { ...important, filterEnd: 750, delay: 0.028 });
  } else if (profile === 'gun') {
    grain(7100, 0.02, 0.12, { ...important, filterEnd: 2800 });
    sound({ ...important, frequency: 150, end: 48, duration: 0.17, volume: 0.12, filter: 800, delay: 0.02 });
    grain(1500, 0.075, 0.08, { ...important, filterEnd: 470, delay: 0.032 });
  } else if (profile === 'throw') {
    grain(6500, 0.022, 0.1, { ...important, filterEnd: 3200 });
    sound({ ...important, frequency: 2750, duration: 0.07, volume: 0.065, filter: 6500, delay: 0.02 });
    sound({ ...important, frequency: 4020, duration: 0.055, volume: 0.035, filter: 7800, delay: 0.046 });
  } else if (profile === 'magic' || profile === 'utility') {
    sound({ ...important, frequency: 135, end: 75, duration: 0.18, volume: 0.1, filter: 750, attack: 0.009 });
    grain(850, 0.19, 0.085, { ...important, filterEnd: 4300, q: 1.8, attack: 0.015, delay: 0.02 });
    sound({ ...important, frequency: 680, duration: 0.16, volume: 0.04, filter: 1900, attack: 0.025, delay: 0.04 });
  } else if (profile === 'fist' || profile === 'wood') {
    thud(profile === 'fist' ? 150 : 215, 0.115, 0.11, important);
    grain(1600, 0.08, 0.085, { ...important, delay: 0.02, filterEnd: 650 });
    sound({ ...important, frequency: 430, duration: 0.1, volume: 0.045, type: 'triangle', filter: 1900, delay: 0.035 });
  } else {
    grain(6200, 0.026, 0.11, { ...important, filterEnd: 2900 });
    sound({ ...important, frequency: 2650, duration: 0.11, volume: 0.065, filter: 6500, filterEnd: 2400, delay: 0.02 });
    sound({ ...important, frequency: 2650 * 1.414, duration: 0.075, volume: 0.028, filter: 7800, delay: 0.033 });
  }
}

function effectImpact(effect, priority) {
  const options = { priority };
  // 持續傷害沿原武器發出 hit：只給短接觸材質，不重播整次施法或誤用投刃。
  if (effect === 'burn') grain(1800, 0.13, 0.043, { ...options, attack: 0.009, filterEnd: 550, q: 0.5 });
  else if (effect === 'explode') {
    thud(68, 0.075, 0.14, options);
    grain(1100, 0.075, 0.05, { ...options, filterEnd: 350 });
  } else if (effect === 'pull') {
    sound({ ...options, frequency: 145, duration: 0.17, volume: 0.045, attack: 0.025, filter: 650 });
    grain(680, 0.1, 0.03, { ...options, filterEnd: 1500, q: 2 });
  } else if (effect === 'trap') {
    grain(2700, 0.055, 0.05, { ...options, filterEnd: 850 });
    thud(150, 0.035, 0.08, { ...options, delay: 0.012 });
  } else if (effect === 'guard') metal(520, 0.065, 0.19, options);
  else if (effect !== 'dud' && effect !== 'heal') return false;
  return true;
}

function synthWeaponImpact(weapon, kind) {
  const material = weaponMaterial(weapon);
  const priority = kind === 'weak' ? 2 : 1;
  const resisted = kind === 'resist';
  const style = weapon.attackStyle;
  if (style === 'slash') {
    weaponPlayer.play(resisted ? 'block' : 'hit', weapon, priority);
  } else if (style === 'smash') {
    thud([76, 59, 98][material], resisted ? 0.14 : 0.15,
      resisted ? 0.12 : [0.27, 0.32, 0.21][material], { priority, type: material === 1 ? 'triangle' : 'sine' });
    grain(resisted ? 1700 : [960, 650, 1400][material], resisted ? 0.055 : 0.12,
      resisted ? 0.11 : 0.1, { filterEnd: 310, q: 0.55, priority });
    // 重物接觸後的石屑和殼體顫動，不用刀刃的尖銳金屬尾音。
    if (resisted) sound({ frequency: 340, duration: 0.12, volume: 0.075, type: 'triangle', filter: 1500, delay: 0.008, priority });
    else grain([2100, 1350, 2900][material], 0.09, 0.05,
      { delay: [0.035, 0.06, 0.02][material], filterEnd: 700, priority });
  } else if (style === 'shoot') {
    if (weapon.hold === 'bow') {
      grain(resisted ? 4500 : 3200, 0.04, resisted ? 0.13 : 0.075, { filterEnd: 1300, priority });
      sound({ frequency: [440, 320, 560][material], duration: resisted ? 0.14 : 0.075,
        volume: resisted ? 0.1 : 0.06, type: 'triangle', filter: resisted ? 3600 : 1800, filterEnd: 850, priority });
      if (resisted) grain(2400, 0.09, 0.06, { delay: 0.035, filterEnd: 4700, priority });
    } else if (weapon.hold === 'gun') {
      grain(resisted ? 6100 : 4100, 0.025, resisted ? 0.15 : 0.09, { filterEnd: 1900, priority });
      if (resisted) sound({ frequency: [1660, 1280, 2100][material], end: 900, duration: 0.13,
        volume: 0.085, type: 'triangle', filter: 5500, delay: 0.008, priority });
      else { thud([156, 115, 210][material], 0.09, 0.095, { priority });
        grain(1450, 0.08, 0.035, { delay: 0.02, filterEnd: 450, priority }); }
    } else {
      grain(5100, resisted ? 0.028 : 0.032, resisted ? 0.12 : 0.075, { filterEnd: 2600, priority });
      sound({ frequency: [1850, 1380, 2410][material], duration: resisted ? 0.18 : 0.11,
        volume: resisted ? 0.108 : 0.06, hold: resisted ? 0 : 0.006, filter: 6500, filterEnd: 1900, priority });
      if (resisted) sound({ frequency: 3050, duration: 0.065, volume: 0.045, filter: 7000, delay: 0.045, priority });
    }
  } else {
    const root = [349, 277, 440][material];
    sound({ frequency: root * (resisted ? 0.5 : 1), duration: resisted ? 0.13 : 0.3,
      volume: resisted ? 0.09 : 0.075, type: material === 1 ? 'triangle' : 'sine',
      attack: 0.009, hold: resisted ? 0 : 0.035, filter: resisted ? 650 : 2300, filterEnd: 550, priority });
    sound({ frequency: root * (resisted ? 1.414 : [2.01, 2.756, 1.5][material]),
      duration: resisted ? 0.1 : 0.24, volume: resisted ? 0.047 : 0.04,
      attack: 0.014, filter: resisted ? 1200 : 3500, filterEnd: 900, delay: 0.018, priority });
    grain(resisted ? 700 : 2100, resisted ? 0.12 : 0.15, resisted ? 0.068 : 0.04,
      { attack: 0.012, filterEnd: resisted ? 300 : 3800, q: 2.2, priority });
  }
}

// 特效的瞬態、本體、短尾韻各有分工，不把每次施放都變成一串音階。
const EFFECT_CUES = {
  explode: () => {
    grain(2100, 0.065, 0.1, { filterEnd: 800, priority: 2 });
    thud(72, 0.15, 0.38, { priority: 2 });
    grain(420, 0.55, 0.095, { delay: 0.018, attack: 0.012, filterEnd: 95, q: 0.5, priority: 2 });
  },
  burn: () => {
    grain(3100, 0.07, 0.065, { filterEnd: 1600 });
    grain(1150, 0.42, 0.07, { delay: 0.03, attack: 0.035, hold: 0.025, filterEnd: 340, q: 0.5 });
  },
  pull: () => {
    sound({ frequency: 142, end: 134, duration: 0.58, volume: 0.07, attack: 0.055, hold: 0.04, filter: 500 });
    sound({ frequency: 214, duration: 0.46, volume: 0.027, attack: 0.08, filter: 850 });
    grain(550, 0.48, 0.05, { attack: 0.09, filterEnd: 1700, q: 2.2 });
  },
  'pull-end': () => {
    thud(78, 0.095, 0.22, { priority: 2 });
    grain(1400, 0.13, 0.065, { filterEnd: 260, q: 1.2, priority: 2 });
  },
  trap: () => {
    grain(1800, 0.04, 0.045, { filterEnd: 900 });
    thud(235, 0.045, 0.08, { delay: 0.018 });
  },
  'trap-trigger': () => {
    grain(2700, 0.2, 0.075, { attack: 0.012, filterEnd: 500, priority: 2 });
    thud(115, 0.065, 0.14, { delay: 0.055, priority: 2 });
  },
  heal: () => motif('heal'),
  dud: () => {
    thud(190, 0.035, 0.075, { priority: 0 });
    grain(1050, 0.05, 0.022, { delay: 0.012, priority: 0 });
  },
};
function playEffect(effect) {
  if (Object.hasOwn(EFFECT_CUES, effect)) cue(`effect:${effect}`, EFFECT_CUES[effect], effect === 'burn' || effect === 'pull' ? 0.2 : 0.09);
}

// 介面用短木質觸點；移動是鞋底與布料，重要提示才出現旋律。
const INTERACTION_CUES = {
  start: () => motif('start'),
  equip: () => {
    grain(1500, 0.055, 0.035, { priority: 0 });
    sound({ frequency: 760, duration: 0.11, volume: 0.022, filter: 2800, variation: 0.025, delay: 0.012, priority: 0 });
  },
  upgrade: () => { metal(hz(74), 0.045, 0.3); notes([81], 0, 0.033); },
  'forge-open': () => {
    thud(172, 0.04, 0.1, { priority: 0 });
    metal(480, 0.025, 0.17, { delay: 0.02, priority: 0 });
  },
  'forge-close': () => {
    grain(1100, 0.055, 0.035, { priority: 0 });
    thud(145, 0.03, 0.09, { delay: 0.015, priority: 0 });
  },
  reading: () => {
    grain(2200, 0.17, 0.025, { attack: 0.018, filterEnd: 1100, priority: 0 });
    sound({ frequency: hz(69), duration: 0.19, volume: 0.03, attack: 0.018, filter: 1400, priority: 0 });
  },
  drawing: () => {
    grain(2600, 0.038, 0.04);
    metal(590, 0.035, 0.24, { delay: 0.008 });
  },
  failed: () => {
    thud(135, 0.04, 0.14);
    notes([62, 60], 0.13, 0.035);
  },
  fell: () => {
    grain(850, 0.3, 0.05, { attack: 0.02, filterEnd: 260 });
    notes([57, 50], 0.13, 0.04);
  },
  'gate-hit': () => {
    grain(1500, 0.075, 0.06, { priority: 2 });
    thud(85, 0.075, 0.19, { priority: 2 });
  },
  jump: () => {
    grain(1050, 0.13, 0.04, { attack: 0.009, filterEnd: 2200, priority: 0 });
    thud(132, 0.027, 0.075, { priority: 0 });
  },
  roll: () => {
    grain(700, 0.22, 0.05, { attack: 0.016, hold: 0.018, filterEnd: 330, priority: 0 });
    grain(1500, 0.08, 0.022, { delay: 0.11, filterEnd: 700, priority: 0 });
  },
  land: () => {
    thud(88, 0.06, 0.15, { priority: 0 });
    grain(1400, 0.085, 0.045, { delay: 0.008, filterEnd: 450, priority: 0 });
  },
  'ui-open': () => {
    thud(410, 0.024, 0.045, { variation: 0, priority: 0 });
    sound({ frequency: 1230, duration: 0.07, volume: 0.009, filter: 1900, delay: 0.008, priority: 0 });
  },
  'ui-close': () => thud(320, 0.023, 0.045, { variation: 0, priority: 0 }),
  'ui-confirm': () => notes([74, 81], 0.075, 0.027, 'sine', 0),
  'target-lock': () => {
    grain(3200, 0.022, 0.035, { priority: 0 });
    sound({ frequency: 980, duration: 0.09, volume: 0.03, filter: 2600, delay: 0.018, priority: 0 });
  },
  'target-release': () => grain(1150, 0.055, 0.035, { filterEnd: 420, priority: 0 }),
  'target-empty': () => {
    thud(230, 0.035, 0.045, { priority: 0 });
    thud(180, 0.025, 0.045, { delay: 0.07, priority: 0 });
  },
  'forge-tab': () => { grain(2200, 0.11, 0.035, { attack: 0.012, priority: 0 }); thud(350, 0.025, 0.05, { delay: 0.06, priority: 0 }); },
  'forge-kind': () => { metal(690, 0.026, 0.11, { priority: 0 }); },
  'forge-tool': () => { thud(540, 0.028, 0.045, { priority: 0 }); grain(3600, 0.03, 0.025, { delay: 0.012, priority: 0 }); },
  'forge-clear': () => grain(1850, 0.2, 0.05, { filterEnd: 420, attack: 0.018, priority: 0 }),
  'forge-undo': () => { grain(950, 0.06, 0.035, { filterEnd: 2300, priority: 0 }); thud(290, 0.025, 0.045, { delay: 0.05, priority: 0 }); },
  'forge-upload': () => { grain(1300, 0.075, 0.03, { priority: 0 }); sound({ frequency: 610, duration: 0.07, volume: 0.025, filter: 2100, delay: 0.04, priority: 0 }); },
  'camera-count': () => { thud(810, 0.035, 0.035, { priority: 0 }); grain(4700, 0.018, 0.02, { priority: 0 }); },
  'camera-shutter': () => { grain(4700, 0.023, 0.05, { priority: 0 }); grain(1800, 0.04, 0.035, { delay: 0.045, priority: 0 }); },
  'action-denied': () => { grain(620, 0.06, 0.045, { priority: 0 }); thud(145, 0.04, 0.09, { delay: 0.03, priority: 0 }); },
  'gate-blocked': () => { grain(2600, 0.035, 0.06, { priority: 1 }); metal(1120, 0.04, 0.12, { delay: 0.012, priority: 1 }); },
};

function interaction(name, gap = 0.1) {
  if (ended || game.player?.alive === false) return;
  if (Object.hasOwn(INTERACTION_CUES, name)) cue(`interaction:${name}`, INTERACTION_CUES[name], gap);
}

function resetMotion() {
  motionSample = null;
  motionReady = false;
  stepDistance = stepElapsed = airTime = 0;
  stepStarted = false;
}

// 中頻鞋底摩擦加上短促踩地聲，讓筆電喇叭也能辨認左右腳的節奏。
function footstep() {
  // 有配樂時由穩定的低音與鼓點提供行進節奏；音樂關閉後才讓鞋底聲接手。
  if (musicVolume > 0) return;
  cue('footstep', () => {
    const right = stepParity++ % 2;
    grain(right ? 1450 : 1250, 0.055, 0.028, { filterEnd: 450, priority: 0 });
    thud(right ? 158 : 145, 0.018, 0.065, { delay: 0.006, priority: 0 });
  }, 0.22);
}

function updateStart(dt) {
  if (startHandled || !gameplayGesture || !(game.time > startingGameTime)) return;
  // 靜音、切走或已離開開始情境就消費掉，不等日後恢復再補播。
  if (muted || effectsVolume === 0 || document.hidden || ended || game.player?.alive === false
    || game.paused || !panel.hidden) { startHandled = true; return; }
  // 首次 resume 有時晚一幀完成；只為這次手勢保留最多四分之一秒。
  if (context?.state !== 'running' && resuming && startWait > 0) {
    startWait = Math.max(0, startWait - dt);
    if (startWait > 0) return;
  }
  startHandled = true;
  interaction('start', 1);
}

function updateInteractions(dt) {
  const player = game.player;
  const now = Number.isFinite(game.time) ? game.time : 0;
  updateStart(dt);
  if (!player?.position) { resetMotion(); return; }
  const { x, y, z } = player.position;
  if (![x, y, z].every(Number.isFinite)) { resetMotion(); return; }
  const sample = { x, y, z, grounded: player.grounded, action: player.currentAction };
  const previous = motionSample;
  motionSample = sample;
  const active = context?.state === 'running' && !game.paused && !document.hidden && !muted
    && effectsVolume > 0 && !ended && player.alive !== false && dt > 0 && dt <= 0.05;
  if (!active || !previous || !motionReady || now < motionSuppressedUntil) {
    motionReady = Boolean(active);
    stepDistance = stepElapsed = airTime = 0;
    stepStarted = false;
    airPeak = y;
    return;
  }
  const distance = Math.hypot(x - previous.x, z - previous.z);
  // 傳送、回紀錄點或大幅定位改變都只更新基準，不製造假腳步或假落地。
  if (distance > Math.max(1, dt * 18) || Math.abs(y - previous.y) > Math.max(1.8, dt * 45)) {
    stepDistance = stepElapsed = airTime = 0;
    stepStarted = false;
    airPeak = y;
    return;
  }
  if (sample.action !== previous.action) {
    if (sample.action === 'jump' && !sample.grounded && now >= itemMotionUntil) interaction('jump', 0.18);
    if (sample.action === 'roll') interaction('roll', 0.2);
  }
  if (!sample.grounded) {
    airTime += dt;
    airPeak = Math.max(airPeak, previous.y, y);
  } else {
    if (previous.grounded === false && airTime >= 0.08 && airPeak - y >= 0.12
      && previous.action !== 'climb' && sample.action !== 'climb') interaction('land', 0.18);
    airTime = 0; airPeak = y;
  }
  if (sample.grounded && previous.grounded && sample.action === 'run' && distance > dt * 0.2) {
    stepDistance += distance;
    stepElapsed += dt;
    // 起步先給一次回饋，之後隨實際移動速度調整步幅；慢推搖桿也有腳步。
    const stride = stepStarted ? Math.max(0.18, Math.min(1.25, distance / dt * 0.36)) : 0.2;
    if (stepDistance >= stride && stepElapsed >= (stepStarted ? 0.26 : 0.10)) {
      footstep();
      stepStarted = true;
      stepDistance = stepElapsed = 0;
    }
  } else {
    stepDistance = stepElapsed = 0;
    stepStarted = false;
  }
}

function checkWeakness(monster) {
  if (monster?.type !== 'boss' || !monster.alive) return;
  const before = bossWeaknesses.get(monster.id);
  bossWeaknesses.set(monster.id, monster.weak);
  if (before && before !== monster.weak) cue('weakness', () => {
    grain(780, 0.24, 0.05, { attack: 0.035, filterEnd: 1900, priority: 2 });
    notes([62, { smash: 69, slash: 71, shoot: 74, magic: 77 }[monster.weak] || 69], 0.11, 0.07, 'sine', 2);
  }, 0.3);
}

export async function init(g) {
  game = g;
  musicTracks = createMusicTrackPlayer({ enabled: ENABLED_MUSIC_TRACKS,
    isAudible: () => context?.state === 'running' && !muted && !document.hidden && !ended && musicVolume > 0,
    playBuffer: playMusicBuffer,
  });
  musicDirector = createMusicDirector({ game, sound,
    stopMusic: () => stopVoices(true, false, undefined, 'music-track'),
    playTrack: (mode) => musicTracks.play(mode === 'combat' ? 'explore' : mode), // 小怪戰不換曲
  });
  void musicTracks.preload();
  victoryPlayer = createVictoryPlayer({
    isAudible: () => context?.state === 'running' && !muted && !document.hidden && effectsVolume > 0,
    playBuffer: playSampleBuffer,
    fallback: victoryFallback,
  });
  defeatPlayer = createVictoryPlayer({
    url: '/src/audio/assets/player-defeat.mp3', label: '敗北',
    isAudible: () => context?.state === 'running' && !muted && !document.hidden && effectsVolume > 0,
    playBuffer: playSampleBuffer,
    fallback: defeatFallback,
  });
  damagePlayer = createDamagePlayer({
    isAudible: () => context?.state === 'running' && !muted && !document.hidden && effectsVolume > 0 && !ended,
    playBuffer: (buffer, options) => playSampleBuffer(buffer, { ...options, category: 'hurt' }),
    fallback: () => {
      thud(74, 0.13, 0.2, { priority: 2 });
      grain(850, 0.115, 0.09, { filterEnd: 220, priority: 2 });
    },
  });
  weaponPlayer = createWeaponPlayer({
    isAudible: (options = {}) => context?.state === 'running' && !muted && !document.hidden
      && effectsVolume > 0 && (!ended || options.category === 'boss-finisher' && outcome === 'won') && game.player?.alive !== false,
    playBuffer: (buffer, options) => playSampleBuffer(buffer, { ...options, category: options.category || 'weapon' }),
    fallback: (kind, weapon, priority) => {
      if (['swing', 'hit', 'block'].includes(kind)) bladeFallback(kind, weapon, priority);
      else synthWeaponImpact(weapon, priority >= 2 ? 'weak' : 'normal');
    },
  });
  monsterPlayer = createMonsterPlayer({
    isAudible: () => context?.state === 'running' && !muted && !document.hidden
      && effectsVolume > 0 && !ended && game.player?.alive !== false,
    getTime: () => context.currentTime,
    playBuffer: (buffer, options) => playSampleBuffer(buffer, { ...options, category: 'monster', priority: 0 }),
    fallback: monsterFallback,
  });
  impactPlayer = createImpactPlayer({
    isAudible: () => context?.state === 'running' && !muted && !document.hidden
      && effectsVolume > 0 && !ended && game.player?.alive !== false,
    getTime: () => context.currentTime,
    playBuffer: (buffer, options) => playSampleBuffer(buffer, { ...options, category: 'impact', priority: 2 }),
  });
  utilityAudio = createUtilityAudio({ game, sound,
    isAudible: () => context?.state === 'running' && !muted && !document.hidden && !ended
      && effectsVolume > 0 && !game.paused && game.player?.alive !== false,
    now: () => context?.currentTime || 0,
    stop: () => stopVoices(false, false, 'utility'),
    duck: () => duckMusic('utility'),
  });
  finisherAudio = createFinisherAudio({ sound, weaponPlayer,
    isAudible: (boss) => context?.state === 'running' && !muted && !document.hidden && (!ended || boss && outcome === 'won') && effectsVolume > 0,
    stop: (category) => stopVoices(false, false, category),
  });
  initUiAudio({ play: (name) => interaction(name, 0.12),
    isAudible: () => context?.state === 'running' && !muted && !document.hidden && !ended && effectsVolume > 0,
  });
  lastLockTarget = game.player?.lockTarget || null;
  game.events.on('combat:finisher:start', (event) => finisherAudio.start(event));
  game.events.on('combat:finisher:end', () => finisherAudio.end());
  void monsterPlayer.preload();
  void impactPlayer.preload();
  void weaponPlayer.preload();
  void victoryPlayer.preload();
  void defeatPlayer.preload();
  void damagePlayer.preload();
  startingGameTime = Number.isFinite(game.time) ? game.time : 0;
  selectedWeapon = weaponKey(game.inventory?.current);
  for (const weapon of game.inventory?.weapons || []) upgradedWeapons.add(weaponKey(weapon));
  if (selectedWeapon != null) upgradedWeapons.add(selectedWeapon);
  currentZone = game.player?.zone?.id;
  try { muted = localStorage.getItem(STORAGE_KEY) === '1'; }
  catch (error) { console.warn('[音效] 無法讀取靜音偏好，使用本次工作階段設定：', error); }
  musicVolume = readVolume('music');
  effectsVolume = readVolume('effects');
  button = document.createElement('button');
  button.type = 'button';
  button.className = 'c-audio-toggle';
  const hud = document.getElementById('hud-audio');
  audioHud = hud;
  hud.appendChild(button);
  initSettings(hud);
  // 開場沿用 toggleButton 取得喇叭入口；面板內再調整靜音和通道音量。
  game.audio = { toggleButton: button, playEffect,
    playInteraction(name) {
      if (name !== 'restart' || context?.state !== 'running' || muted || document.hidden || effectsVolume === 0) return false;
      cue('restart', () => {
        sound({ frequency: 620, duration: 0.045, volume: 0.055, filter: 2400, priority: 2 });
        grain(1700, 0.035, 0.035, { delay: 0.015, priority: 2 });
      }, 0.3);
      return true;
    },
    playForgeHammer(element) {
    cue('forge-hammer', () => {
      const bright = /雷|電|鋼|鐵|冰/.test(element);
      grain(bright ? 3300 : 2300, 0.04, 0.07, { filterEnd: 1200 });
      metal(bright ? 780 : 560, 0.08, 0.27, { delay: 0.003 });
      thud(118, 0.055, 0.1, { delay: 0.005 });
    }, 0.3);
  } };
  // 窄螢幕的祭壇面板可能頂到右上角，暫時收起聲音鈕以讓出關閉按鈕。
  game.events.on('altar:open', () => {
    finisherAudio.end();
    if (!altarOpened) interaction('forge-open');
    altarOpened = true;
    closeSettings();
    button.hidden = true;
    if (hud.contains(document.activeElement)) document.activeElement.blur();
  });
  game.events.on('altar:close', () => {
    if (altarOpened) interaction('forge-close');
    altarOpened = false;
    button.hidden = ended;
  });
  refreshButton();
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  document.addEventListener('visibilitychange', async () => {
    resetMotion();
    resetDucking(); utilityAudio.reset(); finisherAudio.end();
    musicTracks.stop();
    musicDirector.reset();
    if (document.hidden) updateStart(0);
    if (!context) return;
    setVolume();
    if (document.hidden) {
      stopVoices();
      try { await context.suspend(); }
      catch (error) { console.warn('[音效] 暫停聲音失敗：', error); }
    } else {
      await unlock();
    }
  });
  game.events.on('player:attack', ({ weapon }) => swing(weapon));
  game.events.on('monster:hit', ({ monster, multiplier, weapon }) => {
    if (ended || game.player?.alive === false || !weapon) return;
    if (weapon.effect === 'dud' || weapon.effect === 'heal') return;
    checkWeakness(monster);
    const kind = multiplier > 1 ? 'weak' : multiplier < 1 ? 'resist' : 'normal';
    cue(`hit:${kind}`, () => {
      // 同一揮擊先中一般怪，也不能吞掉弱點；先保留雙音與破裂瞬態的三個聲部。
      if (kind === 'weak') {
        duckMusic('weak');
        weakImpact(weapon);
      }
      weaponImpact(weapon, kind);
    });
    // 加重層：一般命中一記重拳，打中弱點換成更沉的暴擊（被擋住不加，才分得出來）
    if (kind === 'weak') { impactPlayer.play('crit', { gain: 0.34 }); impactPlayer.play('crack', { gain: 0.3, playbackRate: 1.25 }); }
    else if (kind === 'normal') impactPlayer.play('punch', { gain: 0.22 });
    // 怪物層有自己的去重，不因同格另一種怪已被命中而消失；弱點識別和武器先占聲部。
    monsterPlayer.play(monster);
  });
  game.events.on('monster:died', ({ monster }) => {
    if (monster.type === 'boss') {
      finishAudio('won');
      return;
    }
    if (finisherAudio.playing) return;
    // 擊殺：爆裂聲加一記降了音高的暴擊，配合畫面定格
    impactPlayer.play('burst', { gain: 0.42 });
    impactPlayer.play('shatter', { gain: 0.34, delay: 0.03 });
    impactPlayer.play('crit', { gain: 0.3, playbackRate: 0.78, delay: 0.015 });
    cue('death', () => {
      thud(125, 0.07, 0.2);
      grain(1700, 0.23, 0.055, { filterEnd: 380, delay: 0.02 });
      sound({ frequency: 350, duration: 0.18, volume: 0.024, filter: 1400, delay: 0.025 });
    });
  });
  // 小怪被轟飛、落地、炸開（combat/launch.js）：沿用打擊加重層的素材變速，再疊合成的風切與悶響
  game.events.on('monster:launched', () => {
    if (ended) return;
    cue('launch', () => {
      grain(2600, 0.32, 0.05, { filterEnd: 600, delay: 0.02 });
      sound({ frequency: 420, end: 150, duration: 0.3, volume: 0.03, type: 'triangle', filter: 1800, delay: 0.02 });
    });
  });
  game.events.on('monster:landed', () => {
    if (ended) return;
    impactPlayer.play('punch', { gain: 0.3, playbackRate: 0.7 });
    cue('land', () => {
      thud(82, 0.09, 0.22);
      grain(700, 0.14, 0.04);
    });
  });
  game.events.on('monster:exploded', () => {
    if (ended) return;
    impactPlayer.play('burst', { gain: 0.5, playbackRate: 1.18 });
    impactPlayer.play('shatter', { gain: 0.4, playbackRate: 0.9, delay: 0.02 });
    cue('explode', () => {
      thud(64, 0.1, 0.3);
      grain(3200, 0.3, 0.06, { filterEnd: 500 });
    });
  });
  // 清場（這一層最後一隻小怪被打死）：比一般擊殺更重的一記。這個事件比 monster:died 早發，會先占到爆裂聲
  game.events.on('combat:cleared', () => {
    if (ended) return;
    duckMusic('weak');
    impactPlayer.play('burst', { gain: 0.6, playbackRate: 0.62 });
    impactPlayer.play('crit', { gain: 0.5, playbackRate: 0.55 });
    impactPlayer.play('punch', { gain: 0.4, playbackRate: 0.5, delay: 0.05 });
    cue('cleared', () => {
      thud(46, 0.13, 0.55, { priority: 2 });
      sound({ frequency: 180, end: 48, duration: 0.6, volume: 0.06, type: 'sawtooth', filter: 900, filterEnd: 200, priority: 2 });
      grain(2400, 0.5, 0.05, { filterEnd: 300, delay: 0.04 });
    }, 0.3);
  });
  game.events.on('player:hurt', () => cue('hurt', () => {
    duckMusic('hurt');
    if (damagePlayer.play()) thud(74, 0.035, 0.1, { priority: 2 });
  }, 0.15));
  game.events.on('player:blocked', () => cue('blocked', () => {
    grain(3700, 0.045, 0.075, { filterEnd: 1700, priority: 2 });
    metal(740, 0.10, 0.3, { priority: 2 });
  }, 0.09));
  game.events.on('player:died', () => finishAudio('lost'));
  game.events.on('game:lost', () => finishAudio('lost'));
  game.events.on('weapon:added', () => cue('forge', () => motif('acquired'), 0.3));
  game.events.on('weapon:changed', ({ weapon }) => {
    const next = weaponKey(weapon);
    if (next == null || next === selectedWeapon) return;
    selectedWeapon = next;
    utilityAudio.reset();
    interaction('equip', 0.08);
  });
  game.events.on('weapon:upgraded', ({ weapon }) => {
    const key = weaponKey(weapon);
    if (key == null || upgradedWeapons.has(key)) return;
    upgradedWeapons.add(key);
    // 預載武器不報喜；已丟棄或用壞的武器背景載完，也不打斷現在的操作。
    if (Array.isArray(game.inventory?.weapons)
      && !game.inventory.weapons.some((item) => weaponKey(item) === key)) return;
    interaction('upgrade', 0.15);
  });
  game.events.on('weapon:broken', () => cue('break', () => {
    grain(3900, 0.065, 0.085, { filterEnd: 1900, priority: 2 });
    metal(1250, 0.04, 0.16, { priority: 2 });
    grain(1600, 0.13, 0.045, { delay: 0.07, filterEnd: 400, priority: 2 });
  }));
  game.events.on('gate:opened', () => cue('gate', () => {
    thud(70, 0.1, 0.33);
    grain(1000, 0.43, 0.085, { filterEnd: 180, delay: 0.025 });
    notes([62, 69], 0.15, 0.045);
  }, 0.3));
  game.events.on('gate:hit', () => interaction('gate-hit', 0.12));
  game.events.on('player:fell', () => {
    resetMotion();
    utilityAudio.reset();
    motionSuppressedUntil = (game.time || 0) + 0.2;
    interaction('fell', 0.3);
  });
  game.events.on('zone:entered', ({ zone }) => {
    if (zone.id === currentZone) return;
    currentZone = zone.id;
    utilityAudio.reset();
    cue('zone', () => notes(zone.id === 'tier4' ? [38, 45, 50] : [62, 69, 78], 0.18, 0.055), 0.5);
  });
  game.events.on('item:used', ({ weapon }) => {
    itemMotionUntil = (game.time || 0) + 0.18;
    utilityAudio.used(weapon);
  });
  game.events.on('item:placed', ({ weapon }) => utilityAudio.placed(weapon));
  game.events.on('item:placement-failed', () => interaction('action-denied', 0.2));
  game.events.on('gate:blocked', () => interaction('gate-blocked', 0.12));
  game.events.on('game:won', () => finishAudio('won'));
}

export function update(dt) {
  if (!game) return;
  const target = game.player?.lockTarget || null;
  const targetTab = Boolean(game.input?.pressed('Tab'));
  if (startHandled && gameplayGesture && !game.paused && context?.state === 'running' && !muted && !document.hidden && !ended && effectsVolume > 0) {
    if (target !== lastLockTarget) {
      if (target) interaction('target-lock');
      else if (lastLockTarget?.alive !== false) interaction('target-release');
    } else if (!target && targetTab && !lastTargetTab) interaction('target-empty', 0.2);
  }
  lastLockTarget = target;
  lastTargetTab = targetTab;
  updateInteractions(dt);
  utilityAudio.update(dt);
  // 打擊停頓不影響面板；只有鍛造與結算明確收起聲音設定。
  if (ended) { closeSettings(); button.hidden = true; }
  // 不增加跨模組事件；也涵蓋主控台直接調血量的測試情境。
  for (const monster of game.monsters) checkWeakness(monster);
  if (!context || context.state !== 'running' || muted || document.hidden || ended) {
    musicTracks.stop();
    musicDirector.reset();
    return;
  }
  mixVolumes();
  if (musicVolume === 0) { musicTracks.stop(); resetDucking(); musicDirector.reset(); return; }
  musicDirector.update(context.currentTime);
}
