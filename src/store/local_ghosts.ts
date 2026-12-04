/**
 * Ghost — the daily challenge's best run, recorded as the ship's path and flown again beside you.
 *
 * Purpose
 *   A daily run records where the ship was, per wave, GHOST_STEP apart. When the run sets the day's
 *   best (store/local_scores.ts recordDaily), its track is kept, and the next daily run that day shows it as
 *   a translucent X-wing (render/view.ts setGhost) to race.
 *
 * Operations
 *   - new Recorder(): push(n, time, x, y) once a frame: wave n, seconds into it. A time earlier than
 *     the track's end (a restarted wave) cuts the track back first.
 *   - Recorder.track(day): the recording as a Ghost (one base64 string per wave).
 *   - saveGhost(ghost) / loadGhost(day): localStorage under GHOST_KEY, apart from tr-save, so the
 *     save stays small; a ghost from another day loads as null.
 *   - ghostAt(ghost, n, time, out): the ghost's position then, interpolated, or false once its track
 *     for that wave has ended (or it never reached wave n).
 *
 * Highlights
 *   - A position, not the inputs: the ghost needs no second simulation, and analog sticks and touch
 *     need no quantising. Two bytes a sample (x over ±X_RANGE, y over 0..Y_RANGE), 20 a second:
 *     about 2.4 KB a minute of flying, capped at MAX_SECONDS.
 *   - Every storage call is try / caught: a ghost is a nicety.
 *
 * See also: main.ts (records daily runs, sets the view's ghost), store/local_scores.ts, render/view.ts.
 */
import { TICK } from "../core/physics";

const GHOST_KEY = "tr-ghost";
/** Seconds between samples (every other tick). */
export const GHOST_STEP = TICK * 2;
/** The flight box the samples span (core/physics.ts BOUNDS, with room to spare). */
const X_RANGE = 10;
const Y_RANGE = 8;
/** The most flying a ghost keeps, in seconds over every wave. */
const MAX_SECONDS = 30 * 60;

export interface Ghost {
    day: number;
    /** Per wave index: base64 of [x, y] byte pairs. */
    waves: string[];
}

const qx = (x: number) => Math.round(((Math.max(-X_RANGE, Math.min(X_RANGE, x)) + X_RANGE) / (2 * X_RANGE)) * 255);
const qy = (y: number) => Math.round((Math.max(0, Math.min(Y_RANGE, y)) / Y_RANGE) * 255);

export class Recorder {
    private waves: number[][] = [];
    private total = 0;

    push(n: number, time: number, x: number, y: number) {
        const w = (this.waves[n] ??= []);
        const i = Math.floor(time / GHOST_STEP + 1e-6); // time sums TICKs: a hair under a step is that step
        // Back before the last sample: the wave restarted, so cut from sample i (and record it afresh).
        if ((i + 1) * 2 < w.length) {
            this.total -= w.length / 2 - i;
            w.length = i * 2;
        }
        while (w.length / 2 <= i && this.total < MAX_SECONDS / GHOST_STEP) {
            w.push(qx(x), qy(y));
            this.total++;
        }
    }

    track(day: number): Ghost {
        // In chunks: spreading a long wave's bytes into one call would pass the engines' argument limit.
        const b64 = (w: number[] | undefined) => {
            let s = "";
            for (let i = 0; w && i < w.length; i += 4096) s += String.fromCharCode(...w.slice(i, i + 4096));
            return btoa(s);
        };
        return { day, waves: Array.from(this.waves, b64) };
    }
}

/** Decoded once per run: per wave, the byte pairs. */
export type GhostTrack = Uint8Array[];

export function decodeGhost(g: Ghost): GhostTrack {
    return g.waves.map((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
}

export function saveGhost(g: Ghost) {
    try {
        localStorage.setItem(GHOST_KEY, JSON.stringify(g));
    } catch {
        /* private mode or quota: no ghost */
    }
}

export function loadGhost(day: number): GhostTrack | null {
    try {
        const g = JSON.parse(localStorage.getItem(GHOST_KEY) || "null") as Ghost | null;
        return g && g.day === day && Array.isArray(g.waves) ? decodeGhost(g) : null;
    } catch {
        return null;
    }
}

/** The ghost's position in wave n, `time` seconds in, into out; false when it has no sample there. */
export function ghostAt(t: GhostTrack, n: number, time: number, out: { x: number; y: number }) {
    const w = t[n];
    const f = time / GHOST_STEP;
    const i = Math.floor(f);
    if (!w || (i + 1) * 2 + 1 >= w.length) return false;
    const k = f - i;
    const x = (b: number) => (b / 255) * 2 * X_RANGE - X_RANGE,
        y = (b: number) => (b / 255) * Y_RANGE;
    out.x = x(w[i * 2]) + (x(w[i * 2 + 2]) - x(w[i * 2])) * k;
    out.y = y(w[i * 2 + 1]) + (y(w[i * 2 + 3]) - y(w[i * 2 + 1])) * k;
    return true;
}
