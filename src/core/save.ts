/**
 * Save — localStorage progress: best score, deepest wave reached and the player's options.
 *
 * Purpose
 *   Lets the main menu offer Continue (from the deepest wave reached, with fresh shields and
 *   score) and show the best score, and remembers the few options the pause / options screens set.
 *
 * Operations
 *   - save: the loaded state { best, reached, seenHelp, autofire, camera, assist, name }, merged over defaults
 *     so new fields never break an old save.
 *   - record(score, n): raises best and reached; writes only when something changed.
 *   - markHelpSeen(): first-run How to play is shown once.
 *   - setOption(key, value): changes one option and writes.
 *
 * Highlights
 *   - Every read and write is try / caught (private mode, quota): progress is nice to have,
 *     never a reason to crash.
 *
 * See also: main.ts (menu, game over); CONTRIBUTING.md "17. UI, menus and progress".
 */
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
    /** The last name signed on the online high-score board (db/scores.ts). */
    name: string;
}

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
    };
    try {
        return { ...base, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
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
