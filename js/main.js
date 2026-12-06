'use strict';

const Game = {
  last: 0,

  loadSprites() {
    const files = { ...SPRITE_FILES };
    for (const key of TINTED_SPRITES)
      for (const n of NATION_DEFS) {
        const hex = n.color.slice(1).toLowerCase();
        if (hex !== 'e74c3c') files[key + '@' + hex] = `sprites/tinted/${key}_${hex}.png`;
      }
    return Promise.all(Object.entries(files).map(([key, src]) => new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => { SPRITES[key] = img; res(); };
      img.onerror = () => rej(new Error('Could not load ' + src));
      img.src = src;
    })));
  },

  // sprite heights follow each image's aspect ratio
  computeSizes() {
    const ar = name => SPRITES[name].height / SPRITES[name].width;
    for (const d of Object.values(CFG.BUILDINGS)) d.h = d.w * ar(d.sprite);
    for (const d of Object.values(CFG.UNITS)) d.h = d.w * ar(d.sprite);
    CFG.PIG.h = CFG.PIG.w * ar('pig');
  },

  async init() {
    await this.loadSprites();
    this.computeSizes();
    R.init(document.getElementById('game'));
    initNations();
    genWorld();
    UI.init();
    const b = baseOf(PLAYER);
    R.cam.zoom = 1;
    R.centerOn(b.x, b.y);
    G.paused = true;
    UI.showHelp(true);
    requestAnimationFrame(t => this.frame(t));
  },

  start() {
    G.paused = false;
    UI.updateSpeedButtons();
    UI.log('Welcome! Select your blocks (drag) and right-click a tree to start chopping.', 'good');
    UI.log('Build a Fishing Hut by the water to feed new blocks.', 'info');
  },

  frame(t) {
    const realDt = Math.min(0.05, (t - (this.last || t)) / 1000);
    this.last = t;
    this.scroll(realDt);
    if (!G.paused && !G.over && G.started) {
      // fixed-size sub steps keep the simulation stable at higher speeds
      const steps = G.speed;
      for (let i = 0; i < steps; i++) this.step(realDt);
    }
    for (let i = UI.markers.length - 1; i >= 0; i--) {
      UI.markers[i].t += realDt;
      if (UI.markers[i].t > 0.6) UI.markers.splice(i, 1);
    }
    R.draw();
    UI.panelTimer -= realDt;
    if (UI.panelTimer <= 0) {
      UI.panelTimer = 0.2;
      UI.updateTopbar();
      UI.updatePanel();
      UI.refreshNations();
      UI.renderLog();
    }
    UI.drawMinimap();
    requestAnimationFrame(tt => this.frame(tt));
  },

  step(dt) {
    G.time += dt;
    for (const u of [...G.units]) if (G.byId.get(u.id) === u) updateUnit(u, dt);
    separate();
    for (const b of [...G.buildings]) updateBuilding(b, dt);
    for (const p of G.pigs) updatePig(p, dt);
    updateWorld(dt);
    AI.update(dt);
    Diplo.update(dt);
  },

  scroll(dt) {
    const k = UI.keys, sp = 700 * dt / R.cam.zoom;
    let dx = 0, dy = 0;
    if (k.arrowleft) dx -= sp;
    if (k.arrowright) dx += sp;
    if (k.arrowup) dy -= sp;
    if (k.arrowdown) dy += sp;
    if (UI.mouse.on && !UI.drag && document.hasFocus()) {
      const m = 14, W = R.canvas.width, H = R.canvas.height;
      if (UI.mouse.x < m) dx -= sp;
      if (UI.mouse.x > W - m) dx += sp;
      if (UI.mouse.y < m) dy -= sp;
      if (UI.mouse.y > H - m) dy += sp;
    }
    if (dx || dy) { R.cam.x += dx; R.cam.y += dy; R.clampCam(); }
  },
};

window.addEventListener('load', () => {
  Game.init().catch(err => {
    document.body.innerHTML = `<div style="color:#fff;padding:40px;font-family:sans-serif">
      <h2>Could not start the game</h2><p>${err.message}</p></div>`;
    console.error(err);
  });
});
