/**
 * 回報進度給 LevelVest 學習環境（2026-12-12）：打完一層、打贏魔王就寫進同源 localStorage，
 * 站上的小遊戲大廳讀這個 key 換算成「可領取的鑽石」，玩家回到學習環境按一下領取。
 *
 * 為什麼是 localStorage：站方用 `target="_blank" rel="noopener"` 另開分頁，EGO 拿不到 window.opener，
 * 不能 postMessage；同源 localStorage 是兩邊都讀得到的唯一通道。key 與格式由站方約定，
 * 這裡只寫 `handyarsenal` 這一格，不動別人的欄位。
 *
 * 單獨開這款遊戲（例如 http://localhost:5180）時，寫入的只是那個 origin 的儲存空間，無害。
 */

const BRIDGE_KEY = 'levelvest-minigame-progress-v1';

function readBridge() {
  try {
    const raw = localStorage.getItem(BRIDGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    // 無痕模式或存檔壞掉：不要讓整場遊戲因為回報失敗而打不開
    console.warn('小遊戲進度讀取失敗（不影響遊戲）', err);
    return {};
  }
}

function patchHandy(patch) {
  const current = readBridge();
  const handy = current.handyarsenal && typeof current.handyarsenal === 'object' ? current.handyarsenal : {};
  const next = { ...current, handyarsenal: { ...handy, ...patch } };
  try {
    localStorage.setItem(BRIDGE_KEY, JSON.stringify(next));
  } catch (err) {
    console.warn('小遊戲進度寫入失敗（不影響遊戲）', err);
  }
}

// tier1–tier3 過完算「通過第 N 層」；tier4 是魔王層，交給 boss 那格
function floorOf(zoneId) {
  const match = /^tier(\d+)$/.exec(String(zoneId ?? ''));
  return match ? Number(match[1]) : 0;
}

export function initBridge(game) {
  game.events.on('combat:cleared', ({ zone } = {}) => {
    const id = typeof zone === 'string' ? zone : zone?.id;
    const floor = floorOf(id);
    if (!floor || floor > 3) return;
    const handy = readBridge().handyarsenal ?? {};
    if (Number(handy.floors ?? 0) >= floor) return;
    patchHandy({ floors: floor });
  });

  game.events.on('monster:died', ({ monster } = {}) => {
    if (monster?.type !== 'boss') return;
    const handy = readBridge().handyarsenal ?? {};
    if (Number(handy.boss ?? 0) >= 1) return;
    patchHandy({ boss: 1 });
  });
}