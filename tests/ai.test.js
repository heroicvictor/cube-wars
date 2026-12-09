'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function game() {
  const context = vm.createContext({ console });
  for (const file of ['config.js', 'world.js', 'entities.js', 'diplomacy.js', 'ai.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8'), context, { filename: file });
  }
  vm.runInContext(`
    const UI = { log() {}, deselect() {}, gameOver() {} };
    for (const b of Object.values(CFG.BUILDINGS)) b.h = b.w;
    for (const u of Object.values(CFG.UNITS)) u.h = u.w;
    initNations();
    for (const n of G.nations) {
      const base = makeBuilding('base', n.id, 100 + n.id * 200, 100, true);
      n.baseId = base.id;
    }
  `, context);
  return code => vm.runInContext(code, context);
}

test('every game assigns all three strategies to the five bots', () => {
  const run = game();
  for (let i = 0; i < 20; i++) {
    assert.equal(run(`initNations(); new Set(G.nations.filter(n => !n.isPlayer).map(n => n.ai.strategy)).size`), 3);
  }
});

test('diplomatic bots build a post and recruit a diplomat at the normal two-block cost', () => {
  const run = game();
  run(`
    const n = G.nations[1];
    n.ai.strategy = 'diplomacy';
    n.res.wood = 100; n.res.stone = 100;
    const base = baseOf(1);
    makeBuilding('fishing_hut', 1, base.x, base.y, true);
    for (let i = 0; i < 7; i++) makeUnit('block', 1, base.x, base.y);
    let requested = null;
    AI.build = (nation, type) => { requested = type; };
    AI.think(n);
  `);
  assert.equal(run('requested'), 'trading_post');
  run(`
    const post = makeBuilding('trading_post', 1, base.x, base.y, true);
    AI.diplomacy(n, unitsOf(1, 'block'), [post]);
  `);
  assert.equal(run(`unitsOf(1, 'block').filter(u => u.task.type === 'convert' && u.task.into === 'sacrifice').length`), 1);
  assert.equal(run(`unitsOf(1, 'block').filter(u => u.task.type === 'convert' && u.task.into === 'diplomat').length`), 1);
  run(`AI.diplomacy(n, unitsOf(1, 'block'), [post]);`);
  assert.equal(run(`unitsOf(1, 'block').filter(u => u.task.type === 'convert').length`), 2);
  run(`for (const u of [...unitsOf(1, 'block')]) if (u.task.type === 'convert') updateConvert(u, u.task, 1);`);
  assert.equal(run(`unitsOf(1, 'block').length`), 5);
  assert.equal(run(`unitsOf(1, 'diplomat').length`), 1);
});

test('every bot strategy builds a trading post when it can afford one', () => {
  for (const strategy of ['conquest', 'balanced', 'diplomacy']) {
    const run = game();
    run(`
      const n = G.nations[1];
      n.ai.strategy = '${strategy}';
      n.res.wood = 100; n.res.stone = 100;
      const base = baseOf(1);
      makeBuilding('fishing_hut', 1, base.x, base.y, true);
      for (let i = 0; i < 7; i++) makeUnit('block', 1, base.x, base.y);
      let requested = null;
      AI.build = (nation, type) => { requested = type; };
      AI.think(n);
    `);
    assert.equal(run('requested'), 'trading_post', `${strategy} strategy`);
  }
});

test('diplomats pursue peaceful targets and stop talking to enemies or allies', () => {
  const run = game();
  run(`
    const n = G.nations[1]; n.ai.strategy = 'diplomacy';
    const post = makeBuilding('trading_post', 1, 300, 100, true);
    const diplomat = makeUnit('diplomat', 1, 300, 100);
    for (let i = 2; i < G.nations.length; i++) G.nations[i].alive = false;
    setRel(1, PLAYER, 30);
    AI.diplomacy(n, [], [post]);
  `);
  assert.equal(run('diplomat.task.nation'), 0);
  run(`diplomat.task.phase = 'talk'; updateTalk(diplomat, diplomat.task, 10);`);
  assert.equal(run('G.rel[1][PLAYER]'), 34);
  run(`setStatus(1, PLAYER, 'war'); AI.diplomacy(n, [], [post]);`);
  assert.equal(run('diplomat.task.type'), 'idle');
  run(`setStatus(1, PLAYER, 'ally'); AI.diplomacy(n, [], [post]);`);
  assert.equal(run('diplomat.task.type'), 'idle');
});

