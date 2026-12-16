// 程序化音频：WebAudio 合成音效 + 三档强度矩阵音乐
// 不依赖任何外部音频文件，点击“发动引擎”后解锁 AudioContext。

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.noiseBuffer = null;
    this.started = false;
    this.volume = 0.7;
    this.muted = false;
    this.intensity = 0;
    this.musicOn = false;
    this._timer = null;
    this._step = 0;
    this._nextStepTime = 0;
    this._bpm = 108;
    this._theme = 'combat';
    this._shootLast = 0;
    this._skidLast = 0;
    this._impactLast = 0;
    this.reverb = null;
    this.sfxSend = null;
    this.musicSend = null;
    this.engine = null;
    this.weather = 'clear';
    this._weather = null;
    this._scopeLast = 0;
    this._heartbeatLast = 0;
  }

  async unlock() {
    if (!this.ctx) this._init();
    if (!this.ctx) return false;
    try { await this.ctx.resume(); } catch (err) { /* ignore */ }
    return true;
  }

  _init() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.22;
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.9;
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.42;
      this.sfxGain.connect(this.master);
      this.musicGain.connect(this.master);
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this._buildNoise();
      try {
        this._ensureWeather();
        this._applyWeatherAudio();
      } catch (err) { this._weather = null; }
      // 空间感：程序生成短混响脉冲 + 发送总线，让枪声/引擎/音乐不再干瘪
      try {
        this.reverb = this.ctx.createConvolver();
        this.reverb.buffer = this._makeImpulse(1.6, 2.8);
        const wet = this.ctx.createGain();
        wet.gain.value = 0.42;
        this.reverb.connect(wet);
        wet.connect(this.master);
        this.sfxSend = this.ctx.createGain();
        this.sfxSend.gain.value = 0.16;
        this.sfxGain.connect(this.sfxSend);
        this.sfxSend.connect(this.reverb);
        this.musicSend = this.ctx.createGain();
        this.musicSend.gain.value = 0.09;
        this.musicGain.connect(this.musicSend);
        this.musicSend.connect(this.reverb);
      } catch (err) { this.reverb = null; }
      this.started = true;
    } catch (err) {
      this.ctx = null;
    }
  }

  _buildNoise() {
    const len = Math.floor(this.ctx.sampleRate * 1.2);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;
  }

  // 生成衰减噪声脉冲响应（立体声两路），模拟街道/建筑间的短混响
  _makeImpulse(seconds = 1.5, decay = 2.6) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let smooth = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        smooth = smooth * 0.72 + (Math.random() * 2 - 1) * 0.28;
        d[i] = smooth * env;
      }
    }
    return buf;
  }

  // 重型摩托引擎：4 档转速 + 低频排量 + 排气/风噪 + 增压啸叫
  startEngine() {
    if (!this.ctx || this.engine) return;
    try {
      const ctx = this.ctx;
      const out = ctx.createGain();
      out.gain.value = 0.0001;
      out.connect(this.sfxGain);
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 240;
      filt.Q.value = 1.6;
      filt.connect(out);

      const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 52;
      const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 26;
      const o3 = ctx.createOscillator(); o3.type = 'sawtooth'; o3.frequency.value = 78.2;
      const o4 = ctx.createOscillator(); o4.type = 'triangle'; o4.frequency.value = 38;
      const g1 = ctx.createGain(); g1.gain.value = 0.42;
      const g2 = ctx.createGain(); g2.gain.value = 0.30;
      const g3 = ctx.createGain(); g3.gain.value = 0.14;
      const g4 = ctx.createGain(); g4.gain.value = 0.36;
      o1.connect(g1); g1.connect(filt);
      o2.connect(g2); g2.connect(filt);
      o3.connect(g3); g3.connect(filt);
      o4.connect(g4); g4.connect(filt);

      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      noise.loop = true;
      const nf = ctx.createBiquadFilter();
      nf.type = 'bandpass'; nf.frequency.value = 520; nf.Q.value = 0.7;
      const ng = ctx.createGain();
      ng.gain.value = 0.0001;
      noise.connect(nf); nf.connect(ng); ng.connect(out);

      const wind = ctx.createBufferSource();
      wind.buffer = this.noiseBuffer;
      wind.loop = true;
      const wf = ctx.createBiquadFilter();
      wf.type = 'highpass'; wf.frequency.value = 1100; wf.Q.value = 0.4;
      const wg = ctx.createGain();
      wg.gain.value = 0.0001;
      wind.connect(wf); wf.connect(wg); wg.connect(out);

      const whine = ctx.createOscillator(); whine.type = 'triangle'; whine.frequency.value = 600;
      const wng = ctx.createGain(); wng.gain.value = 0.0001;
      whine.connect(wng); wng.connect(this.sfxGain);

      o1.start(); o2.start(); o3.start(); o4.start(); noise.start(); wind.start(); whine.start();
      this.engine = { out, filt, o1, o2, o3, o4, nf, ng, wf, wg, whine, wng, last: -1, sources: [o1, o2, o3, o4, noise, wind, whine] };
    } catch (err) {
      this.engine = null;
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }

  setIntensity(level) {
    this.intensity = level;
    if (this.musicGain) {
      const target = level >= 2 ? 0.56 : level >= 1 ? 0.46 : 0.34;
      this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.35);
    }
  }

  // theme: 'combat'（自适应战斗配乐）| 'lobby'（大厅/暂停/结算的暖色氛围配乐）
  startMusic(theme = 'combat') {
    if (!this.ctx) return;
    const next = theme === 'lobby' ? 'lobby' : 'combat';
    const changed = this._theme !== next;
    this._theme = next;
    this._bpm = next === 'lobby' ? 82 : 108;
    if (this.musicGain) {
      const target = next === 'lobby' ? 0.38 : (this.intensity >= 2 ? 0.56 : this.intensity >= 1 ? 0.46 : 0.34);
      this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.3);
    }
    if (this.musicOn) {
      if (changed) {
        this._step = 0;
        this._nextStepTime = this.ctx.currentTime + 0.08;
      }
      return;
    }
    this.musicOn = true;
    this._step = 0;
    this._nextStepTime = this.ctx.currentTime + 0.08;
    this._timer = setInterval(() => this._schedule(), 55);
  }

  stopMusic() {
    this.musicOn = false;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  stopEngine() {
    const e = this.engine;
    if (!e) return;
    this.engine = null;
    try {
      const t = this.ctx.currentTime;
      e.out.gain.cancelScheduledValues(t);
      e.out.gain.setTargetAtTime(0.0001, t, 0.04);
      if (e.wng) e.wng.gain.setTargetAtTime(0.0001, t, 0.04);
      for (const n of e.sources) { try { n.stop(t + 0.25); } catch (err) { /* ignore */ } }
      setTimeout(() => { try { e.out.disconnect(); } catch (err) { /* ignore */ } }, 450);
    } catch (err) { /* ignore */ }
  }

  // speed01: 0..1（相对最高车速）· throttle: -1..1 · boost / overdrive: 布尔
  setEngine(speed01 = 0, throttle = 0, boost = false, overdrive = false) {
    const e = this.engine;
    if (!e) return;
    const t = this.ctx.currentTime;
    if (t - e.last < 0.045) return;
    e.last = t;
    const s = Math.max(0, Math.min(1, speed01));
    const thr = Math.max(0, Math.min(1, throttle));
    const braking = throttle < -0.05;
    // 4 档转速曲线：换挡时转速回落，引擎声随档位起伏而不是一条直线
    const gears = 4;
    const gs = Math.min(0.999, s * gears);
    const gear = Math.floor(gs);
    const frac = gs - gear;
    const lo = gear === 0 ? 0.24 : 0.42;
    const rpm = Math.min(1, lo + frac * (1 - lo) * 0.92 + thr * 0.06);
    const f = 30 + rpm * 96 + thr * 12 + (boost ? 5 : 0);
    e.o1.frequency.setTargetAtTime(f, t, 0.06);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.06);
    e.o3.frequency.setTargetAtTime(f * 1.5 + 1.2, t, 0.06);
    e.o4.frequency.setTargetAtTime(f * 0.75, t, 0.06);
    const cut = 170 + rpm * 780 + thr * 280 + (boost ? 420 : 0) + (overdrive ? 140 : 0);
    e.filt.frequency.setTargetAtTime(braking ? 160 + rpm * 380 : cut, t, 0.07);
    const vol = 0.05 + thr * 0.055 + s * 0.075 + (boost ? 0.055 : 0);
    e.out.gain.setTargetAtTime(Math.min(0.27, vol), t, 0.08);
    e.nf.frequency.setTargetAtTime(320 + rpm * 1250 + thr * 180, t, 0.09);
    e.ng.gain.setTargetAtTime(0.02 + s * s * 0.10 + thr * 0.03 + (boost ? 0.05 : 0), t, 0.1);
    e.wf.frequency.setTargetAtTime(900 + s * 1200, t, 0.12);
    e.wg.gain.setTargetAtTime(s * s * 0.075 + (boost ? 0.03 : 0), t, 0.12);
    e.whine.frequency.setTargetAtTime(520 + rpm * 900 + (boost ? 420 : 0) + (overdrive ? 240 : 0), t, 0.08);
    e.wng.gain.setTargetAtTime((boost ? 0.012 : 0) + (overdrive ? 0.017 : 0) + s * 0.003, t, 0.09);
  }

  _schedule() {
    if (!this.ctx || !this.musicOn) return;
    const stepDur = 60 / this._bpm / 4;
    while (this._nextStepTime < this.ctx.currentTime + 0.22) {
      this._scheduleStep(this._step, this._nextStepTime, stepDur);
      this._step++;
      this._nextStepTime += stepDur;
    }
  }

  _scheduleStep(step, t, stepDur) {
    if (this._theme === 'lobby') {
      this._scheduleLobby(step, t, stepDur);
      return;
    }
    const lvl = this.intensity;
    const s16 = step % 16;
    const bar = Math.floor(step / 16) % 4;
    // 暗色合成贝斯
    const bassPatterns = [
      [38, 0, 0, 38, 0, 0, 36, 0, 38, 0, 0, 38, 0, 0, 41, 0],
      [38, 0, 38, 0, 41, 0, 38, 0, 36, 0, 36, 0, 43, 0, 41, 0],
      [38, 0, 0, 45, 0, 0, 43, 0, 41, 0, 0, 38, 0, 0, 36, 0],
      [38, 38, 0, 38, 0, 41, 0, 38, 36, 0, 36, 0, 43, 0, 41, 0],
    ];
    const note = bassPatterns[bar % bassPatterns.length][s16];
    if (note && (lvl >= 1 || s16 % 4 === 0 || s16 === 6)) {
      this._bass(midi(note), t, stepDur * 1.4, lvl >= 1 ? 0.16 : 0.1);
    }
    // 底鼓
    if (lvl >= 1) {
      if (s16 === 0 || s16 === 4 || s16 === 8 || s16 === 12) this._kick(t, lvl >= 2 ? 0.32 : 0.24);
    } else if (s16 === 0 && bar % 2 === 0) {
      this._kick(t, 0.12);
    }
    // 军鼓 / 镲片
    if (lvl >= 1) {
      if (s16 === 4 || s16 === 12) this._snare(t, 0.09);
      if (s16 % 2 === 1) this._hat(t, 0.032 + (s16 % 4 === 3 ? 0.018 : 0));
    }
    // 高音琶音在撤离阶段进入
    if (lvl >= 2) {
      const arpNotes = [62, 69, 74, 69, 62, 74, 77, 74, 60, 67, 72, 67, 65, 72, 77, 72];
      if (s16 % 2 === 0) this._pluck(midi(arpNotes[(s16 / 2 + bar * 3) % arpNotes.length]), t, 0.09);
    }
    // 长 pad，每 16 步进入一次
    if (s16 === 0) {
      const roots = [50, 48, 46, 41];
      this._pad(midi(roots[bar % roots.length]), t, stepDur * 15, lvl >= 1 ? 0.045 : 0.06);
    }
  }

  // 大厅/暂停/结算：Dm–F–Bb–C 的暖色氛围乐句，慢速、无军鼓，留更多呼吸。
  _scheduleLobby(step, t, stepDur) {
    const s16 = step % 16;
    const bar = Math.floor(step / 16) % 4;
    const roots = [50, 45, 46, 48];
    const root = roots[bar];
    if (s16 === 0) {
      this._pad(midi(root), t, stepDur * 16, 0.095);
      this._bass(midi(root - 12), t, stepDur * 13, 0.13);
    }
    if (s16 === 0 || s16 === 8) this._musicTone('sine', 64, 44, t, 0.24, 0.12);
    if (s16 === 4 || s16 === 12) this._musicNoise(t, 0.05, 0.015, 'highpass', 4200, 6000);
    if (s16 % 2 === 1) this._musicNoise(t, 0.035, 0.009, 'highpass', 5000, 6800);
    const arp = [0, 7, 12, 7, 19, 12, 7, 0];
    if (s16 % 4 === 0) {
      const note = root + 12 + arp[((s16 / 4) + bar * 2) % arp.length];
      this._pluck(midi(note), t, 0.075);
    }
    if (s16 === 8) this._musicNoise(t, 1.1, 0.011, 'bandpass', 900, 320);
  }

  _envGain(t, a, d, vol, pan = 0) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    let out = g;
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      out = p;
    }
    out.connect(this.sfxGain);
    return g;
  }

  _osc(type, f0, f1, t, dur, vol, pan = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this._envGain(t, Math.min(0.012, dur * 0.2), dur, vol, pan);
    o.connect(g);
    o.start(t);
    o.stop(t + dur + 0.06);
  }

  _noise(t, dur, vol, filterType = 'lowpass', f0 = 1200, f1 = 200, pan = 0, q = 0.8) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filt = this.ctx.createBiquadFilter();
    filt.type = filterType;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = this._envGain(t, 0.008, dur, vol, pan);
    src.connect(filt); filt.connect(g);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  // 极短攻击噪声，用于枪口超音速裂声/金属瞬态；旧 _noise 的 8ms 攻击会抹掉爆裂感。
  _burst(t, dur, vol, filterType = 'highpass', f0 = 3000, f1 = 800, pan = 0, q = 0.7, attack = 0.001) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filt = this.ctx.createBiquadFilter();
    filt.type = filterType;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = this._envGain(t, Math.max(0.0004, attack), dur, vol, pan);
    src.connect(filt); filt.connect(g);
    src.start(t);
    src.stop(t + dur + attack + 0.05);
  }

  // 非谐泛音金属敲击：枪机、弹匣扣、枪管环与拉机柄共用。
  _metalClick(t, freq, vol, pan = 0, decay = 0.05, bright = 1) {
    if (!this.ctx) return;
    this._osc('triangle', freq, freq * 0.84, t, decay, vol, pan);
    this._osc('sine', freq * 2.37, freq * 2.1, t + 0.001, decay * 0.6, vol * 0.32 * bright, pan);
    this._osc('square', freq * 0.5, freq * 0.42, t, decay * 0.75, vol * 0.13, pan);
    this._noise(t, Math.max(0.012, decay * 0.55), vol * 0.8, 'bandpass', Math.max(500, freq * 1.6), Math.max(300, freq * 0.8), pan, 3.2);
    this._burst(t, Math.max(0.006, decay * 0.24), vol * 0.55, 'highpass', Math.min(9000, freq * 3.2), Math.min(4000, freq * 2.2), pan, 0.6, 0.0005);
  }

  // 低频冲击：枪口/弹匣/枪机落位胸口感受到的那一下。
  _thud(t, f0 = 130, f1 = 42, dur = 0.16, vol = 0.14, pan = 0) {
    this._osc('sine', f0, f1, t, dur, vol, pan);
    this._osc('triangle', f0 * 1.55, f1 * 1.4, t, dur * 0.55, vol * 0.35, pan);
  }

  // ---------- SFX ----------
  shoot() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this._shootLast < 0.045) return;
    this._shootLast = t;
    const p = 0.93 + Math.random() * 0.14;
    // 新分层在压缩器下比旧版单层更“平”，提高总驱动量以保住近场冲击。
    const v = 1.9 * (0.9 + Math.random() * 0.1);
    const pan = (Math.random() - 0.5) * 0.05;
    // 1) 枪口超音速裂声：极短 attack，近场撕裂不能拖成“噗”
    this._burst(t, 0.026, 0.15 * v, 'highpass', 5200 * p, 2100, pan, 0.6, 0.0006);
    this._burst(t + 0.002, 0.016, 0.085 * v, 'bandpass', 7600 * p, 4300, pan, 0.8, 0.0005);
    // 2) 枪口爆裂主体
    this._burst(t, 0.04, 0.12 * v, 'bandpass', 1900 * p, 720, pan, 0.7, 0.001);
    this._noise(t + 0.003, 0.15, 0.09 * v, 'bandpass', 1120 * p, 300, pan, 0.8);
    this._noise(t + 0.008, 0.3, 0.038 * v, 'lowpass', 500 * p, 95, pan, 0.7);
    // 3) 低频胸腔冲击
    this._thud(t, 168 * p, 43 * p, 0.15, 0.18 * v, pan);
    this._thud(t + 0.01, 98 * p, 33 * p, 0.2, 0.085 * v, pan);
    this._osc('triangle', 390 * p, 92 * p, t, 0.07, 0.07 * v, pan);
    // 4) 中频枪口“砰”
    this._osc('sawtooth', 740 * p, 140 * p, t, 0.04, 0.038 * v, pan);
    this._burst(t + 0.014, 0.1, 0.034 * v, 'bandpass', 620, 180, pan, 1.4, 0.002);
    // 5) 枪机循环：自动机金属件稍后一拍，形成“炸—咔”的时间差
    this._metalClick(t + 0.043, 2500 / p, 0.034 * v, pan * 0.6, 0.038, 1.0);
    this._metalClick(t + 0.074, 3150 / p, 0.02 * v, -pan * 0.4, 0.028, 0.9);
    this._noise(t + 0.05, 0.05, 0.026 * v, 'bandpass', 1800, 900, pan, 2.3);
    // 6) 街道与建筑立面反射：不在最初的 80ms 堆叠，留给爆裂后的空气感
    this._noise(t + 0.075, 0.26, 0.025 * v, 'bandpass', 980 * p, 280, pan - 0.22, 0.8);
    this._noise(t + 0.14, 0.32, 0.019 * v, 'lowpass', 720, 180, pan + 0.28, 0.7);
    this._noise(t + 0.23, 0.42, 0.013 * v, 'lowpass', 480, 110, pan - 0.1, 0.6);
    // 7) 枪管热振铃
    this._osc('sine', 4200 * p, 3800 * p, t + 0.02, 0.1, 0.008 * v, pan);
  }

  // 第一人称抬起 / 放下武器：布料摩擦 + 金属件轻碰
  weaponRaise() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // 布料起皱 → 袖口/背带摩擦 → 枪身金属件落位
    this._noise(t, 0.1, 0.055, 'bandpass', 950, 1450, 0, 1.0);
    this._noise(t + 0.03, 0.09, 0.03, 'highpass', 2350, 1500, 0, 0.8);
    this._noise(t + 0.075, 0.14, 0.022, 'lowpass', 430, 250, 0, 0.7);
    this._metalClick(t + 0.115, 2400, 0.024, 0, 0.03, 0.7);
    this._thud(t + 0.155, 140, 80, 0.09, 0.022, 0);
  }

  weaponLower() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.085, 0.046, 'bandpass', 850, 1200, 0, 1.1);
    this._noise(t + 0.035, 0.1, 0.024, 'lowpass', 520, 260, 0, 0.7);
    this._noise(t + 0.075, 0.07, 0.024, 'highpass', 2200, 1400, 0, 0.9);
    this._metalClick(t + 0.105, 2050, 0.019, 0, 0.028, 0.6);
    this._thud(t + 0.135, 126, 68, 0.1, 0.019, 0);
  }

  reload(total = 1.65) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const dur = Math.max(0.5, Math.min(2.2, total || 1.65));
    const at = (f) => t + f * dur;
    // 贴腮/换手，布料与背带先动
    this._noise(t, 0.08, 0.03, 'bandpass', 1100, 640, 0, 1.1);
    this._burst(at(0.015), 0.05, 0.018, 'highpass', 3400, 2000, 0, 0.8, 0.002);
    // 弹匣释放、弹匣脱出，旧弹匣离开枪身的下坠感
    this._metalClick(at(0.09), 2200, 0.034, 0, 0.03, 0.8);
    this._osc('square', 420, 260, at(0.09), 0.035, 0.016);
    this._noise(at(0.11), 0.12, 0.045, 'bandpass', 880, 1350, 0, 1.3);
    this._noise(at(0.25), 0.12, 0.04, 'bandpass', 600, 950, 0, 1.0);
    this._thud(at(0.27), 118, 65, 0.12, 0.05, 0);
    this._burst(at(0.31), 0.06, 0.02, 'lowpass', 760, 300, 0, 0.7, 0.004);
    // 新弹匣推入、到位与轻拍
    this._noise(at(0.5), 0.15, 0.048, 'bandpass', 720, 1250, 0, 1.3);
    this._metalClick(at(0.61), 1700, 0.042, 0, 0.034, 0.85);
    this._thud(at(0.62), 108, 66, 0.13, 0.05, 0);
    this._burst(at(0.66), 0.035, 0.028, 'bandpass', 1300, 800, 0, 1.3, 0.002);
    // 拉机柄：两段金属刮擦 + 复位
    this._noise(at(0.78), 0.14, 0.052, 'bandpass', 1900, 3200, 0, 1.6);
    this._osc('square', 280, 430, at(0.8), 0.09, 0.018);
    this._metalClick(at(0.89), 2450, 0.032, 0, 0.03, 0.9);
    this._noise(at(0.89), 0.08, 0.024, 'highpass', 3600, 2000, 0, 0.8);
    // 枪机复位、弹匣就位后的金属余音
    this._metalClick(at(0.94), 2700, 0.052, 0, 0.052, 1.0);
    this._thud(at(0.94), 104, 58, 0.16, 0.048, 0);
    this._noise(at(0.93), 0.13, 0.036, 'bandpass', 920, 520, 0, 1.0);
    // 收尾：背带与装备回落
    this._noise(at(0.985), 0.12, 0.018, 'highpass', 1800, 950, 0, 0.7);
  }

  empty() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('square', 520, 360, t, 0.035, 0.045);
    this._burst(t, 0.024, 0.04, 'highpass', 3200, 1700, 0, 0.8, 0.0008);
    this._metalClick(t + 0.012, 2600, 0.026, 0, 0.028, 0.8);
    this._noise(t + 0.02, 0.08, 0.018, 'bandpass', 1200, 700, 0, 1.2);
  }

  // 战术刀：短促破风 + 刃口金属啸音；命中反馈由 impact / enemyDown 补充
  knife(pan = 0, vol = 0.22) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.04, Math.min(0.3, vol));
    this._burst(t, 0.16, 0.075 * v, 'bandpass', 850, 3600, pan, 1.0, 0.012);
    this._noise(t + 0.02, 0.1, 0.032 * v, 'highpass', 2500, 5200, pan, 0.8);
    this._osc('triangle', 1700, 2800, t + 0.02, 0.09, 0.022 * v, pan);
    this._osc('sine', 3200, 2300, t + 0.05, 0.08, 0.012 * v, pan);
  }

  // 徒步脚步：短促鞋底落地与路面摩擦
  footstep(running = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = running ? 0.16 : 0.11;
    this._thud(t, running ? 96 : 76, 42, running ? 0.09 : 0.075, 0.08 * v, (Math.random() - 0.5) * 0.12);
    this._noise(t, 0.055, 0.028 * v, 'lowpass', 560, 190, 0, 0.8);
    this._noise(t + 0.02, 0.035, 0.012 * v, 'bandpass', 1900, 900, 0, 1.1);
  }

  // 弹壳落地：轻微的高频金属碰撞，带随机音高
  shell() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const p = 0.94 + Math.random() * 0.12;
    const pan0 = (Math.random() - 0.5) * 0.3;
    // 抛壳口金属弹壳滑出，随后 3 次弹跳（延迟随每次弹跳衰减）。
    this._burst(t + 0.11, 0.015, 0.018, 'highpass', 5200 * p, 2700, pan0, 0.6, 0.0005);
    for (let i = 0; i < 3; i++) {
      const at = t + 0.33 + i * 0.14 + Math.random() * 0.06;
      const vol = 0.026 * Math.pow(0.6, i);
      const f = (2600 + Math.random() * 1400) / p;
      const pan = pan0 + (i === 0 ? 0.15 : -0.2 * i);
      this._burst(at, 0.018, vol, 'highpass', f, f * 0.45, pan, 0.7, 0.0005);
      this._osc('triangle', f, f * 0.82, at, 0.045, vol * 0.35, pan);
    }
  }

  // 无线电：短促的开路噪声 + 双音提示
  radio() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.055, 0.028, 'bandpass', 1600, 900, 0, 1.4);
    this._osc('square', 780, 640, t + 0.015, 0.045, 0.012);
    this._osc('square', 520, 860, t + 0.085, 0.055, 0.010);
  }

  // 天气环境底噪：雨声/薄雾风声，用循环噪声 + 滤波实现
  _ensureWeather() {
    if (this._weather || !this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 1800;
    filt.Q.value = 0.55;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(filt);
    filt.connect(gain);
    gain.connect(this.sfxGain);
    try { src.start(); } catch (err) { /* ignore */ }
    this._weather = { src, filt, gain };
  }

  _applyWeatherAudio() {
    const w = this._weather;
    if (!w || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (this.weather === 'rain') {
      w.filt.type = 'bandpass';
      w.filt.frequency.setTargetAtTime(2350, t, 0.4);
      w.filt.Q.setTargetAtTime(0.5, t, 0.4);
      w.gain.gain.setTargetAtTime(0.058, t, 0.6);
    } else if (this.weather === 'fog') {
      w.filt.type = 'lowpass';
      w.filt.frequency.setTargetAtTime(330, t, 0.6);
      w.filt.Q.setTargetAtTime(0.35, t, 0.6);
      w.gain.gain.setTargetAtTime(0.05, t, 0.8);
    } else {
      w.gain.gain.setTargetAtTime(0, t, 0.35);
    }
  }

  setWeather(weather) {
    this.weather = weather || 'clear';
    if (!this.ctx) return;
    this._ensureWeather();
    this._applyWeatherAudio();
  }

  // 开镜/收镜：镜筒机械转动 + 轻微气流
  scopeIn() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this._scopeLast < 0.08) return;
    this._scopeLast = t;
    this._noise(t, 0.034, 0.022, 'bandpass', 1900, 1300, 0, 1.6);
    this._osc('triangle', 330, 185, t, 0.055, 0.02);
    this._noise(t + 0.045, 0.085, 0.011, 'highpass', 4300, 2700, 0, 0.8);
  }

  scopeOut() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.04, 0.016, 'bandpass', 1200, 800, 0, 1.4);
    this._osc('triangle', 190, 280, t, 0.06, 0.014);
  }

  // 屏息：吸气/呼气，音量压得很低，作为呼吸提示
  breath(inhale = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (inhale) this._noise(t, 0.5, 0.021, 'bandpass', 620, 1500, 0, 0.75);
    else this._noise(t, 0.55, 0.027, 'bandpass', 1150, 430, 0, 0.75);
  }

  heartbeat(intensity = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this._heartbeatLast < 0.26) return;
    this._heartbeatLast = t;
    const v = Math.max(0.2, Math.min(1, intensity));
    this._osc('sine', 64, 42, t, 0.16, 0.10 * v);
    this._osc('sine', 58, 38, t + 0.19, 0.18, 0.075 * v);
    this._noise(t, 0.11, 0.018 * v, 'lowpass', 170, 70, 0, 0.7);
  }

  thunder() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._noise(t, 1.4, 0.075, 'lowpass', 180, 45, 0, 0.6);
    this._osc('sine', 52, 26, t, 1.1, 0.052);
    this._noise(t + 0.35, 1.0, 0.05, 'lowpass', 120, 50, 0, 0.8);
  }

  hit() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // 轻微随机音高，连续命中不会像机关枪一样单调；加一层低频「噗」更像打中肉体
    const p = 0.94 + Math.random() * 0.12;
    this._osc('triangle', 1450 * p, 900 * p, t, 0.04, 0.05);
    this._noise(t, 0.03, 0.03, 'highpass', 2600, 800, 0, 0.5);
    this._osc('sine', 190, 90, t, 0.055, 0.032);
  }

  // 爆头命中：清脆金属「叮」，叠在普通命中声之上
  headshot() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const p = 0.97 + Math.random() * 0.06;
    this._osc('triangle', 1860 * p, 1720 * p, t, 0.045, 0.055);
    this._osc('sine', 2790 * p, 2600 * p, t + 0.004, 0.15, 0.042);
    this._osc('triangle', 1310 * p, 1290 * p, t, 0.09, 0.03);
    this._noise(t, 0.025, 0.028, 'highpass', 3600, 1800, 0, 0.6);
  }

  // 擦弹：子弹贴着耳边掠过的超音速脆响 + 气流尾音
  crack(pan = 0, vol = 0.2) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.03, Math.min(0.22, vol * 1.7));
    this._noise(t, 0.03, v, 'highpass', 3400 + Math.random() * 900, 1300, pan, 0.7);
    this._osc('sawtooth', 920 + Math.random() * 280, 150, t, 0.05, v * 0.42, pan);
    this._noise(t + 0.012, 0.13, v * 0.32, 'bandpass', 1750, 420, pan, 1.3);
  }

  kill() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('sine', 180, 80, t, 0.1, 0.085);
    this._osc('triangle', 660, 880, t, 0.09, 0.055);
    this._osc('sine', 1320, 1320, t + 0.055, 0.14, 0.045);
    this._osc('sine', 1980, 1980, t + 0.07, 0.16, 0.025);
    this._noise(t, 0.12, 0.035, 'bandpass', 1600, 600, 0, 1.1);
  }

  // 敌方倒地：短促闷响 + 布料/装备落地，不依赖玩家击杀提示音，给战场空间定位
  enemyDown(pan = 0, vol = 0.2) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.03, Math.min(0.28, vol));
    this._thud(t, 124, 46, 0.22, 0.12 * v, pan);
    this._noise(t + 0.02, 0.18, 0.06 * v, 'lowpass', 720, 160, pan, 0.8);
    this._noise(t + 0.08, 0.1, 0.022 * v, 'bandpass', 1900, 700, pan, 1.1);
    this._osc('sawtooth', 104, 54, t, 0.2, 0.05 * v, pan);
  }

  // 装甲指挥车主炮：更低、更厚，和普通敌方枪声拉开辨识度
  commandShot(pan = 0, vol = 0.25) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.05, Math.min(0.4, vol * 1.5));
    this._osc('sine', 130, 42, t, 0.34, v * 0.9, pan);
    this._noise(t, 0.22, v * 0.8, 'lowpass', 900, 140, pan, 0.9);
    this._noise(t, 0.06, v * 0.4, 'highpass', 3000, 1200, pan, 0.7);
  }

  enemyShoot(pan = 0, vol = 0.2) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.01, Math.min(0.18, vol));
    const p = 0.92 + Math.random() * 0.16;
    this._noise(t, 0.09, v * 1.15, 'bandpass', 1350 * p, 420, pan, 0.8);
    this._noise(t, 0.035, v * 0.7, 'highpass', 2300 * p, 900, pan, 0.5);
    this._osc('sine', 140 * p, 48 * p, t, 0.11, v * 0.75, pan);
    this._osc('sawtooth', 300 * p, 95 * p, t, 0.07, v * 0.3, pan);
  }

  playerHit() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('sine', 140, 42, t, 0.22, 0.24);
    this._osc('triangle', 240, 70, t, 0.12, 0.12);
    this._noise(t, 0.16, 0.11, 'lowpass', 900, 160, 0, 0.8);
    this._noise(t + 0.01, 0.08, 0.05, 'bandpass', 2200, 800, 0, 1.2);
  }

  missile() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('sine', 90, 46, t, 0.18, 0.16);
    this._noise(t, 0.16, 0.12, 'lowpass', 700, 180, 0, 0.8);
    this._noise(t + 0.05, 0.42, 0.11, 'bandpass', 500, 2100, 0, 1.6);
    this._osc('sawtooth', 110, 520, t + 0.03, 0.32, 0.035);
  }

  explosion() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('sine', 110, 26, t, 0.75, 0.34);
    this._osc('triangle', 70, 30, t, 0.6, 0.2);
    this._noise(t, 0.95, 0.32, 'lowpass', 1700, 55, 0, 0.7);
    this._noise(t + 0.02, 0.32, 0.16, 'bandpass', 2400, 420, 0, 0.9);
    // 碎片余响
    for (let i = 0; i < 5; i++) {
      this._noise(t + 0.12 + i * 0.055 + Math.random() * 0.03, 0.06, 0.035, 'bandpass', 1800 + Math.random() * 1400, 500, (Math.random() - 0.5) * 1.4, 1.2);
    }
  }

  // 撞墙/碰撞：低频闷响 + 金属塑料碎响
  impact(strength = 0.6) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this._impactLast < 0.08) return;
    this._impactLast = t;
    const v = Math.max(0.12, Math.min(1, strength));
    this._osc('sine', 120 * (0.85 + v * 0.3), 40, t, 0.2, 0.2 * v);
    this._noise(t, 0.11, 0.13 * v, 'lowpass', 1100, 140, 0, 0.8);
    this._noise(t, 0.05, 0.06 * v, 'bandpass', 2400, 900, 0, 1.4);
  }

  // 甩尾/手刹侧滑：轮胎摩擦噪声 + 高频尖啸
  skid(intensity = 0.5) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this._skidLast < 0.1) return;
    this._skidLast = t;
    const v = Math.max(0.08, Math.min(1, intensity));
    this._noise(t, 0.24, 0.07 * v, 'bandpass', 980 + Math.random() * 260, 640, (Math.random() - 0.5) * 0.6, 2.4);
    this._noise(t + 0.03, 0.16, 0.035 * v, 'highpass', 2100, 1300, 0, 0.8);
  }

  // 红方增援/追击骑手登场：低沉号角 + 引擎轰鸣
  reinforce(vol = 0.24) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.08, Math.min(0.32, vol));
    this._osc('sawtooth', 110, 104, t, 0.55, v * 0.32);
    this._osc('sawtooth', 165, 156, t, 0.5, v * 0.2);
    this._osc('square', 55, 52, t, 0.65, v * 0.22);
    this._noise(t, 0.5, v * 0.28, 'lowpass', 520, 160, 0, 0.8);
    this._noise(t + 0.08, 0.3, v * 0.12, 'bandpass', 1500, 500, 0, 1.2);
  }

  growl(pan = 0, vol = 0.2) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.max(0.02, Math.min(0.32, vol));
    const f = 62 + Math.random() * 18;
    this._osc('sawtooth', f, f * 0.68, t, 0.42, v * 0.55, pan);
    this._osc('square', f * 0.5, f * 0.36, t, 0.36, v * 0.28, pan);
    this._noise(t, 0.3, v * 0.25, 'bandpass', 240, 160, pan, 2.5);
  }

  jumpCue(pan = 0, vol = 0.15) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('sine', 220, 640, t, 0.25, Math.max(0.025, vol * 0.6), pan);
    this._noise(t + 0.2, 0.1, 0.045, 'highpass', 1000, 1800, pan, 1.0);
  }

  bite() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.5, 0.32, 'lowpass', 1600, 140, 0, 1.2);
    this._osc('sawtooth', 140, 38, t, 0.55, 0.26);
    this._osc('square', 72, 30, t, 0.7, 0.14);
  }

  nodeActivate() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const notes = [220, 330, 440, 660];
    notes.forEach((f, i) => {
      this._osc('triangle', f, f * 1.5, t + i * 0.075, 0.5, 0.06);
      this._osc('sine', f * 2, f * 2, t + i * 0.075, 0.38, 0.025);
    });
    this._noise(t, 0.55, 0.06, 'highpass', 700, 3600, 0, 0.7);
  }

  upgrade() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [520, 660, 880].forEach((f, i) => this._osc('triangle', f, f, t + i * 0.06, 0.16, 0.045));
  }

  pickup() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('triangle', 740, 740, t, 0.07, 0.045);
    this._osc('triangle', 1110, 1110, t + 0.065, 0.12, 0.045);
    this._noise(t, 0.12, 0.03, 'bandpass', 2600, 1400, 0, 1.2);
  }

  overdrive() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // 低频重击 + 上升气流 + 蓝焰合成
    this._osc('sine', 130, 32, t, 0.55, 0.26);
    this._noise(t, 0.65, 0.14, 'bandpass', 260, 3800, 0, 2.4);
    this._osc('sawtooth', 80, 760, t, 0.62, 0.10);
    this._noise(t + 0.05, 0.35, 0.07, 'highpass', 1800, 4600, 0, 0.9);
    [440, 660, 880, 1320].forEach((f, i) => this._osc('triangle', f, f * 1.02, t + 0.16 + i * 0.045, 0.35, 0.045));
  }

  // 结算 / 失败短乐句：与战斗音乐主题区分，之后由大厅主题接续。
  victory() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const notes = [62, 66, 69, 74, 78];
    notes.forEach((n, i) => {
      const at = t + i * 0.16;
      this._osc('triangle', midi(n), midi(n) * 1.004, at, 0.56, 0.07, 0);
      this._osc('sine', midi(n) * 2, midi(n) * 2, at + 0.015, 0.34, 0.018, 0);
    });
    [50, 57, 62, 66, 69].forEach((n, i) => {
      this._osc(i === 0 ? 'sine' : 'triangle', midi(n), midi(n), t + 0.82 + i * 0.022, 1.25, i === 0 ? 0.11 : 0.042, 0);
    });
    this._noise(t + 0.74, 1.1, 0.026, 'highpass', 1500, 3900, 0, 0.7);
  }

  defeat() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [62, 57, 53, 50].forEach((n, i) => this._osc('sawtooth', midi(n), midi(n) * 0.975, t + i * 0.25, 0.95, 0.048, 0));
    this._thud(t, 72, 28, 0.95, 0.2, 0);
    this._noise(t, 1.5, 0.05, 'lowpass', 440, 80, 0, 0.7);
    this._osc('sine', 58, 30, t + 0.5, 1.0, 0.04, 0);
  }

  pauseCue() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('triangle', 440, 220, t, 0.12, 0.032);
    this._osc('sine', 220, 110, t + 0.045, 0.2, 0.024);
  }

  resumeCue() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('triangle', 330, 660, t, 0.14, 0.032);
    this._osc('sine', 660, 990, t + 0.06, 0.16, 0.018);
  }

  countdownTick(urgent = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = urgent ? 1040 : 740;
    this._osc('sine', f, f, t, 0.085, 0.036);
    this._osc('triangle', f * 0.5, f * 0.5, t, 0.11, 0.016);
  }

  // 敌方狙击/火力锁定提示：低音量双脉冲，不盖过枪声
  lockWarning() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('square', 1040, 1040, t, 0.06, 0.02);
    this._osc('square', 780, 780, t + 0.09, 0.07, 0.015);
    this._noise(t, 0.06, 0.017, 'bandpass', 2100, 1200, 0, 2.2);
  }

  alarm() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      this._osc('square', 780, 780, t + i * 0.28, 0.17, 0.035);
      this._osc('square', 520, 520, t + i * 0.28 + 0.14, 0.17, 0.03);
    }
  }

  deny() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('square', 170, 120, t, 0.14, 0.045);
  }

  ui() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._osc('triangle', 880, 880, t, 0.035, 0.025);
  }

  // ---------- music voices ----------
  _bass(freq, t, dur, vol) {
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(freq, t);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(380, t);
    f.frequency.exponentialRampToValueAtTime(130, t + dur);
    f.Q.value = 3;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.musicGain);
    o.start(t); o.stop(t + dur + 0.05);
  }

  _kick(t, vol) {
    this._musicTone('sine', 130, 44, t, 0.22, vol);
    this._musicNoise(t, 0.05, 0.03, 'highpass', 1200, 800);
  }

  _snare(t, vol) {
    this._musicNoise(t, 0.16, vol, 'bandpass', 1500, 800, 0.9);
    this._musicTone('triangle', 190, 130, t, 0.12, vol * 0.5);
  }

  _hat(t, vol) {
    this._musicNoise(t, 0.04, vol, 'highpass', 3800, 5200);
  }

  _pluck(freq, t, vol) {
    this._musicTone('triangle', freq, freq, t, 0.2, vol);
    this._musicTone('sine', freq * 2, freq * 2, t, 0.14, vol * 0.35);
  }

  _pad(freq, t, dur, vol) {
    for (const mult of [1, 1.5, 2]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(freq * mult, t);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 0.6;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + Math.min(1.4, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(f); f.connect(g); g.connect(this.musicGain);
      o.start(t); o.stop(t + dur + 0.1);
    }
  }

  _musicTone(type, f0, f1, t, dur, vol) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.musicGain);
    o.start(t); o.stop(t + dur + 0.06);
  }

  _musicNoise(t, dur, vol, type, f0, f1, q = 0.8) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filt = this.ctx.createBiquadFilter();
    filt.type = type; filt.Q.value = q;
    filt.frequency.setValueAtTime(f0, t);
    if (f1) filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt); filt.connect(g); g.connect(this.musicGain);
    src.start(t); src.stop(t + dur + 0.04);
  }
}
