/**
 * Waves — procedural wave generation, and the trench validator that proves every trench flyable.
 *
 * Purpose
 *   waveFor(n) returns everything the game needs for wave n: the dogfight's spawn schedule, the
 *   surface run's turrets and power node, the trench's obstacles and exhaust port, and the wave's
 *   modifier (from FIRST_MODIFIERS, seeded: ion storm, ace squadron or barrage, or none), on
 *   some waves (from FIRST_PICKUPS, PICKUP_CHANCE) a shield cell in the dogfight, and from
 *   FIRST_HUNTERS a hunter (a lone fast TIE) that joins the dogfight; from FIRST_FORMATIONS some
 *   groups fly as a pincer or a column, and from FIRST_CHASERS fighters drop in behind you partway
 *   down the trench (each from its own random stream, so the rest of a wave is unchanged).
 *   Generation is seeded, so a wave is the same on every visit and machine (the technique of Mayhem Miner's cavern generator).
 *
 * Operations
 *   - waveFor(n, salt): memoised. Seeded generate-and-test: build a trench, run validateTrench(), retry
 *     with a new seed until it passes (falling back to an obstacle-free trench, always valid).
 *     salt 0 is the standard campaign; the daily challenge uses dailySalt() (UTC yyyymmdd), so
 *     everyone flies the same new layouts that day at the usual difficulty.
 *   - validateTrench(items, port, speed, length): the solver's counterpart (buildTrench passes the
 *     boost speed, core/physics.ts BOOST). It walks the blockers
 *     in order, keeping the set of places the ship could be as rectangles, expanding them by how far
 *     the ship can fly before the next blocker and intersecting with that blocker's free space.
 *     If the set empties, no route exists. After the last blocker the ship must be able to line up
 *     with the exhaust port. Deliberately conservative: it uses a fraction of the ship's top speed.
 *   - freeRects(item): the free space (as rectangles, ship-centre coordinates with margin) around a
 *     blocking obstacle, or null for a non-blocker (wall guns, mines).
 *
 * Highlights
 *   - The 1983 progression: no surface run in wave 1, bunkers in wave 2, laser towers from wave 3,
 *     trench obstacles growing in number and kind (see core/difficulty.ts FIRST_*).
 *   - Pure: no DOM, no three.js. scripts/check.ts validates waves 1..120.
 *
 * See also: core/difficulty.ts, core/game.ts, core/physics.ts; CONTRIBUTING.md "7. Procedural waves".
 */
import {
    difficulty,
    FIRST_BOMBERS,
    FIRST_CHASERS,
    FIRST_FORMATIONS,
    FIRST_HUNTERS,
    FIRST_GATES,
    FIRST_INTERCEPTORS,
    FIRST_MODIFIERS,
    FIRST_PICKUPS,
    PICKUP_CHANCE,
    FIRST_NODES,
    FIRST_PILLARS,
    FIRST_SURFACE,
    type Difficulty,
} from "../core/difficulty";
import { approachMessage, waveName } from "../core/names";
import { BOOST, BOUNDS, SHIP_R, VMAX_X, VMAX_Y } from "../core/physics";
import { rng } from "../core/math";

export type EnemyKind = "tie" | "interceptor" | "bomber" | "vader";
/** pincer: from both sides at once; column: one behind another, so they attack in turn. */
export type Pattern = "line" | "vee" | "swarm" | "stack" | "pincer" | "column";

export interface SpawnGroup {
    /** Seconds into the dogfight. */
    t: number;
    kind: EnemyKind;
    count: number;
    /** Formation centre on the ship's plane. */
    x: number;
    y: number;
    pattern: Pattern;
}

export interface SurfaceItem {
    /** Distance from the start of the surface run. */
    z: number;
    /** node: a power node (not a turret); destroying it slows this wave's trench. */
    kind: "bunker" | "tower" | "node";
    x: number;
}

/** A wave's twist, from FIRST_MODIFIERS: ion storm (short sight), ace squadron (fewer, tougher
 *  fighters), barrage (more fire). */
export type Modifier = "ion" | "aces" | "barrage";
export const MODIFIER_NAME: Record<Modifier, string> = { ion: "Ion storm", aces: "Ace squadron", barrage: "Barrage" };
const MODIFIERS: Modifier[] = ["ion", "aces", "barrage"];

export type TrenchKind = "catwalk" | "gate" | "pillar" | "wallgun" | "mine";
export interface TrenchItem {
    /** Distance from the start of the trench. */
    z: number;
    kind: TrenchKind;
    /** catwalk: x unused; gate: window centre; pillar: centre; wallgun: ±wall; mine: position. */
    x: number;
    /** catwalk: bottom of the bar; gate: window centre; wallgun / mine: height. */
    y: number;
    /** catwalk: unused; gate: window size; pillar: width. */
    w: number;
    h: number;
}

