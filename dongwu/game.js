// 动物世界的网页：选地方 → 连服务器（连不上就单机）→ three.js 画 3D 场景、操作、信号。
// 模拟规则在 /games/rules/animals.js（和服务器共用），这里只管画和操作。
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js';

const A = window.Animals;
const { SPECIES, SIGNALS, MODS, BIOMES, FOOD, DIETS, SIZE, TICK, DAY } = A;
const { CLASSES, SOCIAL, MOVES } = A.data;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const WS_URL = LOCAL ? 'ws://127.0.0.1:8787' : 'wss://api.yuanens.com';
const SAVE = 'dongwu:life';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(node.dataset, dataset);
  for (const kid of kids) if (kid !== null && kid !== undefined) node.append(kid);
  return node;
};
const SEX = ['雄', '雌'];
// 触屏：手机、平板（没有鼠标悬停）。?touch=1 在电脑上也按触屏的样子摆
const TOUCH = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(hover: hover)').matches)
  || new URLSearchParams(location.search).has('touch');
document.documentElement.classList.toggle('touch', TOUCH);

// ======================= 选地方 =======================

const PRESETS = [
  ['东非稀树草原', -2.5, 35, 'here'], ['亚马孙雨林', -4, -62, 'here'], ['撒哈拉沙漠', 24, 12, 'here'],
  ['青藏高原', 32, 88, 'here'], ['西伯利亚针叶林', 62, 100, 'here'], ['北极苔原', 70, -100, 'here'],
  ['欧洲森林', 49, 10, 'here'], ['北美大草原', 42, -100, 'here'], ['澳洲内陆', -25, 133, 'here'],
  ['长江中下游湿地', 30, 115, 'wet'], ['太平洋', 5, -150, 'sea'], ['南极海边', -66, 40, 'sea'],
];

const mapBox = $('map');
let mark = null;
function drawMap() {
  const canvas = mapBox.querySelector('canvas');
  const { ctx, width, height } = Geo.canvasFor(mapBox, canvas);
  ctx.fillStyle = '#A9CDE0';
  ctx.fillRect(0, 0, width, height);
  Geo.paint(ctx, width, height, { land: '#D9CFA8', line: 'rgba(90,70,40,.35)' });
}
drawMap();
new ResizeObserver(drawMap).observe(mapBox);

function choose(lat, lon, prefer) {
  const spot = Geo.locate(lat, lon);
  const land = !!spot.country && lat > -60;
  if (!mark) mark = mapBox.appendChild(el('div', { className: 'mark' }));
  mark.style.left = `${Geo.toX(lon) * 100}%`;
  mark.style.top = `${Math.min(99, Math.max(1, Geo.toY(lat) * 100))}%`;
  const place = land ? (Geo.countryName(Geo.regionOf(spot)) + (spot.province ? ` ${Geo.provinceName(spot.province)}` : '')) : '海上';
  const options = land ? [['here', '就在这里'], ['wet', '附近的河湖'], ['sea', '附近的海']] : [['sea', '海里']];
  if (lat < -58) options.splice(0, options.length, ['sea', '南极海边']);
  const row = $('choice-row');
  row.textContent = '';
  const show = want => {
    const region = A.regionAt(lat, lon, land, want);
    const pool = A.poolFor(region);
    $('choice-name').textContent = A.regionName(region);
    const sample = pool.slice().sort(() => Math.random() - 0.5).slice(0, 8).map(s => s.name).join('、');
    $('choice-who').textContent = `${place} · ${pool.length} 种动物，比如${sample}……`;
    row.textContent = '';
    for (const [key, label] of options) {
      const b = el('button', { type: 'button', className: `btn small${key === want ? ' primary' : ''}`, textContent: label });
      b.onclick = () => show(key);
      if (key !== want) row.append(b);
    }
    const go = el('button', { type: 'button', className: 'btn primary', textContent: '投胎到这里' });
    go.onclick = () => start(region);
    row.prepend(go);
  };
  show(options.some(o => o[0] === prefer) ? prefer : options[0][0]);
  $('choice').hidden = false;
}

mapBox.addEventListener('click', e => {
  const box = mapBox.getBoundingClientRect();
  const lon = Geo.toLon((e.clientX - box.left) / box.width);
  const lat = Geo.toLat((e.clientY - box.top) / box.height);
  choose(lat, lon, 'here');
});
for (const [name, lat, lon, want] of PRESETS) {
  const b = el('button', { type: 'button', textContent: name });
  b.onclick = () => choose(lat, lon, want);
  $('presets').append(b);
}
// 上次活着的那一世：直接接着玩
try {
  const saved = JSON.parse(localStorage.getItem(SAVE) || 'null');
  if (saved && saved.region && A.parseRegion(saved.region)) {
    const b = el('button', { type: 'button', textContent: `接着上一世（${A.regionName(saved.region)}）` });
    b.style.borderColor = '#C62828';
    b.onclick = () => start(saved.region, saved.lifeKey);
    $('presets').prepend(b);
  }
} catch (e) { /* 存的东西坏了 */ }

// ======================= 连接：服务器或单机 =======================

let net = null;
function connect(region, onMessage, onState) {
  let ws = null, local = null, timer = null, closed = false, gotYou = false;
  const goLocal = why => {
    if (local || closed) return;
    try { ws && ws.close(); } catch (e) {}
    ws = null;
    onState('local', why);
    const world = new A.World(region);
    local = world;
    world.addPlayer('me');
    onMessage(world.welcome('me'));
    timer = setInterval(() => {
      if (document.hidden) return;
      world.step(TICK);
      const snap = world.snapshot('me');
      if (snap) onMessage(snap);
    }, TICK * 1000);
  };
  const api = {
    send(msg) {
      if (local) {
        if (msg.t === 'join') { local.removePlayer('me'); local.addPlayer('me'); onMessage(local.welcome('me')); }
        else local.input('me', msg);
      } else if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
    },
    close() {
      closed = true;
      clearInterval(timer);
      try { ws && ws.close(); } catch (e) {}
    },
    get local() { return !!local; },
  };
  try {
    ws = new WebSocket(`${WS_URL}/animals?region=${encodeURIComponent(region)}`);
  } catch (e) {
    goLocal('连不上服务器');
    return api;
  }
  const giveUp = setTimeout(() => { if (!gotYou) goLocal('服务器没有回应'); }, 5000);
  ws.onopen = () => {
    onState('online');
    ws.send(JSON.stringify({ t: 'join', lifeKey: api.lifeKey || null }));
  };
  ws.onmessage = e => {
    let msg;
    try { msg = JSON.parse(e.data); } catch (err) { return; }
    if (msg.t === 'you') { gotYou = true; clearTimeout(giveUp); }
    onMessage(msg);
  };
  ws.onclose = () => {
    if (closed || local) return;
    if (!gotYou) return goLocal('连不上服务器');
    onState('lost');
    // 断线了：过几秒重连，凭 lifeKey 接着当这只
    setTimeout(() => {
      if (closed) return;
      const again = connect(region, onMessage, onState);
      again.lifeKey = api.lifeKey;
      net = again;
    }, 3000);
  };
  return api;
}

// ======================= 3D 场景 =======================

const stage = $('stage');
let renderer, scene, camera, sun, hemi, groundMesh, waterTop;
let game = null; // 当前这一局
// 本地调试：在控制台看当前这一局
if (LOCAL) window.dongwu = () => ({ game, camera, renderer });

function setup3D() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  stage.prepend(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(55, 1, 0.3, 600);
  hemi = new THREE.HemisphereLight(0xffffff, 0x556644, 1.1);
  scene.add(hemi);
  sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(60, 120, 40);
  scene.add(sun);
  const resize = () => {
    const w = stage.clientWidth || innerWidth, h = stage.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  setupInput();
  setupJoystick();
  requestAnimationFrame(frame);
}

const mats = new Map();
function mat(color, opts = {}) {
  const key = `${color}|${JSON.stringify(opts)}`;
  if (!mats.has(key)) mats.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, ...opts }));
  return mats.get(key);
}
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  ball: new THREE.IcosahedronGeometry(0.5, 1),
  ball0: new THREE.IcosahedronGeometry(0.5, 0),
  cone: new THREE.ConeGeometry(0.5, 1, 6),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  disc: new THREE.CircleGeometry(1, 28),
  ring: new THREE.RingGeometry(0.975, 1, 64),
};
function mesh(geo, color, opts) {
  return new THREE.Mesh(GEO[geo], mat(color, opts));
}
function shade(hex, k) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return `#${c.getHexString()}`;
}

