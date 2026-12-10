/**
 * Rules — the game's shared vocabulary: stages, entities, events and per-wave stats, the stage
 * timings, shields, scoring and the other numbers the view, HUD and tests read. Pure, no DOM.
 *
 * Purpose
 *   Everything outside the simulation needs to know about a run, without the Game class: ui/, render/,
 *   core/bot.ts, core/medals.ts and scripts/check.ts read these; core/game.ts applies them.
 *
 * Operations
 *   - Types: Stage, Phase, EntKind, GameEvent, EventData, Ent, WaveStats, GameOpts.
 *   - Timings: APPROACH_SECONDS, BOOM_SECONDS, BOOM_HOLD, MISS_SECONDS, DEAD_PAUSE (render/view.ts
 *     scales the explosion timeline to BOOM_SECONDS and BOOM_HOLD, so change them together).
 *   - Scoring and tuning: POINTS, COMBO_*, HEAT_*, NEAR_MARGIN, ASSIST_CONE, PICKUP_*, CHASER_Z /
 *     CHASER_DWELL, HUNTER_DWELL / HUNTER_IGNORED, BOOST_POINTS, FORMATION_MIN, BULLSEYE_TOL; heights of the ground
 *     turrets (TOWER_H, BUNKER_H, NODE_H), TRENCH_ENTRY and TORP_RANGE.
 *   - isEnemy(kind) / isAttacking(e): the four fighter kinds; a live fighter still closing or attacking.
 *   - blocks(e, x, y, r): does a trench obstacle block a ship (or shot) of radius r at (x, y)?
 *
 * Highlights
 *   - Tuning that only the simulation uses (shot speeds, spawn distance, enemy specs) stays private
 *     in core/game.ts.
 *
 * See also: core/game.ts (the rules applied; the header explains each), world/waves.ts; CONTRIBUTING.md
 * "8. Game rules".
 */
import { BAR_H, PORT_TOL, type EnemyKind } from "../world/waves";

export type Stage = "space" | "approach" | "surface" | "trench" | "miss" | "boom";
export type Phase = "play" | "dead" | "over";
export type EntKind =
    | EnemyKind
    | "fireball"
    | "laser"
    | "torpedo"
    | "bunker"
    | "tower"
    | "node"
    | "wallgun"
    | "catwalk"
    | "gate"
    | "pillar"
    | "mine"
    | "port"
    | "pickup";

export type GameEvent =
    | "laser"
    | "torpedo"
    | "fireball"
    | "pop"
    | "kill"
    | "hit"
    | "spark"
    | "shield"
    | "lock"
    | "stage"
    | "port"
    | "miss"
    | "force"
    | "bonus"
    | "clear"
    | "die"
    | "over"
    | "combo"
    | "near"
    | "impact"
    | "hurt"
    | "overheat"
    | "roll"
    | "clean"
    | "hunter"
    | "chaser"
    | "formation"
    | "speed"
    | "bullseye";

export interface EventData {
    x: number;
    y: number;
    z: number;
    kind?: EntKind;
    value?: number;
    stage?: Stage;
}

export interface Ent {
    id: number;
    kind: EntKind;
    x: number;
    y: number;
    z: number;
    px: number;
    py: number;
    pz: number;
    vx: number;
    vy: number;
    vz: number;
    hp: number;
    r: number;
    t: number;
    /** Enemy behaviour: 0 closing in, 1 attacking, 2 passing the ship, 3 retreating. */
    mode: number;
    /** Anchor the enemy weaves around. */
    ax: number;
    ay: number;
    ph: number;
    cool: number;
    dwell: number;
    /** Obstacle shape: window / width and height (see world/waves.ts TrenchItem). */
    w: number;
    h: number;
    /** Ground turrets: how far risen (0..1). Mines etc. unused. */
    rise: number;
    /** Seconds of hit flash left. */
    flash: number;
    /** Torpedo only: it has a lock on the port. */
    locked: boolean;
    dead: boolean;
    /** Laser hits taken without being destroyed (the view smokes damaged craft). */
    hits: number;
    /** A hunter: the dogfight's lone fast TIE (see the header). */
    hunter: boolean;
    /** The formation (spawn group) a fighter flies in, or 0. */
    group: number;
    /** A fireball the ship rolled through: its dodge has been scored (once). */
    dodged: boolean;
}

/** One wave's numbers, for the wave-complete card. */
export interface WaveStats {
    /** Bolts fired, and bolts that hit something destructible. */
    shots: number;
    hits: number;
    kills: number;
    near: number;
    bestCombo: number;
    shieldsLost: number;
    /** The run's score when the wave began. */
    start: number;
    /** Formations downed whole, the Force bonus taken, and the seconds from the hunter's arrival to
     *  its kill (-1: not killed). core/medals.ts reads these. */
    formations: number;
    force: boolean;
    hunterKill: number;
}

