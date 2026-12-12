// 真正音效模組＋fake Web Audio，驗證道具觸發、動態混音與終結聲畫排程。
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeAudioHarness, routedSources } = require('./audio-check.cjs');

async function harness() {
  const h = await makeAudioHarness(new Map(), { random: () => 0.5 });
  await h.window.dispatch('pointerdown', { target: h.canvas, button: 0 });
  await h.assets.flush();
  h.ctx = h.contexts[0];
  h.tick = (dt = 0.05) => { h.ctx.advance(dt); if (!h.game.paused) h.game.time += dt; h.audio.update(dt); };
  h.fx = () => routedSources(h.ctx, h.ctx.gains[1]);
  h.tick(); h.ctx.advance(1.5); h.tick();
  return h;
}

async function checkUtilityMix() {
  const result = [];
  const h = await harness();
  const player = h.game.player;
  const signatures = new Set();
  for (const weapon of [{ use: 'bounce', mode: 'grip' }, { use: 'bounce', mode: 'place' },
    { use: 'glide', mode: 'overhead' }, { use: 'bounce', mode: 'climb' }, { use: 'bounce', mode: 'back' }]) {
    player.currentAction = 'idle'; player.grounded = true; h.tick(); h.ctx.advance(1);
    h.game.inventory.current = weapon; h.game.input.setHeld('Space', weapon.mode === 'back');
    const before = h.fx().length;
    h.game.events.emit('item:used', { weapon });
    const sources = h.fx().slice(before);
    assert.ok(sources.length >= 2, '每種道具真正使用時都有獨立分層回饋，即使BGM開啟');
    signatures.add(JSON.stringify(sources.map((source) => ({ noise: source.noise,
      pitch: source.frequency.values.map((event) => event.value),
      filters: [...source.routeAtStart].filter((node) => node.kind === 'filter').map((node) => node.frequency.values.map((event) => event.value)),
    }))));
    const once = h.fx().length;
    h.game.events.emit('item:used', { weapon });
    assert.equal(h.fx().length, once, '同格使用事件去重');
    if (weapon.use === 'bounce' && ['grip', 'place'].includes(weapon.mode)) {
      const bend = sources.find((source) => !source.noise && source.frequency.values.length > 3);
      assert.ok(bend, '彈簧有衰減反覆彎音，並非一般跳躍聲');
      player.currentAction = 'jump'; player.grounded = false; player.position.y += 0.15; h.tick();
      assert.equal(h.fx().length, once, '彈跳的 item 與 jump 狀態不得雙重發聲');
    }
  }
  assert.equal(signatures.size, 5);
  player.currentAction = 'fly'; player.grounded = false;
  const rocketOnce = h.fx().length;
  for (let i = 0; i < 10; i++) { player.position.y += 0.1; h.tick(); }
  assert.ok(h.fx().length > rocketOnce, '重送點火事件去重不能把先前有效點火的持續推進取消');
  result.push('彈跳／彈跳墊／滑翔／架梯／火箭各有獨立聲音，配樂開啟仍可聽、同格去重與跳躍不雙播');

  player.currentAction = 'fall'; player.grounded = false; h.tick(); h.ctx.advance(1);
  let before = h.fx().length;
  player.currentAction = 'fly'; player.position.y += 0.12; h.tick();
  assert.ok(h.fx().length > before, '空中再次點火無 item 事件，fly 邊緣仍有火箭點火');
  const ignite = h.fx().length;
  for (let i = 0; i < 12; i++) { player.position.y += 0.12; h.tick(); }
  assert.ok(h.fx().length > ignite && h.fx().length - ignite <= 6, '持續推進使用低密度短聲，不每格建立新音');
  const oldThrust = h.fx(); player.currentAction = 'fall'; h.tick(); h.ctx.advance(0.05);
  assert.ok(oldThrust.every((source) => !source.active), '離開飛行停止舊噴氣，另用一次短洩壓收尾');
  before = h.fx().length;
  for (let i = 0; i < 10; i++) h.tick();
  assert.equal(h.fx().length, before, '普通下落不假設為開傘或燃料耗盡');
  player.currentAction = 'climb'; before = h.fx().length;
  for (let i = 0; i < 8; i++) h.tick();
  assert.equal(h.fx().length, before, '梯上靜止不播放踏階');
  for (let i = 0; i < 8; i++) { player.position.y += 0.14; h.tick(); }
  assert.ok(h.fx().length > before, '真正攀爬位移才播放木階觸點');
  result.push('火箭空中再點火與持續推進跟隨真實 fly 狀態，梯子依攀爬位移、普通 fall 不猜開傘');

  for (const mode of ['mute', 'hidden', 'zero', 'paused', 'ended']) {
    const q = await harness(); q.game.inventory.current = { id: 'rocket', use: 'bounce', mode: 'back' };
    q.game.input.setHeld('Space', true);
    q.game.events.emit('item:used', { weapon: q.game.inventory.current });
    q.game.player.currentAction = 'fly'; q.game.player.grounded = false; q.tick();
    const existing = q.fx();
    if (mode === 'mute') await q.mute.dispatch('click');
    if (mode === 'hidden') { q.document.hidden = true; await q.document.dispatch('visibilitychange'); }
    if (mode === 'zero') { q.effects.value = '0'; await q.effects.dispatch('input'); }
    if (mode === 'paused') { q.game.paused = true; q.tick(); }
    if (mode === 'ended') q.game.events.emit('game:lost', {});
    q.ctx.advance(0.06);
    assert.ok(existing.every((source) => !source.active), `${mode}停止道具的舊聲部`);
    const quietAt = q.fx().length;
    q.game.events.emit('item:used', { weapon: { use: 'bounce' } }); q.tick();
    assert.equal(q.fx().length, quietAt, `${mode}不接受新道具音`);
    if (mode === 'mute') await q.mute.dispatch('click');
    if (mode === 'hidden') { q.document.hidden = false; await q.document.dispatch('visibilitychange'); }
    if (mode === 'zero') { q.effects.value = '100'; await q.effects.dispatch('input'); }
    if (mode === 'paused') q.game.paused = false;
    q.tick(); q.tick();
    const resumed = q.fx().slice(quietAt);
    if (mode === 'ended') assert.equal(resumed.length, 0, '結算不能重新啟動推進');
    else {
      assert.ok(resumed.length <= 2, `${mode}恢復只接回當下持續推力`);
      assert.ok(!resumed.some((source) => source.frequency.values.some((event) => event.value === 125)), '不能補播舊點火瞬態');
    }
  }
  result.push('道具靜音／隱藏／音效0%／暫停／結算停止舊聲音；恢復只接當下推力，不補舊點火');

  const mix = await harness();
  const [master, effectsBus, musicBus, duck] = mix.ctx.gains;
  const preference = musicBus.gain.value;
  mix.game.events.emit('monster:hit', { monster: {}, multiplier: 2, weapon: { attackStyle: 'slash' } });
  const weakRamp = duck.gain.values.filter((event) => event.method === 'linear').at(-2);
  assert.ok(Math.abs(weakRamp.value - 10 ** (-4 / 20)) < 1e-8);
  assert.ok(Math.abs(weakRamp.at - mix.ctx.currentTime - 0.015) < 1e-8);
  mix.ctx.advance(0.025); mix.game.events.emit('player:hurt', {});
  const hurtRamp = duck.gain.values.filter((event) => event.method === 'linear').at(-2);
  assert.ok(Math.abs(hurtRamp.value - 10 ** (-6 / 20)) < 1e-8);
  assert.ok(Math.abs(hurtRamp.at - mix.ctx.currentTime - 0.01) < 1e-8);
  mix.ctx.advance(0.06); mix.game.events.emit('monster:hit', { monster: {}, multiplier: 2, weapon: { attackStyle: 'smash' } });
  assert.ok(duck.gain.values.filter((event) => event.method === 'linear').at(-2).value <= hurtRamp.value + 1e-8, '較弱duck不把受傷duck提前抬高');
  assert.equal(musicBus.gain.value, preference, 'duck不可改使用者音量bus');
  assert.equal(duck.gain.values.at(-1).value, 1, '短duck一定安排恢復');
  assert.ok(mix.ctx.sources.filter((source) => source.routeAtStart.has(effectsBus)).every((source) => !source.routeAtStart.has(duck)), '音效不被自己的BGM duck一起壓低');
  mix.document.hidden = true; await mix.document.dispatch('visibilitychange');
  assert.equal(duck.gain.values.at(-1).value, 1);
  assert.ok(master && musicBus);
  result.push('弱點−4dB／受傷−6dB短duck，重疊保留較強壓低，音量偏好不變且隱藏重置');

  const palette = await harness();
  const weakPatterns = new Set();
  for (const weapon of [{ attackStyle: 'slash' }, { attackStyle: 'smash' },
    { attackStyle: 'shoot', hold: 'bow' }, { attackStyle: 'shoot', hold: 'gun' },
    { attackStyle: 'shoot' }, { attackStyle: 'magic' }]) {
    palette.ctx.advance(1);
    const offset = palette.fx().length, at = palette.ctx.currentTime;
    palette.game.events.emit('monster:hit', { monster: { type: 'boss' }, multiplier: 2, weapon });
    const layers = palette.fx().slice(offset), signature = layers.slice(0, 3);
    assert.equal(signature.length, 3, '各武器弱點的三個保留聲部先於本體及怪物反應');
    weakPatterns.add(JSON.stringify(signature.map((source) => ({
      pitch: source.frequency.values.map((event) => event.value),
      delay: Number((source.startAt - at).toFixed(3)),
      filter: [...source.routeAtStart].filter((node) => node.kind === 'filter').map((node) => node.frequency.values.map((event) => event.value)),
    }))));
    assert.ok(signature.some((source) => Math.abs(source.startAt - at - 0.02) < 1e-8), '破裂／刺穿層與第一瞬態錯開20ms');
    const creature = layers.find((source) => palette.assets.monsterBoss.decodedBuffers.includes(source.buffer));
    assert.ok(creature, '怪物本體仍是獨立聲部');
    assert.ok(Math.abs(creature.startAt - at - 0.028) < 1e-8);
    assert.ok([...creature.routeAtStart].some((node) => node.kind === 'filter' && node.type === 'highpass'
      && node.frequency.values.some((event) => event.value === 140)), 'Boss反應低頻讓出重錘與音樂的空間');
  }
  assert.equal(weakPatterns.size, 6, '六種弱點音的材質與時序不同，不能共用一組獎勵雙音');
  palette.ctx.advance(1);
  let swingAt = palette.fx().length, at = palette.ctx.currentTime;
  palette.game.events.emit('player:attack', { weapon: { attackStyle: 'slash' } });
  const slash = palette.fx().slice(swingAt);
  assert.ok(slash.some((source) => [...source.routeAtStart].some((node) => node.kind === 'filter'
    && node.type === 'highpass' && node.frequency.values.some((event) => event.value === 450))));
  assert.ok(slash.some((source) => Math.abs(source.startAt - at - 0.02) < 1e-8), '刀刃輕鳴與切空錄音錯開20ms');
  palette.ctx.advance(1); swingAt = palette.fx().length; at = palette.ctx.currentTime;
  palette.game.events.emit('player:attack', { weapon: { attackStyle: 'shoot' } });
  const spin = palette.fx().slice(swingAt);
  assert.ok(spin.filter((source) => source.noise).length >= 2);
  assert.ok(spin.some((source) => Math.abs(source.startAt - at - 1 / 28) < 1e-8), '投刃破空以短雙段轉動，不新增持續LFO');
  result.push('六種武器弱點各有材質及20ms錯層，刀刃HP450與延後刃鳴、投刃雙段旋風、BossHP140及28ms反應');

  for (const style of ['slash', 'smash', 'shoot', 'magic']) {
    const f = await harness(); f.game.paused = true;
    const at = f.ctx.currentTime, offset = f.fx().length;
    const weapon = { id: `finisher-${style}`, attackStyle: style };
    f.game.events.emit('combat:finisher:start', { weapon, monster: {}, duration: 2.65 });
    const phrase = f.fx().slice(offset);
    assert.ok(phrase.length > 0 && phrase.length <= 6);
    const onsets = phrase.map((source) => source.startAt - at);
    assert.ok(onsets.some((time) => time === 0) && onsets.some((time) => Math.abs(time - 2.65 * 0.389) < 1e-8)
      && onsets.some((time) => time >= 1.8), '起勢／主impact／尾韻要對齊可見普通分鏡');
    const once = f.fx().length;
    f.game.events.emit('combat:finisher:start', { weapon, duration: 2.65 });
    f.game.events.emit('monster:died', { monster: { type: 'skeleton' } });
    assert.equal(f.fx().length, once, '多殺與舊death不疊加另一段終結');
    f.ctx.advance(0.1); f.game.events.emit('combat:finisher:end', {}); f.ctx.advance(0.03);
    assert.ok(phrase.every((source) => !source.active), '取消終結也要停止尚未開始的1.03s聲源');
    f.ctx.advance(2); assert.equal(f.fx().length, once);
  }
  result.push('普通終結依真weapon排0／1.03／1.84秒聲段，單場最多6聲部、多殺不疊、取消停止未來音');
  for (const reason of ['mute', 'hidden', 'zero', 'altar', 'terminal']) {
    const f = await harness(); f.game.paused = true;
    const before = f.fx().length;
    f.game.events.emit('combat:finisher:start', { weapon: { attackStyle: 'slash' }, duration: 2.65 });
    const phrase = f.fx().slice(before);
    f.ctx.advance(0.1);
    if (reason === 'mute') await f.mute.dispatch('click');
    if (reason === 'hidden') { f.document.hidden = true; await f.document.dispatch('visibilitychange'); }
    if (reason === 'zero') { f.effects.value = '0'; await f.effects.dispatch('input'); }
    if (reason === 'altar') f.game.events.emit('altar:open', {});
    if (reason === 'terminal') f.game.events.emit('game:won', {});
    f.ctx.advance(0.03);
    assert.ok(phrase.every((source) => !source.active), `${reason}也要取消尚未開始的終擊和尾韻`);
    const stopped = f.fx().length;
    f.ctx.advance(3); f.audio.update(0.05);
    assert.equal(f.fx().length, stopped, `${reason}之後不能補播舊分鏡聲段`);
  }
  result.push('靜音／隱藏／音效0／鍛造／結算立即取消終結的預排音，不留延後衝擊或尾韻');
  return result;
}

module.exports = { checkUtilityMix };
if (require.main === module) {
  if (!vm.SourceTextModule) {
    const result = require('node:child_process').spawnSync(process.execPath, ['--experimental-vm-modules', __filename], { stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
  } else checkUtilityMix().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => { console.error(error); process.exitCode = 1; });
}