// 世界：地面、水、食物、装饰
function buildWorld(region) {
  for (const obj of [...scene.children]) if (obj !== hemi && obj !== sun) scene.remove(obj);
  const { biome } = A.parseRegion(region);
  const info = BIOMES[biome];
  const t = A.terrain(region);
  scene.background = new THREE.Color(info.sky);
  scene.fog = new THREE.Fog(info.sky, 50, info.water ? 110 : 170);
  groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(SIZE + 400, SIZE + 400, 1, 1), mat(info.ground));
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(SIZE / 2, 0, SIZE / 2);
  scene.add(groundMesh);
  // 地图边界：一圈矮矮的灌木
  const edge = new THREE.Mesh(new THREE.RingGeometry(0, 1, 4, 1), mat('#000'));
  edge.visible = false;
  const water = mat(info.water ? '#3f7fa8' : '#5d9fc4', { transparent: true, opacity: 0.85 });
  for (const l of t.lakes) {
    const d = new THREE.Mesh(GEO.disc, water);
    d.rotation.x = -Math.PI / 2;
    d.position.set(l.x, 0.04, l.z);
    d.scale.setScalar(l.r);
    scene.add(d);
  }
  waterTop = null;
  if (info.water) {
    // 海：头顶一层半透明的海面
    waterTop = new THREE.Mesh(new THREE.PlaneGeometry(SIZE + 400, SIZE + 400), new THREE.MeshLambertMaterial({ color: '#7fc0e0', transparent: true, opacity: 0.25, side: THREE.DoubleSide }));
    waterTop.rotation.x = -Math.PI / 2;
    waterTop.position.set(SIZE / 2, 7, SIZE / 2);
    scene.add(waterTop);
  }
  // 装饰：树、石头、珊瑚
  for (const d of t.deco) {
    if (t.isWater(d.x, d.z) && !info.water) continue;
    const g = new THREE.Group();
    if (info.water) {
      const c = mesh('cone', d.k < 0.5 ? '#d9707a' : '#e8b060');
      c.scale.set(1.2 * d.s, 2 * d.s, 1.2 * d.s); c.position.y = d.s;
      g.add(c);
    } else if (biome === 'des' || biome === 'tun' || d.k < 0.35) {
      const r = mesh('ball0', shade(info.ground, 0.75));
      r.scale.set(2 * d.s, 1.2 * d.s, 1.6 * d.s); r.position.y = 0.4 * d.s;
      g.add(r);
      if (biome === 'des' && d.k > 0.6) {
        const cactus = mesh('cyl', '#5f8a45'); cactus.scale.set(0.5, 3 * d.s, 0.5); cactus.position.set(1.5, 1.5 * d.s, 0); g.add(cactus);
      }
    } else {
      const trunk = mesh('cyl', '#6b4a2b'); trunk.scale.set(0.4 * d.s, 3 * d.s, 0.4 * d.s); trunk.position.y = 1.5 * d.s;
      const conifer = biome === 'tai' || biome === 'mtn';
      const crown = mesh(conifer ? 'cone' : 'ball0', conifer ? '#2f4f30' : shade(info.ground, 0.8));
      crown.scale.set(3 * d.s, (conifer ? 5 : 3) * d.s, 3 * d.s); crown.position.y = (conifer ? 4.5 : 4) * d.s;
      g.add(trunk, crown);
    }
    g.position.set(d.x, 0, d.z);
    g.rotation.y = d.k * 7;
    scene.add(g);
  }
  // 食物点：大小跟着剩下多少变
  const nodes = new Map();
  for (const n of t.nodes) {
    const g = foodMesh(n.kind, biome);
    g.position.set(n.x, 0, n.z);
    g.rotation.y = n.id;
    scene.add(g);
    nodes.set(n.id, { g, kind: n.kind, x: n.x, z: n.z, pct: 70 });
  }
  return nodes;
}

function foodMesh(kind, biome) {
  const g = new THREE.Group();
  const sea = BIOMES[biome].water;
  if (kind === 'grass') {
    for (let i = 0; i < 5; i++) {
      const c = mesh('cone', sea ? '#3f8a5a' : '#6f9a3a');
      c.scale.set(0.5, sea ? 2.2 : 1.2, 0.5);
      c.position.set(Math.cos(i * 1.3) * 1.2, sea ? 1.1 : 0.6, Math.sin(i * 1.3) * 1.2);
      g.add(c);
    }
  } else if (kind === 'leaf') {
    const trunk = mesh('cyl', '#5a3c22'); trunk.scale.set(0.5, 4, 0.5); trunk.position.y = 2;
    const crown = mesh('ball', '#3f7a32'); crown.scale.set(4.5, 3.5, 4.5); crown.position.y = 4.8;
    crown.name = 'grow';
    g.add(trunk, crown);
  } else if (kind === 'fruit') {
    const bush = mesh('ball0', '#4d7a35'); bush.scale.set(2.4, 1.6, 2.4); bush.position.y = 0.8;
    g.add(bush);
    for (let i = 0; i < 5; i++) {
      const f = mesh('ball0', '#d8452f'); f.scale.setScalar(0.45); f.name = 'grow';
      f.position.set(Math.cos(i * 1.7) * 1, 1.1 + (i % 2) * 0.5, Math.sin(i * 1.7) * 1);
      g.add(f);
    }
  } else if (kind === 'flower') {
    for (let i = 0; i < 6; i++) {
      const stem = mesh('cyl', '#5a8a3a'); stem.scale.set(0.08, 0.8, 0.08); stem.position.set(Math.cos(i) * 0.9, 0.4, Math.sin(i) * 0.9);
      const f = mesh('ball0', ['#f2a0c0', '#f5e060', '#c0a0f0'][i % 3]); f.scale.setScalar(0.4); f.name = 'grow';
      f.position.set(Math.cos(i) * 0.9, 0.85, Math.sin(i) * 0.9);
      g.add(stem, f);
    }
  } else if (kind === 'bug') {
    const log = mesh('cyl', sea ? '#b8a890' : '#7a5a3a'); log.scale.set(0.7, 2.4, 0.7); log.rotation.z = Math.PI / 2; log.position.y = 0.35;
    g.add(log);
    for (let i = 0; i < 6; i++) {
      const b = mesh('ball0', sea ? '#e8e0d0' : '#2a2a2a'); b.scale.setScalar(0.18); b.name = 'grow';
      b.position.set(-1 + i * 0.4, 0.75, Math.sin(i * 2) * 0.3);
      g.add(b);
    }
  } else if (kind === 'plankton') {
    for (let i = 0; i < 10; i++) {
      const p = mesh('ball0', '#bff0e8', { transparent: true, opacity: 0.7 }); p.scale.setScalar(0.25); p.name = 'grow';
      p.position.set(Math.cos(i * 2.4) * 1.8, 0.4 + (i % 4) * 0.6, Math.sin(i * 2.4) * 1.8);
      g.add(p);
    }
  }
  return g;
}

// ---------- 动物的模型：按类画几种低多边形的样子 ----------