test('diplomatic bots can form bot alliances but never force a player alliance', () => {
  const run = game();
  run(`
    Math.random = () => 0;
    const n = G.nations[1]; n.ai.strategy = 'diplomacy';
    G.nations[2].ai.strategy = 'balanced';
    for (let i = 3; i < G.nations.length; i++) G.nations[i].alive = false;
    makeBuilding('trading_post', 1, 300, 100, true);
    setRel(1, 2, 70); setRel(1, PLAYER, 100);
    Diplo.relationsTick();
  `);
  assert.equal(run('G.status[1][2]'), 'ally');
  assert.equal(run('G.status[1][PLAYER]'), 'peace');
});

test('conquest bots train a larger army than diplomatic bots in the same conditions', () => {
  const run = game();
  run(`
    AI.build = () => {};
    for (const id of [1, 2]) {
      const n = G.nations[id], base = baseOf(id);
      n.ai.strategy = id === 1 ? 'conquest' : 'diplomacy';
      n.greed = 0;
      n.res.wood = 100; n.res.stone = 100;
      makeBuilding('fishing_hut', id, base.x, base.y, true);
      makeBuilding('barracks', id, base.x, base.y, true);
      for (let i = 0; i < 8; i++) makeUnit('block', id, base.x, base.y);
      for (let i = 0; i < 4; i++) makeUnit('sword', id, base.x, base.y);
      AI.think(n);
    }
  `);
  assert.equal(run(`buildingsOf(1, 'barracks')[0].pending`), 1);
  assert.equal(run(`buildingsOf(2, 'barracks')[0].pending`), 0);
});

test('hunting swords choose a reachable waypoint away from map edges', () => {
  for (const [x, y, bx, by] of [
    [30, 500, 500, 500], [2970, 500, 2500, 500],
    [500, 30, 500, 500], [500, 1970, 500, 1500],
    [30, 30, 500, 500], [2970, 1970, 2500, 1500],
  ]) {
    const run = game();
    run(`
      Math.random = () => 0.5;
      G.territories = [{ id: 0, x: ${bx}, y: ${by}, owner: PLAYER, pond: { x: 1500, y: 1000, r: 50 } }];
      const base = baseOf(PLAYER); base.x = ${bx}; base.y = ${by};
      const sword = makeUnit('sword', PLAYER, ${x}, ${y});
      cmdHunt(sword);
      updateUnit(sword, 0.1);
    `);
    assert.ok(run(`Math.hypot(sword.task.wx - sword.x, sword.task.wy - sword.y) > 100`), `edge ${x},${y}`);
    assert.ok(run(`sword.task.wx >= 30 && sword.task.wx <= CFG.WORLD_W - 30 && sword.task.wy >= 30 && sword.task.wy <= CFG.WORLD_H - 30`));
    run(`for (let i = 0; i < 20; i++) updateUnit(sword, 0.1);`);
    assert.ok(run(`Math.hypot(sword.x - ${x}, sword.y - ${y}) > 100`), `movement from ${x},${y}`);
  }
});

test('edge formations stay inside the map without collapsing their spacing', () => {
  const run = game();
  for (const [x, y] of [[0, 0], [3000, 0], [0, 2000], [3000, 2000]]) {
    assert.equal(run(`
      (() => {
        const pts = formationPoints(9, ${x}, ${y});
        return pts.every(p => p.x >= 10 && p.x <= CFG.WORLD_W - 10 && p.y >= 10 && p.y <= CFG.WORLD_H - 10)
          && new Set(pts.map(p => p.x + ',' + p.y)).size === 9;
      })()
    `), true, `corner ${x},${y}`);
  }
  assert.equal(run(`JSON.stringify(formationPoints(4, 500, 500))`),
    '[{"x":487,"y":487},{"x":513,"y":487},{"x":487,"y":513},{"x":513,"y":513}]');
});

test('swords complete move and attack-move orders beyond the map', () => {
  for (const command of ['cmdMove', 'cmdAttackMove']) {
    const run = game();
    run(`
      const sword = makeUnit('sword', PLAYER, 100, 100);
      ${command}(sword, -100, -100);
      for (let i = 0; i < 100; i++) updateUnit(sword, 0.1);
    `);
    assert.equal(run('sword.task.type'), 'idle', command);
    assert.ok(run('sword.x >= 10 && sword.y >= 10'));
  }
});
