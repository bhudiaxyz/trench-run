/**
 * Game — the rules: waves, the three attack stages, enemies, shields, score. Pure, no DOM.
 *
 * Purpose
 *   Everything that happens in a run, advanced only through update(dt, input). Presentation
 *   (render/view.ts, ui/hud.ts, fx, audio) reads this state and never writes it.
 *
 * The 1983 structure (https://en.wikipedia.org/wiki/Star_Wars_(1983_video_game))
 *   Each wave is three connected attack stages, then the Death Star blows up and the wave repeats
 *   a little harder:
 *     space     A dogfight with TIE fighters and the Dark Lord. You must survive a set time, by
 *               dodging or shooting. Enemy fire is fireballs, which can be shot down.
 *     approach  The Death Star looms; its grid lines spell "May the Force be with you" (odd waves)
 *               or a pilot's line (even waves).
 *     surface   Fly across the Death Star. Omitted in wave 1; bunkers shoot at you in wave 2; laser
 *               towers rise to meet you from wave 3. Destroying every turret earns a bonus.
 *     trench    Fly the trench and fire a proton torpedo at the exhaust port. A hit destroys the
 *               Death Star: bonus shield (up to six) and score. A miss costs a shield and the trench
 *               is flown again. Hitting the port without having fired lasers is "using the Force".
 *   You start with six shields. Each collision or fireball loses one; a hit with none left ends the
 *   game. Obstacles join the trench as waves go on (catwalks, gates, pillars, wall guns, mines).
 *     boom      The Death Star explodes (BOOM_SECONDS), then a BOOM_HOLD pause: the "clear" event
 *               awards the wave bonus, and the next wave starts when the pause ends.
 *
 * Operations
 *   - new Game(n, { demo?, god?, stage?, assist?, touch?, salt?, practice? }): wave n (0-based). demo is the title-screen attract mode
 *     (no scoring side effects, never dies); god never loses shields (tests); stage starts mid-wave.
 *   - update(dt, input): accumulates real time (capped) into fixed 40 Hz ticks.
 *   - onEvent(e, data): one-way information the view needs: shots, kills, hits, stage changes.
 *   - Read-only state for the view: ents, ship, stage, stageT, shields, score, entryZ, scroll, alpha,
 *     heat, overheated, stats, boosting.
 *   - onCourse(e): a fireball that will cross the ship's plane where the ship is now (threat markers).
 *   - isEnemy(kind) / isAttacking(e): the four fighter kinds; a live fighter still closing or attacking.
 *
 *   Beyond the 1983 rules:
 *     combo     Quick kills chain (COMBO_WINDOW); every COMBO_STEP kills raise a score multiplier,
 *               up to COMBO_MAX. Losing a shield resets it.
 *     near      Clearing a trench obstacle by less than NEAR_MARGIN scores a near miss.
 *     node      From wave 5 the surface run has a power node (four hits, not a turret); destroying
 *               it slows that wave's trench to NODE_SLOW.
 *     assist    Aim assist (touch default): bolts bend toward the nearest target in ASSIST_CONE,
 *               weaker as waves progress.
 *     mods      From wave 10 a seeded modifier may apply (world/waves.ts): aces take one more hit.
 *     pickup    Some dogfights (world/waves.ts PICKUP_CHANCE, from wave 2) carry a shield cell that
 *               drifts in; flying through it gives a shield back (to MAX_SHIELDS), or POINTS.pickup
 *               when full. Lasers pass through it, and it can be collected while blinking.
 *     roll      An evasive barrel roll (core/physics.ts): fireballs pass through a rolling ship.
 *     heat      Each volley adds HEAT_SHOT (less with aim assist); at 1 the guns lock until they cool
 *               to HEAT_RESUME.
 *     clean     A trench run that loses no shield scores POINTS.clean with the port hit.
 *     hunter    From FIRST_HUNTERS a lone, fast TIE joins the dogfight: it jinks off your line and
 *               leaves after HUNTER_DWELL (sooner if you don't keep it near your sights).
 *     stats     Per-wave counts (WaveStats: shots, hits, kills, close calls, best combo, shields
 *               lost, the score at the start), shown by ui/results.ts in the wave-complete pause.
 *     salt      0 for the campaign; the daily challenge's salt reseeds every wave (world/waves.ts).
 *     boost     Holding boost in the trench runs it at BOOST (core/physics.ts); each second boosted
 *               pays BOOST_POINTS with the port hit (the "speed" event).
 *     chasers   From FIRST_CHASERS fighters drop in behind the ship partway down the trench (Ent.mode
 *               4, CHASER_Z behind the camera, so the view doesn't draw them) and fire forward for
 *               CHASER_DWELL, then break off. They can't be shot; roll or jink.
 *     formation Each group of FORMATION_MIN or more fighters is a formation; downing all of it pays
 *               POINTS.formation a fighter (the "formation" event).
 *     practice  Trench practice (GameOpts.practice): hits flash but cost no shield, and each port hit
 *               flies the same wave's trench again.
 *
 * Highlights
 *   - World units: the ship's plane is z = 0 and the world rushes toward it along +z; things spawn at
 *     negative z. Every entity keeps its previous tick position (px, py, pz) for render interpolation.
 *   - Gameplay randomness comes from a seeded generator, so a wave plays out the same in tests.
 *
 * See also: core/physics.ts, world/waves.ts, core/bot.ts, render/view.ts; CONTRIBUTING.md "8. Game rules".
 */
import { progress } from "./difficulty";
import { sectorFor, type Sector } from "./palette";
import { BOOST, BOUNDS, newShip, SHIP_R, stepShip, TICK, type Input, type Ship } from "./physics";
import { BAR_H, LOCK_ALIGN, PORT_TOL, TRENCH_HALF, waveFor, type EnemyKind, type Wave } from "../world/waves";
import { clamp, rng } from "./math";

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
    | "speed";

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
};
/** Each second the trench is boosted (core/physics.ts BOOST) scores this with the port hit. */
export const BOOST_POINTS = 600;
/** Groups of at least this many fighters are formations. */
export const FORMATION_MIN = 3;
/** Trench chasers: how far behind the ship they sit (behind the camera; inside the cull line at 14),
 *  how long they stay, their shot speed and the seconds between each one's shots. */
export const CHASER_Z = 13;
export const CHASER_DWELL = 9;
const CHASER_SHOT = 26;
const CHASER_FIRE = 1.7;
/** Laser heat: per volley (times HEAT_ASSIST with aim assist on), cooling per second, and where
 *  overheated guns come back. Holding fire without assist overheats in about three seconds. */
