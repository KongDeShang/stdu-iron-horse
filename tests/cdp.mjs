// 无第三方依赖的 Chrome DevTools Protocol 测试驱动。
// 用法见 tests/smoke.mjs。Node 24 自带 WebSocket/fetch。
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Session {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.logs = [];
    this.events = [];
    this.eventWaiters = [];
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message || JSON.stringify(msg.error)}`));
        else resolve(msg.result);
        return;
      }
      this.events.push(msg.method);
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        this.logs.push({ type: msg.params.type, text });
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails || {};
        this.logs.push({ type: 'exception', text: d.exception?.description || d.text || 'exception' });
      } else if (msg.method === 'Log.entryAdded') {
        const e = msg.params.entry || {};
        this.logs.push({ type: `log-${e.level || 'info'}`, text: `${e.text || ''}${e.url ? ` @ ${e.url}` : ''}` });
      }
      for (const w of [...this.eventWaiters]) {
        if (w.method === msg.method) {
          w.resolve(msg.params);
          this.eventWaiters.splice(this.eventWaiters.indexOf(w), 1);
        }
      }
    };
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitEvent(method, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const w = { method, resolve };
      this.eventWaiters.push(w);
      setTimeout(() => {
        const idx = this.eventWaiters.indexOf(w);
        if (idx >= 0) {
          this.eventWaiters.splice(idx, 1);
          reject(new Error(`timeout waiting event ${method}`));
        }
      }, timeout);
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    }
    return result.result.value;
  }

  async waitFor(expression, timeout = 12000, interval = 150) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const value = await this.evaluate(expression);
        if (value) return value;
      } catch (err) { /* page may be navigating */ }
      await sleep(interval);
    }
    throw new Error(`waitFor timeout: ${expression}`);
  }

  async screenshot(file) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(file, Buffer.from(res.data, 'base64'));
    return file;
  }

  async clickSelector(selector) {
    await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('no element ${selector.replace(/'/g, "\\'")}'); el.click(); return true; })()`);
  }

  async clickAt(x, y, button = 'left') {
    const base = { x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 };
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base, buttons: 0 });
  }

  async key(code, type = 'press', key = '') {
    const base = { code, key: key || code, windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0 };
    if (type === 'down' || type === 'press') {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
    }
    if (type === 'up' || type === 'press') {
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    }
  }

  async mouseMove(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  }

  close() {
    try { this.ws.close(); } catch (err) { /* ignore */ }
  }
}

export async function launchSession(options = {}) {
  const {
    chromePath = CHROME_CANDIDATES.find((p) => p && existsSync(p)) || CHROME_CANDIDATES[0],
    port = 9339,
    width = 1440,
    height = 900,
    headless = true,
    extraArgs = [],
  } = options;
  const profile = await mkdtemp(path.join(os.tmpdir(), 'tieda-cdp-'));
  const args = [
    ...(headless ? ['--headless=new'] : []),
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars',
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--mute-audio',
    `--window-size=${width},${height}`,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    ...extraArgs,
    'about:blank',
  ];
  const child = spawn(chromePath, args, { stdio: 'ignore', windowsHide: true });
  let wsUrl = null;
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (err) { /* retry */ }
    await sleep(200);
  }
  if (!wsUrl) {
    child.kill();
    throw new Error('Chrome DevTools 端口未就绪');
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('CDP WebSocket 连接失败'));
  });
  const session = new Session(ws);
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  await session.send('Log.enable');
  await session.send('Network.enable');
  await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  session.child = child;
  session.profile = profile;
  session.port = port;
  session.closeAll = async () => {
    session.close();
    try { child.kill(); } catch (err) { /* ignore */ }
    await sleep(200);
    try { await rm(profile, { recursive: true, force: true }); } catch (err) { /* ignore */ }
  };
  return session;
}

export { sleep };
