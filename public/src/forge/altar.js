// 祭壇交換所：把「鍛造台」改成玩家用魔晶換裝備的地方。
// 這裡只做畫面；扣魔晶、發武器、判斷武器欄滿不滿都交給 forge/index.js。
import { CURRENCY } from './catalog.js';

const ICONS = {
  glide: '🪂', 'bounce-place': '🛝', 'bounce-climb': '🪜', 'bounce-back': '🚀',
  heal: '🍱', guard: '🛡️', weapon: '⚔️',
};

function iconFor(item) {
  if (item.effect === 'heal') return ICONS.heal;
  if (item.effect === 'guard') return ICONS.guard;
  if (item.use === 'bounce') return ICONS['bounce-' + (item.mode || 'place')] || ICONS['bounce-place'];
  if (item.use === 'glide') return ICONS.glide;
  return ICONS.weapon;
}

function statLine(item) {
  if (item.use === 'glide') return '移動道具 · 滑翔';
  if (item.use === 'bounce') return '移動道具 · 上升';
  if (item.effect === 'heal') return '補給品 · 回復 30';
  if (item.effect === 'guard') return '防具 · 擋下一次攻擊';
  return `攻擊 ${item.attack} · ${item.element || '無'}`;
}

export function createAltar({ root, items, getCrystals, isOwned, onBuy, onToggle, toast }) {
  const el = document.createElement('div');
  el.className = 'f-altar';
  el.hidden = true;
  el.innerHTML = `
    <div class="f-altar-box" role="dialog" aria-modal="true" aria-label="祭壇裝備交換">
      <header class="f-altar-head">
        <div>
          <p class="f-altar-eyebrow">山頂祭壇 · ALTAR</p>
          <h2>裝備交換</h2>
        </div>
        <div class="f-wallet" title="打倒怪物掉落的魔晶">
          <span class="f-gem">${CURRENCY.icon}</span><b data-wallet>0</b><small>${CURRENCY.name}</small>
        </div>
        <button type="button" class="f-altar-close" data-act="close" aria-label="關閉祭壇">✕</button>
      </header>
      <p class="f-altar-lead">打倒怪物會掉落<b>魔晶</b>。這裡的裝備都已經做好，存夠魔晶就能直接帶走，不用再拍照或鍛造。</p>
      <div class="f-altar-grid" data-grid></div>
      <footer class="f-altar-foot">
        <span>每次擊倒小怪 <b>◆ 1–2</b>・魔王 <b>◆ 8</b></span>
        <span>靠近祭壇按 <b>F</b> 再開</span>
      </footer>
    </div>`;
  root.appendChild(el);

  const grid = el.querySelector('[data-grid]');
  const wallet = el.querySelector('[data-wallet]');

  function render() {
    const crystals = getCrystals();
    wallet.textContent = String(crystals);
    wallet.parentElement.classList.toggle('f-wallet-poor', crystals <= 0);
    grid.innerHTML = '';
    for (const item of items) {
      const owned = !item.repeatable && isOwned(item);
      const affordable = crystals >= item.cost;
      const card = document.createElement('article');
      card.className = `f-altar-card${owned ? ' f-altar-owned' : ''}`;
      card.innerHTML = `
        <div class="f-altar-icon">${iconFor(item)}</div>
        <div class="f-altar-copy">
          <div class="f-altar-title"><span class="f-altar-tag">${item.tag || '裝備'}</span><h3>${item.name}</h3></div>
          <p class="f-altar-stat">${statLine(item)}</p>
          <p class="f-altar-desc">${item.desc || ''}</p>
        </div>
        <div class="f-altar-buy">
          <span class="f-price${owned || affordable ? '' : ' f-price-short'}">${CURRENCY.icon} ${item.cost}</span>
          <button type="button" data-buy="${item.id}" ${owned || !affordable ? 'disabled' : ''}>${owned ? '已擁有' : affordable ? '交換' : '魔晶不足'}</button>
        </div>`;
      card.querySelector('[data-buy]').addEventListener('click', () => {
        const result = onBuy(item);
        if (result?.ok) {
          if (result.message) toast(result.message);
          render();
        } else if (result?.message) {
          toast(result.message);
        }
      });
      grid.appendChild(card);
    }
  }

  el.querySelector('[data-act=close]').addEventListener('click', () => api.close());

  const api = {
    get isOpen() { return !el.hidden; },
    open() {
      if (!el.hidden) return;
      render();
      el.hidden = false;
      onToggle(true);
    },
    close() {
      if (el.hidden) return;
      el.hidden = true;
      onToggle(false);
    },
    toggle() {
      if (el.hidden) api.open();
      else api.close();
    },
    refresh() {
      if (!el.hidden) render();
    },
  };
  return api;
}