export const HEAT_SHOT = 0.12;
export const HEAT_ASSIST = 0.6;
export const HEAT_COOL = 0.55;
export const HEAT_RESUME = 0.45;
/** Seconds a hunter stays (each second off your sights counts HUNTER_IGNORED times), its speed and hit points. */
export const HUNTER_DWELL = 8;
export const HUNTER_IGNORED = 2;
const HUNTER_SPEED = 1.35;
const HUNTER_HP = 2;
/** The hunter counts as in your sights inside this box round the ship's line, and jinks away at HUNTER_JINK. */
const HUNTER_SIGHT_X = 2.2;
const HUNTER_SIGHT_Y = 1.8;
const HUNTER_JINK = 7;
/** Fireballs ride the world toward the ship at this share of its speed (surface and trench). */
const FIREBALL_RIDE = 0.35;
/** onCourse(): a fireball is a threat if it reaches the ship's plane within THREAT_SECONDS, passing
 *  within its radius and THREAT_MARGIN of the ship's centre. */
const THREAT_SECONDS = 2;
const THREAT_MARGIN = 0.6;

const SPAWN_Z = -150;
const LASER_SPEED = 125;
const FIRE_CD = 0.13;
const TORP_SPEED = 75;
const TORP_CD = 1.1;
const MAX_LASERS = 48;
const MAX_FIREBALLS = 16;
const THICK = 0.7;
const MAX_Z = 190;

const SPEC: Record<EnemyKind, { hp: number; r: number; hold: number; fire: number; dwell: number }> = {
    tie: { hp: 1, r: 1.5, hold: -36, fire: 1, dwell: 3.2 },
    interceptor: { hp: 1, r: 1.3, hold: -30, fire: 0.8, dwell: 2.6 },
    bomber: { hp: 2, r: 1.9, hold: -46, fire: 1.5, dwell: 4.2 },
    vader: { hp: 4, r: 1.9, hold: -28, fire: 0.5, dwell: 9 },
};

export const isEnemy = (k: EntKind): k is EnemyKind => k === "tie" || k === "interceptor" || k === "bomber" || k === "vader";
/** A live fighter still closing in or attacking (Ent.mode 0 or 1), not passing or retreating. */
export const isAttacking = (e: Ent) => isEnemy(e.kind) && !e.dead && e.mode < 2;
const isObstacle = (k: EntKind) => k === "catwalk" || k === "gate" || k === "pillar";
const isGround = (k: EntKind) => k === "tower" || k === "bunker" || k === "node";
/** What aim assist may lock onto. */
const isTarget = (k: EntKind) => isEnemy(k) || isGround(k) || k === "wallgun" || k === "mine";

/** Does an obstacle block a ship (or shot) of radius r centred at (x, y)? */
export function blocks(e: Ent, x: number, y: number, r: number): boolean {
    if (e.kind === "catwalk") return y + r > e.y && y - r < e.y + BAR_H;
    if (e.kind === "pillar") return Math.abs(x - e.x) < e.w / 2 + r;
    if (e.kind === "gate") return Math.abs(x - e.x) > e.w / 2 - r || Math.abs(y - e.y) > e.h / 2 - r;
    return false;
}

export class Game {
    readonly demo: boolean;
    readonly god: boolean;
    n = 0;
    wave!: Wave;
    sector!: Sector;
    stage: Stage = "space";
    phase: Phase = "play";
    /** Seconds in the current stage. */
    stageT = 0;
    /** Seconds since the wave began (drives the music and the HUD clock). */
    time = 0;
    score = 0;
    shields = START_SHIELDS;
    ship: Ship = newShip();
    ents: Ent[] = [];
    /** Fraction of a tick since the last one, for render interpolation. */
    alpha = 0;
    /** Total distance flown this wave: scrolls the stars, the surface and the trench walls. */
    scroll = 0;
    /** The trench's entrance: surface is nearer than this z, trench farther. It scrolls toward the ship, and the ship is inside once it passes z = 0. */
    entryZ = -TRENCH_ENTRY;
    /** The world's rush toward the ship, units per second (zero in space, where TIEs fly themselves). */
    speed = 0;
    /** Distance flown in the current stage. */
    stageDist = 0;
    /** The port is lined up with the ship and in range: a torpedo will lock on. */
    lock = false;
    /** Failed torpedo runs this wave. */
    attempts = 0;
    /** No laser has been fired in this trench run: the "Force" bonus is on. */
    force = true;
    turretsTotal = 0;
    turretsLeft = 0;
    /** Last message for the HUD (set with the events that need it). */
    banner = "";
    /** Smoothed flight half-width (narrows when the trench walls close around the ship). */
    boundX: number = BOUNDS.wide.x;
    /** Score multiplier from a chain of quick kills (1..COMBO_MAX); a hit resets it. */
    combo = 1;
    /** Aim assist strength, 0..1 (main.ts sets it from the options). */
    assist = 0;
    /** Touch play: the ship uses the snappier flight profile (core/physics.ts ACCEL_TOUCH). */
    readonly touch: boolean;
    /** This wave's power node is down: the trench runs at NODE_SLOW. */
    nodeDown = false;
    /** Laser heat 0..1; overheated guns stay locked until it falls to HEAT_RESUME. */
    heat = 0;
    overheated = false;
    stats: WaveStats = newStats(0);
    readonly salt: number;
    readonly practice: boolean;
    /** The trench boost is on this tick (Input.boost in the trench stage). */
    boosting = false;
    onEvent: (e: GameEvent, d: EventData) => void = () => {};

    private acc = 0;
    private nextId = 1;
    private r: () => number = rng(1);
    private spawned = 0;
    private port: Ent | null = null;
    private deadT = 0;
    private missT = 0;
    private fireHeld = false;
    private lastLock = false;
    /** The wave-complete pause has begun (boom stage). */
    private cleared = false;
    private chain = 0;
    private chainT = 0;
    private pickupSpawned = false;
    private hunterSpawned = false;
    /** No shield lost in this trench attempt (POINTS.clean). */
    private clean = true;
    /** Seconds boosted in this trench attempt (BOOST_POINTS). */
    private boostT = 0;
    private chasersSpawned = false;
    private hunterAt = 0;
    /** Formations by group id: fighters in it, and how many have been shot down. */
    private flights = new Map<number, { n: number; killed: number }>();
    private nextGroup = 1;

    constructor(n = 0, opts: GameOpts = {}) {
        this.demo = !!opts.demo;
        this.god = !!opts.god || this.demo;
        this.assist = opts.assist ?? 0;
        this.touch = !!opts.touch;
        this.salt = opts.salt ?? 0;
        this.practice = !!opts.practice;
        this.load(n, opts.stage ?? "space");
    }

