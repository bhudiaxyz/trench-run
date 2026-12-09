/**
 * HUD — the wave bar, the shield pips and score, the torpedo prompt, banners and floating scores.
 *
 * Purpose
 *   Shows the game state over the canvas as plain DOM.
 *
 * Operations
 *   - drawHud(game, best): writes each field only when its text or style actually changed, since
 *     identical DOM writes still cost a style recalculation every frame on phones. Top bar: the wave
 *     and its sector, the stage name and a stage progress bar. Bottom bar: six shield pips, the guns'
 *     heat (red and blinking while overheated), score, best, the torpedo prompt ("align with the port",
 *     then "lock: fire!"), the Force and Boost tags in the trench, and the combo multiplier while a
 *     chain of kills is running.
 *   - message(text, ms, visible): a fading status line ("The Death Star is destroyed", "Use the
 *     Force"); visible = false only announces it to screen readers (the approach's voxel text).
 *   - cheer(text, ms): the large victory line when the Death Star goes ("Great shot, kid").
 *   - floater(x, y, text, cls): a rising score that fades, at a screen position.
 *   - flash(kind): a brief full-screen flash (red when hit, white at the finale, gold for bonuses).
 *   - scoreText(n): a score zero-padded to SCORE_DIGITS, as the HUD shows it.
 *
 * Highlights
 *   - The shield pips blink when only one is left, and read "no shields" at zero: the next hit ends the run.
 *   - The torpedo touch button lights up on a lock.
 *
 * See also: main.ts, index.html (#hud), styles.css; CONTRIBUTING.md "17. UI, menus and progress".
 */
import { clamp } from "../core/math";
import type { Game } from "../core/game";
import { APPROACH_SECONDS, MAX_SHIELDS, TRENCH_ENTRY, type Stage } from "../core/rules";

/** Scores are shown zero-padded to this many digits (HUD, the menu's best). */
export const SCORE_DIGITS = 7;
export const scoreText = (n: number) => String(n).padStart(SCORE_DIGITS, "0");

const $ = (id: string) => document.getElementById(id)!;
const last = new Map<string, string>();
let msgTimer = 0;
let cheerTimer = 0;

const STAGE_NAME: Record<Stage, string> = {
    space: "Dogfight",
    approach: "Approach",
    surface: "Death Star surface",
    trench: "The trench",
    miss: "Try again",
    boom: "Death Star destroyed",
};

function put(id: string, text: string) {
    if (last.get(id) === text) return;
    last.set(id, text);
    $(id).textContent = text;
}

function cls(id: string, name: string, on: boolean) {
    const k = `${id}.${name}`;
    const v = on ? "1" : "";
    if (last.get(k) === v) return;
    last.set(k, v);
    $(id).classList.toggle(name, on);
}

let pipsBuilt = false;
function buildPips() {
    const host = $("h-shields");
    host.replaceChildren(
        ...Array.from({ length: MAX_SHIELDS }, () => {
            const s = document.createElement("span");
            s.className = "pip";
            return s;
        })
    );
    pipsBuilt = true;
}

export function drawHud(g: Game, best: number) {
    if (!pipsBuilt) buildPips();
    put("h-wave", `Wave ${g.n + 1} · ${g.wave.name}`);
    put("h-stage", `${STAGE_NAME[g.stage]} · ${g.sector.planet}`);
    put("h-score", scoreText(g.score));
    put("h-best", scoreText(Math.max(best, g.score)));

    // Stage progress, 0..1.
    let p = 0;
    if (g.stage === "space") p = g.stageT / g.wave.d.spaceSeconds;
    else if (g.stage === "approach") p = g.stageT / APPROACH_SECONDS;
    else if (g.stage === "surface") p = g.stageDist / (g.wave.d.surfaceLength + 40);
    else if (g.stage === "trench" || g.stage === "miss") p = g.stageDist / (g.wave.trench.length + TRENCH_ENTRY);
    else p = 1;
    const w = `${(clamp(p, 0, 1) * 100).toFixed(1)}%`;
    if (last.get("prog") !== w) {
        last.set("prog", w);
        $("h-prog").style.width = w;
    }

    // Shields: one lit pip per shield left.
    const sh = `${g.shields}`;
    if (last.get("sh") !== sh) {
        last.set("sh", sh);
        [...$("h-shields").children].forEach((el, i) => el.classList.toggle("on", i < g.shields));
    }
    cls("hud", "low-shield", g.shields <= 1 && g.phase === "play");
    cls("hud", "no-shield", g.shields === 0 && g.phase === "play");

    // Laser heat (core/rules.ts HEAT_*): a bar, red and blinking while the guns are locked.
    const heat = `${Math.round(g.heat * 50) * 2}%`;
    if (last.get("heat") !== heat) {
        last.set("heat", heat);
        $("h-heat").style.width = heat;
    }
    cls("hud", "overheated", g.overheated && g.phase === "play");

    // The torpedo prompt.
    let torp = "";
    let state = "";
    if (g.stage === "trench") {
        torp = g.lock ? "Lock! Fire torpedo" : "Line up with the port";
        state = g.lock ? "lock" : "seek";
    } else if (g.stage === "miss") {
        torp = "Missed the port";
        state = "miss";
    }
    put("h-torp", torp);
    if (last.get("torp") !== state) {
        last.set("torp", state);
        $("h-torp").dataset.state = state;
        document.querySelector("#touch [data-k=torpedo]")?.classList.toggle("ready", state === "lock");
    }
    cls("h-force", "on", g.stage === "trench" && g.force);
    $("h-force").hidden = !(g.stage === "trench");
    // Boost: shown in the trench, lit while held; the touch button lights only there (body.trench).
    cls("h-boost", "on", g.boosting);
    $("h-boost").hidden = !(g.stage === "trench");
    if (last.get("trench") !== g.stage) {
        last.set("trench", g.stage);
        document.body.classList.toggle("trench", g.stage === "trench");
    }
    // The combo multiplier, only while a chain is running.
    put("h-combo", g.combo > 1 ? `×${g.combo}` : "");
    cls("h-combo", "show", g.combo > 1);
}

export function message(text: string, ms = 2200, visible = true) {
    const el = $("h-msg");
    el.textContent = text;
    el.classList.toggle("show", visible);
    clearTimeout(msgTimer);
    msgTimer = window.setTimeout(() => el.classList.remove("show"), ms);
}

/** The big hollow-gold cheer at the finale. Its own line, so the same-tick status messages don't replace it. */
export function cheer(text: string, ms = 3400) {
    const el = $("h-cheer");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(cheerTimer);
    cheerTimer = window.setTimeout(() => el.classList.remove("show"), ms);
}

export function floater(x: number, y: number, text: string, kind = "") {
    const host = $("h-float");
    if (host.childElementCount > 10) host.firstElementChild?.remove();
    const el = document.createElement("span");
    el.className = `float ${kind}`;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    host.append(el);
    setTimeout(() => el.remove(), 1100);
}

let flashTimer = 0;
export function flash(kind: "hit" | "boom" | "bonus") {
    const el = $("flash");
    el.className = "";
    void el.offsetWidth; // restart the CSS animation
    el.className = kind;
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => (el.className = ""), kind === "boom" ? 2600 : 500);
}
