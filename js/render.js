'use strict';

const R = {
  canvas: null, ctx: null, bg: null, BG_SCALE: 0.5,
  cam: { x: 0, y: 0, zoom: 1 },

  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());
  },

  resize() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
    this.clampCam();
  },

  clampCam() {
    const c = this.cam;
    const vw = this.canvas.width / c.zoom, vh = this.canvas.height / c.zoom;
    c.x = vw >= CFG.WORLD_W ? (CFG.WORLD_W - vw) / 2 : clamp(c.x, -100, CFG.WORLD_W - vw + 100);
    c.y = vh >= CFG.WORLD_H ? (CFG.WORLD_H - vh) / 2 : clamp(c.y, -100, CFG.WORLD_H - vh + 180);
  },

  centerOn(x, y) {
    this.cam.x = x - this.canvas.width / this.cam.zoom / 2;
    this.cam.y = y - this.canvas.height / this.cam.zoom / 2;
    this.clampCam();
  },

  toWorld(sx, sy) { return { x: sx / this.cam.zoom + this.cam.x, y: sy / this.cam.zoom + this.cam.y }; },
  toScreen(wx, wy) { return { x: (wx - this.cam.x) * this.cam.zoom, y: (wy - this.cam.y) * this.cam.zoom }; },

  // pre-rendered terrain with territory tints and borders
  buildBackground() {
    const s = this.BG_SCALE;
    const w = Math.ceil(CFG.WORLD_W * s), h = Math.ceil(CFG.WORLD_H * s);
    const c = this.bg || document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const T = G.territories;
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const wx = x / s, wy = y / s;
        let b1 = Infinity, b2 = Infinity, id = 0;
        for (const t of T) {
          const dd = (wx - t.x) ** 2 + (wy - t.y) ** 2;
          if (dd < b1) { b2 = b1; b1 = dd; id = t.id; } else if (dd < b2) b2 = dd;
        }
        const edge = Math.sqrt(b2) - Math.sqrt(b1);
        const own = G.nations[T[id].owner].rgb;
        const n = (Math.sin(wx * 0.05) * Math.cos(wy * 0.043) + Math.sin(wx * 0.013 + wy * 0.021)) * 6 + (Math.random() * 8 - 4);
        let r = 86 + n, g = 150 + n * 1.3, bl = 70 + n;
        const tint = 0.13;
        r = r * (1 - tint) + own[0] * tint; g = g * (1 - tint) + own[1] * tint; bl = bl * (1 - tint) + own[2] * tint;
        if (edge < 10) { // border line
          const k = edge < 4 ? 0.75 : 0.35;
          r = r * (1 - k) + own[0] * k * 0.8; g = g * (1 - k) + own[1] * k * 0.8; bl = bl * (1 - k) + own[2] * k * 0.8;
        }
        const i = (y * w + x) * 4;
        d[i] = r; d[i + 1] = g; d[i + 2] = bl; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.save();
    ctx.scale(s, s);
    for (const t of T) {
      const p = t.pond;
      ctx.fillStyle = '#c9b77a';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r + 7, p.r + 7, 0, 0, Math.PI * 2); ctx.fill();
      const grad = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.r);
      grad.addColorStop(0, '#2a6fb8'); grad.addColorStop(1, '#4fa3e0');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r, p.r, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2;
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.arc(p.x + rand(-p.r / 2, p.r / 2), p.y + rand(-p.r / 2, p.r / 2), rand(6, 12), Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      }
    }
    ctx.restore();
    this.bg = c;
    G.bgDirty = false;
    UI.minimapBg = null;
  },

  drawSprite(name, x, y, w, h, flip = false, alpha = 1) {
    const img = SPRITES[name];
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    if (flip) {
      ctx.save(); ctx.translate(x, y); ctx.scale(-1, 1);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();
    } else ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
    ctx.globalAlpha = 1;
  },

  draw() {
    if (G.bgDirty) this.buildBackground();
    const ctx = this.ctx, c = this.cam;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1d2a1a';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(c.zoom, 0, 0, c.zoom, -c.x * c.zoom, -c.y * c.zoom);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.bg, 0, 0, CFG.WORLD_W, CFG.WORLD_H);

    const vx0 = c.x - 120, vy0 = c.y - 120;
    const vx1 = c.x + this.canvas.width / c.zoom + 120, vy1 = c.y + this.canvas.height / c.zoom + 120;
    const vis = e => e.x > vx0 && e.x < vx1 && e.y > vy0 && e.y < vy1;

    // territory names
    ctx.textAlign = 'center';
    ctx.font = 'bold 26px sans-serif';
    for (const t of G.territories) {
      const n = G.nations[t.owner];
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      const label = t.owner === t.home ? n.name : `${n.name} (conquered)`;
      ctx.fillText(label, t.x, t.y - CFG.BUILDINGS.base.h / 2 - 50);
    }

    const list = [];
    for (const e of G.trees) if (vis(e)) list.push(e);
    for (const e of G.rocks) if (vis(e)) list.push(e);
    for (const e of G.pigs) if (vis(e)) list.push(e);
    for (const e of G.buildings) if (vis(e)) list.push(e);
    for (const e of G.units) if (vis(e)) list.push(e);
    const footY = e => e.kind === 'building' ? e.y + e.h / 2 : e.y + 8;
    list.sort((a, b) => footY(a) - footY(b));

    // selection rings under everything
    for (const e of UI.selection) this.drawSelection(e);

    for (const e of list) {
      switch (e.kind) {
        case 'tree': this.drawTree(e); break;
        case 'rock': this.drawRock(e); break;
        case 'pig': this.drawPig(e); break;
        case 'building': this.drawBuilding(e); break;
        case 'unit': this.drawUnit(e); break;
      }
    }

    // move/attack destination markers
    for (const m of UI.markers) {
      const k = 1 - m.t / 0.6;
      ctx.strokeStyle = m.color; ctx.lineWidth = 2 / c.zoom;
      ctx.globalAlpha = k;
      ctx.beginPath(); ctx.ellipse(m.x, m.y, 14 * (1.4 - k), 7 * (1.4 - k), 0, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // placement ghost
    if (UI.placing) {
      const d = CFG.BUILDINGS[UI.placing];
      const w = UI.mouseWorld;
      const err = canPlace(UI.placing, PLAYER, w.x, w.y);
      this.drawSprite(d.sprite, w.x, w.y, d.w, d.h, false, 0.55);
      ctx.strokeStyle = err ? '#ff4040' : '#40ff70'; ctx.lineWidth = 2 / c.zoom;
      ctx.strokeRect(w.x - d.w / 2, w.y - d.h / 2, d.w, d.h);
      if (UI.placing === 'fishing_hut') {
        const { pond } = nearestPond(w.x, w.y);
        ctx.setLineDash([6, 6]);
        ctx.beginPath(); ctx.arc(pond.x, pond.y, pond.r + 110, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (err) {
        ctx.fillStyle = '#ffdddd'; ctx.font = `${14 / c.zoom}px sans-serif`;
        ctx.fillText(err, w.x, w.y - d.h / 2 - 8);
      }
    }

    // arrows fired by bases
    ctx.strokeStyle = '#3b2a14'; ctx.lineWidth = 2;
    for (const a of G.arrows) {
      const x = a.x + (a.tx - a.x) * a.t, y = a.y + (a.ty - a.y) * a.t - Math.sin(a.t * Math.PI) * 40;
      const ang = Math.atan2(a.ty - a.y - Math.cos(a.t * Math.PI) * 40 * Math.PI, a.tx - a.x);
      ctx.beginPath(); ctx.moveTo(x - Math.cos(ang) * 8, y - Math.sin(ang) * 8); ctx.lineTo(x, y); ctx.stroke();
    }

    // floating texts
    ctx.font = 'bold 13px sans-serif';
    for (const f of G.floaters) {
      ctx.globalAlpha = clamp(1.8 - f.t, 0, 1);
      ctx.fillStyle = '#000'; ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // drag box
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (UI.drag && UI.drag.active) {
      const d = UI.drag;
      ctx.strokeStyle = '#7fff8f'; ctx.lineWidth = 1;
      ctx.fillStyle = 'rgba(127,255,143,0.1)';
      const x = Math.min(d.sx, d.ex), y = Math.min(d.sy, d.ey), w = Math.abs(d.ex - d.sx), h = Math.abs(d.ey - d.sy);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
    }
  },

  drawSelection(e) {
    const ctx = this.ctx;
    ctx.strokeStyle = e.owner === PLAYER ? '#5dff6d' : '#ffdf5d';
    ctx.lineWidth = 2 / this.cam.zoom;
    ctx.beginPath();
    if (e.kind === 'building') ctx.ellipse(e.x, e.y + e.h / 2 - 4, e.w * 0.6, e.h * 0.22, 0, 0, Math.PI * 2);
    else if (e.kind === 'unit') ctx.ellipse(e.x, e.y + 9, 15, 6, 0, 0, Math.PI * 2);
    else ctx.ellipse(e.x, e.y + 10, 16, 7, 0, 0, Math.PI * 2);
    ctx.stroke();
  },

  drawTree(t) {
    const ctx = this.ctx, s = t.size;
    const sx = t.shake ? Math.sin(G.time * 14) * 1.5 : 0;
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath(); ctx.ellipse(t.x, t.y + 10, 14 * s, 5 * s, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#6b4423';
    ctx.fillRect(t.x - 3 * s, t.y - 4 * s, 6 * s, 15 * s);
    ctx.fillStyle = '#2e7d32';
    ctx.beginPath(); ctx.arc(t.x + sx, t.y - 14 * s, 13 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#388e3c';
    ctx.beginPath(); ctx.arc(t.x - 6 * s + sx, t.y - 8 * s, 9 * s, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(t.x + 7 * s + sx, t.y - 9 * s, 9 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4caf50';
    ctx.beginPath(); ctx.arc(t.x - 3 * s + sx, t.y - 18 * s, 6 * s, 0, Math.PI * 2); ctx.fill();
    t.shake = 0;
  },

  drawRock(r) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath(); ctx.ellipse(r.x, r.y + 9, 17, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8d8d8d'; ctx.strokeStyle = '#555'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    r.pts.forEach(([px, py], i) => i ? ctx.lineTo(r.x + px, r.y + py) : ctx.moveTo(r.x + px, r.y + py));
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#b0b0b0';
    ctx.beginPath(); ctx.ellipse(r.x - 4, r.y - 4, 5, 3, -0.4, 0, Math.PI * 2); ctx.fill();
  },

  drawPig(p) {
    const ctx = this.ctx;
    const w = CFG.PIG.w, h = CFG.PIG.h;
    if (!p.carriedBy) {
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y + h / 2 - 2, w * 0.4, 4, 0, 0, Math.PI * 2); ctx.fill();
    }
    // the pig sprite faces left
    this.drawSprite('pig', p.x, p.y, w, h, p.face > 0);
    if (p.hitFlash) {
      ctx.globalAlpha = p.hitFlash * 4; ctx.fillStyle = '#fff';
      ctx.fillRect(p.x - w / 2, p.y - h / 2, w, h); ctx.globalAlpha = 1;
    }
    if (p.hp < p.maxHp) this.bar(p.x, p.y - h / 2 - 8, w * 0.8, p.hp / p.maxHp, '#e53935');
  },

  drawBuilding(b) {
    const ctx = this.ctx, d = CFG.BUILDINGS[b.type], n = G.nations[b.owner];
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath(); ctx.ellipse(b.x, b.y + b.h / 2 - 2, b.w * 0.55, b.h * 0.12, 0, 0, Math.PI * 2); ctx.fill();
    this.drawSprite(d.sprite, b.x, b.y, b.w, b.h, false, b.built ? 1 : 0.45);
    if (b.hitFlash) {
      ctx.globalAlpha = b.hitFlash * 3; ctx.fillStyle = '#f33';
      ctx.fillRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h); ctx.globalAlpha = 1;
    }
    // owner banner
    const fx = b.x - b.w / 2 + 4, fy = b.y - b.h / 2 - 4;
    ctx.strokeStyle = '#333'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(fx, fy + 22); ctx.lineTo(fx, fy - 14); ctx.stroke();
    ctx.fillStyle = n.color;
    ctx.beginPath(); ctx.moveTo(fx, fy - 14); ctx.lineTo(fx + 18, fy - 8); ctx.lineTo(fx, fy - 2); ctx.fill();
    if (!b.built) {
      const p = b.progress / d.time;
      this.bar(b.x, b.y + b.h / 2 + 6, b.w * 0.8, p, '#ffd34d');
      ctx.fillStyle = '#fff'; ctx.font = '11px sans-serif';
      ctx.fillText('under construction', b.x, b.y);
    } else if (b.hp < b.maxHp) {
      this.bar(b.x, b.y - b.h / 2 - 10, b.w * 0.8, b.hp / b.maxHp, b.owner === PLAYER ? '#4caf50' : '#e53935');
    }
    if (b.queue.length) {
      const q = b.queue[0];
      this.bar(b.x, b.y + b.h / 2 + 6, b.w * 0.6, 1 - q.t / CFG.TRAIN_BLOCK.time, '#7ec8ff');
      ctx.fillStyle = '#fff'; ctx.font = 'bold 11px sans-serif';
      ctx.fillText(`training ${b.queue.length}`, b.x, b.y + b.h / 2 + 22);
    }
  },

  drawUnit(u) {
    const ctx = this.ctx, d = CFG.UNITS[u.type], n = G.nations[u.owner];
    // owner-colored base disk
    ctx.fillStyle = n.color;
    ctx.globalAlpha = 0.75;
    ctx.beginPath(); ctx.ellipse(u.x, u.y + d.h / 2 - 1, 11, 4.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    const bob = u.moving ? Math.abs(Math.sin(G.time * 10 + u.id)) * 2 : 0;
    const t = u.task;
    let tilt = 0;
    if ((t.phase === 'work' && (t.type === 'chop' || t.type === 'mine')) || (t.type === 'build' && !u.moving)) tilt = Math.sin(G.time * 9 + u.id) * 0.15;
    if (u.swing) tilt = u.face * 0.35;
    ctx.save();
    ctx.translate(u.x, u.y - bob + d.h / 2);
    ctx.rotate(tilt);
    ctx.translate(-u.x, -(u.y + d.h / 2));
    const tinted = d.sprite + '@' + G.nations[u.owner].color.slice(1).toLowerCase();
    this.drawSprite(SPRITES[tinted] ? tinted : d.sprite, u.x, u.y, d.w, d.h, u.face < 0 && u.type === 'sword');
    ctx.restore();
    if (u.hitFlash) {
      ctx.globalAlpha = u.hitFlash * 4; ctx.fillStyle = '#fff';
      ctx.fillRect(u.x - CUBE / 2, u.y - d.h / 2, CUBE, d.h * 0.8); ctx.globalAlpha = 1;
    }
    // carried goods / activity icons
    if (u.carry === 'wood') {
      ctx.fillStyle = '#8b5a2b'; ctx.strokeStyle = '#4e2f12'; ctx.lineWidth = 1;
      ctx.fillRect(u.x - 9, u.y - d.h / 2 - 8, 18, 5); ctx.strokeRect(u.x - 9, u.y - d.h / 2 - 8, 18, 5);
    }
    if (t.phase === 'work' || t.phase === 'talk') {
      const icon = { chop: '🪓', mine: '⛏', fish: '🎣' }[t.type] || (t.type === 'talk' ? '💬' : '');
      if (icon) {
        ctx.font = '13px sans-serif';
        ctx.fillText(icon, u.x + u.face * 12, u.y - d.h / 2 - 2);
      }
      if (t.timer && t.type !== 'talk') {
        const tot = { chop: CFG.CHOP_TIME, mine: CFG.MINE_TIME, fish: CFG.FISH_TIME }[t.type];
        if (u.owner === PLAYER) this.bar(u.x, u.y - d.h / 2 - 6, 22, 1 - t.timer / tot, '#ffe082');
      }
    }
    if (u.hp < u.maxHp) this.bar(u.x, u.y - d.h / 2 - 12, 22, u.hp / u.maxHp, u.owner === PLAYER ? '#4caf50' : '#e53935');
  },

  bar(x, y, w, p, color) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y, w * clamp(p, 0, 1), 3);
  },
};