export interface Wave {
    n: number;
    name: string;
    d: Difficulty;
    groups: SpawnGroup[];
    surface: SurfaceItem[] | null;
    trench: { items: TrenchItem[]; port: { x: number; y: number }; length: number };
    message: string[];
    mod: Modifier | null;
    /** A shield cell in the dogfight (some waves, from FIRST_PICKUPS): when it appears (seconds into
     *  the fight) and where it crosses the ship's plane. */
    pickup: { t: number; x: number; y: number } | null;
    /** The dogfight's hunter (from FIRST_HUNTERS): when it arrives and its anchor. */
    hunter: { t: number; x: number; y: number } | null;
    /** Trench chasers (from FIRST_CHASERS): how far into the trench they drop in behind, and how many. */
    chasers: { at: number; count: number } | null;
}

/** Trench inner wall: the walls sit at ±TRENCH_HALF, the ship is held inside ±BOUNDS.trench.x. */
export const TRENCH_HALF = 6;
/** The catwalk bar's thickness. */
export const BAR_H = 0.9;
/** How close (each axis) a torpedo must be to the port's centre to count as a hit. */
export const PORT_TOL = 0.95;
/** The torpedo lock zone: the port must be at least this far ahead when the ship has lined up. */
export const LOCK_ALIGN = 1.35;
/** Margin the validator keeps around the ship's collision radius. */
const RM = SHIP_R + 0.25;
/** Conservative speeds the validator assumes (fractions of the ship's top speed). */
const AX = VMAX_X * 0.72,
    AY = VMAX_Y * 0.7;
/** Distance before the port at which the validator needs the ship lined up. */
const PORT_LEAD = 48;

interface Rect {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
}

const BX = BOUNDS.trench.x,
    Y0 = BOUNDS.trench.y0,
    Y1 = BOUNDS.trench.y1;

export function freeRects(it: TrenchItem): Rect[] | null {
    if (it.kind === "catwalk") {
        const rs: Rect[] = [];
        if (it.y - RM > Y0 + 0.2) rs.push({ x0: -BX, x1: BX, y0: Y0, y1: it.y - RM });
        if (it.y + BAR_H + RM < Y1 - 0.2) rs.push({ x0: -BX, x1: BX, y0: it.y + BAR_H + RM, y1: Y1 });
        return rs;
    }
    if (it.kind === "gate") {
        const r: Rect = {
            x0: Math.max(-BX, it.x - it.w / 2 + RM),
            x1: Math.min(BX, it.x + it.w / 2 - RM),
            y0: Math.max(Y0, it.y - it.h / 2 + RM),
            y1: Math.min(Y1, it.y + it.h / 2 - RM),
        };
        return r.x1 > r.x0 && r.y1 > r.y0 ? [r] : [];
    }
    if (it.kind === "pillar") {
        const rs: Rect[] = [];
        if (it.x - it.w / 2 - RM > -BX + 0.2) rs.push({ x0: -BX, x1: it.x - it.w / 2 - RM, y0: Y0, y1: Y1 });
        if (it.x + it.w / 2 + RM < BX - 0.2) rs.push({ x0: it.x + it.w / 2 + RM, x1: BX, y0: Y0, y1: Y1 });
        return rs;
    }
    return null;
}

const meet = (a: Rect, b: Rect): Rect | null => {
    const r = { x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), y0: Math.max(a.y0, b.y0), y1: Math.min(a.y1, b.y1) };
    return r.x1 >= r.x0 && r.y1 >= r.y0 ? r : null;
};

/** Can the ship fly through every blocker, then line up with the port? */
export function validateTrench(
    items: TrenchItem[],
    port: { x: number; y: number },
    speed: number,
    length: number
): boolean {
    let reach: Rect[] = [{ x0: 0, x1: 0, y0: 4, y1: 4 }];
    let z = 0;
    const blockers = items.filter((i) => freeRects(i)).sort((a, b) => a.z - b.z);
    for (const b of blockers) {
        const dt = (b.z - z) / speed;
        if (dt <= 0) return false;
        const grown = reach.map((r) => ({ x0: r.x0 - AX * dt, x1: r.x1 + AX * dt, y0: r.y0 - AY * dt, y1: r.y1 + AY * dt }));
        const next: Rect[] = [];
        for (const g of grown) for (const f of freeRects(b)!) {
            const m = meet(g, f);
            if (m) next.push(m);
        }
        if (!next.length) return false;
        // Keep the largest few: dropping rectangles only shrinks the reachable set (conservative).
        next.sort((p, q) => (q.x1 - q.x0) * (q.y1 - q.y0 + 1) - (p.x1 - p.x0) * (p.y1 - p.y0 + 1));
        reach = next.slice(0, 12);
        z = b.z;
    }
    const dt = (length - PORT_LEAD - z) / speed;
    if (dt <= 0) return false;
    const target: Rect = {
        x0: port.x - LOCK_ALIGN + 0.3,
        x1: port.x + LOCK_ALIGN - 0.3,
        y0: port.y - LOCK_ALIGN + 0.3,
        y1: port.y + LOCK_ALIGN - 0.3,
    };
    return reach.some((r) =>
        meet({ x0: r.x0 - AX * dt, x1: r.x1 + AX * dt, y0: r.y0 - AY * dt, y1: r.y1 + AY * dt }, target)
    );
}