    /** Begin wave n at the given stage (the ship, shields and score carry over). */
    load(n: number, stage: Stage = "space") {
        this.n = n;
        this.wave = waveFor(n, this.salt);
        this.sector = sectorFor(n);
        this.r = rng(n * 131 + 7 + this.salt * 7);
        this.stats = newStats(this.score);
        this.heat = 0;
        this.overheated = false;
        this.hunterSpawned = false;
        this.flights.clear();
        this.ents = [];
        this.time = 0;
        this.scroll = 0;
        this.spawned = 0;
        this.attempts = 0;
        this.port = null;
        this.force = true;
        this.lock = false;
        this.nodeDown = false;
        this.pickupSpawned = false;
        this.chain = 0;
        this.combo = 1;
        this.entryZ = -TRENCH_ENTRY;
        this.setStage(stage, true);
    }

    private emit(e: GameEvent, x = 0, y = 0, z = 0, extra: Partial<EventData> = {}) {
        this.onEvent(e, { x, y, z, ...extra });
    }

    private setStage(s: Stage, silent = false) {
        this.stage = s;
        this.stageT = 0;
        this.cleared = false;
        this.stageDist = 0;
        // Fireballs do not follow you from one stage to the next.
        this.ents = this.ents.filter((e) => e.kind !== "fireball" && e.kind !== "pickup" && !isEnemy(e.kind));
        if (s === "surface") this.startSurface();
        if (s === "trench") {
            // A retry after a miss starts the whole trench again: clear what is left of the last attempt.
            this.ents = this.ents.filter((e) => !(isObstacle(e.kind) || e.kind === "port" || e.kind === "wallgun" || e.kind === "mine"));
            this.startTrench(this.attempts === 0 ? (this.demo ? 55 : TRENCH_ENTRY) : 30);
        }
        if (s === "approach") this.banner = this.wave.message.join(" ");
        if (!silent) this.emit("stage", 0, 0, 0, { stage: s });
    }

    private mk(kind: EntKind, x: number, y: number, z: number, o: Partial<Ent> = {}): Ent {
        const e: Ent = {
            id: this.nextId++,
            kind,
            x,
            y,
            z,
            px: x,
            py: y,
            pz: z,
            vx: 0,
            vy: 0,
            vz: 0,
            hp: 1,
            r: 1,
            t: 0,
            mode: 0,
            ax: x,
            ay: y,
            ph: 0,
            cool: 0,
            dwell: 0,
            w: 0,
            h: 0,
            rise: 0,
            flash: 0,
            locked: false,
            dead: false,
            hits: 0,
            hunter: false,
            group: 0,
            ...o,
        };
        this.ents.push(e);
        return e;
    }

    // ---- Stage setup ---------------------------------------------------------------------------

    private startSurface() {
        this.turretsTotal = this.turretsLeft = 0;
        for (const it of this.wave.surface ?? []) {
            const z = -(it.z + 60);
            if (it.kind === "tower") this.mk("tower", it.x, 0, z, { hp: 2, r: 1.3, cool: 1 + this.r() * 2, h: TOWER_H });
            else this.mk("bunker", it.x, 0, z, { hp: 1, r: 1.6, cool: 0.5 + this.r() * 2.2, h: BUNKER_H });
            if (it.kind === "node") {
                this.mk("node", it.x, 0, z, { hp: 4, r: 1.4, h: NODE_H });
                continue;
            }
            this.turretsTotal++;
            this.turretsLeft++;
        }
    }

    private startTrench(entry: number) {
        this.entryZ = -entry;
        this.force = true;
        this.clean = true;
        this.boostT = 0;
        this.chasersSpawned = false;
        this.lock = false;
        const T = this.wave.trench;
        for (const it of T.items) {
            const z = -(entry + it.z);
            if (it.kind === "wallgun")
                this.mk("wallgun", it.x, it.y, z, { hp: 2, r: 0.9, cool: 1 + this.r() * 1.5, ax: it.x });
            else if (it.kind === "mine") this.mk("mine", it.x, it.y, z, { hp: 1, r: 1, ph: this.r() * 6.28, ay: it.y });
            else this.mk(it.kind, it.x, it.y, z, { w: it.w, h: it.h, r: 0 });
        }
        this.port = this.mk("port", T.port.x, T.port.y, -(entry + T.length), { r: 1 });
    }

    private spawnGroup(g: Wave["groups"][number]) {
        const spec = SPEC[g.kind];
        const group = g.count >= FORMATION_MIN ? this.nextGroup++ : 0;
        if (group) this.flights.set(group, { n: g.count, killed: 0 });
        for (let i = 0; i < g.count; i++) {
            const k = i - (g.count - 1) / 2;
            let ox = 0,
                oy = 0,
                oz = 0;
            if (g.pattern === "line") ox = k * 3;
            else if (g.pattern === "vee") ((ox = k * 2.8), (oz = Math.abs(k) * 5));
            else if (g.pattern === "stack") oy = k * 2;
            else if (g.pattern === "pincer") ox = k * 2.6;
            else if (g.pattern === "column") ((ox = k * 0.6), (oz = i * 9));
            else ((ox = (this.r() - 0.5) * 7), (oy = (this.r() - 0.5) * 3.5), (oz = this.r() * 8));
            const ax = clamp(g.x + ox, -8, 8),
                ay = clamp(g.y + oy, 1.4, 6.8);
            const coin = this.r() < 0.5 ? -1 : 1;
            // A pincer comes in from both sides at once, each half from its own side and wide.
            const pincer = g.pattern === "pincer";
            const side = pincer ? (k < 0 ? -1 : 1) : coin;
            this.mk(g.kind, clamp(ax + side * (pincer ? 11 : 7), -11, 11), clamp(ay + (this.r() - 0.5) * 6, 0.5, 8), SPAWN_Z - oz, {
                hp: spec.hp + (this.wave.mod === "aces" ? 1 : 0),
                r: spec.r,
                ax,
                ay,
                ph: this.r() * 6.28,
                cool: 1 + this.r() * this.wave.d.fireEvery,
                dwell: spec.dwell * (0.8 + this.r() * 0.5),
                mode: 0,
                group,
            });
        }
    }

    // ---- Update --------------------------------------------------------------------------------

    update(dt: number, input: Input) {
        this.acc = Math.min(this.acc + dt, 0.25);
        while (this.acc >= TICK) {
            this.tick(input);
            this.acc -= TICK;
        }
        this.alpha = this.acc / TICK;
    }

