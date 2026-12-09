'use strict';

// ---------- creation ----------
function makeUnit(type, owner, x, y) {
  const d = CFG.UNITS[type];
  const u = {
    id: NEXT_ID++, kind: 'unit', type, owner, x, y,
    hp: d.hp, maxHp: d.hp, task: { type: 'idle' }, cd: 0, face: 1, carry: null, moving: false,
  };
  G.units.push(u); G.byId.set(u.id, u);
  return u;
}

function makeBuilding(type, owner, x, y, built = false) {
  const d = CFG.BUILDINGS[type];
  const b = {
    id: NEXT_ID++, kind: 'building', type, owner, x, y, w: d.w, h: d.h,
    hp: built ? d.hp : d.hp * 0.1, maxHp: d.hp, built, progress: 0,
    queue: [], converted: 0, pending: 0,
  };
  G.buildings.push(b); G.byId.set(b.id, b);
  return b;
}

function setUnitType(u, type) {
  const d = CFG.UNITS[type];
  u.type = type; u.maxHp = d.hp; u.hp = d.hp;
}

const unitsOf = (owner, type) => G.units.filter(u => u.owner === owner && (!type || u.type === type));
const buildingsOf = (owner, type, builtOnly = false) =>
  G.buildings.filter(b => b.owner === owner && (!type || b.type === type) && (!builtOnly || b.built));
const baseOf = owner => {
  const b = G.byId.get(G.nations[owner].baseId);
  return b && b.kind === 'building' ? b : null;
};
const alive = e => e && G.byId.get(e.id) === e;

function entRadius(e) {
  if (e.kind === 'building') return Math.max(e.w, e.h) * 0.42;
  if (e.kind === 'tree') return 14;
  if (e.kind === 'rock') return 14;
  return 10;
}

// distance from point to the edge of an entity
function edgeDist(u, e) {
  if (e.kind === 'building') {
    const dx = Math.max(Math.abs(u.x - e.x) - e.w / 2, 0);
    const dy = Math.max(Math.abs(u.y - e.y) - e.h / 2, 0);
    return Math.hypot(dx, dy);
  }
  return Math.max(0, dist(u, e) - entRadius(e));
}

// ---------- tasks ----------
// a claim is only valid while the claiming unit is alive
const claimedByOther = (obj, u) => obj.claimedBy && obj.claimedBy !== u.id && G.byId.has(obj.claimedBy);

function releaseTask(u, t = u.task) {
  if (t.type === 'attack' && t.resume) releaseTask(u, t.resume);
  if (t.type === 'chop' && t.treeId) {
    const tree = G.byId.get(t.treeId);
    if (tree && tree.claimedBy === u.id) tree.claimedBy = 0;
  }
  if (t.type === 'hunt' && t.pigId) {
    const pig = G.byId.get(t.pigId);
    if (pig) { pig.claimedBy = 0; if (pig.carriedBy === u.id) pig.carriedBy = 0; }
  }
  if (t.type === 'convert' && t.into === 'sword' && !t.done) {
    const b = G.byId.get(t.bId);
    if (b) b.pending = Math.max(0, b.pending - 1);
  }
  u.carry = null;
}

function setTask(u, task) {
  releaseTask(u);
  u.task = task;
}

function fishersOf(hut) {
  return G.units.filter(u => u.task.type === 'fish' && u.task.hutId === hut.id).length;
}

