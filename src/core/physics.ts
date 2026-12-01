/**
 * Physics — the ship's movement on its flat plane, and the shared flight constants.
 *
 * Purpose
 *   The ship flies on a flat plane (x across, y up) while the world rushes toward it along -z:
 *   the 2.5D view of the 1983 arcade game. This module is the single movement model. Game and the
 *   trench validator (world/waves.ts) both use its constants, so "the validator says a path
 *   exists" and "the player can fly it" mean the same thing.
 *
 * Operations
 *   - TICK: the fixed simulation step, 40 Hz, so play is identical on every refresh rate.
 *   - Input: the merged device state, { x, y, fire, torpedo }; x and y run -1..1 (y up).
 *   - stepShip(ship, input, boundX, touch?): one tick of acceleration-limited motion, clamped to the
 *     plane's bounds (BOUNDS.y0 .. y1 in height, ±boundX across). touch uses the snappier profile
 *     (ACCEL_TOUCH, TOUCH_SPEED).
 *   - BOUNDS: the flight box per stage; trench is narrow, space and surface are wide.
 *
 * Highlights
 *   - Pure: no DOM, no three.js, so it runs headless under Node.
 *
 * See also: core/game.ts, world/waves.ts, render/view.ts; CONTRIBUTING.md "5. Flight".
 */
export const TICK = 1 / 40;

export interface Input {
    /** -1 (left) .. 1 (right). */
    x: number;
    /** -1 (down) .. 1 (up). */
    y: number;
    fire: boolean;
    torpedo: boolean;
}

export interface Ship {
    x: number;
    y: number;
    px: number;
    py: number;
    vx: number;
    vy: number;
    /** Seconds of invulnerability left after a hit. */
    invuln: number;
    fireCd: number;
    torpCd: number;
    /** Which wing cannon fires next (0..3). */
    gun: number;
}

export const SHIP_R = 0.8;
export const VMAX_X = 10;
export const VMAX_Y = 8;
const ACCEL = 9;

/** Flight box: ±x across, y0..y1 in height. The trench is narrow; space and the surface are wide. */
export const BOUNDS = {
    wide: { x: 9, y0: 0.8, y1: 7.2 },
    trench: { x: 4.4, y0: 0.8, y1: 7.2 },
};
export const HOME_Y = 4;

export function newShip(): Ship {
    return { x: 0, y: HOME_Y, px: 0, py: HOME_Y, vx: 0, vy: 0, invuln: 0, fireCd: 0, torpCd: 0, gun: 0 };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** Touch play: a thumb on a small stick can't feather like a key or a pad, so the ship answers
 *  faster (ACCEL_TOUCH) and flies a little quicker (TOUCH_SPEED). The validator assumes 72% of the
 *  keyboard top speed, so the faster profile never makes a trench harder to prove. */
export const ACCEL_TOUCH = 16;
export const TOUCH_SPEED = 1.12;
const K = 1 - Math.exp(-TICK * ACCEL);
const K_TOUCH = 1 - Math.exp(-TICK * ACCEL_TOUCH);

export function stepShip(s: Ship, input: Input, boundX: number, touch = false) {
    s.px = s.x;
    s.py = s.y;
    const ix = clamp(input.x, -1, 1),
        iy = clamp(input.y, -1, 1);
    const k = touch ? K_TOUCH : K,
        vm = touch ? TOUCH_SPEED : 1;
    s.vx += (ix * VMAX_X * vm - s.vx) * k;
    s.vy += (iy * VMAX_Y * vm - s.vy) * k;
    s.x += s.vx * TICK;
    s.y += s.vy * TICK;
    const lo = BOUNDS.wide.y0,
        hi = BOUNDS.wide.y1;
    if (s.x < -boundX) ((s.x = -boundX), (s.vx = Math.max(0, s.vx)));
    if (s.x > boundX) ((s.x = boundX), (s.vx = Math.min(0, s.vx)));
    if (s.y < lo) ((s.y = lo), (s.vy = Math.max(0, s.vy)));
    if (s.y > hi) ((s.y = hi), (s.vy = Math.min(0, s.vy)));
    if (s.invuln > 0) s.invuln = Math.max(0, s.invuln - TICK);
    if (s.fireCd > 0) s.fireCd -= TICK;
    if (s.torpCd > 0) s.torpCd -= TICK;
}