    private tick(input: Input) {
        for (const e of this.ents) {
            e.px = e.x;
            e.py = e.y;
            e.pz = e.z;
            if (e.flash > 0) e.flash -= TICK;
        }
        this.time += TICK;
        this.stageT += TICK;
        const s = this.ship;

        if (this.phase === "over") return;
        if (this.phase === "dead") {
            stepShip(s, { x: 0, y: 0, fire: false, torpedo: false }, this.boundX);
            this.moveWorld();
            this.deadT += TICK;
            if (this.deadT >= DEAD_PAUSE) {
                this.phase = "over";
                this.emit("over", s.x, s.y, 0);
            }
            return;
        }

        // Smoothly narrow the flight box once the trench walls close around the ship.
        const inside = (this.stage === "trench" || this.stage === "miss" || this.stage === "boom") && this.entryZ > -70;
        const target = inside ? BOUNDS.trench.x : BOUNDS.wide.x;
        this.boundX += clamp(target - this.boundX, -9 * TICK, 9 * TICK);

        if (this.chain > 0 && (this.chainT -= TICK) <= 0) ((this.chain = 0), (this.combo = 1));
        this.heat = Math.max(0, this.heat - HEAT_COOL * TICK);
        if (this.overheated && this.heat <= HEAT_RESUME) this.overheated = false;

        // Stage speeds: the world only rushes by on the surface and in the trench; stars drift in space.
        // A downed power node slows the trench; the validator's route only gets easier with more time.
        const d = this.wave.d;
        const trenchSpeed = d.trenchSpeed * (this.nodeDown ? NODE_SLOW : 1);
        this.boosting = !!input.boost && this.stage === "trench";
        if (this.boosting) this.boostT += TICK;
        this.speed =
            this.stage === "space"
                ? 34
                : this.stage === "approach"
                  ? 44
                  : this.stage === "surface"
                    ? d.surfaceSpeed
                    : this.stage === "trench" || this.stage === "boom"
                      ? trenchSpeed * (this.boosting ? BOOST : 1)
                      : this.stage === "miss"
                        ? trenchSpeed * 0.5
                        : 0;
        if (this.stage === "boom") this.speed = trenchSpeed * Math.max(0.25, 1 - this.stageT / BOOM_SECONDS);
        this.scroll += this.speed * TICK;
        this.stageDist += this.speed * TICK;
        if (this.stage === "trench" || this.stage === "miss" || this.stage === "boom") this.entryZ += this.speed * TICK;

        const rolling = s.roll > 0;
        stepShip(s, input, this.boundX, this.touch);
        if (!rolling && s.roll > 0) this.emit("roll", s.x, s.y, 0, { value: s.rollDir });

        // Firing: lasers (hold), proton torpedo (press).
        const canFire = this.stage === "space" || this.stage === "surface" || this.stage === "trench";
        if (input.fire && canFire && s.fireCd <= 0 && !this.overheated) this.fireLasers();
        this.fireHeld = input.fire;
        if (input.torpedo && this.stage === "trench" && s.torpCd <= 0 && !this.ents.some((e) => e.kind === "torpedo"))
            this.fireTorpedo();

        this.stageLogic();
        this.moveWorld();
        this.enemyAI();
        this.collide();
        this.updateLock();

        // Remove the spent and the out-of-range.
        let w = 0;
        for (const e of this.ents) {
            // Only free-flying things are culled for being far ahead: ground and trench things spawn far
            // away on purpose and ride the world toward the ship.
            const far = e.z < -MAX_Z - 40 && (isEnemy(e.kind) || e.kind === "fireball" || e.kind === "laser");
            if (e.dead || e.z > 14 + (isObstacle(e.kind) || e.kind === "port" ? 6 : 0) || far || Math.abs(e.x) > 40) continue;
            this.ents[w++] = e;
        }
        this.ents.length = w;
    }

    private fireLasers() {
        const s = this.ship;
        if (this.ents.filter((e) => e.kind === "laser").length > MAX_LASERS - 2) return;
        s.fireCd = FIRE_CD;
        const dive = this.stage === "surface" ? -(s.y - 0.5) / 0.5 : 0;
        const yo = s.gun % 2 === 0 ? 0.38 : -0.38;
        const T = this.assistTarget();
        // Assist bends each bolt part way toward where the target will be when the bolt arrives,
        // weaker in later waves. Ground targets keep the surface dive, so only x bends.
        const k = this.assist * (1 - 0.5 * progress(this.n));
        const t = T ? -T.z / (LASER_SPEED + (isEnemy(T.kind) ? 0 : this.speed)) : 1;
        for (const sx of [-1, 1]) {
            const gx = s.x + sx * 1.05,
                gy = s.y + yo;
            const vx = T ? ((T.x - gx) / t) * k : 0;
            const vy = T && !isGround(T.kind) ? ((T.y - gy) / t) * k : dive;
            this.mk("laser", gx, gy, -1.6, { vz: -LASER_SPEED, vx, vy, r: 0.35, hp: 1 });
        }
        s.gun++;
        this.stats.shots += 2;
        this.heat = Math.min(1, this.heat + HEAT_SHOT * (this.assist > 0 ? HEAT_ASSIST : 1));
        if (this.heat >= 1) {
            this.overheated = true;
            this.emit("overheat", s.x, s.y, 0);
        }
        if (this.stage === "trench" && this.force) this.force = false;
        this.emit("laser", s.x, s.y, 0);
    }

    /** The nearest target inside the assist cone ahead of the ship, or null (assist off, none in the cone). */
    private assistTarget(): Ent | null {
        if (this.assist <= 0) return null;
        const s = this.ship;
        let best: Ent | null = null;
        for (const e of this.ents) {
            if (e.dead || !isTarget(e.kind) || e.z > -6 || e.z < -110) continue;
            const reach = ASSIST_CONE * -e.z;
            const ty = isGround(e.kind) ? s.y : e.y; // ground targets: any height (lasers dive)
            if (Math.abs(e.x - s.x) > reach || Math.abs(ty - s.y) > reach) continue;
            if (!best || e.z > best.z) best = e;
        }
        return best;
    }

    private fireTorpedo() {
        const s = this.ship;
        s.torpCd = TORP_CD;
        const p = this.port;
        const aligned =
            !!p && p.z < -6 && p.z > -TORP_RANGE - 20 && Math.abs(s.x - p.x) < LOCK_ALIGN * 1.7 && Math.abs(s.y - p.y) < LOCK_ALIGN * 1.7;
        this.mk("torpedo", s.x, s.y - 0.3, -1.4, { vz: -TORP_SPEED, r: 0.4, locked: aligned });
        this.emit("torpedo", s.x, s.y, 0, { value: aligned ? 1 : 0 });
    }

