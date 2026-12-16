// 日照滑杆 / 接触阴影 / 伤害飘字 的快速验证脚本（需先运行 node server.mjs）
import { launchSession, sleep } from './cdp.mjs';

const session = await launchSession({ port: 9373, width: 1280, height: 720, extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
try {
  await session.send('Page.navigate', { url: 'http://127.0.0.1:8787/?test=1&autostart=1' });
  await session.waitFor('!!window.__GAME__ && window.__GAME__.state === "playing"', 30000);
  await sleep(500);

  const daylight = await session.evaluate(`(() => {
    const g = window.__GAME__;
    const out = [];
    for (const v of [1, 0.6, 0.5, 0.25, 0, 1]) {
      g.settings.daylight = v; g._applyDaylight();
      const stars = g.scene.getObjectByName('game-stars');
      out.push({
        v,
        bg: !!g.scene.background,
        sun: g.world && g.scene.children.find(o => o.isDirectionalLight) ? g.scene.children.find(o => o.isDirectionalLight).intensity : null,
        stars: stars ? +stars.material.opacity.toFixed(2) : null,
        starsVisible: stars ? stars.visible : null,
        shadowOpacity: +g.player.shadow.material.opacity.toFixed(2),
        hudDay: document.getElementById('hud').classList.contains('daylight'),
        label: document.getElementById('out-daylight') ? (() => { g._syncSettingsUI(); return document.getElementById('out-daylight').textContent; })() : null,
      });
    }
    return out;
  })()`);
  console.log('DAYLIGHT', JSON.stringify(daylight, null, 1));

  const shadows = await session.evaluate(`(() => {
    const g = window.__GAME__;
    const h = g.hostiles.spawn('walker', g.player.pos.x - 6, g.player.pos.z, { ambient: false, aggro: false });
    return { hostiles: g.hostiles.hostiles.length, hasShadow: !!(h && h.gfx.shadow), hShadowY: h ? h.gfx.shadow.position.y : null, playerShadowParent: g.player.shadow.parent === g.player.root };
  })()`);
  console.log('SHADOWS', JSON.stringify(shadows));

  const dmg = await session.evaluate(`(() => {
    const g = window.__GAME__;
    const h = g.hostiles.hostiles[g.hostiles.hostiles.length - 1];
    const before = h.hp;
    g.hostiles.damage(h, 10, { source: 'rifle', point: { x: h.pos.x, y: 1.2, z: h.pos.z } });
    g.hud.damageNumber(g.camera, { x: h.pos.x, y: 1.2, z: h.pos.z }, 10, { kill: false });
    g.tick(0.016);
    const el = document.querySelector('#damage-layer .dmg');
    return { hpBefore: before, hpAfter: h.hp, hitFlash: h.hitFlash, flashOn: h.flashOn, numbers: g.hud.damageNumbers.length, text: el && el.textContent, err: window.__GAME_LAST_ERROR__ || null };
  })()`);
  console.log('DAMAGE', JSON.stringify(dmg));

  await sleep(300);
  const after = await session.evaluate(`(() => { const g = window.__GAME__; g.tick(0.2); const h = g.hostiles.hostiles[g.hostiles.hostiles.length - 1]; return { hitFlash: h.hitFlash, flashOn: h.flashOn, numbers: g.hud.damageNumbers.length, err: window.__GAME_LAST_ERROR__ || null }; })()`);
  console.log('AFTER', JSON.stringify(after));

  const errors = session.logs.filter((l) => l.type === 'error' || l.type === 'exception' || String(l.type).includes('error'));
  console.log('CONSOLE_ERRORS', errors.length, JSON.stringify(errors).slice(0, 600));
} finally {
  await session.closeAll();
}
