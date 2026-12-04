/**
 * Threats — HUD markers for what is coming for you.
 *
 * Purpose
 *   Picks out the dangers a busy dogfight hides: a red bracket on each fireball on course to hit the
 *   ship, a red one on the hunter, and edge chevrons for fighters (and those fireballs) off screen.
 *
 * Operations
 *   - drawThreats(game, project): one frame; project is View.project (world to canvas pixels).
 *   - clearThreats(): hides every marker (menu, pause, game over).
 *
 * Highlights
 *   - A fixed pool of MAX_MARKS elements, made once; each frame only moves the ones in use (transform)
 *     and touches a marker's class only when its kind changes. No allocation in the frame loop.
 *   - Decorative only (aria-hidden): the warning tick and the hit feedback already carry the danger.
 *
 * See also: core/game.ts (onCourse), render/view.ts (project), ui/hud.ts; CONTRIBUTING.md "17. UI, menus and progress".
 */
import { isAttacking, type Game } from "../core/game";
import type { Projector, ScreenPoint } from "../render/view";

type Mark = "fire" | "hunter" | "edge" | "edge-fire" | "";

const MAX_MARKS = 12;
/** Chevrons sit this far (CSS px) inside the screen's edge. */
const EDGE = 26;
const marks: HTMLElement[] = [];
const kinds: Mark[] = [];
const pt: ScreenPoint = { x: 0, y: 0, visible: false };
let host: HTMLElement | null = null;
let used = 0;
/** The layer's size, kept on resize (reading it every frame would force a layout). */
let w = 0,
    h = 0;

function pool() {
    host = document.getElementById("h-threats")!;
    new ResizeObserver(() => ((w = host!.clientWidth), (h = host!.clientHeight))).observe(host);
    w = host.clientWidth;
    h = host.clientHeight;
    for (let i = 0; i < MAX_MARKS; i++) {
        const el = document.createElement("span");
        el.hidden = true;
        host.append(el);
        marks.push(el);
        kinds.push("");
    }
}

function place(i: number, kind: Mark, x: number, y: number, angle = 0) {
    const el = marks[i];
    if (kinds[i] !== kind) {
        kinds[i] = kind;
        el.className = `threat ${kind}`;
        el.hidden = false;
    }
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${angle.toFixed(3)}rad)`;
}

export function drawThreats(g: Game, project: Projector) {
    if (!host) pool();
    let n = 0;
    if (g.phase === "play") {
        const cx = w / 2,
            cy = h / 2;
        for (const e of g.ents) {
            if (n >= MAX_MARKS) break;
            const fighter = isAttacking(e);
            const fire = g.onCourse(e);
            if (!fighter && !fire) continue;
            const a = g.alpha;
            project(e.px + (e.x - e.px) * a, e.py + (e.y - e.py) * a, e.pz + (e.z - e.pz) * a, pt);
            if (pt.visible) {
                if (fire) place(n++, "fire", pt.x, pt.y);
                else if (e.hunter) place(n++, "hunter", pt.x, pt.y);
                continue;
            }
            // Off screen: a chevron on the edge, on the line from the centre toward it.
            const dx = pt.x - cx,
                dy = pt.y - cy;
            const k = Math.min((cx - EDGE) / Math.max(1e-3, Math.abs(dx)), (cy - EDGE) / Math.max(1e-3, Math.abs(dy)));
            place(n++, fire ? "edge-fire" : "edge", cx + dx * k, cy + dy * k, Math.atan2(dy, dx));
        }
    }
    for (let i = n; i < used; i++) ((marks[i].hidden = true), (kinds[i] = ""));
    used = n;
}

export function clearThreats() {
    for (let i = 0; i < used; i++) ((marks[i].hidden = true), (kinds[i] = ""));
    used = 0;
}
