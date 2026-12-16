// 端到端冒烟测试（需要先运行 node server.mjs，本机安装 Chrome/Edge）
// 覆盖：全图俯视、V 键瞄准镜（右键不再开镜）、骑行、击杀/过载、节点停车交互、被火力击倒、检查点重试、三节点撤离、结算。
import assert from 'node:assert/strict';
import { launchSession, sleep } from './cdp.mjs';

const URL = process.env.GAME_URL || 'http://127.0.0.1:8787/?test=1&autostart=1';
const task = [];

const session = await launchSession({
  port: Number(process.env.SMOKE_PORT || 9371),
  width: 960,
  height: 600,
  extraArgs: ['--autoplay-policy=no-user-gesture-required'],
});

try {
  await session.send('Page.navigate', { url: URL });
  await session.waitFor('!!window.__GAME__ && window.__GAME__.state === "playing"', 30000);
  await sleep(400);

  const tick = (seconds) => session.evaluate(`(() => {
    const g = window.__GAME__;
    const n = Math.round(${seconds} / 0.016);
    for (let i = 0; i < n; i++) g.tick(0.016);
    return true;
  })()`);
  const clearHostiles = () => session.evaluate(`(() => {
    const g = window.__GAME__;
    g.hostiles.ambientEnabled = false;
    for (const z of g.hostiles.hostiles) { z.state = 'dead'; z.root.visible = false; }
    g.tick(0.016);
    return true;
  })()`);
  const activateNode = async (id) => {
    const def = await session.evaluate(`(() => { const n = window.__GAME__.nodes.find(n => n.def.id === ${JSON.stringify(id)}); return n ? { x: n.def.x, z: n.def.z } : null; })()`);
    assert.ok(def, `node ${id} exists`);
    await session.evaluate(`(() => {
      const g = window.__GAME__;
      g.player.teleport(${def.x}, 3.1, ${def.z}, 0.2, -0.4);
      g.player.vel.set(0, 0, 0);
      g.input.keys.add(g.settings.keys.interact);
      return true;
    })()`);
    await tick(2.16);
    const result = await session.evaluate(`(() => {
      const g = window.__GAME__;
      g.input.keys.delete(g.settings.keys.interact);
      // 三选一升级：测试模式按冷却/火箭/氮气的顺序提供模块，依次选择以保持既定回归断言
      if (g.state === 'upgrade' && g._upgradeOffer) {
        const pref = { west: 'cooling', library: 'missile', canteen: 'style' }[${JSON.stringify(id)}];
        let idx = g._upgradeOffer.choices.findIndex((u) => u.id === pref);
        if (idx < 0) idx = 0;
        g._chooseUpgrade(idx);
      }
      const n = g.nodes.find(n => n.def.id === ${JSON.stringify(id)});
      const out = { active: n.active, activeCount: g._activeCount(), upgrades: g.run.upgrades, gate: g.extractionUnlocked, state: g.state, err: window.__GAME_LAST_ERROR__ || null };
      for (const z of g.hostiles.hostiles) { z.state = 'dead'; z.root.visible = false; }
      g.tick(0.016);
      return out;
    })()`);
    assert.equal(result.active, true, `${id} should be active`);
    assert.equal(result.err, null);
    return result;
  };

  // 1. 初始状态
  const start = await session.evaluate(`(() => { const g = window.__GAME__; return { state: g.state, pos: g.player.pos.toArray(), nodes: g._activeCount(), zombies: g.hostiles.hostiles.length }; })()`);
  assert.equal(start.state, 'playing');
  assert.equal(start.nodes, 0);
  assert.ok(start.zombies >= 1);

  // 1b. 点击小地图打开 3D 俯视全图，再点击关闭按钮返回
  await session.evaluate(`document.getElementById('minimap-panel').click(); true`);
  await sleep(350);
  const mapOpen = await session.evaluate(`(() => { const g = window.__GAME__; return { state: g.state, hidden: document.getElementById('tacmap').classList.contains('hidden'), camY: g.camera.position.y, fov: g.camera.fov, markerCanvas: !!g._mapCanvas && g._mapCanvas.width > 0, err: window.__GAME_LAST_ERROR__ || null }; })()`);
  assert.equal(mapOpen.state, 'map', '点击小地图应进入全图状态');
  assert.equal(mapOpen.hidden, false, '全图叠加层应可见');
  assert.ok(mapOpen.camY > 500, '全图应为高空俯视相机');
  assert.ok(mapOpen.markerCanvas, '全图标记画布应初始化');
  assert.equal(mapOpen.err, null);
  await session.evaluate(`document.getElementById('tacmap-close').click(); true`);
  await sleep(250);
  const mapClosed = await session.evaluate(`(() => { const g = window.__GAME__; return { state: g.state, hidden: document.getElementById('tacmap').classList.contains('hidden'), camY: g.camera.position.y, fov: g.camera.fov, err: window.__GAME_LAST_ERROR__ || null }; })()`);
  assert.equal(mapClosed.state, 'playing', '关闭全图应回到骑行状态');
  assert.equal(mapClosed.hidden, true);
  assert.ok(mapClosed.camY < 10, '关闭全图应恢复骑行相机');
  assert.equal(mapClosed.err, null);

// 1c. V 键瞄准镜：第一人称镜内视野、FOV 收窄、模型隐藏；松开恢复
const scopeOn = await session.evaluate(`(() => {
  const g = window.__GAME__;
  const aimKey = g.settings.keys.aim || 'KeyV';
  g.input.mouse.right = true;
  for (let i = 0; i < 36; i++) g.tick(0.016);
  const rightOnly = g.aiming;
  g.input.keys.add(aimKey);
  for (let i = 0; i < 36; i++) g.tick(0.016);
  return {
    rightOnly, aiming: g.aiming, hidden: document.getElementById('scope-overlay').classList.contains('hidden'),
    hudScoped: document.getElementById('hud').classList.contains('scoped'),
    rootVisible: g.player.root.visible, fov: g.camera.fov, camY: g.camera.position.y,
    err: window.__GAME_LAST_ERROR__ || null,
  };
})()`);
assert.equal(scopeOn.rightOnly, false, '鼠标右键不再进入瞄准镜，避免被浏览器右键手势关闭页面');
assert.equal(scopeOn.aiming, true, '按住 V 应进入瞄准镜');
  assert.equal(scopeOn.hidden, false, '镜内叠加层应可见');
  assert.equal(scopeOn.hudScoped, true);
  assert.equal(scopeOn.rootVisible, false, '开镜时骑手模型应隐藏');
  assert.ok(scopeOn.fov < 35, '开镜 FOV 应收窄');
  assert.ok(scopeOn.camY < 1.9, '镜内相机应在骑手视线高度');
  assert.equal(scopeOn.err, null);
const scopeOff = await session.evaluate(`(() => {
  const g = window.__GAME__;
  g.input.mouse.right = false;
  g.input.keys.delete(g.settings.keys.aim || 'KeyV');
  for (let i = 0; i < 40; i++) g.tick(0.016);
    return {
      aiming: g.aiming, hidden: document.getElementById('scope-overlay').classList.contains('hidden'),
      rootVisible: g.player.root.visible, fov: g.camera.fov, err: window.__GAME_LAST_ERROR__ || null,
    };
  })()`);
assert.equal(scopeOff.aiming, false, '松开 V 应退出瞄准镜');
  assert.equal(scopeOff.hidden, true);
  assert.equal(scopeOff.rootVisible, true, '退出开镜后骑手模型应恢复');
  assert.ok(scopeOff.fov > 60, '退出开镜后 FOV 应恢复');
  assert.equal(scopeOff.err, null);

  // 2. 骑行 + 氮气消耗
  await clearHostiles();
  const before = await session.evaluate(`(() => { const g = window.__GAME__; g.player.teleport(-168, 1.15, 196, 1.45, -0.1); g.player.vel.set(0,0,0); g.input.keys.add('KeyW'); g.input.keys.add('ShiftLeft'); return g.player.pos.toArray(); })()`);
  await tick(1.0);
  const after = await session.evaluate(`(() => { const g = window.__GAME__; g.input.keys.clear(); return { pos: g.player.pos.toArray(), speed: g.player.speed, energy: g.player.boostEnergy }; })()`);
  assert.ok(Math.hypot(after.pos[0] - before[0], after.pos[2] - before[2]) > 2.5, 'W + Shift 应让铁骑位移');
  assert.ok(after.speed > 5, '铁骑应达到骑行速度');
  assert.ok(after.energy < 1, '冲刺应消耗氮气');

  // 3. 车载机枪击杀 + 氮气充能
  await session.evaluate(`(() => {
    const g = window.__GAME__;
    for (const n of g.nodes) n.triggered = true;
    // 无自瞄后需让准星真正对准目标：肩后镜头右偏 0.7m，yaw 0.05 抵消横向偏移
    // 西操场开阔地：避免 V3 场景树干/碰撞变化挡住测试枪线
    g.player.teleport(-415, 1.15, -43, 0.05, -0.06);
    g.player.vel.set(0, 0, 0);
    g.camInit = false; g._updateCamera(0, true);
    window.__SMOKE_Z = g.hostiles.spawn('walker', -415, -53, { ambient: false, aggro: true, cooldown: 99 });
    window.__SMOKE_Z.speed = 0;
    // 测试稳定性：无自瞄 + 随机散布下 10 发需 3 次命中才能击杀 68HP 步枪手，
    // 偶发 2 命中会让冒烟随机失败；此处把目标压到 1 发步枪伤害可击杀，仍验证命中/击杀/计分链路。
    window.__SMOKE_Z.hp = 26;
    window.__SMOKE_Z.state = 'stagger';
    window.__SMOKE_Z.timer = 99;
    g.input.mouse.left = true;
    return true;
  })()`);
  await tick(1.4);
  const combat = await session.evaluate(`(() => { const g = window.__GAME__; g.input.mouse.left = false; return { kills: g.run.kills, shots: g.run.shots, hits: g.run.hits, score: g.run.score, style: g.player.style, hp: window.__SMOKE_Z.hp, state: g.state, err: window.__GAME_LAST_ERROR__ || null }; })()`);
  assert.ok(combat.kills >= 1, '应能击杀一名红方步枪手');
  assert.ok(combat.shots >= 1 && combat.hits >= 1);
  assert.equal(combat.err, null);

  // 3b. 贴身命中：第三人称右肩视差 / 开镜相机落入命中体时也必须能打中
  const pointBlank = await session.evaluate(`(() => {
    const g = window.__GAME__;
    for (const q of g.hostiles.hostiles) { q.state = 'dead'; q.root.visible = false; }
    g.player.teleport(-415, 1.15, -43, 0, 0);
    g.player.vel.set(0, 0, 0);
    g.recoilPitch = 0; g.recoilYaw = 0; g.shake = 0; g.bloom = 0;
    const h = g.hostiles.spawn('walker', -415, -43.6, { ambient: false, aggro: false, cooldown: 99 });
    h.speed = 0; h.state = 'stagger'; h.timer = 99;
    // 加高血量只验证命中掉血，避免两发击杀触发 hitstop 影响后续过载用例
    h.maxHp = 500; h.hp = 500;
    // 第三人称：敌人贴在车头正前，准星只向下压到躯干高度（不修正 0.7m 右肩横偏）
    g._setAiming(false);
    g.player.pitch = -0.2;
    g.camInit = false; g._updateCamera(0, true);
    g.mag = 30; g.reloadTimer = 0; g.heat = 0; g.overheat = false;
    const hp0 = h.hp;
    g._fireRifle();
    const tps = hp0 - h.hp;
    // 开镜：相机前移到骑手处，离敌人 0.5m，射线起点已贴近/落入命中圆柱
    g._setAiming(true);
    g.player.teleport(-415, 1.15, -43, 0, 0);
    g.player.pitch = -0.92;
    g.camInit = false; g._updateCamera(0, true);
    g.mag = 30; g.reloadTimer = 0; g.heat = 0; g.overheat = false;
    const hp1 = h.hp;
    g._fireRifle();
    const ads = hp1 - h.hp;
    g._setAiming(false);
    g.input.keys.clear();
    for (const q of g.hostiles.hostiles) { q.state = 'dead'; q.root.visible = false; }
    return { tps, ads, err: window.__GAME_LAST_ERROR__ || null };
  })()`);
  assert.ok(pointBlank.tps > 0, '贴身第三人称射击应命中');
  assert.ok(pointBlank.ads > 0, '开镜贴身射击应命中');
  assert.equal(pointBlank.err, null);

  // 4. 过载
  const od = await session.evaluate(`(() => { const g = window.__GAME__; g.player.style = 1; g.input.justPressed.add(g.settings.keys.overdrive); g.tick(0.016); return { overdrive: g.player.overdrive, style: g.player.style, tagHidden: document.getElementById('overdrive-tag').classList.contains('hidden') }; })()`);
  assert.ok(od.overdrive > 0, 'Q 应触发过载');
  assert.equal(od.style, 0);
  assert.equal(od.tagHidden, false);
  await clearHostiles();

  // 5. 节点1 → 被火力击倒 → 检查点重试
  const n1 = await activateNode('west');
  assert.equal(n1.activeCount, 1);
  assert.equal(n1.upgrades.cooling, 0.2);
  assert.equal(n1.gate, false);
  await session.evaluate(`(() => { window.__GAME__._handlePlayerHit(null, 999); window.__GAME__.tick(0.016); return true; })()`);
  await tick(1.0);
  const failed = await session.evaluate(`(() => ({ state: window.__GAME__.state, visible: !document.getElementById('fail-screen').classList.contains('hidden'), label: document.getElementById('btn-retry-checkpoint').textContent }))()`);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.visible, true);
  assert.equal(failed.label, '从最近节点重试');
  await session.clickSelector('#btn-retry-checkpoint');
  await sleep(300);
  const retry = await session.evaluate(`(() => { const g = window.__GAME__; const west = g.nodes.find(n => n.def.id === 'west').def; return { state: g.state, active: g._activeCount(), pos: g.player.pos.toArray(), checkpoint: g.lastCheckpointNodeId, upgrades: g.run.upgrades, score: g.run.score, west: [west.x, west.z] }; })()`);
  assert.equal(retry.state, 'playing');
  assert.equal(retry.active, 1);
  assert.equal(retry.checkpoint, 'west');
  assert.ok(Math.abs(retry.pos[0] - retry.west[0]) < 0.5 && Math.abs(retry.pos[2] - retry.west[1]) < 0.5, `检查点重试应回到西操场，实际 ${JSON.stringify(retry)}`);
  assert.equal(retry.upgrades.cooling, 0.2);
  assert.equal(retry.score, 0);

  // 6. 其余节点 → 开启撤离
  await clearHostiles();
  const n2 = await activateNode('library');
  assert.equal(n2.activeCount, 2);
  assert.equal(n2.upgrades.missile, 2);
  await clearHostiles();
  const n3 = await activateNode('canteen');
  assert.equal(n3.activeCount, 3);
  assert.equal(n3.gate, true);
  assert.equal(n3.upgrades.style, 0.25);
  await clearHostiles();

  // 7. 校门撤离 → 结算
  await session.evaluate(`(() => {
    const g = window.__GAME__;
    g.player.teleport(g.gateVisual.group.position.x, 4.0, g.gateVisual.group.position.z, 0.5, -0.3);
    g.player.vel.set(0, 0, 0);
    g.input.keys.add(g.settings.keys.interact);
    return true;
  })()`);
  await tick(1.7);
  const result = await session.evaluate(`(() => { const g = window.__GAME__; g.input.keys.clear(); return { state: g.state, visible: !document.getElementById('result-screen').classList.contains('hidden'), rank: document.getElementById('result-rank').textContent, score: document.getElementById('result-score').textContent, err: window.__GAME_LAST_ERROR__ || null }; })()`);
  assert.equal(result.state, 'result');
  assert.equal(result.visible, true);
  assert.match(result.rank, /^[SABC]$/);
  assert.equal(result.err, null);

  const errors = session.logs.filter((l) => l.type === 'error' || l.type === 'exception' || String(l.type).includes('error'));
  assert.equal(errors.length, 0, `浏览器控制台不应有错误：${JSON.stringify(errors)}`);

  console.log('SMOKE OK', { combat, n1, n2, n3, result, nodes: start.nodes });
} catch (err) {
  console.error('SMOKE FAILED:', err);
  console.error('LOGS:', session.logs.filter((l) => !String(l.text).includes('GL Driver')).slice(0, 20));
  process.exitCode = 1;
} finally {
  await session.closeAll();
}