    private updateLock() {
        const p = this.port;
        const s = this.ship;
        this.lock =
            this.stage === "trench" &&
            !!p &&
            !p.dead &&
            p.z > -TORP_RANGE &&
            p.z < -6 &&
            Math.abs(s.x - p.x) <= LOCK_ALIGN &&
            Math.abs(s.y - p.y) <= LOCK_ALIGN;
        if (this.lock && !this.lastLock) this.emit("lock", p!.x, p!.y, p!.z);
        this.lastLock = this.lock;
    }

    // ---- Stage logic ---------------------------------------------------------------------------

    private stageLogic() {
        const W = this.wave;
        if (this.stage === "space") {
            while (this.spawned < W.groups.length && W.groups[this.spawned].t <= this.stageT) {
                this.spawnGroup(W.groups[this.spawned++]);
            }
            // The wave's shield cell, once, when its time comes.
            if (W.pickup && !this.pickupSpawned && this.stageT >= W.pickup.t) {
                this.pickupSpawned = true;
                this.mk("pickup", W.pickup.x, W.pickup.y, SPAWN_Z, { r: PICKUP_R, ay: W.pickup.y, ph: this.r() * 6.28 });
            }
            const H = W.hunter;
            if (H && !this.hunterSpawned && this.stageT >= H.t) {
                this.hunterSpawned = true;
                this.mk("tie", clamp(H.x + 8, -11, 11), H.y, SPAWN_Z, {
                    hp: HUNTER_HP,
                    r: SPEC.tie.r,
                    ax: H.x,
                    ay: H.y,
                    ph: this.r() * 6.28,
                    cool: 1,
                    dwell: HUNTER_DWELL,
                    hunter: true,
                });
                this.hunterAt = this.stageT;
                this.emit("hunter", H.x, H.y, SPAWN_Z);
            }
            if (this.stageT >= W.d.spaceSeconds) {
                for (const e of this.ents) if (isEnemy(e.kind)) (e.mode = 3), (e.vz = -45);
                this.setStage("approach");
            }
        } else if (this.stage === "approach") {
            if (this.stageT >= APPROACH_SECONDS) this.setStage(W.surface ? "surface" : "trench");
        } else if (this.stage === "surface") {
            if (this.stageDist >= W.d.surfaceLength + 40) {
                if (this.turretsTotal > 0 && this.turretsLeft === 0) {
                    this.addScore(POINTS.turrets);
                    this.emit("bonus", this.ship.x, this.ship.y, 0, { value: POINTS.turrets, kind: "tower" });
                }
                this.setStage("trench");
            }
        } else if (this.stage === "trench") {
            const C = W.chasers;
            if (C && !this.chasersSpawned && this.entryZ >= C.at) {
                this.chasersSpawned = true;
                for (let i = 0; i < C.count; i++) {
                    const k = i - (C.count - 1) / 2;
                    this.mk("tie", this.ship.x + k * 3, clamp(this.ship.y + 1.5, 1.5, 6.5), CHASER_Z, {
                        hp: 1,
                        r: SPEC.tie.r,
                        mode: 4,
                        ax: k * 3,
                        ph: this.r() * 6.28,
                        cool: 1.2 + i * 0.6,
                        dwell: CHASER_DWELL,
                    });
                }
                this.emit("chaser", this.ship.x, this.ship.y, CHASER_Z, { value: C.count });
            }
            const p = this.port;
            if (p && !p.dead && p.z >= -1) this.missed("flew past");
        } else if (this.stage === "miss") {
            if (this.stageT >= MISS_SECONDS && this.phase === "play") {
                this.attempts++;
                this.setStage("trench");
            }
        } else if (this.stage === "boom") {
            // The explosion plays out, then a short pause on "wave complete" before the next wave.
            if (this.stageT >= BOOM_SECONDS && !this.cleared) {
                this.cleared = true;
                this.addScore(POINTS.wave);
                this.emit("clear", this.ship.x, this.ship.y, 0, { value: POINTS.wave });
            }
            if (this.stageT >= BOOM_SECONDS + BOOM_HOLD) {
                if (this.practice) this.load(this.n, "trench");
                else this.load(this.n + 1, "space");
            }
        }
    }

    private missed(why: string) {
        const p = this.port!;
        p.dead = false;
        this.emit("miss", this.ship.x, this.ship.y, p.z, { value: why === "flew past" ? 1 : 0 });
        this.banner = "MISSED THE PORT";
        // A shield is lost and the trench must be attempted again.
        this.loseShield(true);
        this.ents = this.ents.filter((e) => e.kind !== "torpedo" && e.kind !== "fireball");
        if (this.phase === "play") this.setStage("miss");
    }

    private addScore(v: number) {
        if (!this.demo) this.score += v;
    }

    private loseShield(force = false) {
        const s = this.ship;
        if (this.god) {
            s.invuln = 1;
            return;
        }
        if (!force && s.invuln > 0) return;
        s.invuln = 1.5;
        this.chain = 0;
        this.combo = 1;
        this.stats.shieldsLost++;
        this.clean = false;
        if (this.practice) {
            this.emit("hit", s.x, s.y, 0, { value: this.shields });
            return;
        }
        if (this.shields > 0) {
            this.shields--;
            this.emit("hit", s.x, s.y, 0, { value: this.shields });
        } else {
            this.phase = "dead";
            this.deadT = 0;
            this.emit("die", s.x, s.y, 0);
        }
    }

    // ---- World motion and enemies ----------------------------------------------------------------

