'use strict';

const PLAYER = 0;
const SPRITES = {};

const G = {
  time: 0,
  speed: 1,
  paused: false,
  over: false,
  nations: [],
  rel: [],        // rel[a][b] friendliness -100..100 (symmetric)
  status: [],     // status[a][b] 'peace' | 'war' | 'ally'
  warScore: [],   // warScore[a][b] auto-resolve progress of a against b
  territories: [],
  units: [],
  buildings: [],
  trees: [],
  rocks: [],
  pigs: [],
  floaters: [],
  arrows: [],
  byId: new Map(),
  regrow: [],
  bgDirty: true,
};

let NEXT_ID = 1;

// ---------- math helpers ----------
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------- territories ----------
function territoryAt(x, y) {
  let best = 0, bd = Infinity;
  for (const t of G.territories) {
    const d = dist2(x, y, t.x, t.y);
    if (d < bd) { bd = d; best = t.id; }
  }
  return best;
}
const ownerAt = (x, y) => G.territories[territoryAt(x, y)].owner;

function inPond(x, y, pad = 0) {
  for (const t of G.territories) {
    const p = t.pond;
    if (dist2(x, y, p.x, p.y) < (p.r + pad) ** 2) return p;
  }
  return null;
}

function nearestPond(x, y) {
  let best = null, bd = Infinity;
  for (const t of G.territories) {
    const d = Math.hypot(x - t.pond.x, y - t.pond.y) - t.pond.r;
    if (d < bd) { bd = d; best = t.pond; }
  }
  return { pond: best, edgeDist: bd };
}

function randomPointInTerritory(tid, minFromBase = 0, tries = 200) {
  const t = G.territories[tid];
  for (let i = 0; i < tries; i++) {
    const x = rand(40, CFG.WORLD_W - 40), y = rand(40, CFG.WORLD_H - 40);
    if (territoryAt(x, y) !== tid) continue;
    if (Math.hypot(x - t.x, y - t.y) < minFromBase) continue;
    if (inPond(x, y, 25)) continue;
    return { x, y };
  }
  return { x: t.x + rand(-200, 200), y: t.y + rand(-200, 200) };
}

// ---------- nations ----------
function initNations() {
  const strategies = ['conquest', 'balanced', 'diplomacy', 'conquest', 'diplomacy'];
  for (let i = strategies.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [strategies[i], strategies[j]] = [strategies[j], strategies[i]];
  }
  let botIndex = 0;
  G.nations = NATION_DEFS.map((d, i) => ({
    id: i,
    name: d.name,
    color: d.color,
    rgb: hexToRgb(d.color),
    isPlayer: !!d.player,
    aggression: d.aggression ?? 0.5,
    greed: d.player ? 0 : rand(0, 1),
    alive: true,
    res: { ...CFG.START_RES },
    baseId: 0,
    cooldowns: {},
    ai: d.player ? null : (() => {
      const strategy = strategies[botIndex++];
      return { strategy, waveSize: AI_STRATEGIES[strategy].waveSize, nextThink: Math.random() * 2, attacking: false };
    })(),
  }));
  const n = G.nations.length;
  G.rel = [...Array(n)].map(() => Array(n).fill(0));
  G.status = [...Array(n)].map(() => Array(n).fill('peace'));
  G.warScore = [...Array(n)].map(() => Array(n).fill(0));
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const v = a === PLAYER ? rand(-10, 25) : rand(-35, 40);
      G.rel[a][b] = G.rel[b][a] = Math.round(v);
    }
  }
}

const food = n => n.res.fish + n.res.meat;

function canAfford(n, cost) {
  for (const k in cost) {
    if (k === 'food') { if (food(n) < cost.food) return false; }
    else if ((n.res[k] || 0) < cost[k]) return false;
  }
  return true;
}

function pay(n, cost) {
  for (const k in cost) {
    if (k === 'food') {
      let need = cost.food;
      const f = Math.min(n.res.fish, need); n.res.fish -= f; need -= f;
      n.res.meat -= need;
    } else n.res[k] -= cost[k];
  }
}

function costText(cost) {
  return Object.entries(cost).map(([k, v]) => `${v}${RES_ICONS[k]}`).join(' ');
}

function setRel(a, b, v) {
  v = clamp(v, -100, 100);
  G.rel[a][b] = G.rel[b][a] = v;
}
const addRel = (a, b, d) => setRel(a, b, G.rel[a][b] + d);

