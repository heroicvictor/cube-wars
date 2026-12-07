'use strict';

const UI = {
  selection: [],
  markers: [],
  placing: null,
  mode: null,           // 'attackmove' | 'pickSacrifice' | 'pickDiplomat'
  modeData: null,
  groups: {},
  drag: null,
  pan: null,
  mouse: { x: 0, y: 0, on: false },
  mouseWorld: { x: 0, y: 0 },
  keys: {},
  lastCmdSig: '',
  logs: [],
  minimapBg: null,
  lastClick: { t: 0, id: 0 },
  panelTimer: 0,

  init() {
    const cv = R.canvas;
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('mousedown', e => this.onDown(e));
    window.addEventListener('mousemove', e => this.onMove(e));
    window.addEventListener('mouseup', e => this.onUp(e));
    cv.addEventListener('mouseenter', () => { this.mouse.on = true; });
    cv.addEventListener('mouseleave', () => { this.mouse.on = false; });
    cv.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', e => this.onKey(e, true));
    window.addEventListener('keyup', e => this.onKey(e, false));
    window.addEventListener('blur', () => { this.keys = {}; });

    document.getElementById('commands').addEventListener('click', e => {
      const b = e.target.closest('button[data-cmd]');
      if (b && !b.disabled) this.exec(b.dataset.cmd, b.dataset.arg);
    });
    document.getElementById('nations').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]');
      if (b) this.diploAction(+b.closest('.nation').dataset.id, b.dataset.act);
    });
    document.querySelectorAll('#speed button').forEach(b => b.addEventListener('click', () => {
      const s = +b.dataset.speed;
      if (s === 0) G.paused = !G.paused; else { G.speed = s; G.paused = false; }
      this.updateSpeedButtons();
    }));
    document.getElementById('helpBtn').addEventListener('click', () => this.showHelp(false));

    const mm = document.getElementById('minimap');
    const mmMove = e => {
      const r = mm.getBoundingClientRect();
      R.centerOn((e.clientX - r.left) / r.width * CFG.WORLD_W, (e.clientY - r.top) / r.height * CFG.WORLD_H);
    };
    mm.addEventListener('mousedown', e => {
      if (e.button === 2) {
        const r = mm.getBoundingClientRect();
        this.commandAt((e.clientX - r.left) / r.width * CFG.WORLD_W, (e.clientY - r.top) / r.height * CFG.WORLD_H, false);
        return;
      }
      this.mmDrag = true; mmMove(e);
    });
    mm.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('mousemove', e => { if (this.mmDrag) mmMove(e); });
    window.addEventListener('mouseup', () => { this.mmDrag = false; });

    this.buildNationCards();
    this.updateSpeedButtons();
  },

  // ---------- logging ----------
  log(text, kind = 'info') {
    this.logs.push({ text, kind, t: G.time, real: performance.now() });
    if (this.logs.length > 7) this.logs.shift();
    this.renderLog();
  },
  renderLog() {
    const el = document.getElementById('log');
    const now = performance.now();
    this.logs = this.logs.filter(l => now - l.real < 15000);
    el.innerHTML = this.logs.map(l => `<div class="msg ${l.kind}">${l.text}</div>`).join('');
  },
  error(text) { if (text) { this.log(text, 'warn'); } },

  // ---------- selection ----------
  deselect(e) {
    const i = this.selection.indexOf(e);
    if (i >= 0) this.selection.splice(i, 1);
  },
  select(list, add = false) {
    if (!add) this.selection = [];
    for (const e of list) if (!this.selection.includes(e)) this.selection.push(e);
  },
  ownUnits() { return this.selection.filter(e => e.kind === 'unit' && e.owner === PLAYER); },

  entityAt(wx, wy) {
    let best = null, bd = 16;
    for (const u of G.units) {
      const d = Math.hypot(u.x - wx, u.y - wy);
      if (d < bd) { bd = d; best = u; }
    }
    if (best) return best;
    for (const p of G.pigs) if (Math.hypot(p.x - wx, p.y - wy) < 16) return p;
    for (let i = G.buildings.length - 1; i >= 0; i--) {
      const b = G.buildings[i];
      if (Math.abs(wx - b.x) < b.w / 2 && Math.abs(wy - b.y) < b.h / 2) return b;
    }
    for (const t of G.trees) if (Math.hypot(t.x - wx, t.y - 10 - wy) < 18) return t;
    for (const r of G.rocks) if (Math.hypot(r.x - wx, r.y - wy) < 18) return r;
    return null;
  },

  // ---------- mouse ----------
  onDown(e) {
    if (G.over) return;
    const w = R.toWorld(e.offsetX, e.offsetY);
    if (e.button === 1) { this.pan = { x: e.clientX, y: e.clientY, cx: R.cam.x, cy: R.cam.y }; e.preventDefault(); return; }
    if (e.button === 2) {
      if (this.placing || this.mode) { this.cancelModes(); return; }
      this.commandAt(w.x, w.y, e.shiftKey);
      return;
    }
    if (e.button !== 0) return;
    if (this.placing) { this.tryPlace(w.x, w.y, e.shiftKey); return; }
    if (this.mode) { this.modeClick(w.x, w.y); return; }
    this.drag = { sx: e.offsetX, sy: e.offsetY, ex: e.offsetX, ey: e.offsetY, active: false, shift: e.shiftKey };
  },

  onMove(e) {
    const r = R.canvas.getBoundingClientRect();
    this.mouse.x = e.clientX - r.left; this.mouse.y = e.clientY - r.top;
    this.mouseWorld = R.toWorld(this.mouse.x, this.mouse.y);
    if (this.pan) {
      R.cam.x = this.pan.cx - (e.clientX - this.pan.x) / R.cam.zoom;
      R.cam.y = this.pan.cy - (e.clientY - this.pan.y) / R.cam.zoom;
      R.clampCam();
    }
    if (this.drag) {
      this.drag.ex = this.mouse.x; this.drag.ey = this.mouse.y;
      if (Math.abs(this.drag.ex - this.drag.sx) + Math.abs(this.drag.ey - this.drag.sy) > 6) this.drag.active = true;
    }
  },

  onUp(e) {
    if (e.button === 1) { this.pan = null; return; }
    if (e.button !== 0 || !this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (d.active) {
      const a = R.toWorld(Math.min(d.sx, d.ex), Math.min(d.sy, d.ey));
      const b = R.toWorld(Math.max(d.sx, d.ex), Math.max(d.sy, d.ey));
      const inBox = G.units.filter(u => u.owner === PLAYER && u.x >= a.x && u.x <= b.x && u.y >= a.y && u.y <= b.y);
      if (inBox.length || !d.shift) this.select(inBox, d.shift);
      return;
    }
    const w = R.toWorld(d.sx, d.sy);
    const ent = this.entityAt(w.x, w.y);
    if (!ent) { if (!d.shift) this.select([]); return; }
    const now = performance.now();
    if (ent.kind === 'unit' && ent.owner === PLAYER && this.lastClick.id === ent.id && now - this.lastClick.t < 350) {
      // double click: select all of that type on screen
      const tl = R.toWorld(0, 0), br = R.toWorld(R.canvas.width, R.canvas.height);
      this.select(G.units.filter(u => u.owner === PLAYER && u.type === ent.type && u.x > tl.x && u.x < br.x && u.y > tl.y && u.y < br.y));
    } else if (d.shift && ent.kind === 'unit' && ent.owner === PLAYER) {
      if (this.selection.includes(ent)) this.deselect(ent); else this.select([ent], true);
    } else this.select([ent]);
    this.lastClick = { t: now, id: ent.id };
  },

  onWheel(e) {
    e.preventDefault();
    const before = R.toWorld(e.offsetX, e.offsetY);
    R.cam.zoom = clamp(R.cam.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 0.3, 2.5);
    R.cam.x = before.x - e.offsetX / R.cam.zoom;
    R.cam.y = before.y - e.offsetY / R.cam.zoom;
    R.clampCam();
  },

  marker(x, y, color) { this.markers.push({ x, y, color, t: 0 }); },

  // right click: context command
  commandAt(x, y, queue) {
    const units = this.ownUnits();
    if (!units.length) return;
    const ent = this.entityAt(x, y);
    if (ent && ent.owner !== undefined && ent.owner !== PLAYER && (ent.kind === 'unit' || ent.kind === 'building')) {
      if (!atWar(PLAYER, ent.owner)) {
        this.log(`You are not at war with ${G.nations[ent.owner].name}. Declare war in the Diplomacy panel first.`, 'warn');
        return;
      }
      let n = 0;
      for (const u of units) if (cmdAttack(u, ent)) n++;
      if (n) this.marker(ent.x, ent.y, '#ff4040');
      return;
    }
    if (ent && ent.kind === 'tree') {
      const blocks = units.filter(u => u.type === 'block');
      if (blocks.length) {
        blocks.forEach((u, i) => cmdChop(u, i === 0 ? ent : null));
        this.marker(ent.x, ent.y, '#ffd34d');
        this.moveGroup(units.filter(u => u.type !== 'block'), x, y);
        return;
      }
    }
    if (ent && ent.kind === 'rock') {
      const blocks = units.filter(u => u.type === 'block');
      if (blocks.length) {
        blocks.forEach(u => cmdMine(u, ent));
        this.marker(ent.x, ent.y, '#ddd');
        this.moveGroup(units.filter(u => u.type !== 'block'), x, y);
        return;
      }
    }
    if (ent && ent.kind === 'pig') {
      const swords = units.filter(u => u.type === 'sword');
      if (swords.length) {
        swords.forEach((u, i) => cmdHunt(u, i === 0 ? ent : null));
        this.marker(ent.x, ent.y, '#ff9e9e');
        return;
      }
    }
    if (ent && ent.kind === 'building' && ent.owner === PLAYER) {
      const blocks = units.filter(u => u.type === 'block');
      if (!ent.built && blocks.length) { blocks.forEach(u => cmdBuild(u, ent)); this.marker(ent.x, ent.y, '#ffd34d'); return; }
      if (ent.type === 'fishing_hut' && blocks.length) {
        let n = 0;
        for (const u of blocks) if (cmdFish(u, ent)) n++;
        if (n < blocks.length) this.log(`Each fishing hut lets ${CFG.FISHERS_PER_HUT} blocks fish. Build more huts for more fishers.`, 'warn');
        this.marker(ent.x, ent.y, '#8fd3ff');
        return;
      }
    }
    if (ent && ent.kind === 'unit' && ent.owner !== PLAYER && units.some(u => u.type === 'diplomat')) {
      // not used; fall through to move
    }
    if (inPond(x, y, 4)) {
      const blocks = units.filter(u => u.type === 'block');
      const hut = freeHut(PLAYER, { x, y });
      if (blocks.length && hut) { blocks.forEach(u => cmdFish(u)); this.marker(x, y, '#8fd3ff'); return; }
    }
    this.moveGroup(units, x, y, this.keys.a);
  },

  moveGroup(units, x, y, attack = false) {
    if (!units.length) return;
    const pts = formationPoints(units.length, x, y);
    // keep the formation stable: assign by sorted positions
    const sorted = [...units].sort((a, b) => (a.y - b.y) || (a.x - b.x));
    sorted.forEach((u, i) => attack ? cmdAttackMove(u, pts[i].x, pts[i].y) : cmdMove(u, pts[i].x, pts[i].y));
    this.marker(x, y, attack ? '#ff4040' : '#5dff6d');
  },

  cancelModes() {
    this.placing = null; this.mode = null; this.modeData = null;
    this.setHint('');
  },

  setHint(text) {
    const h = document.getElementById('hint');
    h.textContent = text;
    h.style.display = text ? 'block' : 'none';
  },

  tryPlace(x, y, keep) {
    const builders = this.ownUnits().filter(u => u.type === 'block');
    if (!builders.length) { this.log('Select blocks to build with.', 'warn'); this.cancelModes(); return; }
    const err = placeBuilding(this.placing, PLAYER, x, y, builders);
    if (err) { this.log(err, 'warn'); return; }
    this.marker(x, y, '#ffd34d');
    if (!keep) this.cancelModes();
  },

  modeClick(x, y) {
    if (this.mode === 'attackmove') {
      this.moveGroup(this.ownUnits().filter(u => u.type !== 'diplomat'), x, y, true);
      this.cancelModes();
      return;
    }
    const ent = this.entityAt(x, y);
    const post = this.modeData && G.byId.get(this.modeData.postId);
    if (!post) { this.cancelModes(); return; }
    if (!ent || ent.kind !== 'unit' || ent.owner !== PLAYER || ent.type !== 'block') {
      this.log('Click one of your blocks.', 'warn');
      return;
    }
    if (this.mode === 'pickSacrifice') {
      this.modeData.sacrifice = ent;
      this.mode = 'pickDiplomat';
      this.setHint('Now click ANOTHER block — it will become the diplomat. (Right-click / Esc to cancel)');
    } else if (this.mode === 'pickDiplomat') {
      if (ent === this.modeData.sacrifice) { this.log('Pick a different block.', 'warn'); return; }
      const s = this.modeData.sacrifice;
      if (!alive(s)) { this.log('The chosen block is gone. Start again.', 'warn'); this.cancelModes(); return; }
      cmdConvert(s, post, 'sacrifice');
      cmdConvert(ent, post, 'diplomat');
      this.log('Both blocks are walking to the Trading Post.', 'info');
      this.cancelModes();
    }
  },

  // ---------- keyboard ----------
  onKey(e, down) {
    if (e.target && e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    this.keys[k] = down;
    if (!down || G.over || document.getElementById('modal').classList.contains('show')) {
      if (down && k === 'escape') this.closeModal();
      return;
    }
    if (/^[0-9]$/.test(k)) {
      if (e.ctrlKey) {
        this.groups[k] = this.ownUnits().map(u => u.id);
        this.log(`Group ${k} saved (${this.groups[k].length} units).`, 'info');
        e.preventDefault();
      } else if (this.groups[k]) {
        const list = this.groups[k].map(id => G.byId.get(id)).filter(Boolean);
        const now = performance.now();
        if (this.lastGroup === k && now - this.lastGroupT < 400 && list.length) R.centerOn(list[0].x, list[0].y);
        this.lastGroup = k; this.lastGroupT = now;
        this.select(list);
      }
      return;
    }
    if (k === 'escape') {
      if (this.placing || this.mode) this.cancelModes(); else this.select([]);
      return;
    }
    if (k === 'p' || k === ' ') { G.paused = !G.paused; this.updateSpeedButtons(); e.preventDefault(); return; }
    if (k === 'home') {
      const b = baseOf(PLAYER); if (b) R.centerOn(b.x, b.y);
      return;
    }
    if (k === 'e') { this.select(unitsOf(PLAYER, 'sword')); return; }
    if (k === '.') { this.select(G.units.filter(u => u.owner === PLAYER && u.type === 'block' && u.task.type === 'idle')); return; }
    const btn = document.querySelector(`#commands button[data-key="${k}"]`);
    if (btn && !btn.disabled) { this.exec(btn.dataset.cmd, btn.dataset.arg); e.preventDefault(); }
  },

  // ---------- commands ----------
  exec(cmd, arg) {
    const units = this.ownUnits();
    const blocks = units.filter(u => u.type === 'block');
    const swords = units.filter(u => u.type === 'sword');
    const sel = this.selection[0];
    switch (cmd) {
      case 'chop': {
        let ok = 0; for (const u of blocks) if (cmdChop(u)) ok++;
        if (!ok) this.log('No trees available.', 'warn');
        break;
      }
      case 'mine': blocks.forEach(u => cmdMine(u)); break;
      case 'fish': {
        let ok = 0; for (const u of blocks) if (cmdFish(u)) ok++;
        if (ok < blocks.length) this.log(ok ? `Only ${ok} could fish — each fishing hut has room for ${CFG.FISHERS_PER_HUT}.` : 'Build a Fishing Hut (with a free spot) first.', 'warn');
        break;
      }
      case 'build':
        this.placing = arg; this.mode = null;
        this.setHint(`Place the ${CFG.BUILDINGS[arg].name}: left-click to build (shift = keep placing), right-click / Esc to cancel.`);
        break;
      case 'stop': units.forEach(u => setTask(u, { type: 'idle' })); break;
      case 'hunt': swords.forEach(u => cmdHunt(u)); break;
      case 'attackmove':
        this.mode = 'attackmove'; this.placing = null;
        this.setHint('Attack-move: left-click a destination. Units fight everything hostile on the way.');
        break;
      case 'guard': {
        const b = baseOf(PLAYER); if (!b) break;
        const pts = formationPoints(swords.length, b.x, b.y + b.h / 2 + 50);
        swords.forEach((u, i) => setTask(u, { type: 'guard', x: pts[i].x, y: pts[i].y }));
        break;
      }
      case 'talk': units.filter(u => u.type === 'diplomat').forEach(u => cmdTalk(u, +arg)); this.log(`Diplomat sent to ${G.nations[+arg].name}.`, 'info'); break;
      case 'home': {
        const b = baseOf(PLAYER); if (b) this.moveGroup(units, b.x, b.y + b.h / 2 + 40);
        break;
      }
      case 'trainBlock': this.error(trainBlock(PLAYER)); break;
      case 'trainSword': {
        const pickFrom = blocks.length ? blocks[0] : null;
        this.error(trainSword(sel, pickFrom));
        break;
      }
      case 'makeDiplomat': {
        if (!sel || sel.type !== 'trading_post' || !sel.built) break;
        if (unitsOf(PLAYER, 'block').length < 2) { this.log('You need at least 2 blocks.', 'warn'); break; }
        this.mode = 'pickSacrifice'; this.modeData = { postId: sel.id };
        this.setHint('Click the block to GIVE UP (it will be destroyed). (Right-click / Esc to cancel)');
        break;
      }
      case 'selectArmy': this.select(unitsOf(PLAYER, 'sword')); break;
      case 'selectIdle': this.select(G.units.filter(u => u.owner === PLAYER && u.type === 'block' && u.task.type === 'idle')); break;
    }
    this.lastCmdSig = '';
  },

  diploAction(id, act) {
    const n = G.nations[id];
    if (!n.alive && act !== 'view') return;
    switch (act) {
      case 'war':
        if (G.status[PLAYER][id] === 'war') this.error(Diplo.playerProposePeace(id));
        else if (confirm(`Declare war on ${n.name}?`)) this.error(Diplo.playerDeclareWar(id));
        break;
      case 'ally': this.error(Diplo.playerProposeAlliance(id)); break;
      case 'diplomat': this.error(Diplo.sendDiplomat(id)); break;
      case 'trade': {
        const err = Diplo.canTrade(id);
        if (err) this.log(err, 'warn'); else this.openTrade(id);
        break;
      }
      case 'view': {
        const t = G.territories.find(t => t.home === id) || G.territories.find(t => t.owner === id);
        if (t) R.centerOn(t.x, t.y);
        break;
      }
    }
    this.refreshNations();
  },

  // ---------- panels ----------
  buildNationCards() {
    const el = document.getElementById('nations');
    el.innerHTML = G.nations.filter(n => !n.isPlayer).map(n => `
      <div class="nation" data-id="${n.id}">
        <div class="nhead"><span class="dot" style="background:${n.color}"></span><b>${n.name}</b><span class="status"></span></div>
        <div class="relrow"><div class="relbar"><div class="fill"></div><div class="mid"></div></div><span class="reltext"></span></div>
        <div class="nstats"></div>
        <div class="nbtns">
          <button data-act="war"></button>
          <button data-act="diplomat" title="Send a diplomat to raise friendliness">🎩 Diplomat</button>
          <button data-act="ally" title="Requires a Trading Post and friendliness ${CFG.ALLIANCE_MIN}+">🤝 Ally</button>
          <button data-act="trade" title="Requires a Trading Post and friendliness ${CFG.FRIENDLY_MIN}+">💱 Trade</button>
          <button data-act="view" title="Show on map">👁</button>
        </div>
      </div>`).join('');
  },

  refreshNations() {
    for (const card of document.querySelectorAll('#nations .nation')) {
      const id = +card.dataset.id, n = G.nations[id];
      const st = n.alive ? G.status[PLAYER][id] : 'gone';
      const r = Math.round(G.rel[PLAYER][id]);
      card.classList.toggle('dead', !n.alive);
      const s = card.querySelector('.status');
      s.textContent = { peace: 'Peace', war: 'WAR', ally: 'Ally', gone: 'Conquered' }[st];
      s.className = 'status ' + st;
      const fill = card.querySelector('.fill');
      fill.style.left = r >= 0 ? '50%' : `${50 + r / 2}%`;
      fill.style.width = `${Math.abs(r) / 2}%`;
      fill.style.background = r >= CFG.ALLIANCE_MIN ? '#4caf50' : r >= CFG.FRIENDLY_MIN ? '#9ccc65' : r >= 0 ? '#cddc39' : r > -40 ? '#ff9800' : '#f44336';
      const mood = r >= CFG.ALLIANCE_MIN ? 'loyal' : r >= CFG.FRIENDLY_MIN ? 'friendly' : r >= -20 ? 'neutral' : r > -40 ? 'unfriendly' : 'hostile';
      card.querySelector('.reltext').textContent = `${r} ${mood}`;
      const sw = n.alive ? unitsOf(id, 'sword').length : 0, bl = n.alive ? unitsOf(id, 'block').length : 0;
      const talking = G.units.filter(u => u.owner === PLAYER && u.task.type === 'talk' && u.task.nation === id).length;
      card.querySelector('.nstats').textContent = n.alive
        ? `⚔ ${sw} swords · ■ ${bl} blocks${talking ? ` · 🎩 ${talking} talking` : ''}`
        : '';
      const war = card.querySelector('[data-act="war"]');
      war.textContent = st === 'war' ? '🕊 Peace' : '⚔ War';
      war.className = st === 'war' ? 'peace' : 'war';
      for (const b of card.querySelectorAll('button')) if (b.dataset.act !== 'view') b.disabled = !n.alive;
      card.querySelector('[data-act="trade"]').classList.toggle('off', !!Diplo.canTrade(id));
      card.querySelector('[data-act="ally"]').classList.toggle('off', !Diplo.hasTradingPost() || r < CFG.ALLIANCE_MIN || st !== 'peace');
      card.querySelector('[data-act="diplomat"]').classList.toggle('off', !unitsOf(PLAYER, 'diplomat').length);
    }
  },

  updateTopbar() {
    const n = G.nations[PLAYER];
    for (const k of ['wood', 'stone', 'money', 'fish', 'meat']) {
      document.getElementById('r-' + k).textContent = Math.floor(n.res[k]);
    }
    const pop = G.units.filter(u => u.owner === PLAYER).length;
    document.getElementById('r-pop').textContent = `${pop}/${CFG.POP_CAP}`;
    const m = Math.floor(G.time / 60), s = Math.floor(G.time % 60);
    document.getElementById('clock').textContent = `${m}:${String(s).padStart(2, '0')}`;
  },

  updateSpeedButtons() {
    document.querySelectorAll('#speed button').forEach(b => {
      const s = +b.dataset.speed;
      b.classList.toggle('on', s === 0 ? G.paused : !G.paused && G.speed === s);
    });
    document.getElementById('pausedBanner').style.display = G.paused ? 'block' : 'none';
  },

  describeTask(u) {
    const t = u.task;
    const secs = v => `${Math.max(0, Math.ceil(v))}s`;
    switch (t.type) {
      case 'idle': return 'Idle';
      case 'move': return 'Moving';
      case 'guard': return 'Guarding the base';
      case 'attackmove': return 'Attack-moving';
      case 'attack': {
        const e = G.byId.get(t.targetId);
        return e ? `Fighting ${G.nations[e.owner].name}'s ${e.kind === 'unit' ? CFG.UNITS[e.type].name : CFG.BUILDINGS[e.type].name}` : 'Fighting';
      }
      case 'chop': return t.phase === 'goto' ? 'Walking to a tree' : t.phase === 'work' ? `Chopping (${secs(t.timer)})` : 'Carrying wood to the base';
      case 'mine': return t.phase === 'goto' ? 'Walking to the quarry' : `Mining (${secs(t.timer)})`;
      case 'fish': return t.phase === 'goto' ? 'Walking to the fishing hut' : `Fishing (${secs(t.timer)})`;
      case 'build': return 'Building';
      case 'hunt': return { search: 'Hunting: searching for pigs', chase: 'Hunting: chasing a pig', return: 'Bringing a pig home' }[t.phase];
      case 'talk': return `${t.phase === 'goto' ? 'Travelling to' : 'Talking with'} ${G.nations[t.nation].name}`;
      case 'convert': {
        const b = G.byId.get(t.bId);
        return t.into === 'sword' ? 'Going to the barracks to train' : t.into === 'diplomat' ? 'Going to become a diplomat' : `Going to the ${b ? 'trading post' : '...'} (will be given up)`;
      }
    }
    return '';
  },

  updatePanel() {
    // drop dead entities
    this.selection = this.selection.filter(e => G.byId.get(e.id) === e);
    const sel = this.selection;
    const info = document.getElementById('selinfo');
    if (!sel.length) {
      info.innerHTML = `<div class="title">Nothing selected</div>
        <div class="sub">Drag to select blocks. Right-click trees, rocks, huts, pigs or enemies to give orders.</div>`;
    } else if (sel.length === 1) {
      info.innerHTML = this.entityInfo(sel[0]);
    } else {
      const counts = {};
      for (const e of sel) {
        const name = e.kind === 'unit' ? CFG.UNITS[e.type].name : e.kind;
        counts[name] = (counts[name] || 0) + 1;
      }
      const tasks = {};
      for (const e of sel) if (e.kind === 'unit') { const d = this.describeTask(e).replace(/ \(.*\)/, ''); tasks[d] = (tasks[d] || 0) + 1; }
      info.innerHTML = `<div class="title">${sel.length} selected</div>
        <div class="sub">${Object.entries(counts).map(([k, v]) => `${v} × ${k}`).join(', ')}</div>
        <div class="sub small">${Object.entries(tasks).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ')}</div>`;
    }
    const sig = this.commandSignature();
    if (sig !== this.lastCmdSig) {
      this.lastCmdSig = sig;
      document.getElementById('commands').innerHTML = this.commandButtons();
    }
  },

  entityInfo(e) {
    if (e.kind === 'tree') return `<div class="title">🌳 Tree</div><div class="sub">Blocks chop it in ${CFG.CHOP_TIME}s and carry ${CFG.CHOP_WOOD} wood back to base.</div>`;
    if (e.kind === 'rock') return `<div class="title">🪨 Stone quarry</div><div class="sub">Blocks mine ${CFG.MINE_STONE} stone every ${CFG.MINE_TIME}s, ${CFG.MINE_MONEY_CHANCE * 100}% chance of finding ${CFG.MINE_MONEY} money.</div>`;
    if (e.kind === 'pig') return `<div class="title">🐖 Pig</div><div class="sub">Sword blocks can hunt it for ${CFG.PIG_MEAT} meat.</div>`;
    const n = G.nations[e.owner];
    const owner = `<span class="dot" style="background:${n.color}"></span>${e.owner === PLAYER ? 'Yours' : n.name}`;
    if (e.kind === 'unit') {
      return `<div class="title">${CFG.UNITS[e.type].name} <span class="owner">${owner}</span></div>
        <div class="sub">❤ ${Math.ceil(e.hp)}/${e.maxHp}${CFG.UNITS[e.type].dmg ? ` · ⚔ ${CFG.UNITS[e.type].dmg}` : ''}</div>
        <div class="sub">${this.describeTask(e)}</div>`;
    }
    const d = CFG.BUILDINGS[e.type];
    let extra = '';
    if (!e.built) extra = `Under construction: ${Math.floor(e.progress / d.time * 100)}%`;
    else if (e.type === 'base') extra = e.queue.length ? `Training ${e.queue.length} block(s): ${Math.ceil(e.queue[0].t)}s` : 'Train new blocks with food (fish or meat).';
    else if (e.type === 'fishing_hut') extra = `Fishers: ${fishersOf(e)}/${CFG.FISHERS_PER_HUT}`;
    else if (e.type === 'barracks') extra = `Sword blocks trained: ${e.converted}/${CFG.BARRACKS_LIMIT}${e.pending ? ` (+${e.pending} on the way)` : ''}`;
    else if (e.type === 'trading_post') extra = 'Make diplomats here. Trade with friendly nations in the Diplomacy panel.';
    return `<div class="title">${d.name} <span class="owner">${owner}</span></div>
      <div class="sub">❤ ${Math.ceil(e.hp)}/${e.maxHp}</div><div class="sub">${extra}</div>`;
  },

  commandSignature() {
    const s = this.selection;
    const types = [...new Set(s.map(e => e.owner === PLAYER ? e.type || e.kind : 'other'))].sort().join(',');
    const b = s[0];
    let extra = '';
    if (s.length === 1 && b.kind === 'building') extra = `${b.built}|${barracksSlots(b)}`;
    if (types.includes('diplomat')) extra += G.nations.map(n => n.alive ? 1 : 0).join('');
    return `${types}|${s.length === 1 ? b.id : ''}|${extra}`;
  },

  btn(cmd, label, key, opts = {}) {
    return `<button data-cmd="${cmd}" ${opts.arg !== undefined ? `data-arg="${opts.arg}"` : ''} ${key ? `data-key="${key}"` : ''}
      ${opts.disabled ? 'disabled' : ''} title="${opts.title || ''}">${label}${key ? `<span class="key">${key.toUpperCase()}</span>` : ''}</button>`;
  },

  commandButtons() {
    const s = this.selection;
    const own = s.filter(e => e.owner === PLAYER);
    const out = [];
    const types = new Set(own.map(e => e.type));
    if (types.has('block')) {
      out.push(this.btn('chop', '🪓 Chop', 'c', { title: `${CFG.CHOP_TIME}s per tree, carries ${CFG.CHOP_WOOD} wood to base` }));
      out.push(this.btn('mine', '⛏ Mine', 'm', { title: `${CFG.MINE_TIME}s for ${CFG.MINE_STONE} stone, 10% chance for 10 money` }));
      out.push(this.btn('fish', '🎣 Fish', 'f', { title: 'Needs a fishing hut with a free spot' }));
      for (const [type, key] of [['fishing_hut', 'y'], ['barracks', 'b'], ['trading_post', 't']]) {
        const d = CFG.BUILDINGS[type];
        out.push(this.btn('build', `🔨 ${d.name}<small>${costText(d.cost)}</small>`, key, { arg: type, title: d.desc }));
      }
    }
    if (types.has('sword')) {
      out.push(this.btn('hunt', '🐖 Hunt', 'h', { title: 'Wander away from the base, find a pig and bring it back (10 meat)' }));
      out.push(this.btn('attackmove', '⚔ Attack-move', 'a', { title: 'Move and fight anything hostile on the way' }));
      out.push(this.btn('guard', '🛡 Guard base', 'g'));
    }
    if (types.has('diplomat')) {
      for (const n of G.nations) {
        if (n.isPlayer || !n.alive) continue;
        out.push(this.btn('talk', `💬 Talk to <span style="color:${n.color}">${n.name}</span>`, '', { arg: n.id }));
      }
      out.push(this.btn('home', '🏠 Return', 'r'));
    }
    if (own.some(e => e.kind === 'unit')) out.push(this.btn('stop', '✋ Stop', 's'));
    if (s.length === 1 && own.length === 1 && own[0].kind === 'building') {
      const b = own[0];
      if (b.built && b.type === 'base') {
        out.push(this.btn('trainBlock', `■ Train Block<small>${costText(CFG.TRAIN_BLOCK.cost)}</small>`, 'q', { title: `${CFG.TRAIN_BLOCK.time}s. Food = fish or meat.` }));
        out.push(this.btn('selectIdle', '💤 Idle blocks', '.'));
        out.push(this.btn('selectArmy', '⚔ All swords', 'e'));
      }
      if (b.built && b.type === 'barracks') {
        out.push(this.btn('trainSword', `⚔ Train Sword Block<small>${costText(CFG.TRAIN_SWORD.cost)} · ${barracksSlots(b)} left</small>`, 'q',
          { disabled: barracksSlots(b) <= 0, title: 'Turns your nearest idle block into a sword block' }));
      }
      if (b.built && b.type === 'trading_post') {
        out.push(this.btn('makeDiplomat', '🎩 Make Diplomat<small>costs 2 blocks</small>', 'q',
          { title: 'Pick one block to give up and another to become a diplomat' }));
      }
    }
    if (!s.length) {
      out.push(this.btn('selectIdle', '💤 Idle blocks', '.'));
      out.push(this.btn('selectArmy', '⚔ All swords', 'e'));
    }
    return out.join('');
  },

  // ---------- minimap ----------
  drawMinimap() {
    const mm = document.getElementById('minimap');
    const ctx = mm.getContext('2d');
    const sx = mm.width / CFG.WORLD_W, sy = mm.height / CFG.WORLD_H;
    if (!this.minimapBg && R.bg) {
      const c = document.createElement('canvas'); c.width = mm.width; c.height = mm.height;
      c.getContext('2d').drawImage(R.bg, 0, 0, mm.width, mm.height);
      this.minimapBg = c;
    }
    if (this.minimapBg) ctx.drawImage(this.minimapBg, 0, 0);
    ctx.fillStyle = '#1b5e20';
    for (const t of G.trees) ctx.fillRect(t.x * sx - 0.5, t.y * sy - 0.5, 1.5, 1.5);
    for (const b of G.buildings) {
      ctx.fillStyle = G.nations[b.owner].color;
      ctx.fillRect((b.x - b.w / 2) * sx, (b.y - b.h / 2) * sy, Math.max(3, b.w * sx), Math.max(3, b.h * sy));
      ctx.strokeStyle = '#000'; ctx.lineWidth = 0.5;
      ctx.strokeRect((b.x - b.w / 2) * sx, (b.y - b.h / 2) * sy, Math.max(3, b.w * sx), Math.max(3, b.h * sy));
    }
    for (const u of G.units) {
      ctx.fillStyle = G.nations[u.owner].color;
      const s = u.type === 'sword' ? 3 : 2;
      ctx.fillRect(u.x * sx - s / 2, u.y * sy - s / 2, s, s);
    }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
    const c = R.cam;
    ctx.strokeRect(c.x * sx, c.y * sy, R.canvas.width / c.zoom * sx, R.canvas.height / c.zoom * sy);
  },

  // ---------- modals ----------
  openModal(html, pause = true) {
    const m = document.getElementById('modal');
    document.getElementById('modalBox').innerHTML = html;
    m.classList.add('show');
    if (pause) { this.modalPaused = !G.paused; G.paused = true; this.updateSpeedButtons(); }
  },
  closeModal() {
    const m = document.getElementById('modal');
    if (!m.classList.contains('show') || G.over || !G.started) return;
    m.classList.remove('show');
    if (this.modalPaused) { G.paused = false; this.modalPaused = false; this.updateSpeedButtons(); }
  },

  openTrade(id) {
    this.tradeId = id;
    this.openModal('<div id="tradeBox"></div>');
    this.renderTrade();
  },

  renderTrade() {
    const id = this.tradeId, n = G.nations[id], me = G.nations[PLAYER];
    const rows = Object.keys(CFG.PRICES).map(k => {
      const p = CFG.PRICES[k];
      return `<tr><td>${RES_ICONS[k]} ${k}</td><td>${Math.floor(me.res[k])}</td><td>${Math.floor(n.res[k])}</td>
        <td><button data-trade="${k}" data-buy="1">Buy ${CFG.LOT} for ${p}💰</button></td>
        <td><button data-trade="${k}" data-buy="0">Sell ${CFG.LOT} for ${p}💰</button></td></tr>`;
    }).join('');
    document.getElementById('tradeBox').innerHTML = `
      <h2>💱 Trade with <span style="color:${n.color}">${n.name}</span></h2>
      <p>Your money: <b>${Math.floor(me.res.money)} 💰</b> · Their money: <b>${Math.floor(n.res.money)} 💰</b></p>
      <table class="trade"><tr><th>Resource</th><th>You</th><th>${n.name}</th><th></th><th></th></tr>${rows}</table>
      <p class="small">Every trade slightly improves friendliness. The game is paused while trading.</p>
      <div class="center"><button id="closeTrade">Close</button></div>`;
    document.querySelectorAll('#tradeBox button[data-trade]').forEach(b => b.addEventListener('click', () => {
      const err = Diplo.trade(id, b.dataset.trade, b.dataset.buy === '1');
      if (err) this.log(err, 'warn');
      this.renderTrade();
    }));
    document.getElementById('closeTrade').addEventListener('click', () => this.closeModal());
  },

  helpHtml() {
    return `
      <h1>■ Cube Wars</h1>
      <p>Six nations of blocks share one land. You rule <b style="color:#2f7bff">the blue nation</b>; the other five are run by bots.
      Grow your economy, make friends — or crush your rivals in battle.</p>
      <div class="cols">
      <div>
      <h3>Economy</h3>
      <ul>
        <li><b>Chop</b> a tree: ${CFG.CHOP_TIME}s, then the block walks back to base with <b>${CFG.CHOP_WOOD} wood</b>.</li>
        <li><b>Mine</b> stone: ${CFG.MINE_TIME}s for <b>${CFG.MINE_STONE} stone</b>, no return trip, ${CFG.MINE_MONEY_CHANCE * 100}% chance of finding <b>${CFG.MINE_MONEY} money</b>.</li>
        <li><b>Fish</b>: build a <b>Fishing Hut</b> by the water. Each hut lets ${CFG.FISHERS_PER_HUT} blocks fish.</li>
        <li><b>Hunt</b>: sword blocks wander away from your base, find a pig and bring it home (<b>${CFG.PIG_MEAT} meat</b>).</li>
        <li>Your <b>Base</b> trains new blocks for ${CFG.TRAIN_BLOCK.cost.food} food (fish or meat).</li>
        <li>A <b>Barracks</b> turns up to ${CFG.BARRACKS_LIMIT} blocks into <b>sword blocks</b>. Sword blocks fight and hunt but can't chop, mine or fish.</li>
      </ul>
      <h3>Diplomacy</h3>
      <ul>
        <li>Build a <b>Trading Post</b>. It makes a <b>diplomat</b> by giving up one block of your choice and converting another.</li>
        <li>Send diplomats to a nation: they talk and raise <b>friendliness</b>.</li>
        <li>Friendliness ${CFG.FRIENDLY_MIN}+: <b>trade</b> (e.g. 5 wood ↔ 4 money). ${CFG.ALLIANCE_MIN}+: propose an <b>alliance</b>.</li>
        <li>Aggressive nations grow hostile over time and will declare war. Bot-vs-bot wars are auto-resolved.</li>
      </ul>
      </div>
      <div>
      <h3>Controls</h3>
      <ul>
        <li><b>Left-drag</b>: select units · <b>double-click</b>: all of that type on screen · <b>Shift</b>: add</li>
        <li><b>Right-click</b>: smart order — tree = chop, rock = mine, hut = fish, pig = hunt, enemy = attack, ground = move</li>
        <li><b>A</b> + click: attack-move · <b>S</b>: stop · <b>E</b>: all swords · <b>.</b>: idle blocks</li>
        <li><b>Ctrl+1-9</b>: save group · <b>1-9</b>: recall (twice to jump)</li>
        <li><b>Arrows / screen edge / middle-drag / minimap</b>: scroll · <b>Wheel</b>: zoom · <b>Home</b>: your base</li>
        <li><b>Space/P</b>: pause · speed buttons at the top</li>
      </ul>
      <h3>Winning</h3>
      <ul>
        <li>Conquer a nation by destroying its base. Win by conquering or allying with every other nation.</li>
        <li>You lose if your base is destroyed.</li>
      </ul>
      </div>
      </div>`;
  },

  aiDifficultyHtml() {
    const options = Object.keys(CFG.AI_DIFFICULTIES).map(level =>
      `<option value="${level}" ${level === 'medium' ? 'selected' : ''}>${level[0].toUpperCase() + level.slice(1)}</option>`
    ).join('');
    const rivals = G.nations.filter(n => !n.isPlayer).map(n => `
      <label class="ai-difficulty-row">
        <span style="color:${n.color}">${n.name}</span>
        <select data-ai-difficulty="${n.id}" aria-label="${n.name} difficulty">${options}</select>
      </label>`).join('');
    return `<h3>Computer difficulty</h3>
      <p class="small">Choose a level for each rival. Higher levels build larger armies and attack more effectively.</p>
      <div class="ai-difficulty-list">${rivals}</div>`;
  },

  showHelp(first) {
    this.openModal(this.helpHtml() + (first ? this.aiDifficultyHtml() : '')
      + `<div class="center"><button id="startBtn" class="big">${first ? '▶ Start game' : 'Close'}</button></div>`, !first);
    document.getElementById('startBtn').addEventListener('click', () => {
      if (first) {
        for (const n of G.nations) {
          if (n.isPlayer) continue;
          const select = document.querySelector(`[data-ai-difficulty="${n.id}"]`);
          n.ai.difficulty = select.value;
          const difficulty = CFG.AI_DIFFICULTIES[n.ai.difficulty];
          n.ai.waveSize = difficulty.waveSize;
          n.ai.nextThink = Math.random() * difficulty.thinkInterval;
        }
        G.started = true;
        document.getElementById('modal').classList.remove('show');
        Game.start();
      }
      else this.closeModal();
    });
  },

  gameOver(win) {
    if (G.over) return;
    G.over = true;
    const mins = Math.floor(G.time / 60);
    this.openModal(`<h1>${win ? '🏆 Victory!' : '💀 Defeat'}</h1>
      <p>${win ? 'Every nation has been conquered or is now your ally.' : 'Your base has been destroyed.'}</p>
      <p>Time played: ${mins} min ${Math.floor(G.time % 60)} s</p>
      <div class="center"><button class="big" onclick="location.reload()">Play again</button></div>`, false);
  },
};