    private moveWorld() {
        const sp = this.rideSpeed();
        for (const e of this.ents) {
            e.t += TICK;
            if (e.kind === "laser") {
                e.z += e.vz * TICK;
                e.y += e.vy * TICK;
                e.x += e.vx * TICK;
                if (e.y < 0.25) {
                    e.dead = true;
                    if (this.stage === "surface") this.emit("impact", e.x, 0, e.z);
                } else if (e.z < -175) e.dead = true;
                continue;
            }
            if (e.kind === "pickup") {
                // Drifts in at its own pace (nothing rides the world in space) with a gentle bob.
                e.z += PICKUP_SPEED * TICK;
                e.y = e.ay + Math.sin(e.t * 2.2 + e.ph) * 0.35;
                continue;
            }
            if (e.kind === "torpedo") {
                e.z += e.vz * TICK;
                const p = this.port;
                if (e.locked && p) {
                    const k = Math.min(1, TICK * 3.6);
                    e.x += (p.x - e.x) * k;
                    e.y += (p.y - e.y) * k;
                }
                if (e.t > 3.2 || e.z < -MAX_Z - 20) e.dead = true;
                continue;
            }
            if (e.kind === "fireball") {
                // A chaser's shot (mode 1) flies forward on its own; it neither homes nor rides the world.
                if (e.mode === 1) {
                    e.x += e.vx * TICK;
                    e.y += e.vy * TICK;
                    e.z += e.vz * TICK;
                    if (e.z < -60) e.dead = true;
                    continue;
                }
                if (this.wave.d.homing > 0) {
                    // Steer a little toward the ship's plane position.
                    const s = this.ship;
                    const tz = Math.max(1, -e.z);
                    const tvx = ((s.x - e.x) / tz) * -e.vz,
                        tvy = ((s.y - e.y) / tz) * -e.vz;
                    const k = Math.min(1, TICK * this.wave.d.homing * 1.6);
                    e.vx += (tvx - e.vx) * k;
                    e.vy += (tvy - e.vy) * k;
                }
                e.x += e.vx * TICK;
                e.y += e.vy * TICK;
                e.z += (e.vz + sp * FIREBALL_RIDE) * TICK;
                if (e.y < -1 || e.z > 12) e.dead = true;
                continue;
            }
            if (isEnemy(e.kind)) continue; // moved by enemyAI
            // Ground and trench things ride the world toward the ship.
            e.z += sp * TICK;
        }
    }

    private enemyAI() {
        const s = this.ship;
        const d = this.wave.d;
        const fireballs = this.ents.filter((e) => e.kind === "fireball").length;
        let live = fireballs;
        for (const e of this.ents) {
            if (e.dead) continue;
            if (isEnemy(e.kind)) {
                if (e.mode === 4) {
                    if (this.chase(e, live < MAX_FIREBALLS)) live++;
                    continue;
                }
                const spec = SPEC[e.kind];
                const speed =
                    d.tieSpeed * (e.kind === "interceptor" ? 1.3 : e.kind === "bomber" ? 0.75 : 1) * (e.hunter ? HUNTER_SPEED : 1);
                if (e.mode === 0) {
                    e.z += speed * TICK;
                    const k = Math.min(1, TICK * 1.8);
                    e.x += (e.ax - e.x) * k;
                    e.y += (e.ay - e.y) * k;
                    if (e.z >= spec.hold) e.mode = 1;
                } else if (e.mode === 1) {
                    const wx = e.kind === "interceptor" ? 1.7 : e.kind === "vader" ? 1.0 : 0.9;
                    const amp = e.kind === "vader" ? 3.2 : e.kind === "interceptor" ? 3.4 : 2.2;
                    let ax = e.ax,
                        ay = e.ay;
                    if (e.kind === "vader") {
                        // The Dark Lord shadows you.
                        ax = clamp(s.x * 0.8, -7, 7);
                        ay = clamp(s.y, 1.5, 6.8);
                        e.ax += (ax - e.ax) * TICK * 0.9;
                        e.ay += (ay - e.ay) * TICK * 0.9;
                    }
                    e.x += (e.ax + Math.sin(e.t * wx + e.ph) * amp - e.x) * Math.min(1, TICK * 4);
                    e.y += (e.ay + Math.cos(e.t * wx * 0.8 + e.ph) * amp * 0.45 - e.y) * Math.min(1, TICK * 4);
                    e.z += Math.sin(e.t * 0.9 + e.ph) * 1.2 * TICK;
                    e.cool -= TICK;
                    if (e.cool <= 0 && live < MAX_FIREBALLS) {
                        e.cool = d.fireEvery * spec.fire * (0.75 + this.r() * 0.6);
                        this.enemyFire(e, e.kind === "vader" ? 2 : 1);
                        live++;
                    }
                    if (e.hunter) {
                        // Jinks off the ship's line, and runs down its stay faster while ignored.
                        const sighted = Math.abs(e.x - s.x) < HUNTER_SIGHT_X && Math.abs(e.y - s.y) < HUNTER_SIGHT_Y;
                        if (sighted) e.ax = clamp(e.ax + Math.sign(e.x - s.x || 1) * HUNTER_JINK * TICK, -8, 8);
                        e.dwell -= sighted ? 0 : TICK * (HUNTER_IGNORED - 1);
                    }
                    e.dwell -= TICK;
                    if (e.dwell <= 0) {
                        e.mode = e.hunter ? 3 : this.r() < 0.5 ? 2 : 3;
                        e.vz = e.mode === 3 ? -45 : speed;
                    }
                } else if (e.mode === 2) {
                    // Break past the ship.
                    e.vz = Math.min(70, e.vz + 50 * TICK);
                    e.z += e.vz * TICK;
                    e.x += Math.sign(e.x || 1) * 3 * TICK;
                } else {
                    e.z += e.vz * TICK;
                    e.x += Math.sign(e.x || 1) * 2 * TICK;
                    e.y += (6 - e.y) * TICK * 0.5;
                    if (e.z < -MAX_Z) e.dead = true;
                }
                continue;
            }
            // Ground turrets and trench guns.
            if (e.kind === "node") e.rise = 1;
            else if (e.kind === "tower") {
                if (e.z > -95) e.rise = Math.min(1, e.rise + TICK * 1.2);
                if (e.rise >= 1 && e.z < -22 && e.z > -105) {
                    e.cool -= TICK;
                    if (e.cool <= 0 && live < MAX_FIREBALLS) {
                        e.cool = d.fireEvery * 1.5 * (0.8 + this.r() * 0.5);
                        this.groundFire(e, TOWER_H * e.rise);
                        live++;
                    }
                }
            } else if (e.kind === "bunker") {
                e.rise = 1;
                if (e.z < -24 && e.z > -105) {
                    e.cool -= TICK;
                    if (e.cool <= 0 && live < MAX_FIREBALLS) {
                        e.cool = d.fireEvery * 1.7 * (0.8 + this.r() * 0.5);
                        this.groundFire(e, 1.4);
                        live++;
                    }
                }
            } else if (e.kind === "wallgun") {
                if (e.z < -26 && e.z > -105) {
                    e.cool -= TICK;
                    if (e.cool <= 0 && live < MAX_FIREBALLS) {
                        e.cool = d.fireEvery * 1.4 * (0.8 + this.r() * 0.5);
                        this.groundFire(e, e.y);
                        live++;
                    }
                }
            } else if (e.kind === "mine") {
                // A seeker: bobs, then drifts toward the ship's line once it is close.
                e.y = e.ay + Math.sin(e.t * 2 + e.ph) * 0.5;
                if (e.z > -70) e.x += clamp(s.x - e.x, -1, 1) * 1.6 * TICK;
            }
        }
    }

