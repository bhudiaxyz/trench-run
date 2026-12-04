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
 *   - Input: the merged device state, { x, y, fire, torpedo, roll? }; x and y run -1..1 (y up); roll
 *     (-1 left, 1 right) asks for an evasive barrel roll this tick.
 *   - stepShip(ship, input, boundX, touch?): one tick of acceleration-limited motion, clamped to the
 *     plane's bounds (BOUNDS.y0 .. y1 in height, ±boundX across). touch uses the snappier profile
 *     (ACCEL_TOUCH, TOUCH_SPEED).
 *   - BOUNDS: the flight box per stage; trench is narrow, space and surface are wide.
 *   - Roll: ROLL_SECONDS of fast sideways flight (ROLL_SPEED x top speed), then ROLL_CD before the
 *     next; core/game.ts lets fireballs pass through a rolling ship (obstacles still hit).
 *   - BOOST: the trench's speed while Input.boost is held (the validator assumes it).
 *
 * Highlights
 *   - Pure: no DOM, no three.js, so it runs headless under Node.
 *
 * See also: core/game.ts, world/waves.ts, render/view.ts; CONTRIBUTING.md "5. Flight".
 */
import { clamp } from "./math";

export const TICK = 1 / 40;

export interface Input {
    /** -1 (left) .. 1 (right). */
    x: number;
    /** -1 (down) .. 1 (up). */
    y: number;
    fire: boolean;
    torpedo: boolean;
    /** -1 or 1: start an evasive roll that way (ignored while one runs or cools down). */
    roll?: number;
    /** Held: the trench runs at BOOST (core/game.ts pays a speed bonus at the port). */
    boost?: boolean;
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
    /** Seconds of evasive roll left, its direction (-1, 1), and the cooldown before the next. */
    roll: number;
    rollDir: number;
    rollCd: number;
}

export const SHIP_R = 0.8;
export const VMAX_X = 10;
export const VMAX_Y = 8;
const ACCEL = 9;
export const ROLL_SECONDS = 0.42;
export const ROLL_CD = 1.4;
export const ROLL_SPEED = 1.7;
/** The trench boost: the world rushes this much faster. world/waves.ts proves every trench at this speed. */
export const BOOST = 1.25;

/** Flight box: ±x across, y0..y1 in height. The trench is narrow; space and the surface are wide. */
export const BOUNDS = {
    wide: { x: 9, y0: 0.8, y1: 7.2 },
    trench: { x: 4.4, y0: 0.8, y1: 7.2 },
};
export const HOME_Y = 4;

export function newShip(): Ship {
    return { x: 0, y: HOME_Y, px: 0, py: HOME_Y, vx: 0, vy: 0, invuln: 0, fireCd: 0, torpCd: 0, gun: 0, roll: 0, rollDir: 0, rollCd: 0 };
}

/** Touch play: a thumb on a small stick can't feather like a key or a pad, so the ship answers
 *  faster (ACCEL_TOUCH) and flies a little quicker (TOUCH_SPEED). The validator assumes 72% of the
 *  keyboard top speed, so the faster profile never makes a trench harder to prove. */
export const ACCEL_TOUCH = 26;
export const TOUCH_SPEED = 1.3;
const K = 1 - Math.exp(-TICK * ACCEL);
const K_TOUCH = 1 - Math.exp(-TICK * ACCEL_TOUCH);

export function stepShip(s: Ship, input: Input, boundX: number, touch = false) {
    s.px = s.x;
    s.py = s.y;
    const ix = clamp(input.x, -1, 1),
        iy = clamp(input.y, -1, 1);
    const k = touch ? K_TOUCH : K,
        vm = touch ? TOUCH_SPEED : 1;
    if (input.roll && s.roll <= 0 && s.rollCd <= 0) ((s.roll = ROLL_SECONDS), (s.rollDir = Math.sign(input.roll)), (s.rollCd = ROLL_CD));
    if (s.roll > 0) ((s.vx = s.rollDir * VMAX_X * ROLL_SPEED * vm), (s.roll = Math.max(0, s.roll - TICK)));
    else s.vx += (ix * VMAX_X * vm - s.vx) * k;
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
    if (s.rollCd > 0) s.rollCd -= TICK;
}
