// 打題的邏輯檢查：node public/src/quiz/quiz-check.mjs
// 用假的 DOM 跑面板邏輯，確認答對／答錯／倒數結束三條路都會收掉題目、解除暫停、回報結果。
// 畫面上的樣式與點擊體驗還是要開瀏覽器看，這裡只管狀態。
import assert from 'node:assert/strict';

const results = [];

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.innerHTML = '';
    this.listeners = new Map();
    this.classList = {
      toggle: (name, on) => { this.className = on ? `${this.className} ${name}`.trim() : this.className.replace(name, '').trim(); },
      add: (name) => { this.className = `${this.className} ${name}`.trim(); },
      remove: (name) => { this.className = this.className.replace(name, '').trim(); },
    };
  }
  appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
  // 面板是用 innerHTML 一次寫進去的，這裡把標了 data-* 的節點抽出來當子節點
  set innerHTML(markup) {
    this.markup = markup;
    this.children = [];
    for (const tag of markup.matchAll(/<([a-z]+)([^>]*)>/g)) {
      const node = new FakeElement(tag[1]);
      for (const attr of tag[2].matchAll(/data-([a-z]+)(?:="([^"]*)")?|class="([^"]*)"/g)) {
        if (attr[1]) node.attributes[`data-${attr[1]}`] = attr[2] ?? '';
        if (attr[3]) node.className = attr[3];
      }
      node.parentElement = this;
      this.children.push(node);
    }
  }
  get innerHTML() { return this.markup ?? ''; }
  querySelector(selector) { return this.find(selector); }
  querySelectorAll(selector) { return this.findAll(selector); }
  find(selector) {
    const hit = this.findAll(selector);
    return hit[0] ?? null;
  }
  findAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matches(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  setAttribute(name, value) { this.attributes[name] = value; }
}

// 面板的選項按鈕用 '<span class="q-num">' 之類的 innerHTML 寫在按鈕裡，我們只需要按鈕本身，所以選擇器只認 class 與 data 屬性
function matches(node, selector) {
  if (selector.startsWith('[data-')) {
    const name = selector.slice(1, -1).split(']')[0].replace(/=.*$/, '').trim();
    return name in node.attributes;
  }
  return node.className.split(/\s+/).includes(selector.replace('.', ''));
}

const documentListeners = new Map();
const root = new FakeElement();
root.attributes['data-root'] = '1';
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  getElementById: () => root,
  querySelector: (selector) => root.querySelector(selector),
  addEventListener: (type, fn) => { if (!documentListeners.has(type)) documentListeners.set(type, []); documentListeners.get(type).push(fn); },
};
globalThis.addEventListener = (type, fn) => document.addEventListener(type, fn);

const fired = [];
const handlers = new Map();
const game = {
  paused: false,
  events: {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); },
    emit(name, data) { fired.push(name); for (const fn of handlers.get(name) ?? []) fn(data); },
  },
};

const { initQuiz, ask, updateQuiz, quizStats } = await import('./index.js');
initQuiz(game);

const panel = root.children[0]; // .q-overlay，面板 HTML 在 initQuiz 時寫進去
const choices = () => panel.querySelectorAll('.q-choice');
const feedback = panel.querySelector('[data-feedback]');
const click = (node, type) => { for (const fn of node.listeners.get(type) ?? []) fn({ target: node }); };
const tick = (seconds) => { for (let t = 0; t < seconds; t += 0.1) updateQuiz(0.1); };

assert.equal(panel.hidden, true, '還沒出題時面板要收著');

// 1. 答對
let reported = null;
let run = ask('attack');
assert.ok(run, '應該出得了攻擊題');
assert.equal(panel.hidden, false, '出題要打開面板');
assert.equal(game.paused, true, '出題要暫停遊戲');
assert.ok(fired.includes('quiz:open'), '要發 quiz:open');
assert.equal(choices().length, run.question.choices.length, '選項數量要跟題目一致');
assert.equal(choices()[0].disabled, false, '還沒答之前選項要能按');
run.onDone = (right) => { reported = right; };
click(choices()[run.question.answer], 'click');
assert.equal(choices()[0].disabled, true, '答完要鎖住所有選項');
assert.equal(feedback.hidden, false, '答完要顯示解析');
assert.equal(feedback.className.includes('q-feedback-right'), true, '答對要標成綠色');
await new Promise((r) => setTimeout(r, 700));
assert.equal(reported, true, '答對要回報 true');
assert.equal(panel.hidden, true, '答完要收掉面板');
assert.equal(game.paused, false, '答完要解除暫停');
assert.ok(fired.includes('quiz:close'), '要發 quiz:close');
results.push('✓ 答對：鎖住選項、顯示解析、收掉面板、解除暫停、回報 true');

// 2. 答錯
reported = null;
run = ask('attack');
run.onDone = (right) => { reported = right; };
click(choices()[(run.question.answer + 1) % run.question.choices.length], 'click');
assert.equal(feedback.className.includes('q-feedback-wrong'), true, '答錯要標成紅色');
await new Promise((r) => setTimeout(r, 1700));
assert.equal(reported, false, '答錯要回報 false');
assert.equal(panel.hidden, true, '答錯也要收掉面板');
assert.equal(game.paused, false, '答錯也要解除暫停');
results.push('✓ 答錯：顯示正確答案、收掉面板、回報 false');

// 3. 倒數結束等於沒答
reported = null;
run = ask('attack');
run.onDone = (right) => { reported = right; };
tick(6);
assert.equal(choices()[0].disabled, true, '時間到要鎖住選項');
await new Promise((r) => setTimeout(r, 1800));
assert.equal(reported, false, '時間到算答錯');
assert.equal(panel.hidden, true, '時間到要收掉面板');
results.push('✓ 倒數結束：算沒答、收掉面板、回報 false');

// 4. 數字鍵作答
reported = null;
run = ask('boss');
run.onDone = (right) => { reported = right; };
const key = run.question.answer + 1;
for (const fn of documentListeners.get('keydown') ?? []) fn({ key: String(key), repeat: false, preventDefault() {}, stopPropagation() {} });
await new Promise((r) => setTimeout(r, 700));
assert.equal(reported, true, '數字鍵也要能作答');
results.push('✓ 數字鍵 1–4 可以作答');

// 5. 開著題目時不能再出一題
run = ask('attack');
assert.equal(ask('attack'), null, '有題目時不能再出一題');
click(choices()[run.question.answer], 'click');
await new Promise((r) => setTimeout(r, 700));
results.push('✓ 題目開著時不會重複出題');

// 6. 收掉未答完的題目（暫停、結算時用）
run = ask('shop');
assert.equal(game.paused, true, '出題要暫停');
const { closeQuiz } = await import('./index.js');
closeQuiz();
assert.equal(panel.hidden, true, 'closeQuiz 要收掉面板');
assert.equal(game.paused, false, 'closeQuiz 要解除暫停');
results.push('✓ 中斷：收掉面板並解除暫停');

// 7. 原始碼守門：HTMLCollection 沒有 entries()，直接寫 .children.entries() 在瀏覽器會丟 TypeError，
//    題目就會卡在「按了沒反應」——這支檢查用假 DOM（陣列）抓不到，所以直接掃原始碼。
const self = await import('node:fs/promises').then((fs) => fs.readFile(new URL('./index.js', import.meta.url), 'utf8'));
assert.equal(/\.children\.entries\(\)/.test(self), false, '不要對 HTMLCollection 直接呼叫 entries()');
results.push('✓ 沒有對 HTMLCollection 直接呼叫 entries()');

console.log(results.join('\n'));
console.log('答題統計：', quizStats());