/**
 * Input — keyboard, touch stick and buttons, and gamepads merged into one Input { x, y, fire, torpedo, roll, boost }.
 *
 * Purpose
 *   The game never sees devices. This module keeps the held state of every source and hands main.ts
 *   one merged snapshot per frame. The ship flies on a flat plane, so movement is two analog axes.
 *
 * Operations
 *   - setupInput(): key listeners (KeyboardEvent.code, so layouts don't matter), the #t-stick nipplejs
 *     joystick (free 2D, analog: push farther to fly faster) and the #touch [data-k] fire, torpedo and
 *     boost buttons, tracked per finger.
 *   - readInput(autofire): held keys and buttons OR'd with every connected gamepad (left stick or d-pad
 *     to fly; A, RT or RB to fire; B, X or LT for the torpedo; LB to roll; Y to boost). With autofire
 *     on, the guns never stop. Boost (E, Y, the » button) is held, and only counts in the trench.
 *   - Evasive roll: a double-tap of left or right (within DOUBLE_TAP_MS), LB toward the stick, or two
 *     quick flicks of the touch stick to one side. It is handed to the game once, in the next readInput().
 *   - pollPads(): edge-detected pad buttons (and the stick as a d-pad) for menus and pause.
 *   - clearInput(): releases everything (window blur).
 *   - HELP: [key, action] rows for this device type, rendered by main.ts.
 *
 * Highlights
 *   - Mapped keys preventDefault, so Space and the arrows never scroll the page or press a focused button.
 *   - The stick is analog, with a small radial dead zone: a nudge is a nudge, and full speed comes at
 *     45% of its travel. Keys and pad d-pad are full speed.
 *
 * See also: core/physics.ts (Input), main.ts (pause / menu keys), index.html (#touch); CONTRIBUTING.md "9. Input".
 */
import nipplejs from "nipplejs";
import type { Input } from "../core/physics";

export const isTouch = matchMedia("(pointer: coarse)").matches;

type Dir = "left" | "right" | "up" | "down";
type Btn = "fire" | "torpedo" | "boost";
const BTNS: Btn[] = ["fire", "torpedo", "boost"];

const held: Record<Dir | Btn, boolean> = {
    left: false,
    right: false,
    up: false,
    down: false,
    fire: false,
    torpedo: false,
    boost: false,
};
/** Fingers holding each touch button (pointerId). */
const touches: Record<Btn, Set<number>> = { fire: new Set(), torpedo: new Set(), boost: new Set() };
/** The joystick's analog vector (x right, y up), each -1..1. */
let stickX = 0,
    stickY = 0;
/** Stick push (0..1 of its radius) where movement starts, and where it reaches full speed. */
const DEAD = 0.07;
const FULL = 0.45;
/** Two presses of a direction (or two stick flicks past FLICK) this close together ask for a roll. */
const DOUBLE_TAP_MS = 280;
const FLICK = 0.8;
/** A roll asked for since the last readInput(): -1, 1, or 0. */
let pendingRoll = 0;
let lastTap = { dir: 0, t: -1e9 };
/** A press (keyboard) or flick (stick) toward dir: the second in quick succession asks for a roll. */
function tap(dir: number, t: number) {
    if (lastTap.dir === dir && t - lastTap.t < DOUBLE_TAP_MS) ((pendingRoll = dir), (lastTap = { dir: 0, t: -1e9 }));
    else lastTap = { dir, t };
}

export const KEYS: Record<string, Dir | Btn> = {
    ArrowLeft: "left",
    KeyA: "left",
    ArrowRight: "right",
    KeyD: "right",
    ArrowUp: "up",
    KeyW: "up",
    ArrowDown: "down",
    KeyS: "down",
    Space: "fire",
    KeyX: "torpedo",
    KeyB: "torpedo",
    ShiftLeft: "torpedo",
    ShiftRight: "torpedo",
    KeyE: "boost",
};

const KEY_HELP = [
    ["← → ↑ ↓ · WASD", "Fly"],
    ["Space", "Fire lasers (hold)"],
    ["Double-tap ← → · A D", "Evasive roll"],
    ["X · B · Shift", "Proton torpedo (in the trench)"],
    ["E (hold)", "Boost (in the trench, for a speed bonus)"],
    ["Esc · P", "Pause"],
    ["C", "Chase / cockpit camera"],
    ["M", "Sound on / off"],
];
const TOUCH_HELP = [
    ["Stick", "Fly (push farther to fly faster)"],
    ["●", "Fire lasers (hold)"],
    ["Flick the stick twice", "Evasive roll"],
    ["◎", "Proton torpedo (in the trench)"],
    ["» (hold)", "Boost (in the trench, for a speed bonus)"],
    ["❚❚", "Pause"],
];
export const HELP = isTouch ? TOUCH_HELP : KEY_HELP;

export type PadButton = "pause" | "up" | "down" | "left" | "right" | "select" | "back";
const padPrev = new Map<number, boolean[]>();
let onPadButton: (b: PadButton) => void = () => {};

export function setPadHandler(fn: typeof onPadButton) {
    onPadButton = fn;
}

function syncTouch() {
    document
        .querySelectorAll<HTMLElement>("#touch [data-k]")
        .forEach((b) => b.classList.toggle("on", touches[b.dataset.k as Btn].size > 0));
}

