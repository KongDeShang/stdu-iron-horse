// 生成 docs/screenshots 下的最终实机截图（铁大铁骑版，需要本地服务器与 Chrome/Edge）
import { launchSession, sleep } from './cdp.mjs';

const BASE = process.env.GAME_URL || 'http://127.0.0.1:8787/';
const OUT = 'D:/铁大枪战/docs/screenshots/';
const ARGS = ['--autoplay-policy=no-user-gesture-required'];

async function run(port, fn) {
  const s = await launchSession({ port, width: 1440, height: 900, extraArgs: ARGS });
  try { await fn(s); }
  finally { await s.closeAll(); }
}

// A. 开始界面 / 设置 / 操作说明
await run(9380, async (s) => {
  await s.send('Page.navigate', { url: BASE });
  await s.waitFor('!!window.__GAME__ && window.__GAME__.state === "menu"', 60000);
  await sleep(2200);
  await s.screenshot(OUT + 'start.png');
  await s.clickSelector('#btn-settings-start');
  await sleep(500);
  await s.screenshot(OUT + 'settings.png');
  await s.clickSelector('#btn-settings-close');
  await sleep(200);
  await s.clickSelector('#btn-howto');
  await sleep(500);
  await s.screenshot(OUT + 'howto.png');
  await s.clickSelector('[data-close="howto-screen"]');
  await sleep(200);
  await s.evaluate(`(() => { const g = window.__GAME__; g.settings.daylight = 0; g._applyDaylight(); return true; })()`);
  await sleep(600);
  await s.screenshot(OUT + 'night.png');
  await s.evaluate(`(() => { const g = window.__GAME__; g.settings.daylight = 0.5; g._applyDaylight(); return true; })()`);
  await sleep(600);
  await s.screenshot(OUT + 'dusk.png');
  await s.evaluate(`(() => { const g = window.__GAME__; g.settings.daylight = 1; g._applyDaylight(); return true; })()`);
  console.log('A done');
});

// B. 骑行开始 / 暂停 / 节点 / 火力锁定 / 失败
await run(9381, async (s) => {
  await s.send('Page.navigate', { url: BASE + '?test=1&autostart=1' });
  await s.waitFor('!!window.__GAME__ && window.__GAME__.state === "playing"', 60000);
  await sleep(1400);
  await s.evaluate(`(() => {
    const g = window.__GAME__;
    g.hostiles.ambientEnabled = false;
    for (const z of g.hostiles.hostiles) { z.state = 'dead'; z.root.visible = false; }
    g.tick(0.016);
    g.player.teleport(-112, 1.15, 108, 0, -0.06);
    const fx = -Math.sin(0), fz = -Math.cos(0);
    for (const d of [22, 26, 30]) {
      const z = g.hostiles.spawn('walker', -112 + fx * d, 108 + fz * d, { ambient: false, aggro: true, cooldown: 1.5 });
      if (z) z.speed = 2.6;
    }
    g.input.keys.add('KeyW');
    g.input.keys.add('ShiftLeft');
    for (let i = 0; i < 85; i++) g.tick(0.016);
    document.getElementById('banner-layer').textContent = '';
    // 命中反馈：近处一名佣兵受击（白字 + 闪红），另一名被击倒（金色得分 + 连杀）
    const hx = g.player.pos.x + fx * 13, hz = g.player.pos.z + fz * 13;
    const hurt = g.hostiles.spawn('walker', hx, hz, { ambient: false, aggro: false, cooldown: 99 });
    if (hurt) { g.hostiles.damage(hurt, 26, { source: 'rifle' }); g.hud.damageNumber(g.camera, { x: hx, y: 1.3, z: hz }, 26); }
    const victim = g.hostiles.spawn('walker', hx + 2.2, hz + 1.5, { ambient: false, aggro: false, cooldown: 99 });
    if (victim) g.hostiles.damage(victim, 999, { source: 'rifle' });
    g.hud.hitmarker(true);
    for (let i = 0; i < 2; i++) g.tick(0.016);
    return { speed: g.player.speed, pos: g.player.pos.toArray() };
  })()`);
  await sleep(160);
  await s.screenshot(OUT + 'gameplay.png');
  await s.evaluate(`window.__GAME__.input.keys.clear(); true`);

  // 点击小地图打开全图：3D 俯视校园 + 节点/玩家/佣兵标记
  await s.clickSelector('#minimap-panel');
  await sleep(600);
  await s.screenshot(OUT + 'map.png');
  await s.clickSelector('#tacmap-close');
  await sleep(300);

  await s.evaluate(`window.__GAME__.pause(''); true`);
  await sleep(400);
  await s.screenshot(OUT + 'pause.png');
  await s.clickSelector('#btn-resume');
  await sleep(300);

  // 西操场节点 + 红方增援
  await s.evaluate(`(() => {
    const g = window.__GAME__;
    g.hostiles.ambientEnabled = false;
    for (const z of g.hostiles.hostiles) { z.state = 'dead'; z.root.visible = false; }
    g.tick(0.016);
    const node = g.nodes[0];
    node.triggered = true;
    g.player.teleport(-415, 10.5, -22, 0.0, -0.12);
    g.input.keys.clear();
    g.player.vel.set(0, 0, 0);
    g.player.style = 0.62;
    g.camInit = false;
    g._updateCamera(0, true);
    g.hostiles.spawnReinforcements(node.def, 0, g.player.pos);
    for (let i = 0; i < 85; i++) g.tick(0.016);
    document.getElementById('banner-layer').textContent = '';
    g.player.style = 0.62;
    return true;
  })()`);
  await sleep(700);
  await s.screenshot(OUT + 'node.png');

  // 火力锁定
  await s.evaluate(`(() => {
    const g = window.__GAME__;
    for (const z of g.hostiles.hostiles) { z.state = 'dead'; z.alive = false; z.root.visible = false; }
    g.tick(0.016);
    for (const n of g.nodes) n.triggered = true;
    g.player.teleport(-112, 1.15, 120, 0, -0.05);
    g.player.vel.set(0, 0, 0);
    g.player.overdrive = 0;
    g.player.health = 100;
    g.player.lastHitAt = g.clock - 10;
    g.camInit = false;
    g._updateCamera(0, true);
    g.hostiles.spawn('walker', -108, 106, { ambient: false, aggro: true, cooldown: 0 });
    g.hostiles.spawn('walker', -116, 108, { ambient: false, aggro: true, cooldown: 0.2 });
    for (let i = 0; i < 180; i++) {
      g.tick(0.016);
      if (g.hostiles.dangerLevel >= 0.7) break;
    }
    document.getElementById('banner-layer').textContent = '';
    return { danger: g.hostiles.dangerLevel, hp: g.player.health };
  })()`);
  await sleep(200);
  await s.screenshot(OUT + 'fire-lock.png');
  await s.evaluate(`(() => { const g = window.__GAME__; g._handlePlayerHit(null, 999); for (let i = 0; i < 90; i++) { if (g.state === 'failed') break; g.tick(0.016); } return g.state; })()`);
  await sleep(450);
  await s.screenshot(OUT + 'fail.png');
  console.log('B done');
});

