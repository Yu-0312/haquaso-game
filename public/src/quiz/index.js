// 打題：攻擊（答對才會揮出去、答錯吃一點血）與魔王戰（答對空出紅區、答錯站在原地）時跳出的問題框。
// 暫停用 game.paused（main.js 只認這個開關），和 roll-lesson.js 一樣：按鍵、計時、保險檢查三條路都會解除。
// 數字鍵 1–4 或點選項作答；倒數完就當答錯。
import { QUESTIONS } from './questions.js';

export const QUIZ_RULES = {
  attack: { seconds: 5.5, hurt: 8, wrongHurt: 10, rightTimeScale: 0.16 },
  boss: { seconds: 5.5, wrongHurt: 12, rightTimeScale: 0.14 },
  shop: { seconds: 8, free: true }, // 祭壇：問一下有沒有在看內容，答錯也照樣能換
};

let game;
let panel;
let choiceButtons;
let questionEl;
let barEl;
let timerEl;
let feedbackEl;
let countdown = null; // { left, total }
let run = null; // 目前這一題
let bossAsked = false; // 一場魔王戰只問一段
let stats = { asked: 0, right: 0, wrong: 0 };
const shown = new Map(); // 每種情境輪流抽題，不要連續問到同一題
const tickText = () => String(Math.max(0, Math.ceil(countdown?.left ?? 0)));

export function initQuiz(g) {
  game = g;
  buildPanel();
  // 讓戰鬥模組用 game.quiz 發題：回傳 true 表示「題目已接手，原本的傷害先不要算」。
  game.quiz = {
    askBossAttack,
    askAttack(monster, apply) {
      if (run) return false;
      const r = ask('attack');
      if (!r) return false;
      r.onDone = (right) => {
        if (!game.player?.alive) {
          apply(right);
          return;
        }
        if (right) {
          apply(true);
        } else {
          apply(false);
          game.player.takeDamage(QUIZ_RULES.attack.hurt);
        }
      };
      return true;
    },
  };
  // 魔王每次換階段、下一次出手前問一題：答對取得「看破」，整段攻擊打不到你。
  game.events.on('boss:quiz', ({ monster } = {}) => {
    askBossAttack(monster);
  });
}

function toast(text) {
  const box = document.querySelector('.f-toasts');
  if (!box) return;
  const item = document.createElement('div');
  item.className = 'f-toast';
  item.textContent = text;
  box.appendChild(item);
  setTimeout(() => item.remove(), 3500);
}

export function quizOpen() {
  return Boolean(run);
}

// 魔王戰的打題：前搖倒數到一半時跳一題（題目跳出時遊戲是暫停的，紅區不會繼續縮）。
// 答對 → 遊戲恢復，主角取得幾秒無敵，這一下打不到他；答錯 → 這一下照常打，而且穿透翻滾的無敵時間。
// 回傳 false 表示這一題已經問過了（或現在不適合問），魔王照常出招。
export function askBossAttack(monster) {
  const fight = game.monsters?.find((m) => m.type === 'boss');
  if (!fight?.alive) bossAsked = false; // 魔王倒下（或還沒生成）就重新算
  if (run || bossAsked || !monster?.alive || !game.player?.alive) return false;
  bossAsked = true;
  const r = ask('boss');
  if (!r) return false;
  r.onDone = (right) => {
    if (!game.player?.alive) return;
    if (right) {
      game.player.grantInvulnerable?.(2.6);
      toast('✦ 看破了！這一下打不到你');
    } else {
      game.quizPierce = true;
      setTimeout(() => { game.quizPierce = false; }, 900);
      toast('✖ 沒看破，這一下擋不住');
    }
  };
  return true;
}

export function quizStats() {
  return { ...stats };
}

// 除錯用：題目卡住時看得到模組內部的狀態（不影響遊戲流程）。
export function quizDebug() {
  return { hasRun: Boolean(run), answered: run?.answered ?? null, hidden: panel?.hidden ?? null, buttons: choiceButtons?.children.length ?? null };
}