const BODY = [0, 0.5, 0.9, 1.4, 2.1, 3.1, 4.6]; // 体型 1–6 画多大（米），小虫放大了才看得见
function animalMesh(sp, young) {
  const g = new THREE.Group();
  const c = sp.color, dark = shade(sp.color, 0.65);
  const parts = { legs: [], wings: [], tail: null };
  const add = (geo, color, sx, sy, sz, x, y, z) => {
    const m = mesh(geo, color);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const leg = (x, z, h, w, color = dark) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, h, z);
    const m = mesh('cyl', color);
    m.scale.set(w, h, w);
    m.position.y = -h / 2;
    pivot.add(m);
    g.add(pivot);
    parts.legs.push(pivot);
  };
  const eye = (x, y, z, s = 0.08) => add('ball0', '#111', s, s, s, x, y, z);
  if (sp.cls === 'm') {
    const long = ['giraffe'].includes(sp.key);
    const tall = sp.key === 'elephant' || sp.key === 'asianelephant';
    if (sp.move === 's') {
      // 鲸、海豚、海牛
      add('ball', c, 0.7, 0.6, 1.9, 0, 0.6, 0);
      add('cone', dark, 0.2, 0.9, 0.5, 0, 0.6, -1.2).rotation.x = -Math.PI / 2;
      const tail = add('box', dark, 1.1, 0.06, 0.35, 0, 0.6, -1.6); parts.tail = tail;
      add('box', dark, 0.9, 0.04, 0.25, 0, 0.45, 0.2);
      eye(0.3, 0.68, 0.75, 0.06); eye(-0.3, 0.68, 0.75, 0.06);
    } else {
      add('ball', c, 0.8, 0.65, 1.3, 0, 0.95, 0);
      const neck = long ? add('cyl', c, 0.22, 1.3, 0.22, 0, 1.8, 0.55) : null;
      if (neck) neck.rotation.x = 0.35;
      const hy = long ? 2.5 : 1.02, hz = long ? 0.85 : 0.82;
      add('ball', c, 0.5, 0.45, 0.55, 0, hy, hz);
      eye(0.16, hy + 0.08, hz + 0.22); eye(-0.16, hy + 0.08, hz + 0.22);
      add('cone', dark, 0.14, 0.2, 0.14, 0.16, hy + 0.3, hz - 0.05); add('cone', dark, 0.14, 0.2, 0.14, -0.16, hy + 0.3, hz - 0.05);
      if (tall) add('cyl', c, 0.13, 0.8, 0.13, 0, hy - 0.4, hz + 0.35).rotation.x = 0.4;
      if (tall) for (const x of [0.32, -0.32]) add('box', c, 0.05, 0.55, 0.45, x, hy, hz - 0.1);
      if (sp.key === 'rhino') add('cone', '#d8d0c0', 0.14, 0.4, 0.14, 0, hy + 0.15, hz + 0.3).rotation.x = 0.5;
      if (sp.key === 'lion' || sp.key === 'tasdevil') add('ball0', dark, 0.7, 0.65, 0.4, 0, hy, hz - 0.15);
      const lh = long ? 1.1 : sp.key === 'sloth' || sp.size <= 2 ? 0.4 : 0.58;
      for (const [x, z] of [[0.24, 0.38], [-0.24, 0.38], [0.24, -0.38], [-0.24, -0.38]]) leg(x, z, lh, 0.22);
      parts.tail = add('cyl', dark, 0.07, 0.6, 0.07, 0, 1.0, -0.75);
      parts.tail.rotation.x = -1;
      g.children.forEach(m => { if (m !== parts.tail) m.position.y += lh - 0.55; });
      for (const p of parts.legs) p.position.y = lh;
      if (sp.move === 'f') {
        // 蝙蝠
        const wl = add('box', dark, 1.2, 0.03, 0.6, 0.65, 1.0 + lh - 0.55, 0); const wr = add('box', dark, 1.2, 0.03, 0.6, -0.65, 1.0 + lh - 0.55, 0);
        parts.wings.push(wl, wr);
      }
    }
  } else if (sp.cls === 'b') {
    const flightless = sp.move === 'w' || ['penguin', 'adelie'].includes(sp.key);
    const upright = ['penguin', 'adelie'].includes(sp.key);
    const lh = sp.size >= 5 ? 1.1 : ['crane', 'flamingo', 'heron'].includes(sp.key) ? 0.9 : 0.3;
    const body = add('ball', c, 0.55, upright ? 0.95 : 0.55, upright ? 0.55 : 0.9, 0, lh + 0.3, 0);
    const neckLen = sp.size >= 5 || ['crane', 'flamingo', 'heron', 'swan'].includes(sp.key) ? 0.6 : 0;
    if (neckLen) add('cyl', c, 0.12, neckLen, 0.12, 0, lh + 0.6 + neckLen / 2, 0.3);
    const hy = lh + (upright ? 0.85 : 0.55) + neckLen, hz = upright ? 0.05 : 0.4;
    add('ball', c, 0.32, 0.32, 0.32, 0, hy, hz);
    const beak = add('cone', ['toucan', 'hornbill'].includes(sp.key) ? '#f0a020' : '#e8b040', 0.12, ['toucan', 'hornbill', 'pelican'].includes(sp.key) ? 0.5 : 0.25, 0.12, 0, hy, hz + 0.25);
    beak.rotation.x = Math.PI / 2;
    eye(0.12, hy + 0.06, hz + 0.1, 0.06); eye(-0.12, hy + 0.06, hz + 0.1, 0.06);
    const tail = add('box', sp.key === 'peacock' ? '#2a8a5a' : dark, sp.key === 'peacock' ? 0.9 : 0.3, 0.05, sp.key === 'peacock' ? 1.2 : 0.45, 0, lh + 0.32, -0.6);
    parts.tail = tail;
    for (const x of [0.12, -0.12]) leg(x, 0, lh, 0.05, '#c8a040');
    const span = flightless ? 0.25 : sp.size >= 4 ? 1.6 : 0.9;
    const wl = add('box', dark, span, 0.04, 0.45, span / 2 + 0.2, lh + 0.4, 0);
    const wr = add('box', dark, span, 0.04, 0.45, -span / 2 - 0.2, lh + 0.4, 0);
    if (!flightless) parts.wings.push(wl, wr);
    void body;
  } else if (sp.cls === 'r') {
    const snake = ['cobra', 'python', 'rattlesnake'].includes(sp.key);
    const turtle = ['seaturtle', 'tortoise'].includes(sp.key);
    if (snake) {
      for (let i = 0; i < 6; i++) add('ball', i % 2 ? c : dark, 0.3, 0.25, 0.5, Math.sin(i * 1.1) * 0.25, 0.14, 0.9 - i * 0.38);
      add('ball', c, 0.35, 0.25, 0.4, 0, 0.18, 1.2);
      eye(0.1, 0.27, 1.35, 0.05); eye(-0.1, 0.27, 1.35, 0.05);
    } else if (turtle) {
      add('ball0', dark, 1.4, 0.7, 1.6, 0, 0.45, 0);
      add('ball', c, 0.35, 0.3, 0.4, 0, 0.35, 0.95);
      for (const [x, z] of [[0.55, 0.5], [-0.55, 0.5], [0.55, -0.5], [-0.55, -0.5]]) leg(x, z, 0.25, 0.22, c);
    } else {
      add('ball', c, 0.6, 0.35, 1.3, 0, 0.35, 0);
      add('ball', c, 0.4, 0.3, 0.55, 0, 0.38, 0.85);
      eye(0.14, 0.48, 1.02, 0.06); eye(-0.14, 0.48, 1.02, 0.06);
      parts.tail = add('cone', dark, 0.25, 1.3, 0.25, 0, 0.3, -1.25);
      parts.tail.rotation.x = -Math.PI / 2;
      for (const [x, z] of [[0.35, 0.45], [-0.35, 0.45], [0.35, -0.4], [-0.35, -0.4]]) leg(x, z, 0.22, 0.1);
      if (sp.key === 'frilled') add('disc', '#e08040', 0.5, 0.5, 0.5, 0, 0.45, 0.65);
    }
  } else if (sp.cls === 'a') {
    if (sp.key === 'salamander' || sp.key === 'axolotl') {
      add('ball', c, 0.55, 0.3, 1.4, 0, 0.2, 0);
      add('ball', c, 0.5, 0.28, 0.45, 0, 0.22, 0.75);
      parts.tail = add('box', dark, 0.08, 0.25, 0.9, 0, 0.2, -1.05);
      for (const [x, z] of [[0.32, 0.4], [-0.32, 0.4], [0.32, -0.35], [-0.32, -0.35]]) leg(x, z, 0.15, 0.08);
    } else {
      add('ball', c, 0.9, 0.55, 1, 0, 0.35, 0);
      eye(0.22, 0.65, 0.3, 0.16); eye(-0.22, 0.65, 0.3, 0.16);
      for (const [x, z] of [[0.45, 0.35], [-0.45, 0.35], [0.5, -0.35], [-0.5, -0.35]]) leg(x, z, 0.2, 0.12);
    }
  } else if (sp.cls === 'f') {
    const shark = ['greatwhite', 'hammerhead', 'tuna', 'whaleshark'].includes(sp.key);
    const flat = sp.key === 'manta';
    if (flat) {
      add('ball', c, 2.2, 0.2, 1.1, 0, 0.6, 0);
      parts.wings.push(add('box', c, 0.9, 0.05, 0.6, 1, 0.6, 0), add('box', c, 0.9, 0.05, 0.6, -1, 0.6, 0));
    } else if (sp.key === 'seahorse') {
      add('cyl', c, 0.25, 0.9, 0.25, 0, 0.8, 0);
      add('ball', c, 0.3, 0.3, 0.45, 0, 1.3, 0.15);
    } else {
      add('ball', c, shark ? 0.5 : 0.35, sp.key === 'pufferfish' ? 0.6 : 0.45, 1.2, 0, 0.6, 0);
      parts.tail = add('box', dark, 0.05, 0.6, 0.4, 0, 0.6, -0.75);
      add('box', dark, 0.04, shark ? 0.5 : 0.25, 0.3, 0, shark ? 1.0 : 0.85, 0.05);
      eye(0.15, 0.68, 0.45, 0.06); eye(-0.15, 0.68, 0.45, 0.06);
      if (sp.key === 'hammerhead') add('box', c, 0.8, 0.08, 0.15, 0, 0.62, 0.62);
      if (sp.key === 'anglerfish') add('ball0', '#ffffa0', 0.15, 0.15, 0.15, 0, 1.1, 0.8);
    }
  } else if (sp.cls === 'o') {
    if (['crab', 'lobster'].includes(sp.key)) {
      add('ball0', c, 1, 0.35, sp.key === 'lobster' ? 1.4 : 0.8, 0, 0.3, 0);
      for (const x of [0.4, -0.4]) add('ball0', dark, 0.35, 0.25, 0.35, x, 0.3, 0.6);
      for (let i = 0; i < 3; i++) for (const s of [1, -1]) leg(s * 0.5, -0.2 + i * 0.2, 0.18, 0.05);
    } else if (sp.key === 'jellyfish') {
      add('ball', c, 1, 0.6, 1, 0, 1.3, 0);
      for (let i = 0; i < 5; i++) add('cyl', c, 0.05, 0.9, 0.05, Math.cos(i * 1.3) * 0.3, 0.7, Math.sin(i * 1.3) * 0.3);
    } else if (sp.key === 'krill') {
      add('ball', c, 0.3, 0.3, 1.1, 0, 0.6, 0);
    } else {
      add('ball', c, 0.8, 0.7, 1, 0, 0.7, 0.2);
      for (let i = 0; i < 6; i++) {
        const tent = add('cyl', dark, 0.08, 1, 0.08, Math.cos(i) * 0.25, 0.35, -0.3 + Math.sin(i) * 0.25);
        tent.rotation.x = -1.2;
      }
      eye(0.3, 0.8, 0.55, 0.1); eye(-0.3, 0.8, 0.55, 0.1);
    }
  } else {
    // 昆虫和蛛形类
    const spider = ['spider', 'tarantula', 'scorpion'].includes(sp.key);
    add('ball', c, 0.45, 0.4, 0.6, 0, 0.35, -0.35);
    add('ball', c, 0.35, 0.32, 0.4, 0, 0.35, 0.1);
    add('ball', dark, 0.3, 0.28, 0.3, 0, 0.38, 0.4);
    const n = spider ? 4 : 3;
    for (let i = 0; i < n; i++) for (const s of [1, -1]) {
      const p = new THREE.Group();
      p.position.set(s * 0.12, 0.35, 0.15 - i * 0.18);
      const m = mesh('cyl', dark); m.scale.set(0.04, 0.6, 0.04); m.position.set(s * 0.25, -0.12, 0); m.rotation.z = s * 1.1;
      p.add(m); g.add(p); parts.legs.push(p);
    }
    if (sp.key === 'scorpion') { parts.tail = add('cone', dark, 0.12, 0.7, 0.12, 0, 0.7, -0.8); parts.tail.rotation.x = -0.7; }
    if (sp.key === 'firefly') add('ball0', '#f8ff70', 0.3, 0.3, 0.3, 0, 0.35, -0.6);
    if (sp.move === 'f') {
      const big = ['monarch', 'swallowtail', 'silkmoth'].includes(sp.key);
      const wingColor = big ? c : '#e8f0f8';
      const opts = big ? {} : { transparent: true, opacity: 0.6 };
      const wl = new THREE.Mesh(GEO.box, mat(wingColor, opts)); wl.scale.set(big ? 0.9 : 0.6, 0.02, big ? 0.7 : 0.3); wl.position.set(big ? 0.5 : 0.35, 0.55, 0);
      const wr = wl.clone(); wr.position.x = -wl.position.x;
      g.add(wl, wr); parts.wings.push(wl, wr);
    }
  }
  // young：1 幼年，2 刚出生
  const scale = BODY[sp.size] * [1, 0.6, 0.38][young || 0] / 1.5;
  const outer = new THREE.Group();
  outer.add(g);
  g.scale.setScalar(scale);
  outer.userData = { parts, scale, sp };
  return outer;
}

