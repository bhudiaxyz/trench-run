/**
 * Local save — localStorage progress: best score, deepest wave reached, High scores and the player's options.
 *
 * Purpose
 *   Lets the main menu offer Continue (from the deepest wave reached, with fresh shields and
 *   score) and show the best score, and remembers the few options the pause / options screens set.
 *
 * Operations
 *   - save: the loaded state { best, reached, seenHelp, autofire, camera, assist, quality, name, scores, daily, medals }, merged
 *     over defaults so new fields never break an old save.
 *   - record(score, n): raises best and reached; writes only when something changed.
 *   - markHelpSeen(): first-run How to play is shown once.
 *   - setOption(key, value): changes one option and writes.
 *   - recordDaily(day, score): today's best daily-challenge score (a new day starts from zero).
 *   - addMedals(ids): counts the medals a wave earned (core/medals.ts).
 *   - localQualifies(score) / addLocalScore(name, score, level): this device's High scores table
 *     (the top LOCAL_MAX runs; the online Hall of Fame is store/remote_scores.ts).
 *
 * Highlights
 *   - Every read and write is try / caught (private mode, quota): progress is nice to have,
 *     never a reason to crash.
 *
 * See also: main.ts (menu, game over); CONTRIBUTING.md "17. UI, menus and progress".
 */
import type { MedalId } from "../core/medals";
import type { ScoreRow } from "./remote_scores";
import { isTouch } from "../player/device";

const KEY = "tr-save";

export type CameraMode = "chase" | "cockpit";
/** Graphics quality from Options: auto (render/tier.ts detects it) or a forced level. */
export type Quality = "auto" | "high" | "mid" | "low";
export const QUALITIES: Quality[] = ["auto", "high", "mid", "low"];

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
    /** Graphics quality (read once at boot: a change applies on reload). */
    quality: Quality;
    /** Touch: the joystick on the right and the fire buttons on the left (styles.css body.lefty). */
    lefty: boolean;
    /** Touch: buzz on hits, close calls and the Death Star's end (ui/feedback.ts). */
    vibrate: boolean;
    /** The last name signed on a high-score table. */
    name: string;
    /** This device's high scores, best first: the same rows as the Hall of Fame's. */
    scores: ScoreRow[];
    /** The daily challenge: its day (world/waves.ts dailySalt) and this device's best that day. */
    daily: { day: number; best: number };
    /** How many times each medal (core/medals.ts) has been earned. */
    medals: Partial<Record<MedalId, number>>;
}

/** How many runs the local High scores table keeps. */
export const LOCAL_MAX = 10;

export const save: Save = load();

function load(): Save {
    const base: Save = {
        best: 0,
        reached: 0,
        seenHelp: false,
        autofire: isTouch,
        camera: "chase",
        assist: isTouch,
        quality: "auto",
        lefty: false,
        vibrate: true,
        name: "",
        scores: [],
        daily: { day: 0, best: 0 },
        medals: {},
    };
    try {
        const s: Save = { ...base, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
        if (!Array.isArray(s.scores)) s.scores = [];
        if (typeof s.daily?.day !== "number" || typeof s.daily.best !== "number") s.daily = base.daily;
        if (!s.medals || typeof s.medals !== "object" || Array.isArray(s.medals)) s.medals = {};
        if (!QUALITIES.includes(s.quality)) s.quality = "auto";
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

/** Raises today's daily best; returns true when the score is a new best for that day. */
export function recordDaily(day: number, score: number) {
    if (score <= 0 || (save.daily.day === day && score <= save.daily.best)) return false;
    save.daily = { day, best: save.daily.day === day ? Math.max(save.daily.best, score) : score };
    write();
    return true;
}

/** Counts the medals a wave earned. */
export function addMedals(ids: MedalId[]) {
    if (!ids.length) return;
    for (const id of ids) save.medals[id] = (save.medals[id] ?? 0) + 1;
    write();
}

export function markHelpSeen() {
    save.seenHelp = true;
    write();
}

export function setOption<K extends "autofire" | "camera" | "assist" | "quality" | "lefty" | "vibrate" | "name">(key: K, value: Save[K]) {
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
