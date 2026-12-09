/**
 * Bot — a simple autopilot: the title screen's attract mode and the headless tests' pilot.
 *
 * Purpose
 *   Gives the Game something to fly it: dodge fireballs, shoot what is ahead, slip through trench
 *   obstacles and fire the torpedo when the port is lined up. It reads the Game the way a player
 *   would (positions ahead of the ship) and returns the same Input a device would.
 *
 * Operations
 *   - autopilot(game): the Input for this frame.
 *
 * Highlights
 *   - Pure, no DOM. scripts/check.ts flies whole waves with it to prove the stage flow end to end.
 *
 * See also: core/game.ts, main.ts (attract), scripts/check.ts.
 */
import { BAR_H } from "../world/waves";
import type { Game } from "./game";
import { blocks, isEnemy, NODE_H, TOWER_H, type Ent } from "./rules";
import type { Input } from "./physics";
import { clamp } from "./math";


/** The autopilot lets go of the trigger at this much laser heat. */
const BOT_HEAT = 0.85;

export function autopilot(g: Game): Input {
    const s = g.ship;
    let tx = 0,
        ty = 4;
    // Ease off the trigger before the guns overheat (core/rules.ts HEAT_*), as a player would.
    let fire = g.heat < BOT_HEAT;
    let torpedo = false;
    const ahead = (lo: number, hi: number) => g.ents.filter((e) => !e.dead && e.z > lo && e.z < hi);

    if (g.stage === "space") {
        let best: Ent | undefined;
        for (const e of ahead(-120, -6))
            if (isEnemy(e.kind) && (!best || e.z > best.z)) best = e;
        if (best) ((tx = best.x), (ty = best.y));
        // A shield cell close ahead beats chasing a fighter.
        const cell = ahead(-45, -2).find((e) => e.kind === "pickup");
        if (cell) ((tx = cell.x), (ty = cell.y));
    } else if (g.stage === "surface") {
        let best: Ent | undefined;
        for (const e of ahead(-90, -8))
            if ((e.kind === "tower" || e.kind === "bunker" || e.kind === "node") && (!best || e.z > best.z)) best = e;
        if (best) ((tx = best.x), (ty = best.kind === "bunker" ? 1.6 : 2.6));
        else ty = 3;
    } else if (g.stage === "trench") {
        const p = g.ents.find((e) => e.kind === "port" && !e.dead);
        if (p) ((tx = p.x), (ty = p.y));
        fire = false;
        for (const e of ahead(-70, -1)) {
            if (e.kind === "catwalk") {
                const low = e.y - 1.5;
                ty = low > 1.1 ? low : e.y + BAR_H + 1.5;
                break;
            }
            if (e.kind === "gate") {
                tx = e.x;
                ty = e.y;
                break;
            }
            if (e.kind === "pillar") {
                tx = e.x > 0 ? e.x - e.w / 2 - 1.7 : e.x + e.w / 2 + 1.7;
                break;
            }
        }
        if (p && g.lock) torpedo = true;
    }

    // Dodge: the closest fireball or mine heading for the ship's plane (a chaser's shot comes from behind).
    for (const e of ahead(-16, 14)) {
        if ((e.kind !== "fireball" && e.kind !== "mine") || (e.z > 1 && e.mode !== 1)) continue;
        if (Math.hypot(e.x - s.x, e.y - s.y) < 2.4) {
            tx = s.x + (s.x >= e.x ? 3 : -3);
            if (g.stage !== "trench") ty = s.y + (s.y >= e.y ? 1.5 : -1.5);
        }
    }
    // Towers and bunkers on the surface: stay clear of the ones directly ahead.
    if (g.stage === "surface")
        for (const e of ahead(-22, 2))
            if ((e.kind === "tower" || e.kind === "bunker" || e.kind === "node") && Math.abs(e.x - s.x) < 2.6) {
                if (e.kind === "tower") ty = Math.max(ty, TOWER_H + 1);
                else if (e.kind === "node") ty = Math.max(ty, NODE_H + 1.2);
                else ty = Math.max(ty, 2.8);
            }
    if (g.stage === "trench")
        for (const e of ahead(-18, 1))
            if ((e.kind === "catwalk" || e.kind === "gate" || e.kind === "pillar") && blocks(e, s.x, s.y, 1.4)) {
                // Never fly into a blocker we have time to leave.
                tx = clamp(tx, -4, 4);
            }

    return {
        x: clamp((tx - s.x) * 1.8, -1, 1),
        y: clamp((ty - s.y) * 1.8, -1, 1),
        fire,
        torpedo,
    };
}