function buildPanel() {
  panel = document.createElement('div');
  panel.className = 'q-overlay';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="q-box" role="dialog" aria-modal="true">
      <div class="q-top">
        <span class="q-kind" data-kind>打題</span>
        <span class="q-timer" data-timer></span>
      </div>
      <p class="q-question" data-question></p>
      <div class="q-choices" data-choices></div>
      <p class="q-feedback" data-feedback hidden></p>
      <div class="q-bar"><div class="q-bar-fill" data-bar></div></div>
      <p class="q-note" data-note>按 <b>1</b>–<b>4</b> 或點選項作答</p>
    </div>`;
  document.getElementById('hud-forge').appendChild(panel);
  choiceButtons = panel.querySelector('[data-choices]');
  questionEl = panel.querySelector('[data-question]');
  barEl = panel.querySelector('[data-bar]');
  timerEl = panel.querySelector('[data-timer]');
  feedbackEl = panel.querySelector('[data-feedback]');
  addEventListener('keydown', onKey, true);
}

function onKey(e) {
  if (!run || e.repeat || e.code === 'Escape') return;
  const n = Number(e.key);
  if (!Number.isInteger(n) || n < 1 || n > run.question.choices.length) return;
  e.preventDefault();
  e.stopPropagation();
  answer(n - 1);
}

// 抽一題：同一種情境不連著問同一題
function pick(kind) {
  const last = shown.get(kind);
  const candidates = QUESTIONS.filter((q) => q !== last);
  const pool = candidates.length ? candidates : QUESTIONS;
  const question = pool[Math.floor(Math.random() * pool.length)];
  shown.set(kind, question);
  return { question, seconds: QUIZ_RULES[kind].seconds };
}

export function ask(kind) {
  if (run) return null;
  const { question, seconds } = pick(kind);
  run = { kind, question, answered: false, onDone: null };
  countdown = { left: seconds, total: seconds };
  stats.asked += 1;
  game.paused = true;
  game.events.emit('quiz:open', { kind });
  panel.hidden = false;
  panel.classList.toggle('q-boss', kind === 'boss');
  panel.querySelector('[data-kind]').textContent = kind === 'boss' ? '魔王的攻擊 · 打題迴避' : kind === 'shop' ? '祭壇 · 打題' : '攻擊 · 打題';
  questionEl.textContent = question.q;
  feedbackEl.hidden = true;
  choiceButtons.innerHTML = '';
  question.choices.forEach((choice, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'q-choice';
    b.innerHTML = `<span class="q-num">${i + 1}</span><span class="q-text">${choice}</span>`;
    b.addEventListener('click', () => answer(i));
    choiceButtons.appendChild(b);
  });
  tick();
  return run;
}

function tick() {
  if (!countdown) return;
  timerEl.textContent = tickText();
  timerEl.classList.toggle('q-timer-low', countdown.left <= 2);
  barEl.style.width = `${(countdown.left / countdown.total) * 100}%`;
}

function answer(index) {
  if (!run || run.answered) return;
  run.answered = true;
  stats[index === run.question.answer ? 'right' : 'wrong'] += 1;
  const right = index === run.question.answer;
  // HTMLCollection 沒有 entries()，先展開成陣列才拿得到索引（少了這個，點選項會丟 TypeError、題目卡住）。
  for (const [i, b] of [...choiceButtons.children].entries()) {
    b.disabled = true;
    b.classList.toggle('q-right', i === run.question.answer);
    b.classList.toggle('q-wrong', i === index && !right);
  }
  feedbackEl.hidden = false;
  feedbackEl.className = `q-feedback ${right ? 'q-feedback-right' : 'q-feedback-wrong'}`;
  feedbackEl.innerHTML = right
    ? `<b>正確！</b>${run.question.explain}`
    : `<b>答案：${run.question.choices[run.question.answer]}</b>${run.question.explain}`;
  const wait = right ? 520 : 1500;
  setTimeout(() => finish(right), wait);
}

// 倒數結束 = 沒答 = 當答錯
function timeout() {
  if (!run || run.answered) return;
  run.answered = true;
  stats.wrong += 1;
  for (const b of choiceButtons.children) b.disabled = true;
  feedbackEl.hidden = false;
  feedbackEl.className = 'q-feedback q-feedback-wrong';
  feedbackEl.innerHTML = `<b>時間到！</b>答案：${run.question.choices[run.question.answer]}。${run.question.explain}`;
  setTimeout(() => finish(false), 1600);
}

function finish(right) {
  if (!run) return;
  const r = run;
  run = null;
  countdown = null;
  panel.hidden = true;
  r.done = true;
  game.paused = false;
  game.events.emit('quiz:close', { right });
  r.onDone?.(right);
}

// 暫停 / 結算 / 魔王消失時，把還沒答完的題目收掉（不發題目結果）
export function closeQuiz() {
  if (!run) return;
  const r = run;
  run = null;
  countdown = null;
  panel.hidden = true;
  r.cancelled = true;
  game.paused = false;
  game.events.emit('quiz:close', { right: false, cancelled: true });
  r.onDone?.(false);
}

export function updateQuiz(dt) {
  if (!run || !countdown) return;
  if (!run.answered) {
    countdown.left -= dt;
    tick();
    if (countdown.left <= 0) timeout();
  }
}