function freeHut(owner, near) {
  let best = null, bd = Infinity;
  for (const h of buildingsOf(owner, 'fishing_hut', true)) {
    if (fishersOf(h) >= CFG.FISHERS_PER_HUT) continue;
    const d = near ? dist(near, h) : 0;
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}

function fishSpot(hut, slot) {
  const { pond } = nearestPond(hut.x, hut.y);
  const a = Math.atan2(hut.y - pond.y, hut.x - pond.x) + (slot - 0.5) * 0.45;
  return { x: pond.x + Math.cos(a) * (pond.r + 8), y: pond.y + Math.sin(a) * (pond.r + 8) };
}

function findTree(u, near) {
  let best = null, bs = Infinity;
  for (const t of G.trees) {
    if (claimedByOther(t, u) || ownerAt(t.x, t.y) !== u.owner) continue;
    const s = dist(near, t);
    if (s < bs) { bs = s; best = t; }
  }
  return best;
}

function findRock(near, owner) {
  let best = null, bs = Infinity;
  for (const r of G.rocks) {
    if (ownerAt(r.x, r.y) !== owner) continue;
    let s = dist(near, r);
    if (s < bs) { bs = s; best = r; }
  }
  return best;
}

function cmdChop(u, tree) {
  if (u.type !== 'block') return false;
  tree = tree || findTree(u, u);
  if (!tree || ownerAt(tree.x, tree.y) !== u.owner) return false;
  setTask(u, { type: 'chop', treeId: tree.id, phase: 'goto', timer: 0 });
  tree.claimedBy = u.id;
  return true;
}

function cmdMine(u, rock) {
  if (u.type !== 'block') return false;
  rock = rock || findRock(u, u.owner);
  if (!rock || ownerAt(rock.x, rock.y) !== u.owner) return false;
  setTask(u, { type: 'mine', rockId: rock.id, phase: 'goto', timer: 0 });
  return true;
}

function cmdFish(u, hut) {
  if (u.type !== 'block') return false;
  if (u.task.type === 'fish') return true;
  if (hut && (hut.owner !== u.owner || !hut.built || fishersOf(hut) >= CFG.FISHERS_PER_HUT)) hut = null;
  hut = hut || freeHut(u.owner, u);
  if (!hut) return false;
  const slot = G.units.some(o => o.task.type === 'fish' && o.task.hutId === hut.id && o.task.slot === 0) ? 1 : 0;
  setTask(u, { type: 'fish', hutId: hut.id, slot, phase: 'goto', timer: 0 });
  return true;
}

function cmdBuild(u, b) {
  if (u.type !== 'block' || b.built) return false;
  setTask(u, { type: 'build', bId: b.id });
  return true;
}

function cmdHunt(u, pig) {
  if (u.type !== 'sword') return false;
  if (pig && ownerAt(pig.x, pig.y) !== u.owner) return false;
  setTask(u, { type: 'hunt', phase: 'search', pigId: 0, wx: null, wy: null });
  if (pig && !pig.carriedBy && !claimedByOther(pig, u)) {
    u.task.pigId = pig.id; u.task.phase = 'chase'; pig.claimedBy = u.id;
  }
  return true;
}

function cmdMove(u, x, y) { setTask(u, { type: 'move', x, y }); }
function cmdAttackMove(u, x, y) { setTask(u, { type: 'attackmove', x, y }); }
function cmdAttack(u, target) {
  if (CFG.UNITS[u.type].dmg <= 0) return false;
  setTask(u, { type: 'attack', targetId: target.id, resume: null });
  return true;
}
function cmdTalk(u, nationId) {
  if (u.type !== 'diplomat') return false;
  setTask(u, { type: 'talk', nation: nationId, phase: 'goto' });
  return true;
}
function cmdConvert(u, b, into) {
  setTask(u, { type: 'convert', bId: b.id, into, done: false });
  if (into === 'sword') b.pending++;
}

// formation: spread a group of units around a point
function formationPoints(n, x, y, spacing = 26) {
  if (!n) return [];
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const halfWidth = (cols - 1) * spacing / 2, halfHeight = (rows - 1) * spacing / 2;
  x = clamp(x, 10 + halfWidth, CFG.WORLD_W - 10 - halfWidth);
  y = clamp(y, 10 + halfHeight, CFG.WORLD_H - 10 - halfHeight);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    pts.push({ x: x + (c - (cols - 1) / 2) * spacing, y: y + (r - (rows - 1) / 2) * spacing });
  }
  return pts;
}

