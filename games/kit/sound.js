// 游戏音效：全部用 Web Audio 现场合成，不用下载声音文件。
// 小游戏（wx.createWebAudioContext）、网页版象棋五子棋（打包进 dist）、游戏园的网页游戏（/games/kit/sound.js）共用这一份；
// 改了以后运行 node tools/copy-rules.js 复制到网站仓库。
//
// Sound.play(name, { vol, pan, pitch, delay })  放一个音效，名字见下面的 SFX
// Sound.animal(signalKey, { size, vol, pan })   动物世界里的信号声（鸣唱、吼叫、嚎叫……），size 1–6 决定音高
// Sound.ambient(kind)                           背景声：'wind' | 'sea' | 'night' | null 停止
// Sound.on / Sound.setOn(bool)                  开关，记在本地
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sound = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const KEY = 'sound:on';
  const hasWx = typeof wx !== 'undefined' && wx && typeof wx.createWebAudioContext === 'function';

  function load() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage.getItem(KEY) !== '0';
    } catch (e) { /* 隐私模式 */ }
    try {
      if (typeof wx !== 'undefined' && wx.getStorageSync) return wx.getStorageSync(KEY) !== '0';
    } catch (e) { /* 没存过 */ }
    return true;
  }
  function save(on) {
    const v = on ? '1' : '0';
    try {
      if (typeof localStorage !== 'undefined') return localStorage.setItem(KEY, v);
    } catch (e) { /* 存不了就算了 */ }
    try {
      if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(KEY, v);
    } catch (e) { /* 存不了就算了 */ }
  }

  let on = load();
  let ctx = null;
  let master = null;
  let noiseBuf = null;

  function audio() {
    if (!on) return null;
    if (!ctx) {
      try {
        if (hasWx) ctx = wx.createWebAudioContext();
        else {
          const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
          if (!AC) return null;
          ctx = new AC();
        }
      } catch (e) {
        return null;
      }
      master = ctx.createGain();
      master.gain.value = 0.6;
      master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }

  // 浏览器要用户点过一下才让出声：第一次点屏幕时就把声音准备好
  if (typeof document !== 'undefined' && document.addEventListener) {
    const unlock = () => { if (on) audio(); };
    document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    document.addEventListener('keydown', unlock, { capture: true, passive: true });
  }

  // ---------- 积木：一个输出口（带音量、左右声道），音调、噪声 ----------

  function out(vol = 1, pan = 0) {
    const g = ctx.createGain();
    g.gain.value = vol;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      p.connect(master);
    } else g.connect(master);
    return g;
  }

  // 音调：freq 可以是数字，也可以是 [[时间, 频率], ...] 的滑音；env 是 [起音秒, 持续秒, 衰减秒]
  function tone(dest, t, { type = 'sine', freq = 440, vol = 0.5, attack = 0.005, hold = 0, decay = 0.2, vibrato = 0, vibRate = 6 }) {
    const o = ctx.createOscillator();
    o.type = type;
    const g = ctx.createGain();
    if (Array.isArray(freq)) {
      o.frequency.setValueAtTime(freq[0][1], t + freq[0][0]);
      for (const [dt, f] of freq.slice(1)) o.frequency.exponentialRampToValueAtTime(Math.max(20, f), t + dt);
    } else o.frequency.setValueAtTime(freq, t);
    if (vibrato) {
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = vibRate;
      lg.gain.value = vibrato;
      lfo.connect(lg);
      lg.connect(o.frequency);
      lfo.start(t);
      lfo.stop(t + attack + hold + decay + 0.05);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    if (hold) g.gain.setValueAtTime(vol, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + decay);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + attack + hold + decay + 0.05);
  }

  // 噪声：过一个滤波器，filter 'bandpass' | 'lowpass' | 'highpass'，freq 也可以是滑音
  function noise(dest, t, { filter = 'bandpass', freq = 1000, q = 1, vol = 0.5, attack = 0.002, hold = 0, decay = 0.1, am = 0 }) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    if (Array.isArray(freq)) {
      f.frequency.setValueAtTime(freq[0][1], t + freq[0][0]);
      for (const [dt, v] of freq.slice(1)) f.frequency.exponentialRampToValueAtTime(v, t + dt);
    } else f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    if (hold) g.gain.setValueAtTime(vol, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + decay);
    src.connect(f);
    // am：振幅颤动（响尾蛇摇尾、电鱼的嗡嗡声）
    if (am) {
      const trem = ctx.createGain();
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.type = 'square';
      lfo.frequency.value = am;
      depth.gain.value = 0.5;
      trem.gain.value = 0.5;
      lfo.connect(depth);
      depth.connect(trem.gain);
      f.connect(trem);
      trem.connect(g);
      lfo.start(t);
      lfo.stop(t + attack + hold + decay + 0.05);
    } else f.connect(g);
    g.connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + attack + hold + decay + 0.05);
  }

  const notes = (dest, t, list, opts = {}) => list.forEach(([dt, f, len = 0.18]) => tone(dest, t + dt, { type: 'triangle', freq: f, vol: 0.35, decay: len, ...opts }));

  // ---------- 棋类和小游戏的音效 ----------

  const SFX = {
    // 木头棋子落在木棋盘上：一声短促的“嗒”加一点低沉的回响
    place(d, t, p) {
      noise(d, t, { freq: 1900 * p, q: 2.5, vol: 0.9, decay: 0.05 });
      tone(d, t, { freq: 190 * p, vol: 0.5, decay: 0.09 });
      tone(d, t, { type: 'triangle', freq: 720 * p, vol: 0.18, decay: 0.05 });
    },
    // 吃子：更重，两声
    capture(d, t, p) {
      noise(d, t, { freq: 1500 * p, q: 2, vol: 1, decay: 0.07 });
      tone(d, t, { freq: 150 * p, vol: 0.6, decay: 0.14 });
      noise(d, t + 0.07, { freq: 2400 * p, q: 3, vol: 0.5, decay: 0.05 });
      tone(d, t + 0.07, { type: 'triangle', freq: 520 * p, vol: 0.2, decay: 0.07 });
    },
    // 将军：落子后一声清亮的提醒
    check(d, t, p) {
      SFX.place(d, t, p);
      notes(d, t + 0.08, [[0, 880 * p, 0.12], [0.1, 1175 * p, 0.22]], { vol: 0.28 });
    },
    // 石头棋子（五子棋、黑白棋）：脆一点
    stone(d, t, p) {
      noise(d, t, { freq: 3200 * p, q: 3, vol: 0.8, decay: 0.035 });
      tone(d, t, { freq: 620 * p, vol: 0.3, decay: 0.06 });
      tone(d, t, { freq: 240 * p, vol: 0.25, decay: 0.07 });
    },
    flip(d, t, p) {
      noise(d, t, { freq: 2600 * p, q: 4, vol: 0.35, decay: 0.03 });
      tone(d, t, { type: 'triangle', freq: 1300 * p, vol: 0.12, decay: 0.04 });
    },
    // 四子连珠：棋子落下去
    drop(d, t, p) {
      tone(d, t, { freq: [[0, 900 * p], [0.12, 260 * p]], vol: 0.18, decay: 0.12 });
      SFX.place(d, t + 0.12, p * 0.9);
    },
    select(d, t, p) {
      tone(d, t, { type: 'triangle', freq: 1250 * p, vol: 0.14, decay: 0.04 });
    },
    tap(d, t, p) {
      noise(d, t, { freq: 2200 * p, q: 3, vol: 0.4, decay: 0.03 });
    },
    slide(d, t, p) {
      noise(d, t, { freq: [[0, 700 * p], [0.12, 1600 * p]], q: 1.5, vol: 0.35, attack: 0.02, decay: 0.1 });
      tone(d, t + 0.12, { freq: 260 * p, vol: 0.25, decay: 0.06 });
    },
    right(d, t, p) {
      notes(d, t, [[0, 660 * p, 0.12], [0.09, 990 * p, 0.25]]);
    },
    wrong(d, t, p) {
      tone(d, t, { type: 'square', freq: 170 * p, vol: 0.12, hold: 0.08, decay: 0.12 });
      tone(d, t, { type: 'square', freq: 160 * p, vol: 0.1, hold: 0.08, decay: 0.12 });
    },
    win(d, t, p) {
      notes(d, t, [[0, 523 * p], [0.12, 659 * p], [0.24, 784 * p], [0.36, 1047 * p, 0.6]]);
      notes(d, t + 0.36, [[0, 659 * p, 0.6], [0, 784 * p, 0.6]], { vol: 0.18 });
    },
    lose(d, t, p) {
      notes(d, t, [[0, 523 * p, 0.25], [0.2, 466 * p, 0.25], [0.4, 392 * p, 0.7]], { type: 'sine' });
    },
    draw(d, t, p) {
      notes(d, t, [[0, 587 * p, 0.25], [0.22, 587 * p, 0.45]], { type: 'sine' });
    },
    start(d, t, p) {
      notes(d, t, [[0, 392 * p, 0.12], [0.1, 587 * p, 0.3]], { vol: 0.25 });
    },
    // 扫雷：翻开、插旗、爆炸
    reveal(d, t, p) {
      noise(d, t, { freq: 1400 * p, q: 1.5, vol: 0.3, decay: 0.04 });
    },
    flag(d, t, p) {
      noise(d, t, { freq: [[0, 900 * p], [0.08, 2400 * p]], q: 2, vol: 0.4, attack: 0.01, decay: 0.07 });
    },
    boom(d, t, p) {
      noise(d, t, { filter: 'lowpass', freq: [[0, 1800 * p], [0.8, 80]], q: 0.7, vol: 1, decay: 0.9 });
      tone(d, t, { freq: [[0, 120 * p], [0.6, 40]], vol: 0.7, decay: 0.7 });
    },
    // 一触即发：连锁反应里每一下（pitch 一下比一下高）
    pop(d, t, p) {
      tone(d, t, { freq: [[0, 500 * p], [0.06, 900 * p]], vol: 0.25, decay: 0.07 });
      noise(d, t, { freq: 2500 * p, q: 3, vol: 0.2, decay: 0.03 });
    },
    // 动物世界
    bite(d, t, p) {
      noise(d, t, { freq: 900 * p, q: 1.2, vol: 0.9, decay: 0.08 });
      noise(d, t + 0.06, { freq: 600 * p, q: 1, vol: 0.6, decay: 0.12 });
      tone(d, t, { type: 'sawtooth', freq: [[0, 180 * p], [0.15, 90 * p]], vol: 0.15, decay: 0.15 });
    },
    hurt(d, t, p) {
      tone(d, t, { type: 'sawtooth', freq: [[0, 600 * p], [0.25, 300 * p]], vol: 0.18, decay: 0.25 });
      tone(d, t, { freq: 70, vol: 0.5, decay: 0.15 });
    },
    eat(d, t, p) {
      for (let i = 0; i < 3; i++) noise(d, t + i * 0.11, { freq: 1500 * p + Math.random() * 600, q: 1.5, vol: 0.25, decay: 0.05 });
    },
    drink(d, t, p) {
      for (let i = 0; i < 3; i++) tone(d, t + i * 0.13, { freq: [[0, 380 * p], [0.07, 900 * p]], vol: 0.18, decay: 0.07 });
    },
    mate(d, t, p) {
      notes(d, t, [[0, 784 * p, 0.3], [0.15, 988 * p, 0.3], [0.3, 1175 * p, 0.5]], { type: 'sine', vol: 0.22 });
    },
    birth(d, t, p) {
      notes(d, t, [[0, 659 * p], [0.1, 784 * p], [0.2, 988 * p], [0.3, 1319 * p, 0.7]], { type: 'sine', vol: 0.25 });
    },
    death(d, t, p) {
      tone(d, t, { freq: [[0, 330 * p], [1.6, 110 * p]], vol: 0.3, attack: 0.05, decay: 1.6, vibrato: 4 });
      tone(d, t, { freq: [[0, 247 * p], [1.6, 82 * p]], vol: 0.2, attack: 0.05, decay: 1.6 });
    },
    step(d, t, p) {
      noise(d, t, { filter: 'lowpass', freq: 500 * p, q: 0.8, vol: 0.18, decay: 0.05 });
    },
    splash(d, t, p) {
      noise(d, t, { freq: [[0, 900 * p], [0.3, 2600 * p]], q: 0.8, vol: 0.35, attack: 0.01, decay: 0.3 });
    },
  };

  // ---------- 动物的信号声：音高跟着体型走，大动物低沉，小动物尖细 ----------

  const ANIMAL = {
    // 鸣唱：一串颤音（鸟、蛙、蝉）
    song(d, t, p) {
      const n = 5 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) {
        const f = 2200 * p * (1 + Math.sin(i * 1.7) * 0.25);
        tone(d, t + i * 0.09, { freq: [[0, f], [0.06, f * 1.3]], vol: 0.18, decay: 0.07 });
      }
    },
    // 求偶叫声：大动物是吼，小动物是叫
    call(d, t, p) {
      if (p < 0.8) {
        tone(d, t, { type: 'sawtooth', freq: [[0, 140 * p], [0.25, 190 * p], [1.0, 90 * p]], vol: 0.35, attack: 0.08, hold: 0.3, decay: 0.6 });
        noise(d, t, { filter: 'lowpass', freq: 700 * p, q: 1, vol: 0.4, attack: 0.08, hold: 0.3, decay: 0.6 });
      } else {
        tone(d, t, { type: 'triangle', freq: [[0, 900 * p], [0.15, 1400 * p], [0.35, 1000 * p]], vol: 0.22, attack: 0.02, decay: 0.33 });
        tone(d, t + 0.4, { type: 'triangle', freq: [[0, 900 * p], [0.15, 1400 * p], [0.35, 1000 * p]], vol: 0.18, attack: 0.02, decay: 0.33 });
      }
    },
    howl(d, t, p) {
      tone(d, t, { freq: [[0, 380 * p], [0.5, 640 * p], [1.6, 470 * p]], vol: 0.28, attack: 0.25, hold: 0.9, decay: 0.5, vibrato: 6, vibRate: 5 });
    },
    contact(d, t, p) {
      tone(d, t, { type: 'triangle', freq: [[0, 600 * p], [0.12, 720 * p]], vol: 0.18, attack: 0.02, decay: 0.12 });
      tone(d, t + 0.18, { type: 'triangle', freq: [[0, 650 * p], [0.12, 560 * p]], vol: 0.15, attack: 0.02, decay: 0.14 });
    },
    rumble(d, t) {
      tone(d, t, { freq: 42, vol: 0.6, attack: 0.3, hold: 0.8, decay: 0.6 });
      tone(d, t, { freq: 84, vol: 0.2, attack: 0.3, hold: 0.8, decay: 0.6, vibrato: 3, vibRate: 3 });
    },
    alarm(d, t, p) {
      for (let i = 0; i < 3; i++) tone(d, t + i * 0.13, { type: 'square', freq: [[0, 2600 * Math.min(1.3, p)], [0.07, 1900 * Math.min(1.3, p)]], vol: 0.09, decay: 0.08 });
    },
    food(d, t, p) {
      for (let i = 0; i < 4; i++) tone(d, t + i * 0.12, { type: 'triangle', freq: 520 * p, vol: 0.2, decay: 0.06 });
    },
    drum(d, t, p) {
      for (let i = 0; i < 7; i++) {
        const at = t + i * (0.16 - i * 0.015);
        noise(d, at, { filter: 'lowpass', freq: 600 * p, vol: 0.5, decay: 0.07 });
        tone(d, at, { freq: 110 * p, vol: 0.4, decay: 0.08 });
      }
    },
    thump(d, t, p) {
      for (let i = 0; i < 2; i++) {
        tone(d, t + i * 0.22, { freq: [[0, 90], [0.1, 50]], vol: 0.6, decay: 0.12 });
        noise(d, t + i * 0.22, { filter: 'lowpass', freq: 300, vol: 0.4, decay: 0.08 });
      }
    },
    vib(d, t, p) {
      tone(d, t, { type: 'sawtooth', freq: 70 * Math.max(1, p), vol: 0.12, attack: 0.02, hold: 0.25, decay: 0.1, vibrato: 10, vibRate: 25 });
    },
    threat(d, t, p) {
      noise(d, t, { freq: 2500, q: 0.8, vol: 0.35, attack: 0.05, hold: 0.3, decay: 0.2 }); // 嘶
      tone(d, t, { type: 'sawtooth', freq: 95 * p, vol: 0.2, attack: 0.05, hold: 0.3, decay: 0.2, vibrato: 8, vibRate: 30 }); // 低吼
    },
    warn(d, t) {
      noise(d, t, { freq: 4500, q: 1.5, vol: 0.4, attack: 0.02, hold: 0.6, decay: 0.15, am: 45 });
    },
    display(d, t, p) {
      // 抖羽毛、拍翅膀
      for (let i = 0; i < 5; i++) noise(d, t + i * 0.07, { freq: 1800 * p, q: 0.7, vol: 0.2, decay: 0.05 });
    },
    color(d, t) {
      tone(d, t, { freq: [[0, 700], [0.4, 1400]], vol: 0.06, attack: 0.1, decay: 0.3 });
    },
    flag(d, t, p) {
      noise(d, t, { freq: [[0, 600 * p], [0.15, 1800 * p]], q: 1, vol: 0.2, attack: 0.02, decay: 0.12 });
    },
    groom(d, t, p) {
      for (let i = 0; i < 4; i++) noise(d, t + i * 0.15, { freq: 3000, q: 0.6, vol: 0.06, attack: 0.04, decay: 0.08 });
    },
    dance(d, t) {
      tone(d, t, { type: 'sawtooth', freq: 240, vol: 0.06, attack: 0.05, hold: 0.6, decay: 0.2, vibrato: 30, vibRate: 12 }); // 嗡嗡
    },
    light(d, t) {
      notes(d, t, [[0, 1568, 0.4], [0.12, 2093, 0.5]], { type: 'sine', vol: 0.1 });
    },
    elec(d, t) {
      tone(d, t, { type: 'square', freq: 60, vol: 0.08, attack: 0.02, hold: 0.35, decay: 0.1 });
      noise(d, t, { freq: 5000, q: 1, vol: 0.12, attack: 0.01, hold: 0.35, decay: 0.1, am: 60 });
    },
    // 气味类信号：轻轻“噗”一下
    phero(d, t) {
      noise(d, t, { filter: 'highpass', freq: [[0, 2000], [0.4, 6000]], q: 0.5, vol: 0.12, attack: 0.08, decay: 0.35 });
    },
  };
  ANIMAL.scent = ANIMAL.phero;
  ANIMAL.trail = ANIMAL.phero;
  ANIMAL.alarmS = ANIMAL.phero;

  function at(delay) {
    return ctx.currentTime + 0.01 + (delay || 0);
  }

  function play(name, { vol = 1, pan = 0, pitch = 1, delay = 0 } = {}) {
    const fn = SFX[name];
    if (!fn || !audio()) return;
    try {
      fn(out(vol, pan), at(delay), pitch);
    } catch (e) { /* 老浏览器不支持某个节点 */ }
  }

  // 体型 1（小虫）到 6（大象、鲸）：大的低沉
  function animal(key, { size = 3, vol = 1, pan = 0, delay = 0 } = {}) {
    const fn = ANIMAL[key];
    if (!fn || !audio()) return;
    const pitch = Math.pow(2, (3.5 - size) * 0.45) * (0.94 + Math.random() * 0.12);
    try {
      fn(out(vol, pan), at(delay), pitch);
    } catch (e) { /* 老浏览器不支持某个节点 */ }
  }

  // ---------- 背景声：风、海浪、夜里的虫鸣 ----------

  let bed = null;
  function ambient(kind) {
    if (bed) {
      const old = bed;
      bed = null;
      try {
        old.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.4);
        setTimeout(() => old.stop(), 1500);
      } catch (e) { /* 已经停了 */ }
    }
    if (!kind || !audio()) return;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(master);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = kind === 'sea' ? 500 : 350;
    // 风声、浪声起伏：一个很慢的低频振荡器推着音量
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = kind === 'sea' ? 0.12 : 0.07;
    depth.gain.value = kind === 'sea' ? 0.05 : 0.025;
    const level = ctx.createGain();
    level.gain.value = kind === 'sea' ? 0.07 : 0.04;
    lfo.connect(depth);
    depth.connect(level.gain);
    src.connect(f);
    f.connect(level);
    level.connect(gain);
    src.start();
    lfo.start();
    gain.gain.setTargetAtTime(1, ctx.currentTime, 1);
    let cricket = null;
    if (kind === 'night') {
      // 夜里：时不时几声蟋蟀
      cricket = setInterval(() => {
        if (!on || !ctx) return;
        const d = out(0.25, Math.random() * 1.4 - 0.7);
        const t = at(0);
        for (let i = 0; i < 3; i++) tone(d, t + i * 0.06, { freq: 4300, vol: 0.05, decay: 0.035 });
      }, 900);
    }
    bed = {
      gain,
      kind,
      stop() {
        clearInterval(cricket);
        try { src.stop(); lfo.stop(); } catch (e) { /* 已经停了 */ }
        gain.disconnect();
      },
    };
  }

  function setOn(value) {
    on = !!value;
    save(on);
    if (ctx) {
      if (on && ctx.resume) ctx.resume();
      else if (!on && ctx.suspend) ctx.suspend();
    }
  }

  return {
    play, animal, ambient, setOn,
    get on() { return on; },
    get ambientKind() { return bed ? bed.kind : null; },
    names: Object.keys(SFX), animals: Object.keys(ANIMAL),
  };
});
