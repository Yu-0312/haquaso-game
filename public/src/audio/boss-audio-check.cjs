const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeAudioHarness, routedSources } = require('./audio-check.cjs');

async function checkBossAudio() {
  const kinds = [
    ['slash', {}, 'bladeHit', 4.25], ['smash', {}, 'hammerImpact', 4.3],
    ['shoot', {}, 'throwImpact', 4.4], ['magic', {}, 'magicImpact', 4.45],
    ['shoot', { hold: 'bow' }, 'bowImpact', 4.3], ['shoot', { hold: 'gun' }, 'gunImpact', 4.62],
  ];
  for (const [attackStyle, extra, asset, impact] of kinds) {
    const h = await makeAudioHarness(); await h.window.dispatch('pointerdown', { target: h.canvas }); await h.assets.flush();
    const ctx = h.contexts[0], weapon = { id: asset, attackStyle, ...extra };
    h.game.events.emit('monster:died', { monster: { type: 'boss' } });
    const victory = ctx.sources.find((source) => h.assets.victory.decodedBuffers.includes(source.buffer));
    assert.ok(victory && victory.active);
    ctx.advance(0.7); const at = ctx.currentTime, before = ctx.sources.length;
    h.game.events.emit('combat:finisher:start', { boss: true, weapon, duration: 7.3 });
    const phrase = ctx.sources.slice(before);
    assert.equal(phrase.length, 6, '每種Boss演出固定最多六個材質聲部，不疊小怪通用death');
    const body = phrase.find((source) => h.assets[asset].decodedBuffers.includes(source.buffer));
    assert.ok(body); assert.ok(Math.abs(body.startAt - at - impact) < 1e-8, `${asset}主擊對齊自己武器的分鏡`);
    assert.ok(phrase.some((source) => Math.abs(source.startAt - at - 5.05) < 1e-8));
    assert.ok(phrase.some((source) => Math.abs(source.startAt - at - 6.2) < 1e-8));
    assert.ok(phrase.every((source) => source.routeAtStart.has(ctx.gains[1])));
    const once = ctx.sources.length;
    h.game.events.emit('combat:finisher:start', { boss: true, weapon, duration: 7.3 });
    h.game.events.emit('player:attack', { weapon });
    h.game.events.emit('game:won', {});
    assert.equal(ctx.sources.length, once, 'Boss舞台可跨won但普通攻擊禁止，重送事件不重播');
    assert.equal(victory.active, true, '主擊預排不能中斷使用者勝利素材');
    ctx.advance(7.3); h.game.events.emit('combat:finisher:end', { boss: true }); ctx.advance(0.03);
    assert.ok(ctx.sources.every((source) => !source.active));
    assert.ok(ctx.maxActive <= 24);
  }
  for (const reason of ['hidden', 'altar', 'mute', 'zero']) {
    const h = await makeAudioHarness(); await h.window.dispatch('pointerdown', { target: h.canvas }); await h.assets.flush();
    const ctx = h.contexts[0]; h.game.events.emit('monster:died', { monster: { type: 'boss' } }); ctx.advance(0.7);
    const before = ctx.sources.length;
    h.game.events.emit('combat:finisher:start', { boss: true, weapon: { attackStyle: 'smash' }, duration: 7.3 });
    const phrase = ctx.sources.slice(before);
    if (reason === 'hidden') { h.document.hidden = true; await h.document.dispatch('visibilitychange'); }
    if (reason === 'altar') h.game.events.emit('altar:open', {});
    if (reason === 'mute') await h.mute.dispatch('click');
    if (reason === 'zero') { h.effects.value = '0'; await h.effects.dispatch('input'); }
    ctx.advance(0.03);
    assert.ok(phrase.every((source) => !source.active), `${reason}中斷時連五秒後才開始的音也停止`);
    const end = ctx.sources.length; ctx.advance(9); h.audio.update(0.05);
    assert.equal(ctx.sources.length, end);
  }
  return ['六武器Boss聲段跟真分鏡主擊4.25–4.62秒、岩甲5.05秒、尾6.2秒，最多六聲部並保留一次完整勝利素材',
    'Boss終局白名單只允許舞台聲段，不恢復普通出手；隱藏／祭壇／靜音／音效0取消所有預排聲源'];
}
module.exports = { checkBossAudio };
if (require.main === module) {
  if (!vm.SourceTextModule) {
    const result = require('node:child_process').spawnSync(process.execPath, ['--experimental-vm-modules', __filename], { stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
  } else checkBossAudio().then((checks) => console.log(JSON.stringify(checks, null, 2)))
    .catch((error) => { console.error(error); process.exitCode = 1; });
}