// ---------- movement ----------
function moveTo(u, tx, ty, dt, stop = 4) {
  tx = clamp(tx, 10, CFG.WORLD_W - 10);
  ty = clamp(ty, 10, CFG.WORLD_H - 10);
  const dx = tx - u.x, dy = ty - u.y;
  const d = Math.hypot(dx, dy);
  if (d <= stop) { u.moving = false; return true; }
  const speed = u.kind === 'pig'
    ? (u.runTimer > 0 ? CFG.PIG.runSpeed : CFG.PIG.speed)
    : CFG.UNITS[u.type].speed;
  const sp = speed * dt;
  const step = Math.min(sp, d - stop + 0.01);
  u.x += dx / d * step;
  u.y += dy / d * step;
  if (Math.abs(dx) > 0.5) u.face = dx > 0 ? 1 : -1;
  u.moving = true;
  // slide around ponds
  const p = inPond(u.x, u.y, 8);
  if (p) {
    const a = Math.atan2(u.y - p.y, u.x - p.x);
    const cross = (Math.cos(a) * dy - Math.sin(a) * dx) >= 0 ? 1 : -1;
    const na = a + cross * 0.08;
    u.x = p.x + Math.cos(na) * (p.r + 8.5);
    u.y = p.y + Math.sin(na) * (p.r + 8.5);
  }
  u.x = clamp(u.x, 10, CFG.WORLD_W - 10);
  u.y = clamp(u.y, 10, CFG.WORLD_H - 10);
  return false;
}

function moveToEnt(u, e, dt, reach = 6) {
  if (edgeDist(u, e) <= reach) { u.moving = false; return true; }
  let tx = e.x, ty = e.y;
  if (e.kind === 'building') {
    tx = clamp(u.x, e.x - e.w / 2, e.x + e.w / 2);
    ty = clamp(u.y, e.y - e.h / 2, e.y + e.h / 2);
    if (tx === u.x && ty === u.y) { tx = e.x; ty = e.y + e.h / 2; }
  }
  moveTo(u, tx, ty, dt, 0);
  return edgeDist(u, e) <= reach;
}