// 信号的波纹：按传播途径用不同的颜色
const MOD_COLOR = { sound: '#ffffff', visual: '#ffd84a', light: '#f8ff70', chem: '#c9a0ff', vib: '#ff9a50', touch: '#ff8fc0', elec: '#70e0ff' };
function ripple(x, z, range, mod, mine) {
  // 同时最多画 5 圈，自己的信号总是画
  if (!mine && game.ripples.length >= 5) return;
  const m = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({ color: MOD_COLOR[mod] || '#fff', transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.25, z);
  scene.add(m);
  game.ripples.push({ m, born: performance.now(), range: Math.min(range, mine ? 60 : 30) });
}

// ======================= 一局 =======================

// 玩的时候禁止网页缩放：手机上双击、双指一不小心就把整个画面放大，按钮和摇杆跑到屏幕外面
const viewportMeta = document.querySelector('meta[name=viewport]');
const VIEWPORT = viewportMeta.content;
function lockZoom(on) {
  viewportMeta.content = on ? `${VIEWPORT}, maximum-scale=1, user-scalable=no` : VIEWPORT;
}

function start(region, lifeKey) {
  lockZoom(true);
  document.body.classList.add('playing');
  stage.hidden = false;
  setup3D();
  if (game && net) net.close();
  const nodes = buildWorld(region);
  game = {
    region, nodes, me: null, myId: null, sp: null, sex: 0, ents: new Map(), carrion: new Map(), ripples: [], markers: [],
    yaw: 0, dist: 10, snap: null, last: performance.now(), keys: new Set(), dead: false, selected: null, players: 1,
  };
  $('log').textContent = '';
  $('card').hidden = true;
  $('pop').hidden = true;
  status('正在连接……');
  net = connect(region, onMessage, (state, why) => {
    if (state === 'local') status(`单机：${why}，周围都是电脑动物`, true);
    else if (state === 'lost') status('断线了，正在重连……');
    else status('已连上，同一个地方的玩家都在这个世界里');
  });
  net.lifeKey = lifeKey || null;
}

let statusTimer = null;
function status(text, stay) {
  const s = $('status');
  s.textContent = text;
  s.hidden = false;
  clearTimeout(statusTimer);
  if (!stay) statusTimer = setTimeout(() => { s.hidden = true; }, 5000);
}

function onMessage(msg) {
  if (!game) return;
  if (msg.t === 'you') {
    const sp = A.BY_KEY[msg.sp];
    const fresh = game.myId !== msg.id;
    game.myId = msg.id;
    game.sp = sp;
    game.sex = msg.sex;
    game.dead = false;
    game.players = msg.players || 1;
    if (net) net.lifeKey = msg.lifeKey || null;
    if (msg.lifeKey) localStorage.setItem(SAVE, JSON.stringify({ region: game.region, lifeKey: msg.lifeKey }));
    buildSignals();
    if (fresh) introCard();
    return;
  }
  if (msg.t !== 's') return;
  if (msg.ev) for (const ev of msg.ev) { log(ev); eventSound(ev); }
  if (msg.died) {
    sfx('death');
    return deathCard(msg.died);
  }
  if (!msg.me) return;
  bodySound(game.me, msg.me);
  game.snap = msg;
  game.me = msg.me;
  game.night = msg.night;
  game.time = msg.time;
  const now = performance.now();
  const seen = new Set();
  for (const [id, spIndex, x, z, h, flags, sex] of msg.ents) {
    seen.add(id);
    let e = game.ents.get(id);
    const young = flags & 1024 ? 2 : flags & 1 ? 1 : 0;
    if (!e || e.young !== young) {
      if (e) scene.remove(e.obj);
      const sp = SPECIES[spIndex];
      const obj = animalMesh(sp, young);
      obj.position.set(x, 0, z);
      scene.add(obj);
      e = { id, sp, obj, young, x, z, px: x, pz: z, h, ph: h, t: now, phase: Math.random() * 6 };
      game.ents.set(id, e);
    }
    e.px = e.obj.position.x; e.pz = e.obj.position.z; e.ph = e.obj.rotation.y;
    e.x = x; e.z = z; e.h = h; e.t = now; e.flags = flags; e.sex = sex;
  }
  for (const [id, e] of game.ents) if (!seen.has(id)) { scene.remove(e.obj); game.ents.delete(id); if (game.selected === id) closePop(); }
  for (const [id, pct] of msg.nodes) {
    const n = game.nodes.get(id);
    if (n && n.pct !== pct) {
      n.pct = pct;
      const k = 0.25 + pct / 100 * 0.75;
      for (const c of n.g.children) if (c.name === 'grow' || n.kind === 'grass') c.visible = pct > 5;
      n.g.scale.setScalar(n.kind === 'leaf' || n.kind === 'bug' ? 1 : k);
    }
  }
  const cseen = new Set();
  for (const [id, x, z, amt] of msg.carrion) {
    cseen.add(id);
    let c = game.carrion.get(id);
    if (!c) {
      c = mesh('ball0', '#7a2a20');
      c.position.set(x, 0.2, z);
      scene.add(c);
      game.carrion.set(id, c);
    }
    const s = Math.min(3, 0.5 + Math.sqrt(amt) * 0.15);
    c.scale.set(s * 1.5, s * 0.5, s);
  }
  for (const [id, c] of game.carrion) if (!cseen.has(id)) { scene.remove(c); game.carrion.delete(id); }
  for (const [from, key, x, z, range] of msg.sig) {
    const sig = SIGNALS[key];
    if (sig) ripple(x, z, range, sig.mod, from === game.myId);
    const e = game.ents.get(from);
    if (e) e.signalAt = now;
    if (sig) signalSound(from, key, x, z, range, e);
  }
  updateAmbient();
  updateHud();
}

// ======================= 声音（/games/kit/sound.js，现场合成） =======================

const S = window.Sound;
function sfx(name, opts) {
  if (S) S.play(name, opts);
}
// 声音从哪边来：按镜头的左右算声道，越远越小
function placeSound(x, z, hearing) {
  const me = game.ents.get(game.myId);
  if (!me) return null;
  const dx = x - me.obj.position.x, dz = z - me.obj.position.z;
  const d = Math.hypot(dx, dz);
  if (d > hearing) return null;
  const right = -dx * Math.cos(game.yaw) + dz * Math.sin(game.yaw);
  return { vol: Math.pow(1 - d / hearing, 1.6), pan: d > 1 ? right / d * 0.8 : 0 };
}
let othersAt = 0;
function signalSound(from, key, x, z, range, e) {
  if (!S) return;
  const sig = SIGNALS[key];
  if (from === game.myId) return S.animal(key, { size: game.sp.size, vol: 0.9 });
  // 别的动物：只听得见声音、振动和响尾、抖羽毛这类；气味、光、颜色听不见
  const audible = sig.mod === 'sound' || sig.mod === 'vib' || key === 'warn' || key === 'display' || key === 'threat';
  if (!audible || performance.now() - othersAt < 350) return;
  const where = placeSound(x, z, Math.min(90, range));
  if (!where || where.vol < 0.05) return;
  othersAt = performance.now();
  S.animal(key, { size: e ? e.sp.size : 3, vol: where.vol * 0.75, pan: where.pan });
}
// 消息里的大事：被咬、抓到猎物、交配、生产
function eventSound(ev) {
  const t = ev.text || '';
  if (/在咬你/.test(t)) sfx('hurt');
  else if (/你抓到了/.test(t)) sfx('bite');
  else if (/有毒|受伤了/.test(t)) sfx('hurt', { pitch: 1.2 });
  else if (/交配成功/.test(t)) sfx('mate');
  else if (ev.kind === 'birth') sfx('birth');
}
// 自己在吃、在喝、受伤：看状态值的变化
let bodyClock = 0;
function bodySound(before, now) {
  if (!before || !S) return;
  const t = performance.now();
  if (t - bodyClock < 1100) return;
  if (now.food > before.food + 0.5) { bodyClock = t; sfx('eat', { pitch: game.sp.size >= 4 ? 0.7 : 1.2 }); }
  else if (now.water > before.water + 0.5) { bodyClock = t; sfx('drink'); }
}
// 背景：海里是浪声，夜里有虫鸣，平时是风
function updateAmbient() {
  if (!S) return;
  const kind = BIOMES[A.parseRegion(game.region).biome].water ? 'sea' : game.night ? 'night' : 'wind';
  if (S.ambientKind !== kind && S.on) S.ambient(kind);
}

// ---------- HUD ----------

function speciesLine(sp) {
  return `${CLASSES[sp.cls]} · ${DIETS[sp.diet].name} · ${SOCIAL[sp.social]} · ${MOVES[sp.move]}`;
}

// 自己在天敌眼里小几级：0 成年，1 幼年，2 刚出生
function myYouth() {
  const me = game.me;
  if (!me) return 0;
  return me.stage === 'newborn' ? 2 : me.adult ? 0 : 1;
}

function updateHud() {
  const me = game.me, sp = game.sp;
  if (!me || !sp) return;
  const stage2 = { newborn: '刚出生', young: '幼年', adult: '成年', old: '老年' }[me.stage] || (me.old ? '老年' : me.adult ? '成年' : '幼年');
  $('me-name').textContent = `${SEX[game.sex]}${sp.name}`;
  const lifeLeft = Math.max(0, me.life - me.age);
  const left = lifeLeft >= 5400 ? `${Math.round(lifeLeft / 360) / 10} 小时` : `${Math.ceil(lifeLeft / 60)} 分钟`;
  // 成年前显示还要多久长大
  const grow = !me.adult ? ` · 约 ${Math.ceil((me.life * 0.15 - me.age) / 60)} 分钟后成年` : '';
  $('me-sub').textContent = `${stage2}${me.mother ? '，跟着妈妈' : ''}${grow} · 还能活约 ${left} · 后代 ${me.offspring}${me.pregnant !== null ? ` · 怀孕，${me.pregnant} 秒后生` : ''}${me.ready ? ' · 发情期' : ''}`;
  const bars = $('bars');
  if (!bars.children.length) {
    for (const [key, label, color] of [['food', '饱', '#f0b040'], ['water', '水', '#50b0f0'], ['hp', '血', '#e05050'], ['energy', '力', '#70d070']]) {
      bars.append(el('div', { className: 'bar2', dataset: { key } }, el('span', { textContent: label }), el('i', {}, el('b', { style: `background:${color}` }))));
    }
  }
  for (const row of bars.children) {
    const v = me[row.dataset.key];
    row.querySelector('b').style.width = `${v}%`;
    row.classList.toggle('low', v < 25);
  }
  const phase = (game.time % DAY) / DAY;
  const hour = Math.floor((phase * 24 + 0) % 24);
  $('clock').textContent = `${game.night ? '🌙 夜里' : '☀️ 白天'} ${String(hour).padStart(2, '0')}:00 · ${net && net.local ? '单机' : `${game.players} 人在线`}`;
  // 信号冷却
  for (const b of $('signals').querySelectorAll('button[data-key]')) b.disabled = me.signalCd > 0;
  const run = $('signals').querySelector('.run');
  if (run) run.classList.toggle('on', me.run);
}

function buildSignals() {
  const box = $('signals');
  box.textContent = '';
  // 触屏上不写键盘提示（Shift、数字键）
  const touch = TOUCH;
  const run = el('button', { type: 'button', className: 'run', title: '奔跑：更快，但很耗体力，也饿得快' }, '跑', el('small', { textContent: touch ? '或推摇杆到边' : 'Shift' }));
  run.onclick = () => net.send({ t: 'run', on: !(game.me && game.me.run) });
  box.append(run);
  game.sp.signals.forEach((key, i) => {
    const sig = SIGNALS[key];
    const b = el('button', { type: 'button', title: sig.desc, dataset: { key } }, sig.name, el('small', { textContent: touch ? MODS[sig.mod].name : `${MODS[sig.mod].name} ${i + 1}` }));
    b.onclick = () => sendSignal(key);
    // 长按看说明
    let hold = null;
    b.addEventListener('pointerdown', () => { hold = setTimeout(() => { hold = 'shown'; log({ text: `${sig.name}：${sig.desc}`, kind: 'info' }); }, 550); });
    b.addEventListener('pointerup', e => { if (hold === 'shown') e.preventDefault(); clearTimeout(hold); });
    b.addEventListener('click', e => { if (hold === 'shown') { e.stopImmediatePropagation(); hold = null; } }, true);
    box.append(b);
  });
}

function sendSignal(key) {
  if (!game.me || game.me.signalCd > 0) return;
  net.send({ t: 'signal', key });
}

function log(ev) {
  const box = $('log');
  // 同一句话刚说过就不再重复
  if ([...box.children].some(d => d.textContent === ev.text)) return;
  const line = el('div', { className: ev.kind || 'info', textContent: ev.text });
  box.append(line);
  while (box.children.length > 7) box.firstChild.remove();
  setTimeout(() => line.remove(), 14000);
  if (ev.x !== undefined && game) {
    // 在出事的地方立一个小标记，闪几秒
    const color = { alarm: '#ff4040', mate: '#ff70c0', food: '#ffc040', contact: '#60b0ff', prey: '#c07030', birth: '#60e080' }[ev.kind];
    if (color) {
      const m = new THREE.Mesh(GEO.cone, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
      m.rotation.x = Math.PI;
      m.scale.set(0.8, 1.4, 0.8);
      m.position.set(ev.x, 4, ev.z);
      scene.add(m);
      game.markers.push({ m, born: performance.now() });
    }
  }
}

function card(html, buttons) {
  const c = $('card');
  c.innerHTML = html;
  const row = el('div', { className: 'row' });
  for (const [label, fn, primary] of buttons) {
    const b = el('button', { type: 'button', className: `cbtn${primary ? ' primary' : ''}`, textContent: label });
    b.onclick = fn;
    row.append(b);
  }
  c.append(row);
  c.hidden = false;
}
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function tipsFor(sp) {
  const eats = DIETS[sp.diet].eats.filter(k => k !== 'carrion').map(k => (BIOMES[A.parseRegion(game.region).biome].water && FOOD[k].sea) || FOOD[k].name);
  const tips = [];
  if (sp.diet === 'C') tips.push('你吃肉：点一只比你小的动物，就会去追它、咬它；咬死以后站在尸体旁边就会吃。');
  else if (sp.diet === 'S') tips.push('你吃腐肉：找到动物的尸体（地上暗红色的一团），站在旁边就会吃。');
  else if (sp.diet === 'O') tips.push(`你什么都吃：${eats.join('、')}、尸体，也能抓比你小很多的动物。`);
  else if (sp.diet === 'I') tips.push(`你吃虫：走到有小虫的木头旁边就会吃${sp.size >= 2 ? '，也能抓小虫子' : ''}。`);
  else tips.push(`你吃${eats.join('、')}：走到它们旁边停下就会吃。`);
  if (A.World.prototype.needsWater.call({ biome: A.parseRegion(game.region).biome }, { sp })) tips.push('记得喝水：走到湖边或河边停一会儿。');
  const attract = sp.signals.filter(k => ['attract', 'bond'].includes(SIGNALS[k].kind)).map(k => SIGNALS[k].name);
  tips.push(`成年以后（一生的 15%）进入发情期：${attract.length ? `用${attract.join('、')}吸引异性同类，` : ''}再点它选「求偶」。电脑动物要先被你的信号打动；对方是玩家要两边都点。`);
  const alarm = sp.signals.filter(k => SIGNALS[k].kind === 'alarm').map(k => SIGNALS[k].name);
  if (alarm.length) tips.push(`看见天敌，用${alarm.join('、')}提醒同伴。`);
  return tips;
}

function introCard() {
  const sp = game.sp;
  const sigs = sp.signals.map(k => `<li><b>${SIGNALS[k].name}</b>（${MODS[SIGNALS[k].mod].name}）：${esc(SIGNALS[k].desc)}</li>`).join('');
  card(`<h3>你是一只${SEX[game.sex]}${esc(sp.name)}</h3>
    <p class="muted">${esc(A.regionName(game.region))} · ${esc(speciesLine(sp))}${sp.nocturnal ? ' · 夜里看得清' : ''}</p>
    <p>${tipsFor(sp).map(esc).join('<br>')}</p>
    <p class="muted">你会发的信号（下面的按钮，数字键 1–9 也行）：</p><ul>${sigs}</ul>
    <p class="muted">${TOUCH
      ? '左下角的摇杆：按住往哪边推就往哪边走，推到边上就跑。也可以点地面走过去；单指拖动画面转视角，双指捏合拉远拉近。'
      : '点地面走过去，按住拖动转视角，滚轮拉远拉近；也可以用 WASD 或方向键走、Shift 跑。'}</p>`,
  [['开始', () => { $('card').hidden = true; }, true]]);
}

function deathCard(d) {
  game.dead = true;
  localStorage.removeItem(SAVE);
  if (net) net.lifeKey = null;
  closePop();
  const min = Math.floor(d.lived / 60), sec = d.lived % 60;
  card(`<h3>${esc(SEX[d.sex])}${esc(d.name)}的一生结束了</h3>
    <p>${esc(d.cause)}。活了 ${min} 分 ${sec} 秒。</p>
    <p>留下后代 <b>${d.offspring}</b> 个 · 交配 ${d.mates} 次 · 捕猎 ${d.kills} 次 · 发信号 ${d.signals} 次</p>
    <p class="muted">${d.offspring ? '你的孩子还在这片土地上活着。' : '这一世没能留下后代，下一世再试试。'}</p>`,
  [['下一世（同一个地方）', () => { $('card').hidden = true; net.send({ t: 'join', fresh: true }); }, true],
    ['换个地方', quit]]);
}

function quit() {
  lockZoom(false);
  if (S) S.ambient(null);
  if (net) net.close();
  net = null;
  game = null;
  stage.hidden = true;
  document.body.classList.remove('playing');
  $('card').hidden = true;
}
$('btn-quit').onclick = () => {
  if (game && game.me && !game.dead) {
    card('<h3>离开这里？</h3><p>离开以后，这只动物交给本能（电脑）照看。下次从「接着上一世」回来，只要它还活着就能接着当。</p>',
      [['离开', quit, true], ['留下', () => { $('card').hidden = true; }]]);
  } else quit();
};
if (S) {
  const b = $('btn-sound');
  const show = () => { b.textContent = S.on ? '🔊' : '🔇'; b.setAttribute('aria-label', S.on ? '关掉声音' : '打开声音'); };
  show();
  b.onclick = () => {
    S.setOn(!S.on);
    if (!S.on) S.ambient(null);
    show();
  };
} else $('btn-sound').hidden = true;
$('btn-help').onclick = () => {
  if (!game || !game.sp) return;
  introCard();
};

// ---------- 点动物：信息卡和动作 ----------

function closePop() {
  $('pop').hidden = true;
  if (game) game.selected = null;
}

function openPop(e) {
  const me = game.me, sp = game.sp;
  game.selected = e.id;
  const pop = $('pop');
  const same = e.sp === sp;
  const flags = e.flags || 0;
  const bits = [];
  if (flags & 64) bits.push('玩家');
  if (flags & 2048) bits.push('你的妈妈');
  if (flags & 1024) bits.push('刚出生');
  else if (flags & 1) bits.push('幼崽');
  if (flags & 2) bits.push('怀孕了');
  if (flags & 32) bits.push('发情期');
  if (flags & 128) bits.push('你的孩子');
  if (flags & 256) bits.push('正在追你！');
  if (flags & 512) bits.push('受了伤');
  const canEat = A.canHunt(sp, e.sp, flags & 1024 ? 2 : flags & 1 ? 1 : 0, 0);
  const eatsMe = A.canHunt(e.sp, sp, myYouth(), 0);
  pop.innerHTML = `<b>${same ? SEX[e.sex] : ''}${esc(e.sp.name)}</b><div>${esc(speciesLine(e.sp))}</div><div>${esc(bits.join(' · '))}${eatsMe ? '<br><span style="color:#ff9a8a">它会吃你，小心</span>' : ''}</div>`;
  const row = el('div', { className: 'row' });
  const act = (label, a, primary) => {
    const b = el('button', { type: 'button', className: primary ? 'primary' : '', textContent: label });
    b.onclick = ev => { ev.stopPropagation(); net.send({ t: 'target', id: e.id, act: a }); closePop(); };
    row.append(b);
  };
  if (same && e.sex !== game.sex) act('求偶', 'mate', true);
  if (canEat) act('追捕', 'hunt', !same);
  act('跟着它', 'follow');
  const close = el('button', { type: 'button', textContent: '关闭' });
  close.onclick = ev => { ev.stopPropagation(); closePop(); };
  row.append(close);
  pop.append(row);
  pop.hidden = false;
}

// ---------- 输入 ----------

const ray = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function setupInput() {
  const canvas = renderer.domElement;
  const pointers = new Map();
  let drag = null, pinch = null;
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 合成的事件没有真的指针 */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, yaw: game ? game.yaw : 0, moved: 0, t: performance.now() };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: game ? game.dist : 14 };
      drag = null;
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId) || !game) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      game.dist = Math.min(45, Math.max(5, pinch.dist * pinch.d / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y))));
    } else if (drag) {
      const dx = e.clientX - drag.x;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, e.clientY - drag.y));
      if (drag.moved > 8) game.yaw = drag.yaw - dx * 0.008;
    }
  });
  const up = e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && pointers.size === 0) {
      if (drag.moved <= 8 && game) tap(e.clientX, e.clientY);
      drag = null;
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); drag = null; pinch = null; });
  canvas.addEventListener('wheel', e => {
    if (!game) return;
    e.preventDefault();
    game.dist = Math.min(45, Math.max(5, game.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
  }, { passive: false });
  addEventListener('keydown', e => {
    if (!game || e.target.closest && e.target.closest('input,textarea')) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { game.keys.add(k); e.preventDefault(); }
    if (k === 'shift' && game.me && !game.me.run) net.send({ t: 'run', on: true });
    if (/^[1-9]$/.test(k) && game.sp) { const key = game.sp.signals[Number(k) - 1]; if (key) sendSignal(key); }
    if (k === 'escape') { closePop(); $('card').hidden = true; }
  });
  addEventListener('keyup', e => {
    if (!game) return;
    const k = e.key.toLowerCase();
    game.keys.delete(k);
    if (k === 'shift') net.send({ t: 'run', on: false });
    if (!game.keys.size && game.walking) { game.walking = false; net.send({ t: 'stop' }); }
  });
  addEventListener('blur', () => { if (game) game.keys.clear(); });
}

function tap(cx, cy) {
  if (!game.me || game.dead) return;
  const box = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2((cx - box.left) / box.width * 2 - 1, -(cy - box.top) / box.height * 2 + 1);
  ray.setFromCamera(ndc, camera);
  // 先看点没点到动物（放宽一点，小动物也好点）
  let best = null, bestD = Infinity;
  for (const e of game.ents.values()) {
    if (e.id === game.myId) continue;
    const p = e.obj.position.clone();
    p.y += e.obj.userData.scale * 0.8;
    const d = ray.ray.distanceToPoint(p);
    const r = Math.max(1.2, e.obj.userData.scale * 1.4);
    const along = p.clone().sub(ray.ray.origin).dot(ray.ray.direction);
    if (d < r && along > 0 && along < bestD) { bestD = along; best = e; }
  }
  if (best) return openPop(best);
  closePop();
  const hit = new THREE.Vector3();
  if (ray.ray.intersectPlane(plane, hit)) {
    net.send({ t: 'move', x: Math.round(hit.x * 10) / 10, z: Math.round(hit.z * 10) / 10, run: game.me.run });
    game.goal = { x: hit.x, z: hit.z, t: performance.now() };
  }
}

// 键盘（WASD、方向键）和手机摇杆走：朝镜头的方向前进，每 0.25 秒更新一次目标点
let keyClock = 0;
function keyWalk(dt) {
  if (!game.me) return;
  let f = 0, r = 0;
  if (game.keys.has('w') || game.keys.has('arrowup')) f += 1;
  if (game.keys.has('s') || game.keys.has('arrowdown')) f -= 1;
  if (game.keys.has('a') || game.keys.has('arrowleft')) r -= 1;
  if (game.keys.has('d') || game.keys.has('arrowright')) r += 1;
  let run = game.me.run;
  if (game.joy) {
    f = game.joy.f;
    r = game.joy.r;
    // 摇杆推到边上就跑（体力用完了服务器会让它停下来）
    run = game.joy.push > 0.92 && game.me.energy > 5;
  }
  if (!f && !r) return;
  keyClock -= dt;
  if (keyClock > 0) return;
  keyClock = 0.25;
  const me = game.ents.get(game.myId);
  if (!me) return;
  // 镜头在动物后面（yaw 方向的反面），前方是 (sin yaw, cos yaw)
  const fx = Math.sin(game.yaw), fz = Math.cos(game.yaw);
  const dx = fx * f - fz * r, dz = fz * f + fx * r;
  const len = Math.hypot(dx, dz) || 1;
  game.walking = true;
  net.send({ t: 'move', x: Math.round((me.x + dx / len * 10) * 10) / 10, z: Math.round((me.z + dz / len * 10) * 10) / 10, run });
}

// 手机摇杆：左下角，按住拖动；松手就停
function setupJoystick() {
  const joy = $('joy'), knob = joy.querySelector('i');
  let id = null, cx = 0, cy = 0;
  const R = () => joy.clientWidth / 2;
  const set = (x, y) => {
    const r = R();
    let dx = x - cx, dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d > r) { dx = dx / d * r; dy = dy / d * r; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const push = Math.min(1, d / r);
    if (!game) return;
    // 中间一小圈不动，免得手指一抖就走
    game.joy = push < 0.18 ? null : { f: -dy / r, r: dx / r, push };
    if (!game.joy && game.walking) { game.walking = false; net && net.send({ t: 'stop' }); }
  };
  joy.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    id = e.pointerId;
    try { joy.setPointerCapture(id); } catch (err) { /* 合成的事件 */ }
    const box = joy.getBoundingClientRect();
    cx = box.left + box.width / 2;
    cy = box.top + box.height / 2;
    keyClock = 0;
    joy.classList.add('on');
    set(e.clientX, e.clientY);
  });
  joy.addEventListener('pointermove', e => { if (e.pointerId === id) set(e.clientX, e.clientY); });
  const end = e => {
    if (e.pointerId !== id) return;
    id = null;
    joy.classList.remove('on');
    knob.style.transform = '';
    if (game) {
      game.joy = null;
      if (game.walking) { game.walking = false; net && net.send({ t: 'stop' }); }
      if (game.me && game.me.run) net && net.send({ t: 'run', on: false });
    }
  };
  joy.addEventListener('pointerup', end);
  joy.addEventListener('pointercancel', end);
}

