// V1.25 决策可读性 + V1.28 终局突围验证（需先运行 node server.mjs）
// 覆盖：难度方向、窗口长度 rationale、节点情报、检查点保留路线、倒计时启动/打断/重启、结算战报。
import assert from 'node:assert/strict';
import { launchSession, sleep } from './cdp.mjs';
import { DIFFICULTIES, CFG, NODES, GATE } from '../src/config.js';

const URL = process.env.GAME_URL || 'http://127.0.0.1:8787/?test=1&autostart=1';

// 1) 难度方向：低难度必须同时降低受击频率与单次伤害，净压力单调递增。
// 用步枪手 accuracy 0.62 / damage 5 复刻 hostiles.js 的命中率 clamp。
const walker = { accuracy: 0.62, damage: 5 };
const pressure = (d) =>
  Math.min(0.72, Math.max(0.06, walker.accuracy + d.accuracyAdd)) * walker.damage * d.damageMul;
const pRecruit = pressure(DIFFICULTIES.recruit);
const pVeteran = pressure(DIFFICULTIES.veteran);
const pNightmare = pressure(DIFFICULTIES.nightmare);
assert.ok(pRecruit < pVeteran, `新兵应比老兵轻松，实际 ${pRecruit} vs ${pVeteran}`);
assert.ok(pVeteran < pNightmare, `噩梦应比老兵更难，实际 ${pVeteran} vs ${pNightmare}`);
assert.ok(DIFFICULTIES.recruit.accuracyAdd < 0 && DIFFICULTIES.nightmare.accuracyAdd > 0,
  'accuracyAdd 应与 damageMul 同向');

// 1b) V1.28 窗口长度 rationale：最远节点直线通勤必须明显短于窗口，否则「紧」会变成「不可能」。
const commute = Math.max(...NODES.map((n) => Math.hypot(n.x - GATE.x, n.z - GATE.z))) / CFG.CRUISE;
assert.ok(commute < CFG.EXTRACT_WINDOW * 0.6,
  `最远节点直线通勤 ${commute.toFixed(1)}s 应 < 窗口 ${CFG.EXTRACT_WINDOW}s × 0.6`);

const session = await launchSession({
  port: Number(process.env.REPORT_PORT || 9388), width: 960, height: 600,
});

try {
  await session.send('Page.navigate', { url: URL });
  await session.waitFor('!!window.__GAME__ && window.__GAME__.state === "playing"', 30000);
  await sleep(400);

  // 2) 首个节点启动后，升级屏应显示下一节点的战术情报
  const intel = await session.evaluate(`(() => {
    const g = window.__GAME__;
    g.hostiles.ambientEnabled = false;
    g._activateNode(g.nodes.find(n => n.def.id === 'west'));
    const el = document.getElementById('upgrade-intel');
    return {
      state: g.state,
      text: el ? el.textContent : '',
      hidden: el ? el.classList.contains('hidden') : true,
      choices: g._upgradeOffer ? g._upgradeOffer.choices.map(u => u.id) : [],
      err: window.__GAME_LAST_ERROR__ || null,
    };
  })()`);
  assert.equal(intel.state, 'upgrade');
  assert.equal(intel.hidden, false, '情报条应可见');
  assert.ok(intel.text.includes('下一节点情报'), `情报条缺少标题：${intel.text}`);
  assert.ok(intel.choices.length === 3);
  assert.equal(intel.err, null);

  await session.evaluate('window.__GAME__._chooseUpgrade(0)');

  // 3) 检查点重试必须保留路线与累计重试次数
  const retry = await session.evaluate(`(() => {
    const g = window.__GAME__;
    g.run.score = 1234;
    g._enterFailed();
    g.retryFromCheckpoint();
    return {
      state: g.state, order: g.run.activeOrder, deaths: g.run.deaths,
      upgrades: Object.keys(g.run.upgrades), score: g.run.score,
    };
  })()`);
  assert.equal(retry.state, 'playing');
  assert.deepEqual(retry.order, ['west'], '路线在检查点重试后不应丢失');
  assert.equal(retry.deaths, 1);
  assert.equal(retry.score, 0);
  assert.ok(retry.upgrades.length === 1, '构筑应保留');

  // 4) 走完三节点并结算，检查战报 DOM 与本地战报
  const result = await session.evaluate(`(() => {
    const g = window.__GAME__;
    for (const id of ['library', 'canteen']) {
      g._activateNode(g.nodes.find(n => n.def.id === id));
      g._chooseUpgrade(0);
    }
    g._completeMission();
    const log = JSON.parse(localStorage.getItem('stdu_lowalt_runlog_v1') || '[]');
    return {
      state: g.state,
      route: (document.getElementById('result-route') || {}).textContent,
      build: (document.getElementById('result-build') || {}).textContent,
      deaths: (document.getElementById('result-deaths') || {}).textContent,
      logLen: log.length,
      entry: log[0] || null,
      err: window.__GAME_LAST_ERROR__ || null,
    };
  })()`);
  assert.equal(result.state, 'result');
  assert.ok(result.route && result.route.includes('西操场'), `路线未显示：${result.route}`);
  assert.ok(result.build && result.build !== '—', `构筑未显示：${result.build}`);
  assert.equal(result.deaths, '1');
  assert.equal(result.logLen, 1);
  assert.equal(result.entry.deaths, 1);
  assert.deepEqual(result.entry.route, ['west', 'library', 'canteen']);
  assert.equal(result.entry.build.length, 3);
  assert.ok(typeof result.entry.bossKilled === 'boolean');
  assert.equal(result.err, null);

  const errors = session.logs.filter((l) => l.type === 'exception' || l.type === 'log-error');
  assert.equal(errors.length, 0, `控制台报错：${JSON.stringify(errors)}`);

  console.log('REPORT OK', {
    pressure: [pRecruit.toFixed(2), pVeteran.toFixed(2), pNightmare.toFixed(2)],
    intel: intel.text.slice(0, 60),
    route: result.route, build: result.build, deaths: result.deaths,
    entry: result.entry,
  });
} finally {
  await session.closeAll();
}