// ---------- combat ----------
function findEnemyNear(u, range) {
  let best = null, bd = range;
  for (const o of G.units) {
    if (!canFight(u.owner, o.owner)) continue;
    const d = dist(u, o);
    if (d < bd) { bd = d; best = o; }
  }
  if (best) return best;
  for (const b of G.buildings) {
    if (!canFight(u.owner, b.owner)) continue;
    const d = edgeDist(u, b);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function damage(target, amount, attacker) {
  target.hp -= amount;
  target.hitFlash = 0.15;
  if (target.kind === 'unit') target.lastHitBy = attacker.owner;
  if (target.kind === 'pig') {
    target.runTimer = CFG.PIG.runDuration;
    target.wait = 0;
  }
  if (target.hp <= 0) {
    if (target.kind === 'unit') killUnit(target);
    else if (target.kind === 'pig') removeFrom(G.pigs, target);
    else destroyBuilding(target, attacker.owner);
  }
}

function killUnit(u) {
  releaseTask(u);
  removeFrom(G.units, u);
  UI.deselect(u);
}

function destroyBuilding(b, byOwner) {
  removeFrom(G.buildings, b);
  UI.deselect(b);
  if (b.owner === PLAYER) UI.log(`Your ${CFG.BUILDINGS[b.type].name} was destroyed!`, 'bad');
  else if (byOwner === PLAYER) UI.log(`You destroyed ${G.nations[b.owner].name}'s ${CFG.BUILDINGS[b.type].name}.`, 'good');
  if (b.type === 'base') eliminateNation(b.owner, byOwner);
}

function eliminateNation(id, byId) {
  const n = G.nations[id], by = G.nations[byId];
  if (!n.alive) return;
  n.alive = false;
  for (const u of G.units.filter(u => u.owner === id)) killUnit(u);
  for (const b of G.buildings.filter(b => b.owner === id)) { removeFrom(G.buildings, b); UI.deselect(b); }
  for (const t of G.territories) if (t.owner === id) t.owner = byId;
  for (const k in n.res) { by.res[k] += Math.floor(n.res[k] / 2); n.res[k] = 0; }
  for (let o = 0; o < G.nations.length; o++) if (o !== id) setStatus(id, o, 'peace');
  G.bgDirty = true;
  if (id === PLAYER) {
    UI.log(`Your base has fallen to ${by.name}!`, 'bad');
    UI.gameOver(false);
  } else {
    UI.log(`${n.name} has been conquered by ${byId === PLAYER ? 'you' : by.name}!`, byId === PLAYER ? 'good' : 'info');
    checkVictory();
  }
}

function checkVictory() {
  if (G.over) return;
  const rivals = G.nations.filter(n => !n.isPlayer && n.alive);
  if (rivals.every(n => G.status[PLAYER][n.id] === 'ally')) UI.gameOver(true);
}

// ---------- unit update ----------
function homeBase(u) { return baseOf(u.owner); }

function updateUnit(u, dt) {
  u.cd = Math.max(0, u.cd - dt);
  if (u.swing) u.swing = Math.max(0, u.swing - dt);
  if (u.hitFlash) u.hitFlash = Math.max(0, u.hitFlash - dt);
  const t = u.task;

  // soldiers automatically engage nearby enemies
  if (u.type === 'sword' && (t.type === 'idle' || t.type === 'attackmove' || t.type === 'guard')) {
    const e = findEnemyNear(u, CFG.AGGRO_RANGE);
    if (e) { u.task = { type: 'attack', targetId: e.id, resume: t }; return; }
  }
  // workers defend themselves when hit by a nearby enemy
  if (u.type === 'block' && u.lastHitBy !== undefined && t.type !== 'attack') {
    const e = findEnemyNear(u, 40);
    u.lastHitBy = undefined;
    if (e && e.kind === 'unit') { u.task = { type: 'attack', targetId: e.id, resume: t }; return; }
  }

  switch (t.type) {
    case 'idle': u.moving = false; break;
    case 'move':
      if (moveTo(u, t.x, t.y, dt)) u.task = { type: 'idle' };
      break;
    case 'attackmove':
      if (moveTo(u, t.x, t.y, dt, 10)) {
        const e = findEnemyNear(u, 450);
        u.task = e ? { type: 'attack', targetId: e.id, resume: null } : { type: 'idle' };
      }
      break;
    case 'guard': {
      const b = homeBase(u);
      if (!b) { u.task = { type: 'idle' }; break; }
      if (moveTo(u, t.x, t.y, dt, 6)) u.moving = false;
      break;
    }
    case 'attack': updateAttack(u, t, dt); break;
    case 'chop': updateChop(u, t, dt); break;
    case 'mine': updateMine(u, t, dt); break;
    case 'fish': updateFish(u, t, dt); break;
    case 'build': updateBuild(u, t, dt); break;
    case 'hunt': updateHunt(u, t, dt); break;
    case 'talk': updateTalk(u, t, dt); break;
    case 'convert': updateConvert(u, t, dt); break;
  }
}

function updateAttack(u, t, dt) {
  const e = G.byId.get(t.targetId);
  if (!e || !canFight(u.owner, e.owner)) {
    u.task = t.resume || { type: 'idle' };
    if (u.task.type === 'attackmove' || u.task.type === 'idle' || u.task.type === 'guard') {
      const next = u.type === 'sword' ? findEnemyNear(u, CFG.AGGRO_RANGE) : null;
      if (next) u.task = { type: 'attack', targetId: next.id, resume: t.resume };
    }
    return;
  }
  const d = CFG.UNITS[u.type];
  // give up chasing if a guard was lured too far away
  if (t.resume && t.resume.type === 'guard' && dist(u, t.resume) > 450) { u.task = t.resume; return; }
  if (moveToEnt(u, e, dt, d.range)) {
    u.face = e.x > u.x ? 1 : -1;
    if (u.cd <= 0) {
      u.cd = d.cd;
      u.swing = 0.2;
      damage(e, d.dmg * rand(0.8, 1.2), u);
    }
  }
}

function updateChop(u, t, dt) {
  const base = homeBase(u);
  if (!base) { u.task = { type: 'idle' }; return; }
  if (t.phase === 'goto' || t.phase === 'work') {
    let tree = G.byId.get(t.treeId);
    if (tree && ownerAt(tree.x, tree.y) !== u.owner) { setTask(u, { type: 'idle' }); return; }
    if (!tree || claimedByOther(tree, u)) {
      tree = findTree(u, u);
      if (!tree) { setTask(u, { type: 'idle' }); return; }
      t.treeId = tree.id; t.phase = 'goto';
    }
    tree.claimedBy = u.id;
    if (t.phase === 'goto') {
      if (moveToEnt(u, tree, dt, 4)) { t.phase = 'work'; t.timer = CFG.CHOP_TIME; }
    } else {
      t.timer -= dt;
      tree.shake = 1;
      if (t.timer <= 0) {
        t.last = { x: tree.x, y: tree.y };
        removeFrom(G.trees, tree);
        G.regrow.push({ t: CFG.TREE_REGROW, tid: territoryAt(tree.x, tree.y) });
        u.carry = 'wood';
        t.phase = 'return';
        t.treeId = 0;
      }
    }
  } else if (t.phase === 'return') {
    if (moveToEnt(u, base, dt, 4)) {
      const n = G.nations[u.owner];
      n.res.wood += CFG.CHOP_WOOD;
      if (u.owner === PLAYER) floatText(u.x, u.y - 20, `+${CFG.CHOP_WOOD} 🪵`, '#ffd28a');
      u.carry = null;
      const tree = findTree(u, t.last || u);
      if (!tree) { u.task = { type: 'idle' }; return; }
      tree.claimedBy = u.id;
      t.treeId = tree.id; t.phase = 'goto';
    }
  }
}

function updateMine(u, t, dt) {
  const rock = G.byId.get(t.rockId);
  if (!rock || ownerAt(rock.x, rock.y) !== u.owner) { setTask(u, { type: 'idle' }); return; }
  if (t.phase === 'goto') {
    if (moveToEnt(u, rock, dt, 4)) { t.phase = 'work'; t.timer = CFG.MINE_TIME; }
  } else {
    t.timer -= dt;
    if (t.timer <= 0) {
      const n = G.nations[u.owner];
      n.res.stone += CFG.MINE_STONE;
      if (u.owner === PLAYER) floatText(u.x, u.y - 20, `+${CFG.MINE_STONE} 🪨`, '#ddd');
      if (Math.random() < CFG.MINE_MONEY_CHANCE) {
        n.res.money += CFG.MINE_MONEY;
        if (u.owner === PLAYER) floatText(u.x, u.y - 36, `+${CFG.MINE_MONEY} 💰 found!`, '#ffe44d');
      }
      t.timer = CFG.MINE_TIME;
    }
  }
}

function updateFish(u, t, dt) {
  const hut = G.byId.get(t.hutId);
  if (!hut || !hut.built) { u.task = { type: 'idle' }; return; }
  const spot = fishSpot(hut, t.slot);
  if (t.phase === 'goto') {
    if (moveTo(u, spot.x, spot.y, dt, 3)) { t.phase = 'work'; t.timer = CFG.FISH_TIME; }
  } else {
    u.face = spot.x > nearestPond(spot.x, spot.y).pond.x ? -1 : 1;
    t.timer -= dt;
    if (t.timer <= 0) {
      G.nations[u.owner].res.fish += CFG.FISH_AMOUNT;
      if (u.owner === PLAYER) floatText(u.x, u.y - 20, `+${CFG.FISH_AMOUNT} 🐟`, '#8fd3ff');
      t.timer = CFG.FISH_TIME;
    }
  }
}

function updateBuild(u, t, dt) {
  const b = G.byId.get(t.bId);
  if (!b || b.built) {
    u.task = { type: 'idle' };
    if (b && b.type === 'fishing_hut') cmdFish(u, b);
    return;
  }
  if (moveToEnt(u, b, dt, 6)) {
    const total = CFG.BUILDINGS[b.type].time;
    b.progress += dt;
    b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.9 * dt / total);
    if (b.progress >= total) {
      b.built = true;
      b.hp = b.maxHp;
      if (b.owner === PLAYER) UI.log(`${CFG.BUILDINGS[b.type].name} finished.`, 'good');
    }
  }
}

function updateHunt(u, t, dt) {
  const base = homeBase(u);
  if (!base) { u.task = { type: 'idle' }; return; }
  if (t.phase !== 'return' && ownerAt(u.x, u.y) !== u.owner) { setTask(u, { type: 'idle' }); return; }
  if (t.phase === 'search') {
    // look for a pig
    let best = null, bd = 190;
    for (const p of G.pigs) {
      if (ownerAt(p.x, p.y) !== u.owner || p.carriedBy || claimedByOther(p, u)) continue;
      const d = dist(u, p);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) { best.claimedBy = u.id; t.pigId = best.id; t.phase = 'chase'; return; }
    const away = Math.hypot(u.x - base.x, u.y - base.y);
    if (t.wx === null || moveTo(u, t.wx, t.wy, dt, 8)) {
      // wander further away from the base
      let a = away > 30 ? Math.atan2(u.y - base.y, u.x - base.x) + rand(-0.9, 0.9) : rand(0, Math.PI * 2);
      if (away > 1500) a += Math.PI;
      const territory = territoryAt(u.x, u.y);
      t.wx = null;
      for (const distance of [220, 110]) {
        for (let i = 0; i < 12; i++) {
          const x = u.x + Math.cos(a + i * Math.PI / 6) * distance;
          const y = u.y + Math.sin(a + i * Math.PI / 6) * distance;
          if (x >= 30 && x <= CFG.WORLD_W - 30 && y >= 30 && y <= CFG.WORLD_H - 30
              && territoryAt(x, y) === territory && ownerAt(x, y) === u.owner && !inPond(x, y, 15)) {
            t.wx = x; t.wy = y; break;
          }
        }
        if (t.wx !== null) break;
      }
      if (t.wx === null) { t.wx = u.x; t.wy = u.y; }
    }
  } else if (t.phase === 'chase' || t.phase === 'kill') {
    const pig = G.byId.get(t.pigId);
    if (!pig || ownerAt(pig.x, pig.y) !== u.owner || (pig.carriedBy && pig.carriedBy !== u.id)) {
      if (pig && pig.claimedBy === u.id) pig.claimedBy = 0;
      t.phase = 'search'; t.pigId = 0; t.wx = null; return;
    }
    const d = CFG.UNITS[u.type];
    if (moveToEnt(u, pig, dt, d.range)) {
      t.phase = 'kill';
      u.face = pig.x > u.x ? 1 : -1;
      if (u.cd <= 0) {
        u.cd = d.cd;
        u.swing = 0.2;
        damage(pig, d.dmg, u);
        if (pig.hp <= 0) {
          t.pigId = 0;
          t.phase = 'return';
        }
      }
    }
  } else if (t.phase === 'return') {
    if (moveToEnt(u, base, dt, 4)) {
      G.nations[u.owner].res.meat += CFG.PIG_MEAT;
      if (u.owner === PLAYER) floatText(u.x, u.y - 20, `+${CFG.PIG_MEAT} 🥩`, '#ff9e9e');
      t.pigId = 0; t.phase = 'search'; t.wx = null;
    }
  }
}

function updateTalk(u, t, dt) {
  const target = G.nations[t.nation];
  const tb = target.alive ? baseOf(t.nation) : null;
  if (!tb) { u.task = { type: 'idle' }; return; }
  if (t.phase === 'goto') {
    if (moveToEnt(u, tb, dt, 30)) t.phase = 'talk';
  } else {
    u.moving = false;
    const before = G.rel[u.owner][t.nation];
    addRel(u.owner, t.nation, CFG.TALK_RATE * (before > 50 ? 0.6 : 1) * dt);
    if (u.owner === PLAYER && Math.floor(before / 10) !== Math.floor(G.rel[u.owner][t.nation] / 10)) {
      floatText(u.x, u.y - 26, `♥ ${Math.round(G.rel[u.owner][t.nation])}`, '#ff8fc8');
    }
  }
}

function updateConvert(u, t, dt) {
  const b = G.byId.get(t.bId);
  if (!b || !b.built) { setTask(u, { type: 'idle' }); return; }
  if (!moveToEnt(u, b, dt, 6)) return;
  t.done = true;
  b.pending = Math.max(0, b.pending - (t.into === 'sword' ? 1 : 0));
  if (t.into === 'sword') {
    setUnitType(u, 'sword');
    b.converted++;
    u.task = { type: 'idle' };
    if (u.owner === PLAYER) floatText(u.x, u.y - 24, '⚔ Sword block!', '#fff');
  } else if (t.into === 'diplomat') {
    setUnitType(u, 'diplomat');
    u.task = { type: 'idle' };
    if (u.owner === PLAYER) { floatText(u.x, u.y - 24, '🎩 Diplomat ready', '#fff'); UI.log('A new diplomat is ready. Send it to a nation from the Diplomacy panel.', 'good'); }
  } else if (t.into === 'sacrifice') {
    if (u.owner === PLAYER) floatText(u.x, u.y - 24, 'Block given up', '#bbb');
    killUnit(u);
  }
}

// ---------- buildings ----------
function updateBuilding(b, dt) {
  if (b.hitFlash) b.hitFlash = Math.max(0, b.hitFlash - dt);
  if (b.type === 'base') baseDefense(b, dt);
  if (!b.built || !b.queue.length) return;
  const q = b.queue[0];
  q.t -= dt;
  if (q.t <= 0) {
    b.queue.shift();
    const u = makeUnit('block', b.owner, b.x + rand(-b.w / 3, b.w / 3), b.y + b.h / 2 + rand(12, 28));
    if (b.owner === PLAYER) floatText(u.x, u.y - 20, '+1 block', '#fff');
  }
}

// bases shoot arrows at hostile units nearby
function baseDefense(b, dt) {
  const d = CFG.BUILDINGS.base;
  b.cd = Math.max(0, (b.cd || 0) - dt);
  if (b.cd > 0) return;
  let target = null, bd = d.range;
  for (const u of G.units) {
    if (!canFight(b.owner, u.owner)) continue;
    const dd = edgeDist(u, b);
    if (dd < bd) { bd = dd; target = u; }
  }
  if (!target) return;
  b.cd = d.cd;
  G.arrows.push({ x: b.x, y: b.y - b.h / 2, tx: target.x, ty: target.y, t: 0 });
  damage(target, d.dmg, b);
}

function trainBlock(owner) {
  const n = G.nations[owner], b = baseOf(owner);
  if (!b) return 'No base';
  if (G.units.filter(u => u.owner === owner).length + b.queue.length >= CFG.POP_CAP) return `Population cap (${CFG.POP_CAP}) reached`;
  if (!canAfford(n, CFG.TRAIN_BLOCK.cost)) return `Need ${costText(CFG.TRAIN_BLOCK.cost)} (fish or meat)`;
  pay(n, CFG.TRAIN_BLOCK.cost);
  b.queue.push({ type: 'block', t: CFG.TRAIN_BLOCK.time });
  return null;
}

function barracksSlots(b) { return CFG.BARRACKS_LIMIT - b.converted - b.pending; }

// picks a block to send somewhere: prefers idle ones, then the nearest worker
function pickBlock(owner, near, exclude = []) {
  let best = null, bs = Infinity;
  for (const u of G.units) {
    if (u.owner !== owner || u.type !== 'block' || exclude.includes(u)) continue;
    if (u.task.type === 'convert' || u.task.type === 'build') continue;
    const s = dist(u, near) + (u.task.type === 'idle' ? 0 : 2000) + (u.carry ? 500 : 0);
    if (s < bs) { bs = s; best = u; }
  }
  return best;
}

function trainSword(b, block) {
  const n = G.nations[b.owner];
  if (!b.built) return 'Barracks is not finished';
  if (barracksSlots(b) <= 0) return `This barracks has already trained ${CFG.BARRACKS_LIMIT} sword blocks`;
  if (!canAfford(n, CFG.TRAIN_SWORD.cost)) return `Need ${costText(CFG.TRAIN_SWORD.cost)}`;
  const u = block || pickBlock(b.owner, b);
  if (!u) return 'No block available';
  pay(n, CFG.TRAIN_SWORD.cost);
  cmdConvert(u, b, 'sword');
  return null;
}

// ---------- placement ----------
function canPlace(type, owner, x, y) {
  const d = CFG.BUILDINGS[type];
  const w = d.w, h = d.h;
  if (x - w / 2 < 10 || y - h / 2 < 10 || x + w / 2 > CFG.WORLD_W - 10 || y + h / 2 > CFG.WORLD_H - 10) return 'Out of bounds';
  const corners = [[x, y], [x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x - w / 2, y + h / 2], [x + w / 2, y + h / 2]];
  for (const [cx, cy] of corners) if (ownerAt(cx, cy) !== owner) return 'Must be inside your territory';
  for (const b of G.buildings) {
    if (Math.abs(b.x - x) < (b.w + w) / 2 + 12 && Math.abs(b.y - y) < (b.h + h) / 2 + 12) return 'Too close to another building';
  }
  for (const [cx, cy] of corners) if (inPond(cx, cy, 6)) return 'Cannot build on water';
  for (const r of G.rocks) if (Math.abs(r.x - x) < w / 2 + 14 && Math.abs(r.y - y) < h / 2 + 12) return 'Blocked by rocks';
  if (type === 'fishing_hut' && nearestPond(x, y).edgeDist > 110) return 'Fishing huts must be next to water';
  return null;
}

function placeBuilding(type, owner, x, y, builders) {
  const n = G.nations[owner];
  const err = canPlace(type, owner, x, y);
  if (err) return err;
  const cost = CFG.BUILDINGS[type].cost;
  if (!canAfford(n, cost)) return `Need ${costText(cost)}`;
  pay(n, cost);
  const b = makeBuilding(type, owner, x, y, false);
  // trees in the footprint get cleared
  for (const t of [...G.trees]) {
    if (Math.abs(t.x - x) < b.w / 2 + 6 && Math.abs(t.y - y) < b.h / 2 + 6) {
      removeFrom(G.trees, t);
      G.regrow.push({ t: CFG.TREE_REGROW, tid: territoryAt(t.x, t.y) });
    }
  }
  for (const u of builders) cmdBuild(u, b);
  return null;
}

// ---------- world things ----------
function updatePig(p, dt) {
  if (p.hitFlash) p.hitFlash = Math.max(0, p.hitFlash - dt);
  if (p.runTimer) p.runTimer = Math.max(0, p.runTimer - dt);
  if (p.carriedBy) {
    const u = G.byId.get(p.carriedBy);
    if (!u) { p.carriedBy = 0; p.claimedBy = 0; return; }
    p.x = u.x - u.face * 14; p.y = u.y + 2; p.face = u.face;
    return;
  }
  p.wait -= dt;
  if (p.wait > 0) return;
  if (moveTo(p, p.tx, p.ty, dt, 2)) {
    p.wait = rand(1, 5);
    const a = rand(0, Math.PI * 2), d = rand(30, 120);
    p.tx = clamp(p.x + Math.cos(a) * d, 20, CFG.WORLD_W - 20);
    p.ty = clamp(p.y + Math.sin(a) * d, 20, CFG.WORLD_H - 20);
    if (inPond(p.tx, p.ty, 12)) { p.tx = p.x; p.ty = p.y; }
  }
}

function updateWorld(dt) {
  for (let i = G.regrow.length - 1; i >= 0; i--) {
    const r = G.regrow[i];
    r.t -= dt;
    if (r.t <= 0) {
      G.regrow.splice(i, 1);
      const p = randomPointInTerritory(r.tid, 200);
      if (!G.buildings.some(b => Math.abs(b.x - p.x) < b.w / 2 + 15 && Math.abs(b.y - p.y) < b.h / 2 + 15)) makeTree(p.x, p.y);
      else G.regrow.push({ t: 5, tid: r.tid });
    }
  }
  if (G.pigs.length < CFG.MAX_PIGS && Math.random() < dt / 6) {
    const t = pick(G.territories);
    const p = randomPointInTerritory(t.id, 350);
    makePig(p.x, p.y);
  }
  for (let i = G.arrows.length - 1; i >= 0; i--) {
    G.arrows[i].t += dt * 4;
    if (G.arrows[i].t >= 1) G.arrows.splice(i, 1);
  }
  for (let i = G.floaters.length - 1; i >= 0; i--) {
    const f = G.floaters[i];
    f.t += dt; f.y -= 18 * dt;
    if (f.t > 1.8) G.floaters.splice(i, 1);
  }
}

// keep units from stacking on top of each other
function separate() {
  const us = G.units;
  for (let i = 0; i < us.length; i++) {
    const a = us[i];
    for (let j = i + 1; j < us.length; j++) {
      const b = us[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) > 16 || Math.abs(dy) > 16) continue;
      const d = Math.hypot(dx, dy) || 0.01;
      if (d < 16) {
        const push = (16 - d) / 2 * 0.5;
        const nx = dx / d, ny = dy / d;
        const aStill = isWorking(a), bStill = isWorking(b);
        if (!aStill) { a.x -= nx * push * (bStill ? 2 : 1); a.y -= ny * push * (bStill ? 2 : 1); }
        if (!bStill) { b.x += nx * push * (aStill ? 2 : 1); b.y += ny * push * (aStill ? 2 : 1); }
      }
    }
  }
}

function isWorking(u) {
  const t = u.task;
  return (t.phase === 'work' || t.phase === 'talk');
}
