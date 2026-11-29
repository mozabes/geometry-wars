// Arena half-extents in world units. The grid has one node per CELL across the arena.
export const AW = 48;
export const AH = 30;
export const CELL = 1;
export const GRID_NX = Math.round((AW * 2) / CELL) + 1;
export const GRID_NY = Math.round((AH * 2) / CELL) + 1;

export const MAX_INSTANCES = 16000;
export const MAX_PARTICLES = 9000;
export const MAX_ENEMIES = 280;
export const MAX_BULLETS = 500;

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
