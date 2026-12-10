// 动物世界的模拟：地图上的区域、地形、食物、动物的行动和电脑动物（AI）。
// 服务器的 WorldObject（worker/src/world.js）每 0.25 秒算一步；连不上服务器时网页自己跑同一份，周围都是电脑动物。
// 服务器和网页共用这一份：改了要运行 node tools/copy-rules.js
//
// 坐标：x 向东、z 向南，单位是米，地图 0–SIZE。时间单位是秒。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./animals-data.js'));
  else root.Animals = factory(root.AnimalsData);
})(typeof self !== 'undefined' ? self : this, function (D) {
  const { SIGNALS, MODS, BIOMES, FOOD, ZONES, DIETS, SPECIES, BY_KEY, litterOf } = D;
  const SIZE = 260;
  const TICK = 0.25;
  const DAY = 600; // 一天十分钟
  const VIEW = 75; // 玩家能收到多远的动物
  const BOTS = 55; // 只有电脑动物时，区域里大约有多少只
  const CAP = 130; // 一个区域最多多少只（超过了新生的不再出现在地图上，但照样算后代）
  // 一生：新生（寿命的前 3%）→ 幼年 → 成年（15%）→ 老年（85%）。
  // 资料里的寿命（20–60）乘 LIFE_SCALE 是真实的分钟数，一生一到三个小时，不死就一直玩下去
  const LIFE_SCALE = 3;
  const NEWBORN = 0.03;
  const ADULT = 0.15;
  const OLD = 0.85;
  // 哺乳动物和鸟：妈妈喂奶、喂食，护着孩子；别的动物生下来（孵出来）就得靠自己
  const cares = sp => sp.cls === 'm' || sp.cls === 'b';

  // ---------- 地图上选点：经纬度 → 区域（生境 + 大洲） ----------

  function zoneOf(lat, lon) {
    if (lat < -58) return 'an';
    if (lon < -30) return lat > 12 ? 'na' : 'sa';
    if (lat < -10 && lon > 110) return 'oc';
    if (lat < 0 && lon > 128) return 'oc';
    if (lon >= -30 && lon < 60) {
      if (lat > 36) return 'eu';
      if (lon > 35 && lat > 12) return 'as';
      return 'af';
    }
    return 'as';
  }

  // 粗略的生境：先看几块大沙漠、高原、雨林，再按纬度带
  function landBiome(lat, lon) {
    const box = (la1, la2, lo1, lo2) => lat >= la1 && lat <= la2 && lon >= lo1 && lon <= lo2;
    const a = Math.abs(lat);
    if (a > 68 || box(59, 84, -75, -10)) return 'tun';
    if (box(37, 42, 77, 90)) return 'des'; // 塔克拉玛干
    if (box(27, 40, 72, 103)) return 'mtn'; // 青藏高原、帕米尔
    if (box(-20, 10, -80, -74) || box(-38, -20, -72, -66)) return 'mtn'; // 安第斯
    if (box(44, 48, 6, 16)) return 'mtn'; // 阿尔卑斯
    if (box(15, 32, -17, 35) || box(12, 32, 35, 60) || box(24, 30, 68, 76) || box(39, 46, 90, 112)
      || box(-32, -19, 116, 142) || box(-29, -17, 12, 26) || box(-30, -18, -71, -68)
      || box(28, 38, -118, -104) || box(36, 42, -120, -112) || box(36, 46, 50, 66) || box(25, 35, 55, 70)) return 'des';
    if (box(37, 55, -122, -105)) return 'mtn'; // 落基山
    if (box(-15, 8, -79, -45) || box(-6, 6, 8, 30) || box(-25, -12, 43, 51) || box(-10, 20, 92, 155)
      || box(-18, -10, 142, 147) || box(5, 20, -95, -77)) return 'rain';
    if (a < 20 || box(-26, -15, 22, 36)) return 'sav';
    if (box(49, 59, -11, 2)) return 'tf'; // 英国、爱尔兰
    if (lat >= 52) return 'tai';
    if (box(42, 52, 30, 90) || box(45, 52, 90, 120) || box(30, 52, -105, -95) || box(-40, -28, -66, -56) || box(-55, -40, -75, -63)) return 'gr';
    return 'tf';
  }

  // land：点的地方是不是陆地（网页用 Geo.locate 判断）。want：'here' | 'wet'（附近的河湖）| 'sea'（附近的海）
  function regionAt(lat, lon, land, want = 'here') {
    const zone = zoneOf(lat, lon);
    let biome = !land || want === 'sea' ? 'sea' : want === 'wet' ? 'wet' : landBiome(lat, lon);
    if (zone === 'an') biome = 'sea'; // 南极：企鹅、海豹、磷虾都在海边
    return `${biome}-${zone}`;
  }

  function parseRegion(region) {
    const m = /^([a-z]+)-([a-z]{2})$/.exec(String(region || ''));
    if (!m || !BIOMES[m[1]] || !ZONES[m[2]]) return null;
    return { biome: m[1], zone: m[2] };
  }

  function regionName(region) {
    const r = parseRegion(region);
    return r ? `${ZONES[r.zone]}的${BIOMES[r.biome].name}` : '';
  }

  // ---------- 谁吃谁 ----------

  // 有没有可吃的植物、虫子、浮游生物
  function plantFood(sp, biome) {
    const kinds = DIETS[sp.diet].eats.filter(k => k !== 'carrion');
    return kinds.some(k => BIOMES[biome].food[k]);
  }
  // pred 能不能抓 prey（prey 可以是成年或幼崽，juvenile 让体型小一级）
  function canHunt(pred, prey, preyYoung = false, packBonus = 0) {
    if (pred === prey) return false;
    if (!['C', 'S', 'O', 'I'].includes(pred.diet)) return false;
    // preyYoung：true 或 1 是幼年（小一级），2 是刚出生（小两级）
    let preySize = prey.size - (preyYoung === true ? 1 : preyYoung || 0);
    const power = pred.size + packBonus;
    if (pred.diet === 'I') {
      if (!(prey.cls === 'i' || prey.cls === 'o' || (prey.cls === 'a' && prey.size === 1))) return false;
      if (preySize > Math.max(1, pred.size - 1) && !(pred.size >= 4)) return false;
      return preySize <= Math.max(1, pred.size);
    }
    // 水里的抓不到天上和陆地上的，陆地上的抓不到水里游的（能下水的才行），飞的只能从水面叼小鱼
    if (prey.move === 's' && pred.move === 'w') return false;
    if (prey.move === 's' && pred.move === 'f' && preySize > 2) return false;
    if (pred.move === 's' && (prey.move === 'f' || prey.move === 'w')) return false;
    if (prey.move === 'f' && pred.move !== 'f' && preySize > 1) return false;
    // 大型猛兽不追太小的动物（飞的猛禽也抓老鼠）
    if (pred.diet === 'C' && preySize < pred.size - (pred.move === 'f' ? 4 : 3)) return false;
    if (pred.diet === 'O') return preySize <= power - 2;
    if (pred.diet === 'S') return preySize <= power - 2;
    return preySize <= power;
  }

  // 这个区域里有哪些物种：生境对、大洲对，而且有东西吃
  const pools = {};
  function poolFor(region) {
    if (pools[region]) return pools[region];
    const r = parseRegion(region);
    if (!r) return [];
    let list = SPECIES.filter(sp => sp.biomes.includes(r.biome) && (sp.zones.includes('*') || sp.zones.includes(r.zone)));
    // 物种太少的地方，把同一种生境其他大洲的动物也请来（南极除外）
    if (list.length < 10 && r.zone !== 'an') {
      list = list.concat(SPECIES.filter(sp => sp.biomes.includes(r.biome) && !list.includes(sp)));
    }
    if (r.biome === 'sea') list = list.filter(sp => sp.move !== 'w');
    else if (r.biome !== 'wet') list = list.filter(sp => sp.move !== 's');
    // 吃肉的要有猎物，吃植物的要有植物
    for (let pass = 0; pass < 2; pass++) {
      list = list.filter(sp => plantFood(sp, r.biome) || list.some(prey => canHunt(sp, prey)));
    }
    pools[region] = list;
    return list;
  }

  // ---------- 地形：湖、河、食物点，由区域名决定，网页和服务器算出来一样 ----------

  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const terrains = {};
  function terrain(region) {
    if (terrains[region]) return terrains[region];
    const { biome } = parseRegion(region);
    const info = BIOMES[biome];
    const rand = rng(hash(region));
    const lakes = [];
    for (let i = 0; i < info.ponds; i++) {
      lakes.push({ x: 30 + rand() * (SIZE - 60), z: 30 + rand() * (SIZE - 60), r: 7 + rand() * 9 });
    }
    // 湿地：一条弯弯的大河从北流到南
    if (info.river) {
      for (let z = -10; z <= SIZE + 10; z += 8) {
        lakes.push({ x: SIZE / 2 + Math.sin(z / 37) * 38 + Math.sin(z / 13) * 8, z, r: 16 + Math.sin(z / 23) * 5 });
      }
    }
    const isWater = (x, z) => info.water || lakes.some(l => (x - l.x) ** 2 + (z - l.z) ** 2 < l.r * l.r);
    const nodes = [];
    for (const [kind, count] of Object.entries(info.food)) {
      for (let i = 0; i < count; i++) {
        let x, z, tries = 0;
        do {
          x = 6 + rand() * (SIZE - 12);
          z = 6 + rand() * (SIZE - 12);
          tries++;
          // 浮游生物在水里，其他的在岸上（海里全是水）
        } while (tries < 30 && !info.water && (kind === 'plankton') !== isWater(x, z));
        const max = kind === 'grass' ? 60 : kind === 'leaf' ? 80 : kind === 'plankton' ? 70 : 40;
        nodes.push({ id: nodes.length, kind, x, z, max, amt: max * (0.5 + rand() * 0.5), regrow: max / (kind === 'fruit' ? 120 : 70) });
      }
    }
    // 岩石、树只是装饰（网页画），位置也固定
    const deco = [];
    for (let i = 0; i < 70; i++) deco.push({ x: rand() * SIZE, z: rand() * SIZE, s: 0.6 + rand() * 1.4, k: rand() });
    terrains[region] = { lakes, nodes, deco, isWater, biome };
    return terrains[region];
  }

  // ---------- 小工具 ----------

  const DIRS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  function compass(dx, dz) {
    const angle = (Math.atan2(dx, -dz) * 180 / Math.PI + 360 + 22.5) % 360;
    return DIRS[Math.floor(angle / 45)];
  }
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const SEX = ['雄', '雌'];
  const where = (from, to) => {
    const dx = to.x - from.x, dz = to.z - from.z;
    const d = Math.hypot(dx, dz);
    return d < 4 ? '就在身边' : `${compass(dx, dz)} ${Math.round(d)} 米`;
  };

  // ---------- 世界 ----------

  class World {
    constructor(region) {
      this.region = region;
      const r = parseRegion(region);
      this.biome = r.biome;
      this.zone = r.zone;
      this.pool = poolFor(region);
      const t = terrain(region);
      this.lakes = t.lakes;
      this.isWater = t.isWater;
      this.nodes = t.nodes.map(n => ({ ...n }));
      this.carrion = []; // 尸体：{ id, x, z, amt, ttl }
      this.marks = []; // 留在地上的气味：{ sp, sex, from, key, x, z, until, info }
      this.ents = new Map();
      this.players = new Map(); // 玩家 id → { ent, inbox: [], stats }
      this.signals = []; // 这一步发出的信号，广播给附近的玩家画波纹
      this.nextId = 1;
      this.time = DAY * 0.3; // 从早上开始
      this.spawnClock = 0;
      for (let i = 0; i < BOTS; i++) this.spawnBot();
    }

    get night() {
      const phase = (this.time % DAY) / DAY;
      return phase > 0.7 || phase < 0.08;
    }

    // ---------- 出生 ----------

    spot(sp, near) {
      for (let i = 0; i < 60; i++) {
        const x = near ? clamp(near.x + (Math.random() - 0.5) * 8, 2, SIZE - 2) : 4 + Math.random() * (SIZE - 8);
        const z = near ? clamp(near.z + (Math.random() - 0.5) * 8, 2, SIZE - 2) : 4 + Math.random() * (SIZE - 8);
        if (this.canStand(sp, x, z)) return { x, z };
      }
      return near ? { x: near.x, z: near.z } : { x: SIZE / 2, z: SIZE / 2 };
    }

    canStand(sp, x, z) {
      if (x < 0 || z < 0 || x > SIZE || z > SIZE) return false;
      if (sp.move === 'f' || sp.move === 'a') return true;
      const water = this.isWater(x, z);
      return sp.move === 's' ? water : !water;
    }

    makeEnt(sp, { x, z, age, bot = true, parent = null }) {
      const ent = {
        id: this.nextId++, sp, x, z, h: Math.random() * Math.PI * 2, sex: Math.random() < 0.5 ? 0 : 1,
        age, life: sp.life * 60 * LIFE_SCALE * (0.9 + Math.random() * 0.2), mother: null, kids: null, food: 70 + Math.random() * 30, water: 80, hp: 100, energy: 100,
        bot, parent, tx: null, tz: null, run: false, target: null, act: null, eating: false,
        courted: new Map(), pregnant: null, cooldown: 0, attackCd: 0, signalCd: 0, aiCd: Math.random() * 2,
        alarmFrom: null, alarmUntil: 0, deterred: new Map(), knownFood: null, lastHit: null, brave: 0,
      };
      this.ents.set(ent.id, ent);
      return ent;
    }

    // 电脑动物：小动物多、大动物少，每种至少有几只
    spawnBot(edge = false) {
      if (!this.pool.length) return null;
      const counts = new Map();
      for (const e of this.ents.values()) counts.set(e.sp, (counts.get(e.sp) || 0) + 1);
      const weights = this.pool.map(sp => {
        const base = 7 - sp.size + (sp.social === 'g' || sp.social === 'c' ? 2 : 0);
        const predator = sp.diet === 'C' ? 0.5 : 1;
        const n = counts.get(sp) || 0;
        return Math.max(0.2, base * predator / (1 + n * 0.6));
      });
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      let sp = this.pool[0];
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) { sp = this.pool[i]; break; }
      }
      // 群居的就近扎堆
      const mates = [...this.ents.values()].filter(e => e.sp === sp);
      const near = (sp.social === 'g' || sp.social === 'c') && mates.length ? pick(mates) : null;
      let place = this.spot(sp, near);
      if (edge && !near) {
        const side = Math.floor(Math.random() * 4);
        const along = Math.random() * SIZE;
        const p = [{ x: 3, z: along }, { x: SIZE - 3, z: along }, { x: along, z: 3 }, { x: along, z: SIZE - 3 }][side];
        if (this.canStand(sp, p.x, p.z)) place = p;
      }
      const life = sp.life * 60 * LIFE_SCALE;
      return this.makeEnt(sp, { ...place, age: life * (0.12 + Math.random() * 0.55) });
    }

    // 玩家投胎：在这个区域随机挑一个物种。lifeKey 是网页存的钥匙，下次回来接着当这只
    addPlayer(pid, lifeKey) {
      if (lifeKey) {
        const old = [...this.ents.values()].find(e => e.lifeKey === lifeKey);
        if (old) {
          for (const [otherId, other] of this.players) if (other.ent === old) this.players.delete(otherId);
          old.bot = false;
          old.pid = pid;
          const player = { ent: old, inbox: [], stats: old.stats };
          this.players.set(pid, player);
          this.tell(player, '你回来了。离开的这段时间，本能替你照看着自己。', 'info');
          return old;
        }
      }
      // 投胎就是刚出生：哺乳动物和鸟生在妈妈身边，别的动物和几个兄弟姐妹一起孵出来
      const sp = pick(this.pool);
      let mother = null;
      if (cares(sp)) {
        const mothers = [...this.ents.values()].filter(o => o.sp === sp && o.sex === 1 && o.bot && this.adult(o) && !this.old(o));
        mother = mothers.length ? pick(mothers) : null;
        if (!mother) {
          const place = this.spot(sp);
          mother = this.makeEnt(sp, { ...place, age: sp.life * 60 * LIFE_SCALE * 0.3 });
          mother.sex = 1;
        }
        mother.food = Math.max(mother.food, 70);
      }
      const place = this.spot(sp, mother);
      const ent = this.makeEnt(sp, { ...place, age: 0, bot: false });
      if (mother) this.adopt(mother, ent);
      else if (litterOf(sp) >= 8) {
        for (let i = 0; i < 2 && this.ents.size < CAP; i++) this.makeEnt(sp, { ...this.spot(sp, ent), age: 0 });
      }
      ent.pid = pid;
      ent.lifeKey = lifeKey || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      ent.food = 80;
      ent.water = 90;
      ent.stats = { born: this.time, offspring: 0, kills: 0, signals: 0, mates: 0 };
      const player = { ent, inbox: [], stats: ent.stats };
      this.players.set(pid, player);
      if (mother) this.tell(player, `你出生了！妈妈就在身边，小地图上的蓝点就是她。刚出生走不快，跟紧她：她会喂你、护着你。`, 'birth', mother);
      else this.tell(player, `你${['f', 'i', 'o', 'a', 'r'].includes(sp.cls) ? '从卵里孵出来' : '出生'}了！没有父母照顾，一切靠自己。刚出生很弱，先躲着天敌找点吃的。`, 'birth', ent);
      return ent;
    }

    adopt(mother, kid) {
      kid.mother = mother.id;
      (mother.kids || (mother.kids = new Set())).add(kid.id);
    }

    // 玩家关了网页：这只动物交给电脑接着过日子
    removePlayer(pid) {
      const player = this.players.get(pid);
      if (!player) return;
      if (player.ent && this.ents.has(player.ent.id)) {
        player.ent.bot = true;
        player.ent.pid = null;
      }
      this.players.delete(pid);
    }

    tell(player, text, kind = 'info', at = null) {
      player.inbox.push({ text, kind, ...(at ? { x: Math.round(at.x), z: Math.round(at.z) } : {}) });
      if (player.inbox.length > 30) player.inbox.shift();
    }
    // once：同一件事（比如同一只鸟一直在唱）一段时间内只说一次
    tellEnt(ent, text, kind, at, once) {
      if (ent.bot || ent.pid === undefined || ent.pid === null) return;
      const player = this.players.get(ent.pid);
      if (!player) return;
      if (once) {
        const seen = player.seen || (player.seen = new Map());
        if (seen.get(once) > this.time) return;
        seen.set(once, this.time + 20);
        if (seen.size > 300) for (const [k, t] of seen) if (t < this.time) seen.delete(k);
      }
      this.tell(player, text, kind, at);
    }

    // ---------- 状态 ----------

    newborn(e) { return e.age < e.life * NEWBORN; }
    // 0 成年，1 幼年，2 刚出生：天敌眼里小几级
    youth(e) { return this.newborn(e) ? 2 : this.adult(e) ? 0 : 1; }
    stage(e) { return this.newborn(e) ? 'newborn' : !this.adult(e) ? 'young' : this.old(e) ? 'old' : 'adult'; }
    adult(e) { return e.age >= e.life * ADULT; }
    old(e) { return e.age >= e.life * OLD; }
    needsWater(e) {
      return this.biome !== 'sea' && e.sp.move !== 's' && e.sp.cls !== 'i' && e.sp.cls !== 'o' && e.sp.cls !== 'f';
    }
    ready(e) {
      return this.adult(e) && !this.old(e) && !e.pregnant && e.cooldown <= 0 && e.food > 35 && e.hp > 45
        && (!this.needsWater(e) || e.water > 30);
    }
    sense(e) {
      const base = 26 + e.sp.size * 6;
      const light = e.sp.nocturnal ? (this.night ? 1.2 : 0.75) : (this.night ? 0.55 : 1);
      return base * light * (this.biome === 'sea' ? 0.85 : 1);
    }
    // 同类成群时，捕猎能力加一级
    pack(e) {
      return e.packed || 0;
    }
    // 每步算一次：身边 12 米内有两只以上同类的群居动物
    countPacks() {
      const social = [...this.ents.values()].filter(e => e.sp.social === 'g' && ['C', 'O', 'S'].includes(e.sp.diet));
      for (const e of social) {
        let n = 0;
        for (const o of social) if (o !== e && o.sp === e.sp && dist2(o, e) < 144) n++;
        e.packed = n >= 2 ? 1 : 0;
      }
    }
    edible(pred, prey) {
      return canHunt(pred.sp, prey.sp, this.youth(prey), this.pack(pred)) && (pred.deterred.get(prey.id) || 0) < this.time;
    }
    reach(e) { return 1.2 + e.sp.size * 0.45; }
    speed(e) {
      let v = e.sp.speed * (e.run ? 1 : 0.55);
      if (this.newborn(e)) v *= cares(e.sp) ? 0.4 : 0.6;
      else if (!this.adult(e)) v *= 0.75;
      if (this.old(e)) v *= 0.7;
      if (e.hp < 30) v *= 0.7;
      return v;
    }

    // ---------- 玩家的操作 ----------

    input(pid, msg) {
      const player = this.players.get(pid);
      if (!player || !player.ent || !this.ents.has(player.ent.id)) return;
      const e = player.ent;
      const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);
      switch (msg.t) {
        case 'move': {
          const x = num(msg.x), z = num(msg.z);
          if (x === null || z === null) return;
          e.tx = clamp(x, 0, SIZE);
          e.tz = clamp(z, 0, SIZE);
          e.run = !!msg.run;
          e.target = null;
          e.act = null;
          break;
        }
        case 'stop':
          e.tx = e.tz = null;
          e.target = null;
          e.act = null;
          break;
        case 'run':
          e.run = !!msg.on;
          break;
        case 'target': {
          // 点了一只动物：吃得了就去抓，同类异性就去求偶，别的就走过去
          const o = this.ents.get(Number(msg.id));
          if (!o || o === e) return;
          e.target = o.id;
          e.act = msg.act === 'mate' || msg.act === 'hunt' || msg.act === 'groom' ? msg.act
            : o.sp === e.sp ? 'mate' : this.edible(e, o) ? 'hunt' : 'follow';
          e.tx = e.tz = null;
          if (e.act === 'mate') e.wantMate = this.time;
          if (e.act === 'hunt') e.run = true;
          break;
        }
        case 'signal':
          this.emit(e, String(msg.key || ''));
          break;
      }
    }

    // ---------- 信号 ----------

    emit(e, key) {
      const sig = SIGNALS[key];
      if (!sig || !e.sp.signals.includes(key) || e.signalCd > 0) return false;
      e.signalCd = 2.5;
      e.energy = Math.max(0, e.energy - 3);
      if (e.stats) e.stats.signals++;
      const range = sig.range * (sig.mod === 'light' && this.night ? 1.6 : 1) * (sig.mod === 'light' && !this.night ? 0.5 : 1);
      const event = { from: e.id, key, x: e.x, z: e.z, range, sp: e.sp.index };
      if (this.stepping) this.signals.push(event);
      else (this.carry || (this.carry = [])).push(event);
      // 报警、报食物时带上看到的天敌和食物
      if (sig.kind === 'alarm') event.threat = this.nearestThreat(e, this.sense(e) * 1.3);
      if (sig.kind === 'food') event.food = this.nearestFood(e, 60);
      if (sig.linger) {
        this.marks.push({ sp: e.sp, sex: e.sex, from: e.id, key, x: e.x, z: e.z, until: this.time + sig.linger, adult: this.adult(e), ready: this.ready(e), threat: event.threat, food: event.food });
      }
      for (const o of this.ents.values()) {
        if (o === e) continue;
        const d2 = dist2(o, e);
        if (o.sp === e.sp) {
          if (d2 <= range * range) this.hear(o, e, key, sig, event);
        } else if (d2 <= (range * MODS[sig.mod].eavesdrop) ** 2 && !sig.quiet) {
          this.overhear(o, e, key, sig, event);
        } else if (sig.kind === 'deter' && d2 <= range * range) {
          this.overhear(o, e, key, sig, event);
        }
      }
      return true;
    }

    // 同类收到信号
    hear(o, e, key, sig, event) {
      const sig2 = SIGNALS[key];
      const at = { x: e.x, z: e.z };
      const who = `${this.adult(e) ? '' : '小'}${SEX[e.sex]}${e.sp.name}`;
      if (sig.kind === 'attract' || sig.kind === 'bond') {
        if (o.sex !== e.sex && this.adult(e)) {
          const near = dist2(o, e) <= 9 * 9;
          o.courted.set(e.id, { t: this.time, score: (o.courted.get(e.id)?.score || 0) + (sig.kind === 'bond' && near ? 2 : 1) });
          this.tellEnt(o, `一只${who}在${sig2.name}（${where(o, e)}）${this.ready(e) ? '，它在发情期' : ''}`, 'mate', at, `${e.id}:${key}`);
          // 电脑动物：自己也想找对象，就朝它走过去
          if (o.bot && this.ready(o) && !o.target) o.target = e.id, o.act = 'mate';
        } else if (o.sex === e.sex && this.adult(o) && this.adult(e)) {
          this.tellEnt(o, `一只同性的${e.sp.name}在${sig2.name}，它在宣示：这一片有主了（${where(o, e)}）`, 'info', at, `${e.id}:${key}`);
        }
      } else if (sig.kind === 'alarm') {
        const threat = event.threat && this.ents.get(event.threat);
        o.alarmFrom = threat ? { x: threat.x, z: threat.z } : at;
        o.alarmUntil = this.time + 8;
        this.tellEnt(o, `同伴${sig2.name}！${threat ? `${threat.sp.name}来了（${where(o, threat)}）` : `危险（${where(o, e)}）`}`, 'alarm', threat || at, `alarm:${threat ? threat.id : e.id}:${Math.floor(this.time / 6)}`);
      } else if (sig.kind === 'contact') {
        this.tellEnt(o, `同伴的${sig2.name}：它在${where(o, e)}`, 'contact', at, `${e.id}:${key}`);
        if (o.bot && !o.target && Math.random() < 0.4 && dist2(o, e) > 400) { o.tx = e.x; o.tz = e.z; }
      } else if (sig.kind === 'food') {
        const food = event.food;
        if (food) {
          o.knownFood = food;
          this.tellEnt(o, `同伴用${sig2.name}告诉你：${FOOD[food.kind] ? (this.biome === 'sea' && FOOD[food.kind].sea) || FOOD[food.kind].name : '吃的'}在${where(o, food)}`, 'food', food);
        }
      } else if (sig.kind === 'deter') {
        if (o.sex === e.sex && this.adult(o)) this.tellEnt(o, `一只${who}冲你${sig2.name}，别靠近它`, 'info', at);
      }
    }

    // 别的物种听到、看到：天敌循声而来，猎物听懂了警报也会跑，威吓和警戒色吓退天敌
    overhear(o, e, key, sig, event) {
      const at = { x: e.x, z: e.z };
      if (sig.kind === 'deter') {
        const scary = key === 'warn' || e.sp.size + 1 >= o.sp.size;
        if (scary && canHunt(o.sp, e.sp, this.youth(e), 1)) {
          o.deterred.set(e.id, this.time + (key === 'warn' ? 25 : 10));
          if (o.target === e.id && o.act === 'hunt') { o.target = null; o.act = null; }
          this.tellEnt(o, `${e.sp.name}冲你${sig.name}，${key === 'warn' ? '它有毒或者会伤人，最好别碰' : '看起来不好惹'}`, 'info', at);
        }
        return;
      }
      if (sig.kind === 'alarm' && !canHunt(o.sp, e.sp)) {
        // 不同物种也听得懂警报
        const threat = event.threat && this.ents.get(event.threat);
        if (threat && canHunt(threat.sp, o.sp)) {
          o.alarmFrom = { x: threat.x, z: threat.z };
          o.alarmUntil = this.time + 6;
          this.tellEnt(o, `听到${e.sp.name}的警报：附近有${threat.sp.name}（${where(o, threat)}）`, 'alarm', threat, `alarm:${threat.id}:${Math.floor(this.time / 6)}`);
        }
        return;
      }
      if (this.edible(o, e) && o.food < 75) {
        this.tellEnt(o, `听到猎物的动静：${e.sp.name}在${SIGNALS[key].name}（${where(o, e)}）`, 'prey', at, `${e.id}:${key}`);
        if (o.bot && !o.target && o.food < 80) { o.target = e.id; o.act = 'hunt'; }
      }
    }

    nearestThreat(e, radius) {
      let best = null, bd = radius * radius;
      for (const o of this.ents.values()) {
        if (o === e || !this.edible(o, e)) continue;
        const d = dist2(o, e);
        if (d < bd) { bd = d; best = o.id; }
      }
      return best;
    }

    nearestFood(e, radius, kinds = DIETS[e.sp.diet].eats) {
      let best = null, bd = radius * radius;
      for (const n of this.nodes) {
        if (!kinds.includes(n.kind) || n.amt < 6) continue;
        const d = dist2(n, e);
        if (d < bd) { bd = d; best = { kind: n.kind, x: n.x, z: n.z }; }
      }
      if (kinds.includes('carrion')) {
        for (const c of this.carrion) {
          const d = dist2(c, e);
          if (d < bd) { bd = d; best = { kind: 'carrion', x: c.x, z: c.z }; }
        }
      }
      return best;
    }

    nearestWater(e) {
      let best = null, bd = Infinity;
      for (const l of this.lakes) {
        const dx = e.x - l.x, dz = e.z - l.z;
        const d = Math.hypot(dx, dz);
        const edge = d - l.r;
        if (edge < bd) {
          bd = edge;
          const k = d > 0.01 ? (l.r - 0.5) / d : 0;
          best = { x: l.x + dx * k, z: l.z + dz * k, d: Math.max(0, edge) };
        }
      }
      return best;
    }

    // ---------- 一步 ----------

    step(dt = TICK) {
      this.time += dt;
      // 两步之间玩家发的信号也要发出去（emit 在 step 外面时先放在 carry 里）
      this.signals = this.carry || [];
      this.carry = [];
      this.stepping = true;
      for (const n of this.nodes) n.amt = Math.min(n.max, n.amt + n.regrow * dt);
      this.carrion = this.carrion.filter(c => (c.ttl -= dt) > 0 && c.amt > 1);
      this.marks = this.marks.filter(m => m.until > this.time);
      this.countPacks();
      for (const e of [...this.ents.values()]) {
        if (!this.ents.has(e.id)) continue;
        this.live(e, dt);
        if (!this.ents.has(e.id)) continue;
        if (e.bot) this.think(e, dt);
        this.act(e, dt);
      }
      // 电脑动物不够了，从地图边上来几只
      this.spawnClock += dt;
      if (this.spawnClock > 4) {
        this.spawnClock = 0;
        const bots = [...this.ents.values()].filter(e => e.bot).length;
        const want = Math.max(20, BOTS - this.players.size * 3);
        if (bots < want && this.ents.size < CAP) this.spawnBot(true);
      }
      this.stepping = false;
    }

    live(e, dt) {
      e.age += dt;
      e.cooldown -= dt;
      e.attackCd -= dt;
      e.signalCd -= dt;
      const size = e.sp.size;
      e.food -= dt * 100 / (170 + 55 * size) * (e.run ? 1.6 : 1);
      if (this.needsWater(e)) e.water -= dt * 100 / (230 + 60 * size) * (this.biome === 'des' ? 1.4 : 1);
      else e.water = 100;
      if (e.run) {
        e.energy -= dt * 9;
        if (e.energy <= 0) { e.run = false; this.tellEnt(e, '跑不动了，歇一歇再跑。', 'info'); }
      } else e.energy = Math.min(100, e.energy + dt * 6);
      if (e.food <= 0 || e.water <= 0) e.hp -= dt * 2;
      else if (e.food > 25 && e.water > 25) e.hp = Math.min(100, e.hp + dt * 1.2);
      // 吃奶、等妈妈喂：没成年、待在妈妈身边就不太会饿
      if (e.mother && !this.adult(e)) {
        const mom = this.ents.get(e.mother);
        if (!mom) e.mother = null;
        else if (dist2(mom, e) < 64 && mom.food > 20) {
          const share = dt * (this.newborn(e) ? 1.6 : 0.7);
          e.food = Math.min(100, e.food + share);
          if (e.sp.cls === 'm') e.water = Math.min(100, e.water + share * 0.8);
          mom.food -= share * 0.3;
        }
      }
      e.food = Math.max(0, e.food);
      e.water = Math.max(0, e.water);
      // 怀孕：时候到了生下一窝
      if (e.pregnant && this.time >= e.pregnant.due) this.birth(e);
      if (e.hp <= 0) return this.die(e, e.lastHit && this.time - e.lastHit.t < 3 ? `被${e.lastHit.name}咬死了` : e.water <= 0 ? '渴死了' : '饿死了', e.lastHit);
      if (e.age >= e.life) return this.die(e, '寿终正寝');
      // 闻到地上的气味
      if (!e.bot && Math.random() < dt) {
        for (const m of this.marks) {
          if (m.sp !== e.sp || m.from === e.id || dist2(m, e) > (SIGNALS[m.key].range ** 2)) continue;
          if (m.smelled && m.smelled.has(e.id)) continue;
          (m.smelled || (m.smelled = new Set())).add(e.id);
          const ago = Math.round(SIGNALS[m.key].linger - (m.until - this.time));
          const kind = SIGNALS[m.key].kind;
          if (kind === 'attract') {
            this.tellEnt(e, `闻到一只${SEX[m.sex]}性同类 ${ago} 秒前留下的${SIGNALS[m.key].name}${m.sex !== e.sex && m.ready ? '，它在发情期' : ''}`, 'mate', m);
            if (m.sex !== e.sex) e.courted.set(m.from, { t: this.time, score: (e.courted.get(m.from)?.score || 0) + 1 });
          } else if (kind === 'alarm') this.tellEnt(e, `闻到同类留下的报警信息素：这里刚出过事`, 'alarm', m);
          else if (kind === 'food' && m.food) { e.knownFood = m.food; this.tellEnt(e, `顺着同类的踪迹信息素，吃的在${where(e, m.food)}`, 'food', m.food); }
        }
      }
    }

    die(e, cause, hit) {
      this.ents.delete(e.id);
      // 留下尸体，食腐的、吃肉的都能来吃
      this.carrion.push({ id: `c${e.id}`, x: e.x, z: e.z, amt: 12 * e.sp.size ** 1.6, ttl: 240 });
      if (e.pid !== undefined && e.pid !== null && !e.bot) {
        const player = this.players.get(e.pid);
        if (player) {
          player.died = {
            sp: e.sp.key, name: e.sp.name, sex: e.sex, cause, lived: Math.round(this.time - e.stats.born),
            offspring: e.stats.offspring, kills: e.stats.kills, signals: e.stats.signals, mates: e.stats.mates,
          };
          player.ent = null;
        }
      }
    }

    birth(mother) {
      const sp = mother.sp;
      const litter = mother.pregnant.litter;
      const father = this.ents.get(mother.pregnant.father);
      const shown = Math.min(sp.size >= 5 ? 1 : 3, litter);
      for (let i = 0; i < shown; i++) {
        if (this.ents.size >= CAP) break;
        const place = this.spot(sp, mother);
        const kid = this.makeEnt(sp, { ...place, age: 0, parent: mother.pid || mother.pregnant.fatherPid || mother.lineage || null });
        if (cares(sp)) this.adopt(mother, kid);
      }
      for (const parent of [mother, father]) {
        if (parent && parent.stats) parent.stats.offspring += litter;
      }
      this.tellEnt(mother, `你生下了${litter > 1 ? ` ${litter} 个` : '一个'}孩子！${litter > shown ? '（地图上只画出几个）' : ''}`, 'birth', mother);
      if (father && !father.bot) this.tellEnt(father, `你的孩子出生了，一共 ${litter} 个。`, 'birth', mother);
      mother.pregnant = null;
      mother.cooldown = 45;
    }

    mate(a, b) {
      const female = a.sex === 1 ? a : b, male = a.sex === 1 ? b : a;
      const gestation = clamp(female.life * 0.03, 40, 300);
      female.pregnant = { due: this.time + gestation, father: male.id, fatherPid: male.pid || null, litter: litterOf(female.sp) };
      male.cooldown = 50;
      female.food -= 10;
      for (const e of [a, b]) {
        if (e.stats) e.stats.mates++;
        e.courted.clear();
        e.wantMate = null;
        e.target = null;
        e.act = null;
      }
      this.tellEnt(female, `交配成功！大约 ${Math.round(gestation)} 秒后生产，这段时间吃饱喝足、躲开天敌。`, 'birth', female);
      this.tellEnt(male, '交配成功！你的孩子会在母亲那里出生。', 'birth', female);
    }

    // 求偶：两只成年、异性、都在发情期。对方是玩家要双方都点（20 秒内）；电脑动物要先被你的信号打动
    tryMate(e, o) {
      const stop = text => {
        e.target = null; e.act = null;
        if (text) this.tellEnt(e, text, 'info', null, `mate:${o.id}:${text}`);
      };
      if (o.sp !== e.sp) return stop('不是同类，不能交配。');
      if (o.sex === e.sex) return stop('你们是同性。');
      if (!this.adult(e)) return stop('你还没成年。');
      if (!this.ready(e)) return stop(e.pregnant ? '你已经怀孕了。' : e.cooldown > 0 ? '刚交配过，过一会儿再说。' : '你太饿、太渴或者受了伤，先照顾好自己。');
      if (!this.ready(o)) return stop(`对方现在不在发情期（${!this.adult(o) ? '还没成年' : o.pregnant ? '已经怀孕' : '状态不好或刚交配过'}）。`);
      // 对方刚才也想和你交配
      if (o.wantMate && this.time - o.wantMate < 20 && o.wantTarget === e.id) return this.mate(e, o);
      if (!o.bot) {
        e.wantMate = this.time;
        e.wantTarget = o.id;
        this.tellEnt(o, `一只${SEX[e.sex]}${e.sp.name}想和你交配（${where(o, e)}），20 秒内点它就能答应。`, 'mate', e, `want:${e.id}`);
        return stop(e.bot ? '' : '对方也是玩家，等它答应。');
      }
      const score = o.courted.get(e.id)?.score || 0;
      if (score >= 2 || (score >= 1 && Math.random() < 0.6)) return this.mate(e, o);
      const keys = e.sp.signals.filter(k => ['attract', 'bond'].includes(SIGNALS[k].kind)).map(k => SIGNALS[k].name);
      return stop(e.bot ? '' : `对方没理你。先对它${keys.join('、')}打动它，再试一次。`);
    }

    attack(e, o) {
      if (e.attackCd > 0) return;
      e.attackCd = 1;
      const power = e.sp.size + this.pack(e) + (this.adult(e) ? 0 : -1);
      const prey = o.sp.size - this.youth(o);
      const dmg = clamp(28 * Math.pow(Math.max(1, power) / Math.max(1, prey), 0.8), 10, 90);
      o.hp -= dmg;
      o.lastHit = { t: this.time, name: e.sp.name, id: e.id };
      o.alarmFrom = { x: e.x, z: e.z };
      o.alarmUntil = this.time + 6;
      if (o.bot) { o.run = true; if (o.sp.signals.includes('alarmS')) this.emit(o, 'alarmS'); }
      this.tellEnt(o, `${e.sp.name}在咬你！快跑！`, 'alarm', e, `bite:${e.id}:${Math.floor(this.time / 4)}`);
      // 有毒、带刺的猎物会反伤
      if (o.sp.signals.includes('warn')) {
        e.hp -= 22;
        e.lastHit = { t: this.time, name: o.sp.name, id: o.id };
        this.tellEnt(e, `${o.sp.name}有毒（或带刺），你受伤了。`, 'alarm', o);
      }
      if (o.hp <= 0) {
        if (e.stats) e.stats.kills++;
        this.tellEnt(e, `你抓到了${o.sp.name}，快吃吧。`, 'food', o);
        this.die(o, `被${e.sp.name}咬死了`, o.lastHit);
        e.target = null; e.act = null; e.run = false;
      }
    }

    // 吃、喝：停在食物旁边就会自己吃
    graze(e, dt) {
      e.eating = false;
      const reach = this.reach(e) + 1.5;
      if (e.food < 97) {
        const eats = DIETS[e.sp.diet].eats;
        let fed = false;
        for (const c of this.carrion) {
          if (!eats.includes('carrion') || dist2(c, e) > (reach + 1) ** 2) continue;
          const bite = Math.min(c.amt, dt * 14);
          c.amt -= bite;
          e.food = Math.min(100, e.food + bite * (e.sp.diet === 'O' ? 0.8 : 1.1));
          fed = true;
          break;
        }
        if (!fed) {
          for (const n of this.nodes) {
            if (!eats.includes(n.kind) || n.amt < 1 || dist2(n, e) > reach * reach) continue;
            const bite = Math.min(n.amt, dt * (4 + e.sp.size * 1.5));
            n.amt -= bite;
            e.food = Math.min(100, e.food + bite * (12 / (6 + e.sp.size * 2)) * 1.4);
            fed = true;
            break;
          }
        }
        e.eating = fed;
      }
      if (this.needsWater(e) && e.water < 97) {
        const w = this.nearestWater(e);
        if (w && w.d < reach) {
          e.water = Math.min(100, e.water + dt * 25);
          e.eating = true;
        }
      }
    }

    moveToward(e, x, z, dt, stopAt = 0.3) {
      const dx = x - e.x, dz = z - e.z;
      const d = Math.hypot(dx, dz);
      if (d <= stopAt) return true;
      const step = Math.min(d - stopAt * 0.5, this.speed(e) * dt);
      const nx = e.x + dx / d * step, nz = e.z + dz / d * step;
      e.h = Math.atan2(dx, dz);
      if (this.canStand(e.sp, nx, nz)) {
        e.x = nx; e.z = nz;
      } else if (this.canStand(e.sp, nx, e.z)) e.x = nx;
      else if (this.canStand(e.sp, e.x, nz)) e.z = nz;
      else return true; // 被水或岸挡住了
      return false;
    }

    act(e, dt) {
      if (e.target) {
        const o = this.ents.get(e.target);
        if (!o) { e.target = null; e.act = null; }
        else {
          const reach = this.reach(e) + this.reach(o) * 0.5;
          const d = Math.sqrt(dist2(e, o));
          if (e.act === 'hunt' && !this.edible(e, o)) { e.target = null; e.act = null; e.run = false; }
          else if (d > reach) this.moveToward(e, o.x, o.z, dt, reach * 0.8);
          else if (e.act === 'hunt') this.attack(e, o);
          else if (e.act === 'mate') this.tryMate(e, o);
          else if (e.act === 'groom') { e.target = null; e.act = null; }
          if (e.target && d > (e.bot ? 90 : 160)) { e.target = null; e.act = null; }
        }
      } else if (e.tx !== null && e.tx !== undefined) {
        if (this.moveToward(e, e.tx, e.tz, dt)) { e.tx = e.tz = null; if (!e.bot) e.run = false; }
      }
      this.graze(e, dt);
    }

    // ---------- 电脑动物 ----------

    think(e, dt) {
      e.aiCd -= dt;
      if (e.kids && this.guard(e)) return;
      // 逃命最要紧：每步都看
      const threatId = this.nearestThreat(e, this.sense(e) * (e.alarmUntil > this.time ? 1.3 : 0.8));
      const threat = threatId && this.ents.get(threatId);
      if (threat || e.alarmUntil > this.time) {
        const from = threat || e.alarmFrom;
        if (from) {
          if (threat && e.signalCd <= 0 && Math.random() < 0.25) {
            const key = e.sp.signals.find(k => SIGNALS[k].kind === 'alarm')
              || (e.sp.signals.find(k => SIGNALS[k].kind === 'deter'));
            if (key) this.emit(e, key);
          }
          const dx = e.x - from.x, dz = e.z - from.z;
          const d = Math.hypot(dx, dz) || 1;
          e.target = null; e.act = null;
          e.tx = clamp(e.x + dx / d * 25, 2, SIZE - 2);
          e.tz = clamp(e.z + dz / d * 25, 2, SIZE - 2);
          e.run = e.energy > 15;
          return;
        }
      }
      if (e.aiCd > 0) return;
      e.aiCd = 0.8 + Math.random() * 0.8;
      if (e.target && this.ents.has(e.target)) return;
      e.run = false;
      // 渴了找水
      if (this.needsWater(e) && e.water < 45) {
        const w = this.nearestWater(e);
        if (w) { e.tx = w.x; e.tz = w.z; return; }
      }
      // 饿了：吃肉的去抓，吃草的去找草
      if (e.food < 65) {
        if (['C', 'S', 'O', 'I'].includes(e.sp.diet) && (e.sp.diet === 'C' || e.food < 45)) {
          let best = null, bd = this.sense(e) ** 2;
          for (const o of this.ents.values()) {
            if (o === e || !this.edible(e, o)) continue;
            const d = dist2(o, e) * (o.bot ? 1 : 1.5) * (this.adult(o) ? 1 : 0.6);
            if (d < bd) { bd = d; best = o; }
          }
          if (best && (e.sp.diet === 'C' || !this.nearestFood(e, 30))) {
            e.target = best.id; e.act = 'hunt'; e.run = true;
            return;
          }
        }
        const food = this.nearestFood(e, this.sense(e) * 2.5) || e.knownFood;
        if (food) {
          e.tx = food.x; e.tz = food.z;
          if (e.knownFood && Math.hypot(food.x - e.x, food.z - e.z) < 3) e.knownFood = null;
          if (e.signalCd <= 0 && e.sp.social !== 's' && Math.random() < 0.15) {
            const key = e.sp.signals.find(k => SIGNALS[k].kind === 'food');
            if (key) this.emit(e, key);
          }
          return;
        }
      }
      // 发情期：发信号找对象
      if (this.ready(e)) {
        let mate = null, bd = (this.sense(e) * 2.2) ** 2;
        for (const o of this.ents.values()) {
          if (o.sp !== e.sp || o.sex === e.sex || !this.ready(o)) continue;
          const d = dist2(o, e);
          if (d < bd) { bd = d; mate = o; }
        }
        if (e.signalCd <= 0 && Math.random() < 0.35) {
          const keys = e.sp.signals.filter(k => ['attract', 'bond'].includes(SIGNALS[k].kind));
          const close = mate && bd < 15 * 15;
          const key = (close && keys.find(k => SIGNALS[k].kind === 'bond')) || keys.find(k => SIGNALS[k].kind === 'attract') || keys[0];
          if (key) this.emit(e, key);
        }
        if (mate && (mate.bot || !(e.wantMate && this.time - e.wantMate < 25))) {
          if (mate.bot && bd < 9) {
            // 两只电脑动物见面就算互相打动了
            e.courted.set(mate.id, { t: this.time, score: 2 });
            mate.courted.set(e.id, { t: this.time, score: 2 });
          }
          e.target = mate.id; e.act = 'mate';
          return;
        }
      }
      // 群居的别走散
      if (e.sp.social === 'g' || e.sp.social === 'c') {
        let cx = 0, cz = 0, n = 0;
        for (const o of this.ents.values()) {
          if (o === e || o.sp !== e.sp || dist2(o, e) > 60 * 60) continue;
          cx += o.x; cz += o.z; n++;
        }
        if (n && Math.random() < 0.5) {
          e.tx = clamp(cx / n + (Math.random() - 0.5) * 12, 2, SIZE - 2);
          e.tz = clamp(cz / n + (Math.random() - 0.5) * 12, 2, SIZE - 2);
          if (e.signalCd <= 0 && Math.random() < 0.08) {
            const key = e.sp.signals.find(k => SIGNALS[k].kind === 'contact');
            if (key) this.emit(e, key);
          }
          return;
        }
      }
      // 随便逛逛
      if (e.tx === null || e.tx === undefined || Math.random() < 0.3) {
        e.tx = clamp(e.x + (Math.random() - 0.5) * 40, 2, SIZE - 2);
        e.tz = clamp(e.z + (Math.random() - 0.5) * 40, 2, SIZE - 2);
      }
    }

    // 妈妈护崽：孩子被追就冲上去吓走天敌（体型差不多才吓得走），孩子走远了就回去找它
    guard(e) {
      let near = null, nd = Infinity;
      for (const id of e.kids) {
        const kid = this.ents.get(id);
        if (!kid || this.adult(kid)) { e.kids.delete(id); continue; }
        // 有没有天敌盯上了孩子
        for (const o of this.ents.values()) {
          if (o.target !== kid.id || o.act !== 'hunt' || dist2(o, e) > 30 * 30) continue;
          if (e.attackCd > 0 || e.guardCd > this.time) continue;
          e.guardCd = this.time + 2;
          const key = e.sp.signals.find(k => SIGNALS[k].kind === 'deter');
          if (key && e.signalCd <= 0) this.emit(e, key);
          e.tx = o.x; e.tz = o.z; e.run = true;
          const odds = clamp(0.45 + 0.2 * (e.sp.size - o.sp.size), 0.08, 0.95);
          if (Math.random() < odds) {
            o.deterred.set(kid.id, this.time + 20);
            o.deterred.set(e.id, this.time + 20);
            o.target = null; o.act = null; o.run = false;
            o.alarmFrom = { x: e.x, z: e.z }; o.alarmUntil = this.time + 4;
            this.tellEnt(kid, `妈妈冲上去把${o.sp.name}赶走了！`, 'contact', e);
            this.tellEnt(o, `${e.sp.name}妈妈护着孩子冲过来，你退开了。`, 'info', e);
          } else this.tellEnt(kid, `妈妈想赶走${o.sp.name}，可它太凶了——快跑！`, 'alarm', o, `guard:${o.id}`);
          return true;
        }
        if (!kid.bot && kid.alarmUntil > this.time && dist2(kid, e) < 40 * 40) {
          e.tx = kid.x; e.tz = kid.z;
          return true;
        }
        const d = dist2(kid, e);
        if (d < nd) { nd = d; near = kid; }
      }
      if (!e.kids.size) { e.kids = null; return false; }
      // 孩子是玩家：别离它太远；是电脑：不时回头看看
      if (near && nd > (near.bot ? 14 * 14 : 7 * 7) && !(this.nearestThreat(e, this.sense(e) * 0.6))) {
        e.target = null; e.act = null;
        e.tx = near.x + (Math.random() - 0.5) * 3;
        e.tz = near.z + (Math.random() - 0.5) * 3;
        e.run = nd > 30 * 30;
        return true;
      }
      return false;
    }

    // ---------- 发给玩家的 ----------

    // 自己的状态、附近的动物（id、物种、x、z、朝向、状态位、性别）、附近吃剩多少的食物点、刚发的信号
    snapshot(pid) {
      const player = this.players.get(pid);
      if (!player) return null;
      const e = player.ent;
      const out = { t: 's', time: Math.round(this.time * 10) / 10, night: this.night };
      if (player.inbox.length) { out.ev = player.inbox; player.inbox = []; }
      if (player.died) {
        out.died = player.died;
        player.died = null;
        return out;
      }
      if (!e) return out;
      out.me = {
        id: e.id, food: Math.round(e.food), water: Math.round(e.water), hp: Math.round(e.hp), energy: Math.round(e.energy),
        age: Math.round(e.age), life: Math.round(e.life), adult: this.adult(e), old: this.old(e), ready: this.ready(e), stage: this.stage(e),
        mother: e.mother && this.ents.has(e.mother) ? e.mother : null,
        pregnant: e.pregnant ? Math.max(0, Math.round(e.pregnant.due - this.time)) : null, run: e.run,
        offspring: e.stats.offspring, kills: e.stats.kills, target: e.target, act: e.act, signalCd: Math.max(0, Math.round(e.signalCd * 10) / 10),
      };
      const v2 = VIEW * VIEW;
      out.ents = [];
      for (const o of this.ents.values()) {
        if (dist2(o, e) > v2) continue;
        const flags = (this.adult(o) ? 0 : 1) | (o.pregnant ? 2 : 0) | (o.run ? 8 : 0) | (o.eating ? 16 : 0)
          | (this.ready(o) ? 32 : 0) | (!o.bot ? 64 : 0) | (o.parent && o.parent === pid ? 128 : 0)
          | (o.target === e.id && o.act === 'hunt' ? 256 : 0) | (o.hp < 40 ? 512 : 0)
          | (this.newborn(o) ? 1024 : 0) | (o.id === e.mother ? 2048 : 0);
        out.ents.push([o.id, o.sp.index, Math.round(o.x * 10) / 10, Math.round(o.z * 10) / 10, Math.round(o.h * 100) / 100, flags, o.sex]);
      }
      out.nodes = [];
      for (const n of this.nodes) if (dist2(n, e) < v2) out.nodes.push([n.id, Math.round(n.amt / n.max * 100)]);
      out.carrion = this.carrion.filter(c => dist2(c, e) < v2).map(c => [c.id, Math.round(c.x), Math.round(c.z), Math.round(c.amt)]);
      out.sig = this.signals.filter(s => dist2(s, e) < (s.range + VIEW) ** 2).map(s => [s.from, s.key, Math.round(s.x), Math.round(s.z), Math.round(s.range)]);
      return out;
    }

    welcome(pid) {
      const player = this.players.get(pid);
      const e = player && player.ent;
      if (!e) return null;
      return {
        t: 'you', id: e.id, sp: e.sp.key, sex: e.sex, region: this.region, lifeKey: e.lifeKey,
        players: this.players.size, species: this.pool.length,
      };
    }
  }

  return {
    SIZE, TICK, DAY, VIEW, LIFE_SCALE, NEWBORN, ADULT, OLD, cares, World, zoneOf, landBiome, regionAt, parseRegion, regionName, poolFor, terrain, canHunt, compass,
    SPECIES, BY_KEY, SIGNALS, MODS, BIOMES, FOOD, ZONES, DIETS, data: D,
  };
});