    /** A trench chaser: it shadows the ship from behind, fires forward, and breaks off after its dwell.
     *  Returns whether it fired. */
    private chase(e: Ent, canFire: boolean) {
        const s = this.ship;
        const k = Math.min(1, TICK * 1.6);
        e.x += (clamp(s.x + e.ax + Math.sin(e.t * 1.3 + e.ph) * 1.2, -4, 4) - e.x) * k;
        e.y += (clamp(s.y + 1.2 + Math.cos(e.t * 1.1 + e.ph) * 0.8, 1.2, 7) - e.y) * k;
        if ((e.dwell -= TICK) <= 0) {
            e.dead = true;
            if (!this.ents.some((o) => o.mode === 4 && !o.dead && isEnemy(o.kind)))
                this.emit("chaser", s.x, s.y, CHASER_Z, { value: 0 });
            return false;
        }
        if ((e.cool -= TICK) > 0 || !canFire) return false;
        e.cool = CHASER_FIRE * (0.8 + this.r() * 0.4);
        // Aimed where the ship is now, so moving dodges it.
        const t = e.z / CHASER_SHOT;
        this.mk("fireball", e.x, e.y - 0.2, e.z - 1, { r: 0.55, hp: 1, mode: 1, vz: -CHASER_SHOT, vx: (s.x - e.x) / t, vy: (s.y - e.y) / t });
        this.emit("fireball", e.x, e.y, e.z);
        return true;
    }

    private aimFireball(x: number, y: number, z: number, speed: number) {
        const s = this.ship;
        const dx = s.x - x,
            dy = s.y - y,
            dz = 0 - z;
        // Time to reach the ship's plane (the world also rides toward it on the surface and in the trench).
        const t = Math.max(0.2, dz / (speed + (this.stage === "space" ? 0 : this.speed * FIREBALL_RIDE)));
        const e = this.mk("fireball", x, y, z, { r: 0.55, hp: 1 });
        e.vx = dx / t;
        e.vy = dy / t;
        e.vz = speed;
        return e;
    }

    private enemyFire(e: Ent, burst: number) {
        const sp = this.wave.d.fireballSpeed;
        this.aimFireball(e.x, e.y - 0.2, e.z + 1, sp);
        if (burst > 1) {
            const f = this.aimFireball(e.x, e.y - 0.2, e.z + 4, sp * 1.1);
            f.vx += (this.r() - 0.5) * 3;
        }
        this.emit("fireball", e.x, e.y, e.z);
    }

    private groundFire(e: Ent, muzzleY: number) {
        this.aimFireball(e.x, Math.max(0.6, muzzleY), e.z, this.wave.d.fireballSpeed * 0.95);
        this.emit("fireball", e.x, muzzleY, e.z, { kind: e.kind });
    }

    // ---- Collisions ------------------------------------------------------------------------------

    private extent(e: Ent): [number, number] {
        if (e.kind === "tower") return [0, TOWER_H * Math.max(0.2, e.rise)];
        if (e.kind === "bunker") return [0, BUNKER_H];
        if (e.kind === "node") return [0, NODE_H];
        return [e.y - e.r, e.y + e.r];
    }

    private collide() {
        const s = this.ship;
        const lasers = this.ents.filter((e) => e.kind === "laser" && !e.dead);
        for (const L of lasers) {
            for (const T of this.ents) {
                // Shield cells aren't targets: your own fire would rob you of them.
                if (T.dead || T.kind === "laser" || T.kind === "torpedo" || T.kind === "port" || T.kind === "pickup") continue;
                if (isObstacle(T.kind)) {
                    // Bars, gates and pillars stop shots (with a spark).
                    if (L.pz + THICK >= T.z && L.z - THICK <= T.z && blocks(T, L.x, L.y, 0.1)) {
                        L.dead = true;
                        this.emit("spark", L.x, L.y, T.z);
                        break;
                    }
                    continue;
                }
                const hz = T.kind === "fireball" ? 1.2 : isGround(T.kind) ? 2 : 1.4;
                if (!(L.pz + hz >= T.z && L.z - hz <= T.z)) continue;
                const [y0, y1] = this.extent(T);
                const rr = T.kind === "fireball" ? 0.95 : T.r + 0.4;
                if (Math.abs(L.x - T.x) > rr || L.y < y0 - 0.4 || L.y > y1 + 0.4) continue;
                L.dead = true;
                this.stats.hits++;
                this.damage(T, 1);
                break;
            }
        }

        // The torpedo against the exhaust port.
        const p = this.port;
        for (const Tq of this.ents) {
            if (Tq.kind !== "torpedo" || Tq.dead || !p || p.dead) continue;
            if (Tq.z <= p.z + 0.4 && Tq.pz >= p.pz - 0.4) {
                const hit = Math.abs(Tq.x - p.x) <= PORT_TOL && Math.abs(Tq.y - p.y) <= PORT_TOL;
                Tq.dead = true;
                if (hit) this.portHit(p);
                else {
                    this.emit("spark", Tq.x, Tq.y, p.z);
                    this.missed("hit the wall");
                }
            }
        }

        // Shield cells: collected on contact, even while blinking after a hit.
        for (const e of this.ents) {
            if (e.kind !== "pickup" || e.dead) continue;
            if (!(e.pz - THICK <= 0 && e.z + THICK >= 0) && !(e.z - THICK <= 0 && e.pz + THICK >= 0)) continue;
            if (Math.hypot(s.x - e.x, s.y - e.y) < SHIP_R + e.r) this.collect(e);
        }

        if (this.ship.invuln > 0 && !this.god) return;
        // The ship against everything that crosses its plane.
        for (const e of this.ents) {
            if (e.dead || e.kind === "laser" || e.kind === "torpedo" || e.kind === "port" || e.kind === "wallgun" || e.kind === "pickup")
                continue;
            if (!(e.pz - THICK <= 0 && e.z + THICK >= 0) && !(e.z - THICK <= 0 && e.pz + THICK >= 0)) continue;
            let hit = false;
            if (e.kind === "fireball") {
                if (s.roll > 0) continue;
                const span = e.z - e.pz;
                const f = span !== 0 ? clamp((0 - e.pz) / span, 0, 1) : 0;
                const cx = e.px + (e.x - e.px) * f,
                    cy = e.py + (e.y - e.py) * f;
                hit = Math.hypot(cx - s.x, cy - s.y) < SHIP_R + e.r;
            } else if (isObstacle(e.kind)) {
                hit = blocks(e, s.x, s.y, SHIP_R * 0.85);
                // A near miss: cleared, but only just. Once per obstacle (obstacles don't use mode).
                if (!hit && e.mode === 0 && blocks(e, s.x, s.y, SHIP_R * 0.85 + NEAR_MARGIN)) {
                    e.mode = 1;
                    this.stats.near++;
                    const v = POINTS.near * this.combo;
                    this.addScore(v);
                    this.emit("near", s.x, s.y, 0, { kind: e.kind, value: v });
                }
                if (hit) e.mode = 1;
            } else if (isGround(e.kind)) {
                const top = e.kind === "tower" ? TOWER_H * e.rise : e.kind === "node" ? NODE_H : BUNKER_H;
                hit = Math.abs(s.x - e.x) < e.r + SHIP_R * 0.7 && s.y - SHIP_R * 0.5 < top;
            } else hit = Math.hypot(s.x - e.x, s.y - e.y) < SHIP_R + e.r * 0.7;
            if (!hit) continue;
            if (isEnemy(e.kind) || e.kind === "mine" || e.kind === "fireball") {
                e.dead = true;
                this.emit(e.kind === "fireball" ? "pop" : "kill", e.x, e.y, e.z, { kind: e.kind });
            }
            this.loseShield();
            if (this.phase !== "play") return;
        }
        // Flying into the exhaust port's bulkhead is a miss.
        if (p && !p.dead && p.pz - 0.8 < 0 && p.z + 0.8 >= 0 && this.stage === "trench") this.missed("hit the wall");
    }

