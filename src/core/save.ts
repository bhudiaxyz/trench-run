/**
 * Save — localStorage progress: best score, deepest wave reached, High scores and the player's options.
 *
 * Purpose
 *   Lets the main menu offer Continue (from the deepest wave reached, with fresh shields and
 *   score) and show the best score, and remembers the few options the pause / options screens set.
 *
 * Operations
 *   - save: the loaded state { best, reached, seenHelp, autofire, camera, assist, name, scores }, merged
 *     over defaults so new fields never break an old save.
 *   - record(score, n): raises best and reached; writes only when something changed.
 *   - markHelpSeen(): first-run How to play is shown once.
 *   - setOption(key, value): changes one option and writes.
 *   - localQualifies(score) / addLocalScore(name, score, level): this device's High scores table
 *     (the top LOCAL_MAX runs; the online Hall of Fame is db/scores.ts).
 *
 * Highlights
 *   - Every read and write is try / caught (private mode, quota): progress is nice to have,
 *     never a reason to crash.
 *
 * See also: main.ts (menu, game over); CONTRIBUTING.md "17. UI, menus and progress".
 */
import type { ScoreRow } from "../db/scores";

const KEY = "tr-save";

export type CameraMode = "chase" | "cockpit";

export interface Save {
    best: number;
    /** Deepest wave index reached (0-based). */
    reached: number;
    seenHelp: boolean;
    /** Hold-to-fire is automatic (the default on touch screens). */
    autofire: boolean;
    camera: CameraMode;
    /** Aim assist bends lasers toward targets near your line (the default on touch screens). */
    assist: boolean;
    /** The last name signed on a high-score table. */
    name: string;
    /** This device's high scores, best first: the same rows as the Hall of Fame's. */
    scores: ScoreRow[];
}

/** How many runs the local High scores table keeps. */
export const LOCAL_MAX = 10;

const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export const save: Save = load();

function load(): Save {
    const base: Save = {
        best: 0,
        reached: 0,
        seenHelp: false,
        autofire: coarse,
        camera: "chase",
        assist: coarse,
        name: "",
        scores: [],
    };
    try {
        const s: Save = { ...base, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
        if (!Array.isArray(s.scores)) s.scores = [];
        return s;
    } catch {
        return base;
    }
}

function write() {
    try {
        localStorage.setItem(KEY, JSON.stringify(save));
    } catch {
        /* private mode or quota: play on */
    }
}

export function record(score: number, n: number) {
    if (score <= save.best && n <= save.reached) return;
    save.best = Math.max(save.best, score);
    save.reached = Math.max(save.reached, n);
    write();
}

export function markHelpSeen() {
    save.seenHelp = true;
    write();
}

export function setOption<K extends "autofire" | "camera" | "assist" | "name">(key: K, value: Save[K]) {
    save[key] = value;
    write();
}

/** Whether a score makes this device's High scores table. */
export const localQualifies = (score: number) =>
    score > 0 && (save.scores.length < LOCAL_MAX || score > save.scores[save.scores.length - 1].score);

/**
 * Adds a run to the local table: best first, ties to whoever got there first (like the Hall of
 * Fame), the top LOCAL_MAX kept. Returns the row (the table highlights it), or undefined if it
 * didn't make it.
 */
export function addLocalScore(username: string, score: number, level: string, at = new Date().toISOString()) {
    if (!localQualifies(score)) return undefined;
    const row: ScoreRow = { username, score, level_reached: level, played_at: at };
    save.scores = [...save.scores, row]
        .sort((a, b) => b.score - a.score || a.played_at.localeCompare(b.played_at))
        .slice(0, LOCAL_MAX);
    write();
    return row;
}