// ======================= 每一帧 =======================

function heightOf(e, now) {
  const sp = e.sp;
  const moving = Math.hypot(e.x - e.px, e.z - e.pz) > 0.05;
  if (sp.move === 's') return BIOMES[A.parseRegion(game.region).biome].water ? 1.5 + Math.sin(now / 900 + e.phase) * 0.3 : -0.1;
  if (sp.move === 'f') {
    // 飞的：走动时飞起来，停下落地
    const target = moving || (e.flags & 8) ? (BIOMES[A.parseRegion(game.region).biome].water ? 9 : 4 + sp.size) : 0;
    e.fly = (e.fly || 0) + (target - (e.fly || 0)) * 0.05;
    return e.fly;
  }
  return 0;
}

let lastFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!game || stage.hidden) return;
  keyWalk(dt);
  // 动物：在两次快照之间插值
  for (const e of game.ents.values()) {
    const k = Math.min(1, (now - e.t) / (TICK * 1000));
    const o = e.obj;
    o.position.x = e.px + (e.x - e.px) * k;
    o.position.z = e.pz + (e.z - e.pz) * k;
    let dh = e.h - e.ph;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    o.rotation.y = e.ph + dh * k;
    o.position.y = heightOf(e, now);
    const moving = Math.hypot(e.x - e.px, e.z - e.pz) > 0.05;
    const { parts } = o.userData;
    const speed = (e.flags & 8) ? 0.018 : 0.01;
    const swing = moving ? Math.sin(now * speed + e.phase) * 0.6 : 0;
    parts.legs.forEach((p, i) => { p.rotation.x = i % 2 ? swing : -swing; });
    const flap = o.position.y > 0.5 || e.sp.cls === 'f' ? Math.sin(now * 0.02 + e.phase) * 0.7 : 0.1;
    parts.wings.forEach((w, i) => { w.rotation.z = i % 2 ? -flap : flap; });
    if (parts.tail) parts.tail.rotation.y = Math.sin(now * 0.006 + e.phase) * 0.4;
    // 刚发过信号：跳一下
    if (e.signalAt && now - e.signalAt < 600) o.position.y += Math.sin((now - e.signalAt) / 600 * Math.PI) * 0.4 * o.userData.scale;
    // 吃东西：低头
    o.children[0].rotation.x = (e.flags & 16) && !moving ? 0.25 : 0;
  }
  // 波纹和标记
  game.ripples = game.ripples.filter(r => {
    const age = (now - r.born) / 1600;
    if (age >= 1) { scene.remove(r.m); r.m.material.dispose(); return false; }
    r.m.scale.setScalar(1 + age * r.range);
    r.m.material.opacity = 0.6 * (1 - age);
    return true;
  });
  game.markers = game.markers.filter(m => {
    const age = (now - m.born) / 5000;
    if (age >= 1) { scene.remove(m.m); m.m.material.dispose(); return false; }
    m.m.position.y = 4 + Math.sin(now / 200) * 0.5;
    m.m.material.opacity = 0.85 * (1 - age);
    return true;
  });
  // 白天黑夜
  const phase = ((game.time || 0) % DAY) / DAY;
  const light = game.night ? 0.35 : Math.min(1, 0.55 + Math.sin(Math.min(1, phase / 0.7) * Math.PI) * 0.6);
  hemi.intensity = 1.1 * light;
  sun.intensity = 1.4 * light;
  const info = BIOMES[A.parseRegion(game.region).biome];
  const sky = new THREE.Color(info.sky).multiplyScalar(game.night ? 0.25 : 0.6 + light * 0.4);
  scene.background = sky;
  scene.fog.color = sky;
  // 镜头跟着自己
  const me = game.ents.get(game.myId);
  if (me) {
    const p = me.obj.position;
    const d = game.dist * (0.5 + me.obj.userData.scale * 0.35);
    const tx = p.x - Math.sin(game.yaw) * d, tz = p.z - Math.cos(game.yaw) * d;
    const ty = p.y + d * 0.55 + 1;
    camera.position.x += (tx - camera.position.x) * 0.15;
    camera.position.y += (ty - camera.position.y) * 0.15;
    camera.position.z += (tz - camera.position.z) * 0.15;
    camera.lookAt(p.x, p.y + me.obj.userData.scale * 0.6, p.z);
    sun.position.set(p.x + 60, 120, p.z + 40);
    sun.target.position.set(p.x, 0, p.z);
    sun.target.updateMatrixWorld();
  }
  // 选中的动物上面挂着信息卡
  if (game.selected) {
    const e = game.ents.get(game.selected);
    if (!e) closePop();
    else {
      const v = e.obj.position.clone();
      v.y += e.obj.userData.scale * 1.6 + 0.5;
      v.project(camera);
      const box = renderer.domElement.getBoundingClientRect();
      const pop = $('pop');
      pop.style.left = `${Math.min(box.width - 90, Math.max(90, (v.x + 1) / 2 * box.width))}px`;
      pop.style.top = `${Math.max(130, (1 - v.y) / 2 * box.height)}px`;
    }
  }
  drawMinimap();
  renderer.render(scene, camera);
}