    private damage(e: Ent, n: number) {
        e.hp -= n;
        e.flash = 0.12;
        const y = e.kind === "tower" ? TOWER_H * 0.5 : e.kind === "node" ? NODE_H * 0.5 : 0;
        if (e.hp > 0) {
            e.hits++;
            this.emit("hurt", e.x, e.y + y, e.z, { kind: e.kind });
            return;
        }
        e.dead = true;
        const pts = (e.hunter ? POINTS.hunter : ((POINTS as Record<string, number>)[e.kind] ?? 0)) * this.combo;
        this.addScore(pts);
        this.bumpCombo();
        if (e.kind === "fireball") {
            this.emit("pop", e.x, e.y, e.z, { kind: e.kind, value: pts });
            return;
        }
        if (e.kind === "tower" || e.kind === "bunker") this.turretsLeft--;
        if (e.kind === "node") {
            this.nodeDown = true;
            this.banner = "POWER NODE DOWN";
        }
        if (e.hunter) this.stats.hunterKill = this.stageT - this.hunterAt;
        this.stats.kills++;
        this.emit("kill", e.x, e.y + y, e.z, { kind: e.kind, value: pts });
        const f = e.group ? this.flights.get(e.group) : undefined;
        if (f && ++f.killed === f.n) {
            const v = POINTS.formation * f.n * this.combo;
            this.addScore(v);
            this.stats.formations++;
            this.emit("formation", e.x, e.y, e.z, { value: v });
        }
    }

    /** A shield cell: a shield back (to MAX_SHIELDS), or points if the shields are already full. */
    private collect(e: Ent) {
        e.dead = true;
        const s = this.ship;
        if (this.shields < MAX_SHIELDS) {
            this.shields++;
            this.emit("shield", e.x, e.y, e.z, { value: this.shields, kind: "pickup" });
        } else {
            this.addScore(POINTS.pickup);
            this.emit("bonus", s.x, s.y, 0, { value: POINTS.pickup, kind: "pickup" });
        }
    }

    /** A kill extends the chain; every COMBO_STEP kills in it raise the multiplier. */
    private bumpCombo() {
        this.chain++;
        this.chainT = COMBO_WINDOW;
        const m = Math.min(COMBO_MAX, 1 + Math.floor(this.chain / COMBO_STEP));
        if (m > this.combo) this.emit("combo", this.ship.x, this.ship.y, 0, { value: m });
        this.combo = m;
        this.stats.bestCombo = Math.max(this.stats.bestCombo, m);
    }

    private portHit(p: Ent) {
        p.dead = true;
        this.emit("port", p.x, p.y, p.z, { value: POINTS.port });
        this.addScore(POINTS.port);
        if (this.force) {
            this.stats.force = true;
            this.addScore(POINTS.force);
            this.emit("force", this.ship.x, this.ship.y, 0, { value: POINTS.force });
        }
        if (this.clean) {
            this.addScore(POINTS.clean);
            this.emit("clean", this.ship.x, this.ship.y, 0, { value: POINTS.clean });
        }
        const fast = Math.round((this.boostT * BOOST_POINTS) / 50) * 50;
        if (fast > 0) {
            this.addScore(fast);
            this.emit("speed", this.ship.x, this.ship.y, 0, { value: fast });
        }
        // A bonus shield, to a maximum of six.
        if (this.shields < MAX_SHIELDS) {
            this.shields++;
            this.emit("shield", this.ship.x, this.ship.y, 0, { value: this.shields });
        }
        this.ents = this.ents.filter((e) => e.kind !== "fireball" && e.kind !== "mine" && e.kind !== "wallgun");
        this.banner = "THE DEATH STAR IS DESTROYED";
        this.setStage("boom");
    }

    /** A live fireball that, on its current velocity, crosses the ship's plane within THREAT_SECONDS
     *  where the ship is now. */
    onCourse(e: Ent): boolean {
        if (e.kind !== "fireball" || e.dead) return false;
        const vz = e.vz + (e.mode === 1 ? 0 : this.rideSpeed() * FIREBALL_RIDE);
        const t = vz !== 0 ? -e.z / vz : -1; // either way: from ahead (z < 0) or, a chaser's shot, from behind
        if (t < 0 || t > THREAT_SECONDS) return false;
        const s = this.ship;
        return Math.hypot(e.x + e.vx * t - s.x, e.y + e.vy * t - s.y) < SHIP_R + e.r + THREAT_MARGIN;
    }

    /** How fast ground, trench things and fireballs ride the world toward the ship (nothing rides in space). */
    private rideSpeed() {
        return this.stage === "space" || this.stage === "approach" ? 0 : this.speed;
    }

    /** Where the trench wall's inner face is (for the view). */
    static readonly TRENCH_HALF = TRENCH_HALF;
}

const newStats = (start: number): WaveStats => ({
    shots: 0,
    hits: 0,
    kills: 0,
    near: 0,
    bestCombo: 1,
    shieldsLost: 0,
    start,
    formations: 0,
    force: false,
    hunterKill: -1,
});