function setStatus(a, b, s) {
  G.status[a][b] = G.status[b][a] = s;
  if (s !== 'war') G.warScore[a][b] = G.warScore[b][a] = 0;
}

const atWar = (a, b) => a !== b && G.status[a][b] === 'war';
// Physical fights only happen when the player is involved; bot-vs-bot wars are auto-resolved.
const canFight = (a, b) => atWar(a, b) && (a === PLAYER || b === PLAYER);

// ---------- world generation ----------
function genWorld() {
  G.territories = [];
  const cw = CFG.WORLD_W / CFG.COLS, ch = CFG.WORLD_H / CFG.ROWS;
  const order = [0, 1, 2, 3, 4, 5].sort(() => Math.random() - 0.5);
  let i = 0;
  for (let r = 0; r < CFG.ROWS; r++) {
    for (let c = 0; c < CFG.COLS; c++) {
      G.territories.push({
        id: i,
        x: (c + 0.5) * cw + rand(-cw * 0.12, cw * 0.12),
        y: (r + 0.5) * ch + rand(-ch * 0.1, ch * 0.1),
        owner: order[i],
        home: order[i],
        pond: null,
      });
      i++;
    }
  }
  for (const t of G.territories) {
    for (let k = 0; k < 300; k++) {
      const a = rand(0, Math.PI * 2), d = rand(230, 330), r = rand(55, 80);
      const px = t.x + Math.cos(a) * d, py = t.y + Math.sin(a) * d;
      let ok = px > r + 20 && py > r + 20 && px < CFG.WORLD_W - r - 20 && py < CFG.WORLD_H - r - 20;
      for (let s = 0; ok && s < 12; s++) {
        const sa = s / 12 * Math.PI * 2;
        if (territoryAt(px + Math.cos(sa) * (r + 30), py + Math.sin(sa) * (r + 30)) !== t.id) ok = false;
      }
      if (ok) { t.pond = { x: px, y: py, r }; break; }
    }
    if (!t.pond) t.pond = { x: t.x + 200, y: t.y + 120, r: 55 };
  }

  for (const t of G.territories) {
    const n = G.nations[t.owner];
    const base = makeBuilding('base', n.id, t.x, t.y, true);
    n.baseId = base.id;
    for (let k = 0; k < 4; k++) {
      makeUnit('block', n.id, t.x + rand(-60, 60), t.y + CFG.BUILDINGS.base.h / 2 + rand(15, 40));
    }
    // forests
    for (let c = 0; c < 4; c++) {
      const center = randomPointInTerritory(t.id, 220);
      for (let k = 0; k < 9; k++) {
        const x = center.x + rand(-90, 90), y = center.y + rand(-90, 90);
        if (territoryAt(x, y) === t.id && !inPond(x, y, 20)) makeTree(x, y);
      }
    }
    // quarries
    for (let c = 0; c < 2; c++) {
      const center = randomPointInTerritory(t.id, 220);
      for (let k = 0; k < 3; k++) {
        const x = center.x + rand(-45, 45), y = center.y + rand(-45, 45);
        if (!inPond(x, y, 20)) makeRock(x, y);
      }
    }
    for (let k = 0; k < 5; k++) {
      const p = randomPointInTerritory(t.id, 320);
      makePig(p.x, p.y);
    }
  }
  G.bgDirty = true;
}

function makeTree(x, y) {
  const t = { id: NEXT_ID++, kind: 'tree', x, y, size: rand(0.85, 1.2), claimedBy: 0, shake: 0 };
  G.trees.push(t); G.byId.set(t.id, t);
  return t;
}

function makeRock(x, y) {
  const pts = [];
  const n = randInt(6, 9);
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    pts.push([Math.cos(a) * rand(12, 18), Math.sin(a) * rand(9, 13)]);
  }
  const r = { id: NEXT_ID++, kind: 'rock', x, y, pts };
  G.rocks.push(r); G.byId.set(r.id, r);
  return r;
}

function makePig(x, y) {
  const p = { id: NEXT_ID++, kind: 'pig', x, y, hp: CFG.PIG.hp, tx: x, ty: y, wait: rand(0, 3), claimedBy: 0, carriedBy: 0, face: 1 };
  G.pigs.push(p); G.byId.set(p.id, p);
  return p;
}

function removeFrom(arr, obj) {
  const i = arr.indexOf(obj);
  if (i >= 0) arr.splice(i, 1);
  G.byId.delete(obj.id);
}

function floatText(x, y, text, color = '#fff') {
  G.floaters.push({ x, y, text, color, t: 0 });
}
