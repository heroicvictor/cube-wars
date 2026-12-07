'use strict';

// Size reference: CUBE is the width of a block's square body in world pixels.
// Structures are roughly 10 cubes in area, the base is twice as big as a structure,
// the diplomat is as big as a cube, and pigs have 1.4x a cube's mass (≈1.12x linear size).
const CUBE = 18;

const CFG = {
  WORLD_W: 3000,
  WORLD_H: 2000,
  COLS: 3,
  ROWS: 2,
  CUBE,
  POP_CAP: 40,

  CHOP_TIME: 10, CHOP_WOOD: 5,
  MINE_TIME: 15, MINE_STONE: 5, MINE_MONEY_CHANCE: 0.10, MINE_MONEY: 10,
  FISH_TIME: 12, FISH_AMOUNT: 3, FISHERS_PER_HUT: 2,
  PIG_MEAT: 10,
  BARRACKS_LIMIT: 5,
  TREE_REGROW: 45,
  MAX_PIGS: 30,

  TALK_RATE: 0.4,         // friendliness gained per second while a diplomat talks (slower above 50)
  FRIENDLY_MIN: 20,       // needed to trade
  ALLIANCE_MIN: 60,       // needed to propose an alliance
  AGGRO_RANGE: 170,
  PEACE_GRACE: 480,       // seconds before bots may declare war on the player
  WAR_GAP: 150,          // min seconds between bots declaring war on you

  START_RES: { wood: 30, stone: 10, money: 20, fish: 15, meat: 0 },

  BUILDINGS: {
    base:         { name: 'Base',          sprite: 'base',         w: 150, hp: 2500, dmg: 7, range: 190, cd: 1.2 },
    fishing_hut:  { name: 'Fishing Hut',   sprite: 'fishing_hut',  w: 75,  hp: 250, cost: { wood: 20 },            time: 15,
                    desc: '+2 blocks can fish. Must be built next to water.' },
    barracks:     { name: 'Barracks',      sprite: 'barracks',     w: 75,  hp: 400, cost: { wood: 40, stone: 20 }, time: 25,
                    desc: 'Turns up to 5 blocks into sword blocks.' },
    trading_post: { name: 'Trading Post',  sprite: 'trading_post', w: 75,  hp: 300, cost: { wood: 30, stone: 15 }, time: 20,
                    desc: 'Makes diplomats, trades with friendly nations, needed for alliances.' },
  },

  UNITS: {
    // w = sprite width; derived from the body of each source image so every body is CUBE wide.
    block:    { name: 'Block',       sprite: 'block',       w: CUBE * 639 / 370, hp: 30, dmg: 3,  range: 20, cd: 1.0, speed: 55 },
    sword:    { name: 'Sword Block', sprite: 'sword_block', w: CUBE * 845 / 370, hp: 70, dmg: 10, range: 24, cd: 0.9, speed: 62 },
    diplomat: { name: 'Diplomat',    sprite: 'diplomat',    w: CUBE * 195 / 110, hp: 20, dmg: 0,  range: 0,  cd: 1.0, speed: 60 },
  },
  PIG: { w: CUBE * 1.12 * 104 / 75, speed: 18 },

  TRAIN_BLOCK: { cost: { food: 15 }, time: 12 },
  TRAIN_SWORD: { cost: { wood: 10, stone: 10 } },

  AI_DIFFICULTIES: {
    easy:   { thinkInterval: 2.5, maxBlocks: 10, peaceSwordShare: 0.18, aggressionSwordBonus: 0,    warSwordShare: 0.35, waveSize: 6, waveGrowth: 1, maxWaveSize: 8 },
    medium: { thinkInterval: 1.5, maxBlocks: 16, peaceSwordShare: 0.3,  aggressionSwordBonus: 0.15, warSwordShare: 0.5,  waveSize: 4, waveGrowth: 2, maxWaveSize: 14 },
    hard:   { thinkInterval: 1,   maxBlocks: 22, peaceSwordShare: 0.4,  aggressionSwordBonus: 0.15, warSwordShare: 0.65, waveSize: 3, waveGrowth: 2, maxWaveSize: 18 },
    nasty:  { thinkInterval: 0.75,maxBlocks: 28, peaceSwordShare: 0.5,  aggressionSwordBonus: 0.15, warSwordShare: 0.8,  waveSize: 2, waveGrowth: 2, maxWaveSize: 22 },
  },

  LOT: 5,
  PRICES: { wood: 4, stone: 6, fish: 5, meat: 6 }, // money per lot of 5
};

const RES_ICONS = { wood: '🪵', stone: '🪨', money: '💰', fish: '🐟', meat: '🥩', food: '🍗' };

const NATION_DEFS = [
  { name: 'You',          color: '#2f7bff', player: true },
  { name: 'Redstone',     color: '#e74c3c', aggression: 0.85 },
  { name: 'Goldhaven',    color: '#f1c40f', aggression: 0.35 },
  { name: 'Violetmoor',   color: '#9b59b6', aggression: 0.6 },
  { name: 'Emberfall',    color: '#e67e22', aggression: 0.95 },
  { name: 'Tealbrook',    color: '#1abc9c', aggression: 0.2 },
];

// unit sprites recolored per nation by tools/prepare_sprites.py
const TINTED_SPRITES = ['block', 'sword_block', 'diplomat'];

const SPRITE_FILES = {
  base: 'sprites/base.png',
  barracks: 'sprites/barracks.png',
  block: 'sprites/block.png',
  diplomat: 'sprites/diplomat.png',
  fishing_hut: 'sprites/fishing_hut.png',
  pig: 'sprites/pig.png',
  sword_block: 'sprites/sword_block.png',
  trading_post: 'sprites/trading_post.png',
};
