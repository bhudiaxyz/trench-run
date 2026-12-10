/**
 * Feedback — game events to the HUD: status messages, floating scores, flashes, vibration and the
 * wave-complete card.
 *
 * Purpose
 *   Keeps the run's presentation out of main.ts: main forwards each GameEvent here (after the sound
 *   and the view's effects) and keeps only what changes the flow (hit-stop, game over).
 *
 * Operations
 *   - feedback(e, data, game, project): one event. project is View.project, for scores that float up
 *     where a kill happened.
 *
 * Highlights
 *   - Messages share one status line; the finale's cheer has its own (ui/hud.ts), and same-tick bonuses
 *     (Force, clean run, speed) float above the ship instead, so neither replaces the other.
 *
 * See also: ui/hud.ts, ui/results.ts, main.ts (onEvent); CONTRIBUTING.md "17. UI, menus and progress".
 */
import type { Game } from "../core/game";
import { MAX_SHIELDS, type EventData, type GameEvent, type Stage } from "../core/rules";
import { medalsFor } from "../core/medals";
import { victoryLine } from "../core/names";
import type { Projector } from "../render/view";
import { cheer, flash, floater, message } from "./hud";
import { showResults } from "./results";
import { save } from "../store/local_scores";

/** Vibration, unless Options turned it off. */
const buzz = (pattern: number | number[]) => save.vibrate && navigator.vibrate?.(pattern);

const STAGE_BANNER: Partial<Record<Stage, string>> = {
    surface: "Death Star surface",
    trench: "The trench: fire at the port",
};

export function feedback(e: GameEvent, d: EventData, g: Game, project: Projector) {
    // dy lifts a second floater off one on the same spot (a formation bonus over its kill's score,
    // the speed bonus over the clean run's).
    const at = (v: string, kind = "", dy = 0) => {
        const p = project(d.x, d.y + dy, d.z);
        if (p.visible) floater(p.x, p.y, v, kind);
    };
    const atShip = (v: string, kind: string, dy = 0) => {
        const p = project(g.ship.x, g.ship.y + 1.6 + dy, 0);
        if (p.visible) floater(p.x, p.y, v, kind);
    };
    if (e === "kill" && d.kind === "node") message("Power node down: trench slowed");
    if (e === "kill" && d.value) at(`+${d.value}`);
    else if (e === "pop" && d.value) at(`+${d.value}`, "small");
    else if (e === "bonus") {
        message(d.kind === "pickup" ? `Shields full +${d.value}` : `All turrets destroyed +${d.value}`);
        flash("bonus");
    } else if (e === "hit") {
        flash("hit");
        buzz(90);
    } else if (e === "combo") {
        atShip(`Combo ×${d.value}`, "combo");
    } else if (e === "near") {
        atShip(`${d.kind === "fireball" ? "Dodged" : "Close call"} +${d.value}`, "small");
        buzz(20);
    } else if (e === "port") {
        cheer(victoryLine(g.n));
        message("The Death Star is destroyed");
        flash("boom");
        buzz([60, 40, 120]);
    } else if (e === "force") {
        message(`You used the Force +${d.value}`, 2800);
    } else if (e === "clean") {
        atShip(`Clean run +${d.value}`, "combo");
    } else if (e === "clear") {
        showResults(g, d.value ?? 0, medalsFor(g.stats));
    } else if (e === "shield") {
        message(d.kind === "pickup" ? "Shield cell: +1 shield" : g.shields >= MAX_SHIELDS ? "Shields full" : "Bonus shield");
        if (d.kind === "pickup") buzz(40);
    } else if (e === "miss") {
        message(d.value ? "You flew past the port" : "Torpedo hit the wall");
        flash("hit");
    } else if (e === "die") {
        flash("hit");
        buzz(160);
    } else if (e === "overheat") {
        message("Guns overheated", 1200);
    } else if (e === "hunter") {
        message("A hunter: chase it down before it gets away", 2400);
    } else if (e === "chaser") {
        message(d.value ? "Fighters on your tail: jink or roll" : "The chasers broke off", 2200);
        if (d.value) buzz(30);
    } else if (e === "formation") {
        at(`Formation +${d.value}`, "combo", 1.6);
    } else if (e === "bullseye") {
        atShip(`Bullseye +${d.value}`, "combo", 1.3);
    } else if (e === "speed") {
        atShip(`Speed bonus +${d.value}`, "combo", 1.1);
    } else if (e === "stage") {
        const m = STAGE_BANNER[d.stage!];
        if (m) message(m, 1800);
        // The voxel text shows it; the hidden status line still announces it to screen readers.
        else if (d.stage === "approach") message(g.wave.message.join(" "), 4200, false);
    }
}
