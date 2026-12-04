/**
 * Difficulty — the per-wave knobs, climbing in bands of five waves.
 *
 * Purpose
 *   One pure function, difficulty(n), returns every number that changes with the wave, so the
 *   curve can be read, tuned and asserted in one place (scripts/check.ts). The 1983 arcade game
 *   gets harder every wave in the same ways: TIE fighters shoot more often, artillery bunkers and
 *   laser towers join the surface run, and obstacles appear in the trench.
 *
 * Operations
 *   - difficulty(n): the knobs for wave n (0-based). Progress t climbs in bands of BAND waves up to
 *     wave MAX_DIFFICULTY_AT, where it holds. Inside a band it creeps up 20% of a band step, and
 *     each new band is a clear step up. Every knob is a blend a + (b - a) * t.
 *   - bandName(n): the band's rank, "Recruit" … "Mayhem".
 *   - Feature gates (FIRST_*): the wave a new enemy, obstacle or wave modifier first appears, so each
 *     is met alone.
 *
 * See also: world/waves.ts (uses every knob), core/game.ts; CONTRIBUTING.md "7. Procedural waves".
 */
import { lerp } from "./math";

export const BAND = 5;
export const MAX_DIFFICULTY_AT = 50;
export const BAND_NAMES = [
    "Recruit",
    "Cadet",
    "Wingman",
    "Veteran",
    "Ace",
    "Elite",
    "Commander",
    "Legend",
    "Master",
    "Mayhem",
];

/** Wave numbers are 1-based here (wave 1 is n = 0), matching what the player sees. */
export const FIRST_SURFACE = 2; // the surface run is omitted in wave 1
export const FIRST_TOWERS = 3; // bunkers in wave 2, laser towers from wave 3
export const FIRST_CATWALKS = 2;
export const FIRST_WALLGUNS = 3;
export const FIRST_GATES = 4;
export const FIRST_INTERCEPTORS = 4;
export const FIRST_PILLARS = 6;
export const FIRST_BOMBERS = 6;
export const FIRST_MINES = 8;
export const FIRST_NODES = 5; // a power node on the surface run
export const FIRST_MODIFIERS = 10; // seeded wave modifiers (ion storm, ace squadron, barrage)
export const FIRST_PICKUPS = 2; // a shield cell drifts through some dogfights (PICKUP_CHANCE)
export const FIRST_HUNTERS = 4; // one hunter per dogfight: a fast TIE that dodges your aim
export const FIRST_FORMATIONS = 3; // pincer and column attacks join the line, vee, swarm and stack
export const FIRST_CHASERS = 7; // fighters drop in behind you partway down the trench
/** The share of waves (from FIRST_PICKUPS) whose dogfight carries a shield cell. */
export const PICKUP_CHANCE = 0.4;

export interface Difficulty {
    /** Seconds of dogfight before the Death Star comes into range. */
    spaceSeconds: number;
    /** TIE fighters per spawn group (max). */
    groupSize: number;
    /** Spawn groups in the dogfight. */
    groups: number;
    /** Seconds between a TIE's shots. */
    fireEvery: number;
    /** Fireball speed, world units per second. */
    fireballSpeed: number;
    /** How strongly fireballs steer toward the ship (0 = straight). */
    homing: number;
    /** TIE approach speed, world units per second. */
    tieSpeed: number;
    /** Surface: run length in world units, bunkers, towers. */
    surfaceLength: number;
    bunkers: number;
    towers: number;
    /** Trench: length in world units, scroll speed and obstacle counts. */
    trenchLength: number;
    trenchSpeed: number;
    surfaceSpeed: number;
    blockers: number;
    wallguns: number;
    mines: number;
}

export function progress(n: number) {
    const m = Math.min(n, MAX_DIFFICULTY_AT);
    const band = Math.floor(m / BAND);
    const within = (m % BAND) / (BAND - 1);
    return (band + 0.2 * within) / (MAX_DIFFICULTY_AT / BAND + 0.2);
}

export function difficulty(n: number): Difficulty {
    const t = progress(n);
    const w = n + 1;
    return {
        spaceSeconds: Math.round(lerp(26, 44, t)),
        groupSize: Math.round(lerp(2, 5, t)),
        groups: Math.round(lerp(5, 11, t)),
        fireEvery: lerp(2.7, 0.95, t),
        fireballSpeed: lerp(22, 38, t),
        homing: w >= 6 ? lerp(0.15, 0.9, t) : 0,
        tieSpeed: lerp(26, 42, t),
        surfaceLength: Math.round(lerp(640, 1100, t)),
        bunkers: w >= FIRST_SURFACE ? Math.round(lerp(5, 12, t)) : 0,
        towers: w >= FIRST_TOWERS ? Math.round(lerp(4, 12, t)) : 0,
        trenchLength: Math.round(lerp(760, 1300, t)),
        trenchSpeed: lerp(58, 92, t),
        surfaceSpeed: lerp(50, 80, t),
        blockers: w >= FIRST_CATWALKS ? Math.round(lerp(3, 14, t)) : 0,
        wallguns: w >= FIRST_WALLGUNS ? Math.round(lerp(2, 8, t)) : 0,
        mines: w >= FIRST_MINES ? Math.round(lerp(2, 7, t)) : 0,
    };
}

export function bandName(n: number) {
    return BAND_NAMES[Math.min(BAND_NAMES.length - 1, Math.floor(Math.min(n, MAX_DIFFICULTY_AT) / BAND))];
}
