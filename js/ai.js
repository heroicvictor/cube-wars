'use strict';

const AI = {
  update(dt) {
    for (const n of G.nations) {
      if (n.isPlayer || !n.alive) continue;
      n.ai.nextThink -= dt;
      if (n.ai.nextThink <= 0) {
        n.ai.nextThink = 1.5;
        this.think(n);
      }
    }
  },

  think(n) {
    const base = baseOf(n.id);
    if (!base) return;
    const mine = G.units.filter(u => u.owner === n.id);
    const blocks = mine.filter(u => u.type === 'block');
    const swords = mine.filter(u => u.type === 'sword');
    const huts = buildingsOf(n.id, 'fishing_hut');
    const barracks = buildingsOf(n.id, 'barracks');
    const posts = buildingsOf(n.id, 'trading_post');
    const strategy = AI_STRATEGIES[n.ai.strategy];

    // grow population
    if (!base.queue.length && blocks.length < strategy.workers) trainBlock(n.id);

    // construction
    const building = G.buildings.some(b => b.owner === n.id && !b.built);
    if (!building && blocks.length >= 3) {
      let want = null;
      if (huts.length < 1) want = 'fishing_hut';
      else if (posts.length < 1 && blocks.length >= 5) want = 'trading_post';
      else if (barracks.length < 1 && blocks.length >= 5) want = 'barracks';
      else if (huts.length < strategy.huts && blocks.length >= huts.length * 4 + 4) want = 'fishing_hut';
      else if (barracks.length < 2 && barracks.every(b => barracksSlots(b) <= 0)) want = 'barracks';
      else if (barracks.length < 3 && barracks.every(b => barracksSlots(b) <= 0) && G.time > 600) want = 'barracks';
      if (want && canAfford(n, CFG.BUILDINGS[want].cost)) this.build(n, want, base);
    }
    // make sure unfinished buildings have builders
    for (const b of G.buildings) {
      if (b.owner !== n.id || b.built) continue;
      const builders = blocks.filter(u => u.task.type === 'build' && u.task.bId === b.id).length;
      if (builders < 2) { const u = pickBlock(n.id, b); if (u) cmdBuild(u, b); }
    }

    // army
    const atWarWithPlayer = G.status[n.id][PLAYER] === 'war';
    const swordShare = atWarWithPlayer ? strategy.warSwordShare : strategy.swordShare + n.greed * 0.05;
    const pending = barracks.reduce((s, b) => s + b.pending, 0);
    if (blocks.length >= 5 && swords.length + pending < mine.length * swordShare) {
      const b = barracks.find(b => b.built && barracksSlots(b) > 0);
      if (b && canAfford(n, CFG.TRAIN_SWORD.cost)) trainSword(b);
    }

    // jobs for idle blocks
    for (const u of blocks) {
      if (u.task.type !== 'idle') continue;
      if (freeHut(n.id, u) && cmdFish(u)) continue;
      const choppers = blocks.filter(b => b.task.type === 'chop').length;
      const miners = blocks.filter(b => b.task.type === 'mine').length;
      if (miners * 2 < choppers || n.res.wood > n.res.stone * 3 + 40) cmdMine(u); else cmdChop(u);
    }
    // move choppers to fishing when slots open up
    const hut = freeHut(n.id, base);
    if (hut) {
      const u = blocks.find(b => b.task.type === 'chop' && b.task.phase === 'goto');
      if (u) cmdFish(u, hut);
    }

    if (n.ai.strategy === 'diplomacy') this.diplomacy(n, blocks, posts);
    this.military(n, base, swords);
  },

  diplomacy(n, blocks, posts) {
    const post = posts.find(b => b.built);
    if (!post) return;
    const diplomats = unitsOf(n.id, 'diplomat');
    const pending = blocks.some(u => u.task.type === 'convert' && (u.task.into === 'diplomat' || u.task.into === 'sacrifice'));
    if (!diplomats.length && !pending && blocks.length >= 7) {
      const sacrifice = pickBlock(n.id, post);
      const recruit = pickBlock(n.id, post, sacrifice ? [sacrifice] : []);
      if (sacrifice && recruit) {
        cmdConvert(sacrifice, post, 'sacrifice');
        cmdConvert(recruit, post, 'diplomat');
      }
    }

    for (const diplomat of diplomats) {
      const targets = G.nations.filter(other => other.alive && other.id !== n.id
        && G.status[n.id][other.id] === 'peace'
        && (other.id !== PLAYER || G.rel[n.id][other.id] < CFG.ALLIANCE_MIN));
      targets.sort((a, b) => G.rel[n.id][b.id] - G.rel[n.id][a.id]);
      const target = targets[0];
      if (target && (diplomat.task.type !== 'talk' || diplomat.task.nation !== target.id)) cmdTalk(diplomat, target.id);
      else if (!target && diplomat.task.type === 'talk') setTask(diplomat, { type: 'idle' });
    }
  },

  military(n, base, swords) {
    const atWar = G.status[n.id][PLAYER] === 'war';
    // defend: any player troops near home?
    let intruder = null;
    if (atWar) {
      for (const u of G.units) {
        if (u.owner === PLAYER && u.type !== 'diplomat' && dist(u, base) < 550) { intruder = u; break; }
      }
    }
    const idle = swords.filter(u => u.task.type === 'idle' || u.task.type === 'guard' || u.task.type === 'hunt');
    if (intruder) {
      for (const u of idle) setTask(u, { type: 'attack', targetId: intruder.id, resume: null });
      return;
    }
    // attack waves
    const available = swords.filter(u => u.task.type === 'idle' || u.task.type === 'guard');
    const enemyBase = baseOf(PLAYER);
    if (atWar && enemyBase && available.length >= n.ai.waveSize) {
      const army = available.slice(0, available.length - 1);
      const pts = formationPoints(army.length, enemyBase.x, enemyBase.y + enemyBase.h / 2 + 30, 26);
      army.forEach((u, i) => cmdAttackMove(u, pts[i].x, pts[i].y));
      n.ai.waveSize = Math.min(14, n.ai.waveSize + 2);
      UI.log(`⚠ ${n.name}'s army of ${army.length} sword blocks is marching on your base!`, 'bad');
      return;
    }
    // peace time: keep a couple hunting, the rest guard the base
    const hunters = swords.filter(u => u.task.type === 'hunt').length;
    const wantHunters = atWar ? 0 : n.res.meat < 60 ? 2 : 1;
    let gi = 0;
    for (const u of swords) {
      if (u.task.type !== 'idle') continue;
      if (hunters + gi < wantHunters) { cmdHunt(u); gi++; continue; }
      const a = rand(0, Math.PI * 2);
      setTask(u, { type: 'guard', x: base.x + Math.cos(a) * 110, y: base.y + base.h / 2 + 20 + Math.sin(a) * 40 });
    }
    if (atWar) for (const u of swords) if (u.task.type === 'hunt' && u.task.phase === 'search') setTask(u, { type: 'idle' });
  },

  build(n, type, base) {
    const t = G.territories.find(t => t.home === n.id && t.owner === n.id);
    if (!t) return;
    for (let i = 0; i < 60; i++) {
      let x, y;
      if (type === 'fishing_hut') {
        const p = t.pond, a = rand(0, Math.PI * 2), d = p.r + rand(45, 80);
        x = p.x + Math.cos(a) * d; y = p.y + Math.sin(a) * d;
      } else {
        const a = rand(0, Math.PI * 2), d = rand(150, 300);
        x = base.x + Math.cos(a) * d; y = base.y + Math.sin(a) * d;
      }
      if (canPlace(type, n.id, x, y)) continue;
      const builders = [];
      const b1 = pickBlock(n.id, { x, y }); if (b1) builders.push(b1);
      const b2 = pickBlock(n.id, { x, y }, builders); if (b2) builders.push(b2);
      if (!builders.length) return;
      placeBuilding(type, n.id, x, y, builders);
      return;
    }
  },
};
