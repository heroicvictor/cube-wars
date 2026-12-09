'use strict';

const Diplo = {
  hasTradingPost: () => buildingsOf(PLAYER, 'trading_post', true).length > 0,

  strength(id) {
    let s = 0;
    for (const u of G.units) if (u.owner === id) s += u.type === 'sword' ? 10 : u.type === 'block' ? 2 : 0;
    return s;
  },

  cooldown(id, key, secs) {
    const n = G.nations[id];
    const left = (n.cooldowns[key] || 0) - G.time;
    if (left > 0) return Math.ceil(left);
    n.cooldowns[key] = G.time + secs;
    return 0;
  },

  allies(id) {
    return G.nations.filter(n => n.alive && n.id !== id && G.status[id][n.id] === 'ally').map(n => n.id);
  },

  declareWar(a, b, quiet = false) {
    if (a === b || G.status[a][b] === 'war' || !G.nations[a].alive || !G.nations[b].alive) return;
    const wasAlly = G.status[a][b] === 'ally';
    setStatus(a, b, 'war');
    setRel(a, b, Math.min(G.rel[a][b], -50) - (wasAlly ? 20 : 0));
    const A = G.nations[a], B = G.nations[b];
    if (b === PLAYER) UI.log(`⚔ ${A.name} has declared WAR on you!`, 'bad');
    else if (a === PLAYER) UI.log(`⚔ You declared war on ${B.name}.`, 'warn');
    else if (!quiet) UI.log(`${A.name} declared war on ${B.name}.`, 'info');
    // allies of the defender join in (bot-vs-bot parts are auto-resolved)
    for (const al of this.allies(b)) {
      if (al !== a && G.status[al][a] !== 'war' && G.status[al][a] !== 'ally') {
        setStatus(al, a, 'war');
        setRel(al, a, Math.min(G.rel[al][a], -40));
        if (al === PLAYER) UI.log(`Your ally ${B.name} was attacked — you are now at war with ${A.name}.`, 'warn');
        else if (a === PLAYER) UI.log(`${G.nations[al].name} joins the war against you as ${B.name}'s ally!`, 'bad');
        else UI.log(`${G.nations[al].name} joins ${B.name} against ${A.name}.`, 'info');
      }
    }
    if (a === PLAYER || b === PLAYER) {
      const enemy = a === PLAYER ? b : a;
      for (const al of this.allies(PLAYER)) {
        if (al !== enemy && G.status[al][enemy] !== 'war' && G.status[al][enemy] !== 'ally') {
          setStatus(al, enemy, 'war');
          setRel(al, enemy, Math.min(G.rel[al][enemy], -40));
          UI.log(`Your ally ${G.nations[al].name} declares war on ${G.nations[enemy].name}.`, 'good');
        }
      }
    }
  },

  // a bot allied with the player keeps fighting while the player is at war with the same enemy
  jointWar(a, b) {
    return (G.status[a][PLAYER] === 'ally' && atWar(PLAYER, b)) || (G.status[b][PLAYER] === 'ally' && atWar(PLAYER, a));
  },

  makePeace(a, b) {
    setStatus(a, b, 'peace');
    setRel(a, b, Math.max(G.rel[a][b], -15));
  },

  // ----- player actions (return a message string) -----
  playerDeclareWar(id) {
    const n = G.nations[id];
    if (G.status[PLAYER][id] === 'war') return `Already at war with ${n.name}`;
    if (G.status[PLAYER][id] === 'ally') UI.log(`You betrayed your alliance with ${n.name}!`, 'warn');
    this.declareWar(PLAYER, id);
    // other nations dislike warmongers
    for (const o of G.nations) if (!o.isPlayer && o.id !== id && o.alive) addRel(PLAYER, o.id, -5);
    return null;
  },

  playerProposePeace(id) {
    const n = G.nations[id];
    const cd = this.cooldown(id, 'peace', 25);
    if (cd) return `${n.name} will not hear another peace offer for ${cd}s`;
    const r = G.rel[PLAYER][id];
    const mine = this.strength(PLAYER), theirs = this.strength(id);
    const losing = theirs < mine * 0.8;
    const chance = clamp(0.15 + (r + 50) / 100 + (losing ? 0.35 : 0) - n.aggression * 0.25, 0.03, 0.95);
    if (Math.random() < chance) {
      this.makePeace(PLAYER, id);
      UI.log(`🕊 ${n.name} accepted your peace offer.`, 'good');
      for (const u of unitsOf(id, 'sword')) if (u.task.type === 'attackmove' || u.task.type === 'attack') setTask(u, { type: 'idle' });
      n.ai.attacking = false;
    } else {
      addRel(PLAYER, id, -2);
      UI.log(`${n.name} rejected your peace offer. (Improve relations with a diplomat or beat their army.)`, 'warn');
    }
    return null;
  },

  playerProposeAlliance(id) {
    const n = G.nations[id];
    if (!this.hasTradingPost()) return 'You need a finished Trading Post to form alliances';
    if (G.status[PLAYER][id] === 'war') return 'Make peace first';
    const r = G.rel[PLAYER][id];
    if (r < CFG.ALLIANCE_MIN) return `${n.name} needs friendliness ${CFG.ALLIANCE_MIN}+ (now ${Math.round(r)})`;
    const cd = this.cooldown(id, 'ally', 20);
    if (cd) return `Wait ${cd}s before asking again`;
    const chance = clamp((r - 40) / 55 - n.aggression * 0.15, 0.1, 0.98);
    if (Math.random() < chance) {
      setStatus(PLAYER, id, 'ally');
      UI.log(`🤝 ${n.name} is now your ally!`, 'good');
      checkVictory();
    } else {
      UI.log(`${n.name} is not ready for an alliance yet. Keep talking.`, 'warn');
    }
    return null;
  },

  canTrade(id) {
    if (!this.hasTradingPost()) return 'Build a Trading Post first';
    if (G.status[PLAYER][id] === 'war') return 'Cannot trade with an enemy';
    if (G.status[PLAYER][id] !== 'ally' && G.rel[PLAYER][id] < CFG.FRIENDLY_MIN) return `Needs friendliness ${CFG.FRIENDLY_MIN}+`;
    return null;
  },

  trade(id, res, buy) {
    const err = this.canTrade(id);
    if (err) return err;
    const me = G.nations[PLAYER], them = G.nations[id];
    const price = CFG.PRICES[res], lot = CFG.LOT;
    if (buy) {
      if (me.res.money < price) return `You need ${price} 💰`;
      if (them.res[res] < lot) return `${them.name} has no ${res} to sell`;
      me.res.money -= price; them.res.money += price;
      me.res[res] += lot; them.res[res] -= lot;
    } else {
      if (me.res[res] < lot) return `You need ${lot} ${RES_ICONS[res]}`;
      if (them.res.money < price) return `${them.name} cannot afford it`;
      me.res[res] -= lot; them.res[res] += lot;
      me.res.money += price; them.res.money -= price;
    }
    addRel(PLAYER, id, 0.5);
    return null;
  },

  sendDiplomat(id, unit) {
    const d = unit || G.units.find(u => u.owner === PLAYER && u.type === 'diplomat' && u.task.type === 'idle')
      || G.units.find(u => u.owner === PLAYER && u.type === 'diplomat' && !(u.task.type === 'talk' && u.task.nation === id));
    if (!d) return 'No diplomat available. Make one at a Trading Post.';
    cmdTalk(d, id);
    UI.log(`Diplomat sent to ${G.nations[id].name}.`, 'info');
    return null;
  },

  // ----- background simulation -----
  tickTimer: 0,
  battleTimer: 0,
  update(dt) {
    this.tickTimer += dt;
    this.battleTimer += dt;
    if (this.tickTimer >= 5) { this.tickTimer = 0; this.relationsTick(); }
    if (this.battleTimer >= 6) { this.battleTimer = 0; this.autoBattles(); }
  },

  relationsTick() {
    const N = G.nations;
    for (const a of N) {
      if (!a.alive || a.isPlayer) continue;
      // attitude toward the player
      const st = G.status[a.id][PLAYER];
      const warBias = AI_STRATEGIES[a.ai.strategy].warBias;
      let drift = (0.45 - a.aggression) * 0.8 - warBias + rand(-1, 1);
      if (st === 'ally') drift = Math.max(drift, 0.2);
      if (st === 'war') drift = -0.3;
      // a much stronger player is intimidating, a much weaker one is tempting
      const ratio = (Diplo.strength(PLAYER) + 1) / (Diplo.strength(a.id) + 1);
      if (ratio < 0.6 && a.aggression > 0.5) drift -= 0.3;
      else if (ratio > 1.6) drift += 0.2;
      addRel(a.id, PLAYER, drift);
      const r = G.rel[a.id][PLAYER];
      // bots don't gang up on the player all at once: at least WAR_GAP seconds between declarations
      if (st === 'peace' && r < -40 + warBias * 40 && G.time > CFG.PEACE_GRACE && G.time - (G.lastWarOnPlayer ?? -1e9) > CFG.WAR_GAP
          && unitsOf(a.id, 'sword').length >= 3 && Math.random() < clamp(0.08 + a.aggression * 0.08 + a.greed * 0.12 + warBias * 0.3, 0.01, 1)) {
        G.lastWarOnPlayer = G.time;
        this.declareWar(a.id, PLAYER);
      } else if (st === 'ally' && r < 20) {
        setStatus(a.id, PLAYER, 'peace');
        UI.log(`${a.name} has ended its alliance with you.`, 'warn');
      } else if (st === 'war' && r > 10 && Math.random() < 0.25) {
        this.makePeace(a.id, PLAYER);
        UI.log(`🕊 ${a.name} offers peace and stops the war.`, 'good');
        a.ai.attacking = false;
      }

      // bot-vs-bot politics
      for (const b of N) {
        if (b.id <= a.id || !b.alive || b.isPlayer) continue;
        const s = G.status[a.id][b.id];
        addRel(a.id, b.id, rand(-3, 3) - (a.aggression + b.aggression - 1) * 0.8);
        const rr = G.rel[a.id][b.id];
        const urgeA = a.greed + AI_STRATEGIES[a.ai.strategy].warBias;
        const urgeB = b.greed + AI_STRATEGIES[b.ai.strategy].warBias;
        const greedier = urgeA === urgeB ? (a.aggression > b.aggression ? a : b) : (urgeA > urgeB ? a : b);
        const greed = clamp(Math.max(urgeA, urgeB), 0, 1);
        const diplomaticAlliance = (a.ai.strategy === 'diplomacy' && buildingsOf(a.id, 'trading_post', true).length)
          || (b.ai.strategy === 'diplomacy' && buildingsOf(b.id, 'trading_post', true).length);
        if (s === 'peace' && rr < -55 + greed * 15 && G.time > CFG.PEACE_GRACE * 0.6
            && Math.random() < 0.05 + greed * 0.2) {
          const att = greedier.id, def = att === a.id ? b.id : a.id;
          this.declareWar(att, def);
        } else if (s === 'war' && (rr > -20 || Math.random() < 0.03) && !this.jointWar(a.id, b.id)) {
          this.makePeace(a.id, b.id);
          UI.log(`${a.name} and ${b.name} signed a peace treaty.`, 'info');
        } else if (s === 'peace' && ((diplomaticAlliance && rr >= CFG.ALLIANCE_MIN && Math.random() < 0.25)
            || (rr > 75 && Math.random() < 0.1))) {
          setStatus(a.id, b.id, 'ally');
          UI.log(`${a.name} and ${b.name} formed an alliance.`, 'info');
        } else if (s === 'ally' && rr < 30) {
          setStatus(a.id, b.id, 'peace');
        }
      }
    }
  },

  // Bot vs bot conflicts are auto-resolved: skirmishes kill real units and eventually a base falls.
  autoBattles() {
    const N = G.nations;
    for (const a of N) {
      for (const b of N) {
        if (b.id <= a.id || a.isPlayer || b.isPlayer || !a.alive || !b.alive) continue;
        if (G.status[a.id][b.id] !== 'war') continue;
        const sa = this.strength(a.id) + 1, sb = this.strength(b.id) + 1;
        const aWins = Math.random() < sa / (sa + sb);
        const [w, l] = aWins ? [a, b] : [b, a];
        const lostL = this.loseUnits(l.id, 1);
        const lostW = Math.random() < 0.35 ? this.loseUnits(w.id, 1) : 0;
        G.warScore[w.id][l.id] += randInt(5, 9);
        G.warScore[l.id][w.id] = Math.max(0, G.warScore[l.id][w.id] - 4);
        const key = Math.min(w.id, l.id) + '-' + Math.max(w.id, l.id);
        G.battleLogAt = G.battleLogAt || {};
        if (lostL + lostW > 0 && G.time - (G.battleLogAt[key] ?? -1e9) > 45) {
          G.battleLogAt[key] = G.time;
          UI.log(`Battle: ${w.name} defeated ${l.name}'s army (${lostL} vs ${lostW} losses).`, 'info');
        }
        if (G.warScore[w.id][l.id] >= 160 && unitsOf(l.id, 'sword').length === 0) {
          eliminateNation(l.id, w.id);
        }
      }
    }
  },

  loseUnits(id, n) {
    let lost = 0;
    for (let i = 0; i < n; i++) {
      const pool = unitsOf(id, 'sword');
      const victim = pool.length ? pick(pool) : pick(unitsOf(id, 'block'));
      if (!victim) break;
      killUnit(victim);
      lost++;
    }
    return lost;
  },
};
