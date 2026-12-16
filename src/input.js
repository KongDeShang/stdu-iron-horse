// 键鼠输入与指针锁定
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.justPressed = new Set();
    this.mouse = { left: false, right: false };
    this.rightClicked = false;
    this.lastRightDownAt = 0;
    this.lookDX = 0;
    this.lookDY = 0;
    this.locked = false;
    this.enabled = false;
    this.testMode = false;
    this.onLockLost = null;
    this.onKeyDown = null;

    window.addEventListener('keydown', (e) => {
      if (this.onKeyDown) this.onKeyDown(e);
      if (e.repeat) return;
      this.justPressed.add(e.code);
      if (!this.enabled) return;
      // 文本输入控件聚焦时不抢键
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
      this.keys.add(e.code);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearKeys();
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (this.locked || this.testMode) {
        this.lookDX += e.movementX || 0;
        this.lookDY += e.movementY || 0;
      }
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (!this.locked && !this.testMode) return;
      if (e.button === 0) this.mouse.left = true;
      if (e.button === 2) {
        this.lastRightDownAt = performance.now();
        e.preventDefault();
        this.mouse.right = true;
        this.rightClicked = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });

    // 在整个页面阻止浏览器右键菜单（输入框除外）；开镜已改到 V 键，
    // 这里保留捕获阶段处理，避免右键误触弹出菜单。
    document.addEventListener('contextmenu', (e) => {
      const target = e.target;
      if (target && target.closest && target.closest('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
    }, true);
    document.addEventListener('auxclick', (e) => {
      if (e.button === 2) e.preventDefault();
    }, true);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('contextmenu', (e) => {
      if (this.enabled && (this.locked || this.testMode)) e.preventDefault();
    });

    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (was && !this.locked && this.onLockLost) this.onLockLost();
    });
    document.addEventListener('pointerlockerror', () => {
      if (this.onLockLost) this.onLockLost('error');
    });
  }

  requestLock() {
    try {
      const p = this.canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => {});
    } catch (err) { /* 浏览器可能不支持指针锁定 */ }
  }

  exitLock() {
    try {
      if (document.pointerLockElement) document.exitPointerLock();
    } catch (err) { /* ignore */ }
  }

  recentRightClick(ms = 350) {
    return this.lastRightDownAt > 0 && performance.now() - this.lastRightDownAt < ms;
  }

  clearKeys() {
    this.keys.clear();
    this.mouse.left = false;
    this.mouse.right = false;
    this.rightClicked = false;
    this.lookDX = 0;
    this.lookDY = 0;
  }

  isDown(code) {
    return this.keys.has(code);
  }

  consume(code) {
    if (this.justPressed.has(code)) {
      this.justPressed.delete(code);
      return true;
    }
    return false;
  }

  consumeRightClick() {
    const v = this.rightClicked;
    this.rightClicked = false;
    return v;
  }

  consumeLook() {
    const l = { x: this.lookDX, y: this.lookDY };
    this.lookDX = 0;
    this.lookDY = 0;
    return l;
  }

  endFrame() {
    this.justPressed.clear();
    this.rightClicked = false;
  }
}
