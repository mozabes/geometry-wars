# Lattice (geometry-wars)

Twin-stick neon arena shooter on [ygg-engine](../../ygg-engine). Every visual is a 2D SDF:
a spring-mass warped grid, instanced SDF entities, HDR bloom. Chrome/Edge only (WebGPU).

Lives at `~/Yggdrasil/Projects/ygg-games/geometry-wars`, public repo [mozabes/geometry-wars](https://github.com/mozabes/geometry-wars).

```bash
npm install
npm run dev        # http://localhost:5182 (also on the LAN)
npm run typecheck
npm run build
```

## Modes

- **Survival**: endless escalation, surges, bombs, timed weapon drops.
- **Unarmed**: no guns; fly through drifting gates to detonate them. One life.
- **Blitz**: 3 minutes, infinite lives, frequent drops.
- **Waveform**: load any audio file (or the procedural demo track) and the song becomes the level.

Weapons drop on a timer: Twin, Rail, Ricochet, Seekers, Arc.

## Controls

Keyboard + mouse or gamepad (twin-stick). Enter/Space/click or pad A to start; P/Esc or pad
Start to pause; Backspace/Q or pad B to back out.

## Layout

`src/game.ts` sim and director, `src/modes.ts` mode rules, `src/music.ts` audio analysis,
`src/grid.ts` grid physics, `src/renderer.ts` + `src/shaders/*.wgsl` rendering,
`src/config.ts` caps and tuning. See `../CLAUDE.md` for the deeper notes.

Live: https://mozabes.github.io/geometry-wars/ (GitHub Pages, deployed by `.github/workflows/pages.yml`).