// C. 三节点撤离 → 结算
await run(9382, async (s) => {
  await s.send('Page.navigate', { url: BASE + '?test=1&autostart=1' });
  await s.waitFor('!!window.__GAME__ && window.__GAME__.state === "playing"', 60000);
  await sleep(500);
  const tick = (seconds) => s.evaluate(`(() => { const g = window.__GAME__; const n = Math.round(${seconds} / 0.016); for (let i = 0; i < n; i++) g.tick(0.016); return true; })()`);
  const nodes = [[-415, -43], [-182, 58], [281, -18]];
  for (const [x, z] of nodes) {
    await s.evaluate(`(() => {
      const g = window.__GAME__;
      g.hostiles.ambientEnabled = false;
      for (const q of g.hostiles.hostiles) { q.state = 'dead'; q.root.visible = false; }
      g.tick(0.016);
      g.player.teleport(${x}, 3.1, ${z}, 0.2, -0.4);
      g.player.vel.set(0, 0, 0);
      g.player.overdrive = 0;
      g.player.style = 0;
      g.input.keys.add(g.settings.keys.interact);
      return true;
    })()`);
    await tick(2.16);
    await s.evaluate(`(() => {
      const g = window.__GAME__;
      g.input.keys.delete(g.settings.keys.interact);
      if (g.state === 'upgrade' && g._upgradeOffer) g._chooseUpgrade(0);
      for (const q of g.hostiles.hostiles) { q.state = 'dead'; q.root.visible = false; }
      g.tick(0.016);
      return true;
    })()`);
  }
  await s.evaluate(`(() => {
    const g = window.__GAME__;
    g.player.teleport(-167.5, 4.0, 217, 0.5, -0.3);
    g.player.vel.set(0, 0, 0);
    g.input.keys.add(g.settings.keys.interact);
    return true;
  })()`);
  await tick(1.72);
  await s.evaluate(`window.__GAME__.input.keys.clear(); true`);
  await sleep(500);
  await s.screenshot(OUT + 'result.png');
  console.log('C done');
});
console.log('capture complete');
