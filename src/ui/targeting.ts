/**
 * Targeting — the trench's targeting-computer readout: range to the exhaust port, closing brackets,
 * and where the port sits off your line.
 *
 * Purpose
 *   The payoff moment's instrument: once the port is within SHOW_RANGE the readout counts the range
 *   down, its two rails close in, and a square shows the port's offset from the ship (centre it to
 *   line up). It turns green on a lock.
 *
 * Operations
 *   - drawTargeting(game): one frame (main.ts, while a run is playing).
 *   - hideTargeting(): hides it (pause, menu).
 *
 * Highlights
 *   - Original vector-style chrome in the HUD's own style (styles.css #targeting), not a film's.
 *   - Writes the DOM only when a rounded value changes; no allocation per frame.
 *   - Decorative (aria-hidden): the torpedo prompt (ui/hud.ts) already announces the lock.
 *
 * See also: ui/hud.ts, core/game.ts (lock), core/rules.ts (TORP_RANGE); CONTRIBUTING.md "17. UI, menus and progress".
 */
import type { Game } from "../core/game";
import { TORP_RANGE } from "../core/rules";
import { clamp } from "../core/math";

/** The readout appears with the port this close (world units). */
const SHOW_RANGE = 420;
/** Range is shown in tenths of a world unit: a counter that runs down fast. */
const RANGE_SCALE = 10;
/** The port marker's offset: CSS px per world unit off the ship's line, and its limit. */
const OFF_PX = 9;
const OFF_MAX = 30;

let el: HTMLElement | null = null;
let range: HTMLElement, left: HTMLElement, right: HTMLElement, port: HTMLElement;
let shown = false;
let lastRange = -1,
    lastGap = -1,
    lastOff = "",
    lastLock = false;

function bind() {
    el = document.getElementById("targeting")!;
    range = el.querySelector(".tg-range")!;
    left = el.querySelector(".tg-l")!;
    right = el.querySelector(".tg-r")!;
    port = el.querySelector(".tg-port")!;
}

export function drawTargeting(g: Game) {
    if (!el) bind();
    let p = null;
    if (g.stage === "trench" && g.phase === "play")
        for (const e of g.ents) if (e.kind === "port" && !e.dead) p = e;
    const on = !!p && -p.z < SHOW_RANGE && p.z < 0;
    if (on !== shown) el!.hidden = !(shown = on);
    if (!on || !p) return;
    const r = Math.round(-p.z * RANGE_SCALE);
    if (r !== lastRange) range.textContent = String((lastRange = r)).padStart(4, "0");
    // The rails close from the scope's edges to the port's width as it comes into torpedo range.
    const gap = Math.round(clamp((-p.z - 6) / (SHOW_RANGE - TORP_RANGE), 0, 1) * 20);
    if (gap !== lastGap) {
        lastGap = gap;
        left.style.transform = `translateX(${-gap}px)`;
        right.style.transform = `translateX(${gap}px)`;
    }
    const clampPx = (v: number) => Math.max(-OFF_MAX, Math.min(OFF_MAX, Math.round(v * OFF_PX)));
    const off = `translate(${clampPx(p.x - g.ship.x)}px, ${clampPx(g.ship.y - p.y)}px)`;
    if (off !== lastOff) port.style.transform = lastOff = off;
    if (g.lock !== lastLock) el!.classList.toggle("lock", (lastLock = g.lock));
}

export function hideTargeting() {
    if (el && shown) el.hidden = !(shown = false);
}