type R = () => number;
const between = (r: R, a: number, b: number) => a + r() * (b - a);

function buildSpace(n: number, d: Difficulty, r: R, mod: Modifier | null): SpawnGroup[] {
    const w = n + 1;
    const groups: SpawnGroup[] = [];
    const span = d.spaceSeconds - 7;
    const patterns: Pattern[] = ["line", "vee", "swarm", "stack"];
    for (let i = 0; i < d.groups; i++) {
        const t = 1.2 + (span * i) / d.groups + r() * 1.2;
        let kind: EnemyKind = "tie";
        if (w >= FIRST_INTERCEPTORS && r() < 0.28) kind = "interceptor";
        else if (w >= FIRST_BOMBERS && r() < 0.18) kind = "bomber";
        const count = kind === "bomber" ? 1 + (r() < 0.4 ? 1 : 0) : 1 + Math.floor(r() * d.groupSize);
        groups.push({
            t,
            kind,
            // Aces fly in smaller groups (and take a hit more each, core/game.ts).
            count: Math.max(1, Math.round(Math.min(count, d.groupSize) * (mod === "aces" ? 0.6 : 1))),
            x: between(r, -5.5, 5.5),
            y: between(r, 2.2, 6),
            pattern: patterns[Math.floor(r() * patterns.length)],
        });
    }
    // The Dark Lord arrives mid-fight with a pair of wingmen, and again later in harder waves.
    const lord = (t: number) => {
        groups.push({ t, kind: "vader", count: 1, x: between(r, -2.5, 2.5), y: between(r, 3, 5), pattern: "line" });
        groups.push({ t: t + 0.4, kind: "tie", count: 2, x: 0, y: 4, pattern: "vee" });
    };
    lord(d.spaceSeconds * 0.5);
    if (w >= 6) lord(d.spaceSeconds * 0.82);
    return groups.sort((a, b) => a.t - b.t);
}

function buildSurface(n: number, d: Difficulty, r: R): SurfaceItem[] | null {
    if (n + 1 < FIRST_SURFACE) return null;
    const items: SurfaceItem[] = [];
    const L = d.surfaceLength;
    const total = d.bunkers + d.towers;
    const kinds: SurfaceItem["kind"][] = [];
    for (let i = 0; i < d.bunkers; i++) kinds.push("bunker");
    for (let i = 0; i < d.towers; i++) kinds.push("tower");
    for (let i = kinds.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }
    const lo = 150,
        hi = L - 110;
    for (let i = 0; i < total; i++) {
        const z = lo + ((hi - lo) * (i + r() * 0.8)) / total;
        items.push({ z, kind: kinds[i], x: between(r, -8, 8) });
    }
    // The power node: mid-run, on the far side from its nearest turret so the two never overlap.
    if (n + 1 >= FIRST_NODES) {
        const z = L * 0.5;
        const near = items.reduce((a, b) => (Math.abs(b.z - z) < Math.abs(a.z - z) ? b : a), items[0]);
        items.push({ z, kind: "node", x: (near && near.x > 0 ? -1 : 1) * between(r, 3, 6.5) });
    }
    return items;
}