export function setupInput() {
    addEventListener("keydown", (e) => {
        const k = KEYS[e.code];
        if (
            !k ||
            e.target instanceof HTMLInputElement ||
            (e.target instanceof HTMLButtonElement && !document.body.classList.contains("playing"))
        )
            return;
        if (!e.repeat && (k === "left" || k === "right")) tap(k === "left" ? -1 : 1, e.timeStamp);
        held[k] = true;
        e.preventDefault();
    });
    addEventListener("keyup", (e) => {
        const k = KEYS[e.code];
        if (k) held[k] = false;
    });
    for (const k of BTNS) {
        document.querySelector(`#touch [data-k=${k}]`)!.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            touches[k].add((e as PointerEvent).pointerId);
            syncTouch();
        });
    }
    const end = (e: PointerEvent) => {
        let any = false;
        for (const k of BTNS) any = touches[k].delete(e.pointerId) || any;
        if (any) syncTouch();
    };
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
    setupStick(document.querySelector<HTMLElement>("#t-stick")!);
}

/** The joystick fills #t-stick. It is rebuilt whenever the zone resizes (shown, rotated). */
function setupStick(zone: HTMLElement) {
    let pad: ReturnType<typeof nipplejs.create> | undefined;
    new ResizeObserver(() => {
        pad?.destroy();
        pad = undefined;
        stickX = stickY = 0;
        if (!zone.clientHeight) return;
        pad = nipplejs.create({
            zone,
            mode: "static",
            position: { left: "50%", top: "50%" },
            size: zone.clientHeight,
            color: { front: "var(--accent)", back: "color-mix(in srgb, var(--ink) 30%, transparent)" },
        });
        pad.on("move", (e) => {
            // Analog: the knob's direction scaled by how far it is pushed (force 0..1 at the rim). The dead
            // zone is radial and rescaled so speed rises from zero, and full speed comes at FULL, well short
            // of the rim: thumbs rarely hold a small stick at its edge.
            const m = Math.max(0, Math.min(1, (e.data.force - DEAD) / (FULL - DEAD)));
            const { x, y } = e.data.vector;
            // A flick: the stick crossing FLICK to one side (twice quickly is a roll).
            if (Math.abs(x * m) >= FLICK && Math.abs(stickX) < FLICK) tap(Math.sign(x), performance.now());
            stickX = x * m;
            stickY = y * m;
        });
        pad.on("end", () => (stickX = stickY = 0));
    }).observe(zone);
}

export function clearInput() {
    for (const k of Object.keys(held) as (Dir | Btn)[]) held[k] = false;
    for (const k of BTNS) touches[k].clear();
    stickX = stickY = 0;
    pendingRoll = 0;
    syncTouch();
}

/** Edge-detected gamepad buttons; flight is OR'd into `out` when given. */
export function pollPads(out?: Input) {
    for (const pad of navigator.getGamepads?.() ?? []) {
        if (!pad) continue;
        const b = pad.buttons.map((x) => x.pressed || x.value > 0.5);
        const x = pad.axes[0] ?? 0,
            y = pad.axes[1] ?? 0;
        // Virtual buttons past the standard 17: the left stick as a d-pad, for menus.
        b[20] = y < -0.6;
        b[21] = y > 0.6;
        b[22] = x < -0.6;
        b[23] = x > 0.6;
        const prev = padPrev.get(pad.index) ?? [];
        const edge = (i: number) => b[i] && !prev[i];
        if (edge(9)) onPadButton("pause");
        if (edge(12) || edge(20)) onPadButton("up");
        if (edge(13) || edge(21)) onPadButton("down");
        if (edge(14) || edge(22)) onPadButton("left");
        if (edge(15) || edge(23)) onPadButton("right");
        if (edge(0)) onPadButton("select");
        if (edge(1)) onPadButton("back");
        padPrev.set(pad.index, b);
        if (!out) continue;
        // Analog stick (with a dead zone), plus the d-pad at full speed.
        const ax = Math.abs(x) > 0.15 ? x : 0,
            ay = Math.abs(y) > 0.15 ? -y : 0;
        out.x += ax + (b[15] ? 1 : 0) - (b[14] ? 1 : 0);
        out.y += ay + (b[12] ? 1 : 0) - (b[13] ? 1 : 0);
        out.fire ||= !!b[0] || !!b[7] || !!b[5];
        out.torpedo ||= !!b[1] || !!b[2] || !!b[6];
        out.boost ||= !!b[3];
        if (edge(4)) pendingRoll = Math.sign(ax + (b[15] ? 1 : 0) - (b[14] ? 1 : 0)) || 1;
    }
}

export function readInput(autofire = false): Input {
    const out: Input = {
        x: (held.right ? 1 : 0) - (held.left ? 1 : 0) + stickX,
        y: (held.up ? 1 : 0) - (held.down ? 1 : 0) + stickY,
        fire: held.fire || touches.fire.size > 0 || autofire,
        torpedo: held.torpedo || touches.torpedo.size > 0,
        boost: held.boost || touches.boost.size > 0,
    };
    pollPads(out);
    if (pendingRoll) ((out.roll = pendingRoll), (pendingRoll = 0));
    out.x = Math.max(-1, Math.min(1, out.x));
    out.y = Math.max(-1, Math.min(1, out.y));
    return out;
}
