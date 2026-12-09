'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('selected hunting swords show the attacking phase without stopping the game loop', () => {
  const elements = { selinfo: { innerHTML: '' }, commands: { innerHTML: '' } };
  const context = vm.createContext({
    document: { getElementById: id => elements[id] },
    window: { addEventListener() {} },
    requestAnimationFrame: () => { context.nextFrame = true; },
  });
  for (const file of ['config.js', 'world.js', 'entities.js', 'ui.js', 'main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8'), context, { filename: file });
  }
  vm.runInContext(`
    const R = { draw() {} };
    initNations();
    const sword = makeUnit('sword', PLAYER, 100, 100);
    const other = makeUnit('sword', PLAYER, 100, 100);
    sword.task = { type: 'hunt', phase: 'kill' };
    UI.selection = [sword, other];
    UI.updateTopbar = UI.refreshNations = UI.renderLog = UI.drawMinimap = () => {};
    Game.scroll = () => {};
    Game.frame(1000);
  `, context);

  assert.match(elements.selinfo.innerHTML, /hunting: attacking a pig/);
  assert.equal(context.nextFrame, true);
});