function buildTrench(n: number, d: Difficulty, seed: number): Wave["trench"] {
    const w = n + 1;
    const L = d.trenchLength;
    for (let attempt = 0; attempt < 40; attempt++) {
        const r = rng(seed + attempt * 104729);
        const items: TrenchItem[] = [];
        const kinds: TrenchKind[] = ["catwalk"];
        if (w >= FIRST_GATES) kinds.push("gate", "catwalk");
        if (w >= FIRST_PILLARS) kinds.push("pillar");
        const first = 150,
            last = L - 150;
        // Stratified placement with jitter that never lets two blockers closer than 58 units.
        const count = Math.min(d.blockers, Math.floor((last - first) / 58));
        const gap = (last - first) / Math.max(1, count);
        for (let i = 0; i < count; i++) {
            const z = first + gap * (i + 0.5) + (r() - 0.5) * Math.max(0, gap - 58);
            const kind = kinds[Math.floor(r() * kinds.length)];
            if (kind === "catwalk") items.push({ z, kind, x: 0, y: between(r, 2.7, 5.3), w: 0, h: BAR_H });
            else if (kind === "gate") {
                const gw = between(r, 3.6, 5.2),
                    gh = between(r, 2.8, 3.8);
                items.push({ z, kind, x: between(r, -2.4, 2.4), y: between(r, 2.4, 5.4), w: gw, h: gh });
            } else items.push({ z, kind, x: between(r, -2.8, 2.8), y: 0, w: between(r, 1.7, 2.4), h: 8 });
        }
        for (let i = 0; i < d.wallguns; i++) {
            const z = between(r, first - 40, L - 120);
            items.push({ z, kind: "wallgun", x: r() < 0.5 ? -TRENCH_HALF : TRENCH_HALF, y: between(r, 1.5, 6), w: 0, h: 0 });
        }
        for (let i = 0; i < d.mines; i++) {
            const z = between(r, first, L - 140);
            items.push({ z, kind: "mine", x: between(r, -3.4, 3.4), y: between(r, 1.5, 6.4), w: 0, h: 0 });
        }
        items.sort((a, b) => a.z - b.z);
        const port = { x: between(r, -2.2, 2.2), y: between(r, 1.3, 3.8) };
        // Proved at the boost speed: a slower run only ever has more time (core/physics.ts BOOST).
        if (validateTrench(items, port, d.trenchSpeed * BOOST, L)) return { items, port, length: L };
    }
    // Always valid: a clear trench with just the port.
    const r = rng(seed);
    return { items: [], port: { x: between(r, -2, 2), y: between(r, 1.4, 3.4) }, length: L };
}

const memo = new Map<string, Wave>();

/** The share of groups of three or more that fly as a pincer or a column (from FIRST_FORMATIONS). */
const FORMATION_CHANCE = 0.4;

/** A large prime: each salt (a day) moves every wave's seed far from the campaign's and the other days'. */
const SALT_STEP = 15485863;

/** Today's daily-challenge salt: the UTC date as yyyymmdd. */
export const dailySalt = (d = new Date()) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();

export function waveFor(n: number, salt = 0): Wave {
    const key = `${salt}:${n}`;
    let w = memo.get(key);
    if (w) return w;
    // salt 0 keeps the campaign's seeds exactly as they were.
    const seed = n * 7919 + 1337 + salt * SALT_STEP;
    const mr = rng(seed + 53);
    const mod = n + 1 >= FIRST_MODIFIERS && mr() < 0.6 ? MODIFIERS[Math.floor(mr() * MODIFIERS.length)] : null;
    const base = difficulty(n);
    const d = mod === "barrage" ? { ...base, fireEvery: base.fireEvery * 0.8 } : base;
    // Its own stream, so adding it changed nothing else a wave generates.
    const pr = rng(seed + 97);
    const pickup =
        n + 1 >= FIRST_PICKUPS && pr() < PICKUP_CHANCE
            ? { t: d.spaceSeconds * between(pr, 0.35, 0.7), x: between(pr, -6, 6), y: between(pr, 2, 6) }
            : null;
    const hr = rng(seed + 113);
    const hunter =
        n + 1 >= FIRST_HUNTERS
            ? { t: d.spaceSeconds * between(hr, 0.25, 0.6), x: between(hr, -5, 5), y: between(hr, 2.5, 5.5) }
            : null;
    const cr = rng(seed + 131);
    const chasers =
        n + 1 >= FIRST_CHASERS
            ? { at: d.trenchLength * between(cr, 0.3, 0.5), count: n + 1 >= FIRST_CHASERS + 9 ? 3 : 2 }
            : null;
    const groups = buildSpace(n, d, rng(seed), mod);
    // Formations: some groups of three or more fighters attack as a pincer or a column (own stream).
    const fr = rng(seed + 149);
    if (n + 1 >= FIRST_FORMATIONS)
        for (const g of groups)
            if (g.count >= 3 && g.kind !== "vader" && fr() < FORMATION_CHANCE) g.pattern = fr() < 0.5 ? "pincer" : "column";
    w = {
        n,
        name: waveName(n),
        d,
        groups,
        surface: buildSurface(n, d, rng(seed + 31)),
        trench: buildTrench(n, d, seed + 77),
        message: approachMessage(n),
        mod,
        pickup,
        hunter,
        chasers,
    };
    memo.set(key, w);
    return w;
}
