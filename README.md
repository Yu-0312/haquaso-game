# 隨手神兵 Handy Arsenal

再吃一次黑客松 Haquaso 的參賽作品。網頁上的第三人稱 3D 動作遊戲：拍一樣現實物品，或在螢幕上畫一把武器，AI 把它鍛造成遊戲裡的武器。怪物各有弱點，要造出對的武器才打得贏。

## 怎麼跑

需要 Node.js 18 以上。

```bash
npm install
node server.js
```

打開 http://localhost:5180 。

## GitHub Pages

推送到 `main` 後，GitHub Actions 會自動建置並部署靜態試玩版：

`https://harry1667.github.io/haquaso-game/`

第一次部署前，請到 Repository 的 **Settings → Pages**，將 **Build and deployment → Source** 設成 **GitHub Actions**。部署完成後可在 Actions 頁面查看網址。

Pages 版包含遊戲、模型、音效和 Three.js，但 GitHub Pages 不會執行 `server.js`，所以 AI 鍛造與立體模型生成功能無法使用；仍可用內建預設武器試玩。網址加上 `?demo=1` 可略過開場流程。

本機產生 Pages 靜態檔：

```bash
npm ci
npm run build:pages
```

輸出在 `dist/`。

| 按鍵 | 功能 |
|---|---|
| W A S D | 移動 |
| Q、E | 轉鏡頭 |
| J 或滑鼠左鍵 | 攻擊 |
| 1 到 5 | 換武器 |
| F | 鍛造台 |

鍛造（呼叫 AI）需要金鑰：把 `.env.example` 複製成 `.env` 再填入。只有負責鍛造的人需要，其他人不用。

## 分工

| 代號 | 範圍 | 資料夾 | 任務單 |
|---|---|---|---|
| 甲 | 世界與操作：場景、主角、鏡頭 | `public/src/world/` | [docs/ROLE-A-world.md](docs/ROLE-A-world.md) |
| 乙 | 戰鬥與怪物：怪物、命中、特效、輸贏 | `public/src/combat/` | [docs/ROLE-B-combat.md](docs/ROLE-B-combat.md) |
| 丙（隊長） | 鍛造與武器：鍛造台、AI、武器、後端、合併 | `public/src/forge/`、`server.js` | [docs/ROLE-C-forge.md](docs/ROLE-C-forge.md) |

三塊之間怎麼接：[docs/CONTRACT.md](docs/CONTRACT.md)

## 隊員怎麼開始

1. 把這個專案抓下來，在資料夾裡開啟你的 AI 寫程式工具（要能在你的電腦上讀寫檔案和執行指令）。
2. 把下面這段貼給它，把「甲」換成你的代號：

```
讀這個專案的 AGENTS.md。我負責「甲」。照你的任務單從第一項開始做，每做完一項先讓我看結果再繼續。
```

## 工具

- 模型檢視器：http://localhost:5180/tools/model-viewer.html （看模型的樣子、大小、動作名稱）
- 舊的鍛造測試頁：http://localhost:5180/forge-demo.html （需要金鑰）

## 素材

模型全部是 CC0，來源見 [public/assets/models/CREDITS.md](public/assets/models/CREDITS.md)。