export interface GameOpts {
    demo?: boolean;
    god?: boolean;
    stage?: Stage;
    /** Aim assist strength, 0..1 (on by default for touch screens). */
    assist?: number;
    /** A touch screen: faster-answering flight. */
    touch?: boolean;
    /** Wave seed salt: 0 the campaign, dailySalt() the daily challenge. */
    salt?: number;
    /** Trench practice: no shield is ever lost, and each port hit repeats the wave's trench. */
    practice?: boolean;
}

export const MAX_SHIELDS = 6;
export const START_SHIELDS = 6;
export const APPROACH_SECONDS = 5.2;
/** The finale, long enough to savour (the view's explosion timeline is scaled to it). */
export const BOOM_SECONDS = 7.6;
/** A quiet beat after the Death Star has gone (the "clear" event, the wave bonus) before the next wave. */
export const BOOM_HOLD = 2.8;
export const MISS_SECONDS = 2.2;
export const DEAD_PAUSE = 2.4;
export const TRENCH_ENTRY = 125;
export const TORP_RANGE = 115;
export const TOWER_H = 6.2;
export const BUNKER_H = 1.8;
export const NODE_H = 3.2;
/** The trench's speed once the wave's power node is destroyed. */
export const NODE_SLOW = 0.85;
/** Seconds a kill keeps the chain alive; every COMBO_STEP kills in a chain raise the multiplier, to COMBO_MAX. */
export const COMBO_WINDOW = 2.5;
export const COMBO_STEP = 3;
export const COMBO_MAX = 4;
/** Clearance (beyond the hit test) within which passing a trench obstacle is a near miss. */
export const NEAR_MARGIN = 0.9;
/** Shield cells: their pickup radius, and how fast they drift in (units per second). */
export const PICKUP_R = 1.2;
export const PICKUP_SPEED = 30;
/** Aim assist cone: a target within this slope of the ship's line (|dx| / distance) draws the lasers. */
export const ASSIST_CONE = 0.09;
export const POINTS = {
    tie: 1000,
    interceptor: 1500,
    bomber: 2000,
    vader: 5000,
    fireball: 33,
    bunker: 250,
    tower: 500,
    node: 1500,
    near: 100,
    wallgun: 200,
    mine: 150,
    port: 25000,
    force: 10000,
    turrets: 10000,
    wave: 2500,
    /** A shield cell collected with the shields already full. */
    pickup: 2500,
    /** A trench run without losing a shield. */
    clean: 5000,
    hunter: 4000,
    /** A formation downed whole, per fighter in it. */
    formation: 750,
    /** A torpedo inside BULLSEYE_TOL of the port's centre. */
    bullseye: 5000,
};
/** A port hit this close to the centre (each axis) is a bullseye: a share of PORT_TOL. */
export const BULLSEYE_TOL = PORT_TOL * 0.4;
/** Each second the trench is boosted (core/physics.ts BOOST) scores this with the port hit. */
export const BOOST_POINTS = 600;
/** Groups of at least this many fighters are formations. */
export const FORMATION_MIN = 3;
/** Trench chasers: how far behind the ship they sit (behind the camera; inside the cull line at 14)
 *  and how long they stay. */
export const CHASER_Z = 13;
export const CHASER_DWELL = 9;
/** Laser heat: per volley (times HEAT_ASSIST with aim assist on), cooling per second, and where
 *  overheated guns come back. Holding fire without assist overheats in about three seconds. */
export const HEAT_SHOT = 0.12;
export const HEAT_ASSIST = 0.6;
export const HEAT_COOL = 0.55;
export const HEAT_RESUME = 0.45;
/** Seconds a hunter stays (each second off your sights counts HUNTER_IGNORED times). */
export const HUNTER_DWELL = 8;
export const HUNTER_IGNORED = 2;

export const isEnemy = (k: EntKind): k is EnemyKind => k === "tie" || k === "interceptor" || k === "bomber" || k === "vader";
/** A live fighter still closing in or attacking (Ent.mode 0 or 1), not passing or retreating. */
export const isAttacking = (e: Ent) => isEnemy(e.kind) && !e.dead && e.mode < 2;

/** Does an obstacle block a ship (or shot) of radius r centred at (x, y)? */
export function blocks(e: Ent, x: number, y: number, r: number): boolean {
    if (e.kind === "catwalk") return y + r > e.y && y - r < e.y + BAR_H;
    if (e.kind === "pillar") return Math.abs(x - e.x) < e.w / 2 + r;
    if (e.kind === "gate") return Math.abs(x - e.x) > e.w / 2 - r || Math.abs(y - e.y) > e.h / 2 - r;
    return false;
}
