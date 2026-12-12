// 祭壇交換所的商品目錄。全部都是「已經做好的」裝備，玩家不用再鍛造、也不用拍照建模。
// cost 以魔晶為單位：擊倒小怪掉 1–2 顆、魔王掉 8 顆。

export const STARTER_KIT = [
  {
    name: '路邊撿的木棒', kind: '木棒', element: '草', attackStyle: 'slash', attack: 3,
    skillName: '隨手一揮', durability: 30, breakable: true,
    imageUrl: '/assets/weapons/starter-stick.png', modelUrl: '/assets/weapons/starter-stick.glb',
    tip: '開場武器：木棒用來打小怪，石鎚留著敲裂石。',
  },
  {
    name: '快碎掉的石鎚', kind: '石鎚', element: '土', attackStyle: 'smash', attack: 5,
    skillName: '最後三下', durability: 3,
    imageUrl: '/assets/weapons/starter-stonehammer.png', modelUrl: '/assets/weapons/starter-stonehammer.glb',
    breakTip: '💥 石鎚碎了 → 到祭壇換一把新武器',
    tip: '石鎚只能敲三下，剛好夠敲開山腳的裂石。',
  },
  {
    name: '轉運金鏢', kind: '手裡劍', element: '鋼', attackStyle: 'shoot', attack: 3,
    skillName: '財神旋風', imageUrl: '/assets/weapons/dev-shuriken.png', modelUrl: '/assets/weapons/dev-shuriken.glb',
    tip: '遠程武器：打飛行怪特別好用。',
  },
  {
    name: '星願筆杖', kind: '法杖', element: '魔法', attackStyle: 'magic', attack: 3,
    skillName: '許願流星', imageUrl: '/assets/weapons/dev-staff.png', modelUrl: '/assets/weapons/dev-staff.glb',
    tip: '魔法武器：幽靈怕魔法。',
  },
];

export const SHOP_ITEMS = [
  {
    id: 'glider', name: '乘風滑翔傘', kind: '滑翔傘', element: '風', attackStyle: 'smash', attack: 1,
    skillName: '御風而行', use: 'glide', item: '雨傘', durability: 12, cost: 2,
    desc: '跳起來後按住空白鍵，就能慢慢飄過斷崖。', tag: '移動',
  },
  {
    id: 'boots', name: '彈力爆發靴', kind: '彈簧靴', element: '鋼', attackStyle: 'smash', attack: 1,
    skillName: '一飛沖天', use: 'bounce', mode: 'place', item: '彈簧', durability: 12, cost: 2,
    modelUrl: '/assets/weapons/dev-spring.glb',
    desc: '按攻擊鍵放在地上，踩上去彈過高牆。', tag: '移動',
  },
  {
    id: 'ladder', name: '登天竹梯', kind: '梯子', element: '草', attackStyle: 'smash', attack: 1,
    skillName: '步步高升', use: 'bounce', mode: 'climb', item: '尺', durability: 12, cost: 3,
    desc: '面對岩壁按攻擊鍵架梯子，往前走就能爬。', tag: '移動',
  },
  {
    id: 'rocket', name: '衝天小火箭', kind: '火箭', element: '火', attackStyle: 'smash', attack: 1,
    skillName: '一飛沖天', use: 'bounce', mode: 'back', item: '寶特瓶', durability: 12, cost: 3,
    desc: '背在背上按住空白鍵，直接飛上高空。', tag: '移動',
  },
  {
    id: 'hammer', name: '酸雷爆擊錘', kind: '戰錘', element: '雷', attackStyle: 'smash', attack: 7,
    skillName: '檸檬落雷', imageUrl: '/assets/weapons/dev-hammer.png', modelUrl: '/assets/weapons/dev-hammer.glb', cost: 5,
    desc: '又硬又重，專治裂石與硬殼怪。', tag: '武器',
  },
  {
    id: 'sword', name: '暴雨傘劍', kind: '長劍', element: '水', attackStyle: 'slash', attack: 7,
    skillName: '驟雨連斬', imageUrl: '/assets/weapons/dev-sword.png', modelUrl: '/assets/weapons/dev-sword.glb', cost: 5,
    desc: '平衡的斬擊武器，攻速與傷害都不錯。', tag: '武器',
  },
  {
    id: 'whip', name: '閃電充電鞭', kind: '長鞭', element: '雷', attackStyle: 'slash', attack: 6,
    skillName: '快充一鞭', item: '充電線', imageUrl: '/assets/weapons/dev-whip.png', modelUrl: '/assets/weapons/dev-whip.glb', cost: 7,
    desc: '攻擊距離最長，可以隔著一段距離掃怪。', tag: '武器',
  },
  {
    id: 'flail', name: '滑鼠流星錘', kind: '流星錘', element: '雷', attackStyle: 'smash', attack: 8,
    skillName: '右鍵重擊', item: '有線滑鼠', imageUrl: '/assets/weapons/dev-flail.png', modelUrl: '/assets/weapons/dev-flail.glb', cost: 9,
    desc: '祭壇最貴的重武器，一擊就能把怪轟飛。', tag: '武器',
  },
  {
    id: 'bento', name: '元氣雞腿便當', kind: '補血便當', element: '愛', attackStyle: 'magic', attack: 6,
    skillName: '吃飽再打', effect: 'heal', mode: 'palm', item: '便當', cost: 2,
    desc: '按攻擊鍵吃掉，回復 30 點生命（可重複購買）。', tag: '補給', repeatable: true,
  },
  {
    id: 'shield', name: '鍋蓋守護盾', kind: '圓盾', element: '鋼', attackStyle: 'smash', attack: 3,
    skillName: '鏘的一聲', effect: 'guard', mode: 'palm', item: '鍋蓋', cost: 3,
    desc: '舉起來擋住一次攻擊，王戰很好用。', tag: '防具',
  },
];

export const CURRENCY = { name: '魔晶', icon: '◆' };
