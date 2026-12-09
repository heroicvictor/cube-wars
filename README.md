# Cube Wars

A single-player real-time strategy game in plain HTML/JavaScript. You rule one of six territories (blue). The other five are bots. Grow your economy, make friends through diplomacy and trade, or conquer your rivals in real-time battles.

## Running

Open `index.html` in a browser. No build step or server is needed. You can also serve the folder, for example:

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

## How to play

- **Chop** (right-click a tree): 10 s, then the block walks back to the base with **5 wood**.
- **Mine** (right-click a rock): 15 s for **5 stone**, no return trip, 10% chance of finding **10 money**.
- **Territories**: chopping, mining, and hunting are limited to resources in land you own. Bots have randomly varied greed, which affects how readily they raise armies and start wars to claim territory.
- **Bot strategies**: each game assigns bots conquest, balanced, or diplomacy strategies, shown in the Diplomacy panel. All bots can build trading posts; conquest bots favor armies and war, balanced bots grow their economy and army, and diplomacy bots send diplomats and seek alliances. You still decide whether to ally with a bot.
- **Fish**: build a **Fishing Hut** next to a pond. Each hut lets 2 blocks fish.
- **Barracks**: turns up to 5 blocks into **sword blocks**. Sword blocks fight and **hunt**: they wander away from the base, find a pig and bring it home for **5 meat**.
- **Base**: trains new blocks for 15 food (fish or meat). It also shoots arrows at nearby enemies.
- **Trading Post**: gives up one block of your choice and turns another into a **diplomat**. Send diplomats to raise friendliness with a nation.
  - Friendliness 20+: trade resources for money (5 wood ↔ 4 money).
  - Friendliness 60+: propose an alliance. Allies join your wars.
- **War**: declare war from the Diplomacy panel and lead your army in real time. Wars between bots are resolved automatically.
- **Win** by conquering or allying with every other nation. **Lose** if your base is destroyed.

Press ❓ in the game for the full controls. The basics:

- Drag to select units; right-click for smart orders.
- `A` + click: attack-move.
- `E`: select all swords.
- `Space`: pause.

## Files

- `js/config.js`: all balance numbers and nation definitions.
- `js/world.js`: game state and world generation.
- `js/entities.js`: units, buildings, tasks and combat.
- `js/diplomacy.js`, `js/ai.js`: relations, trade, auto-battles and bot behavior.
- `js/render.js`, `js/ui.js`, `js/main.js`: drawing, input/panels and the game loop.

## Sprites

The original PNGs in the project root are processed into `sprites/`. Processing removes the white background, crops, resizes and creates nation-colored versions of the unit sprites. If you change a source image, run this again:

```sh
pip install pillow
python3 tools/prepare_sprites.py
```