function drawMinimap() {
  const c = $('minimap');
  const ctx = c.getContext('2d');
  const W = c.width, R = W / 2;
  ctx.clearRect(0, 0, W, W);
  const me = game.ents.get(game.myId);
  if (!me || !game.sp) return;
  const range = A.VIEW;
  const k = R / range;
  ctx.save();
  ctx.beginPath(); ctx.arc(R, R, R - 2, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = 'rgba(20,30,25,.35)'; ctx.fillRect(0, 0, W, W);
  // 镜头朝上
  const cos = Math.cos(game.yaw), sin = Math.sin(game.yaw);
  const place = (x, z) => {
    const dx = x - me.obj.position.x, dz = z - me.obj.position.z;
    return [R - (dx * cos - dz * sin) * k, R - (dx * sin + dz * cos) * k];
  };
  const t = A.terrain(game.region);
  ctx.fillStyle = 'rgba(90,170,230,.7)';
  for (const l of t.lakes) { const [x, y] = place(l.x, l.z); ctx.beginPath(); ctx.arc(x, y, l.r * k, 0, Math.PI * 2); ctx.fill(); }
  // 地图边界
  ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2;
  ctx.beginPath();
  [[0, 0], [SIZE, 0], [SIZE, SIZE], [0, SIZE]].forEach(([x, z], i) => { const [px, py] = place(x, z); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
  ctx.closePath(); ctx.stroke();
  const youth = myYouth();
  for (const e of game.ents.values()) {
    if (e.id === game.myId) continue;
    const [x, y] = place(e.obj.position.x, e.obj.position.z);
    let color = 'rgba(255,255,255,.55)', r = 3;
    if (e.flags & 2048) { color = '#6fd8ff'; r = 5.5; }
    else if (A.canHunt(e.sp, game.sp, youth, 0)) { color = '#ff4040'; r = 4.5; }
    else if (e.sp === game.sp) { color = (e.flags & 32) && e.sex !== game.sex ? '#ff70c0' : '#ffd84a'; r = 4; }
    else if (A.canHunt(game.sp, e.sp, e.flags & 1024 ? 2 : e.flags & 1 ? 1 : 0, 0)) color = '#a0e070';
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(R, R - 8); ctx.lineTo(R - 5, R + 5); ctx.lineTo(R + 5, R + 5); ctx.closePath(); ctx.fill();
}
