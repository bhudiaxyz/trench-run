/**
 * Options — the Options sheet: sound, music, auto-fire, aim assist, camera, graphics and, on touch
 * screens, which side the joystick is on and vibration.
 *
 * Purpose
 *   Settings that aren't part of starting a game, out of the main menu so it stays short enough for a
 *   portrait phone (as in mayhem-miner and thrust-force): a column of toggle buttons, so it works the
 *   same with touch, keyboard and gamepad. Opened from the main menu and the pause panel.
 *
 * Operations
 *   - options(then, onAssist?): opens the sheet; every press redraws it with the new state, focus
 *     staying on the button pressed, and Back (or Esc) runs `then`. onAssist applies a changed aim
 *     assist to a run in progress.
 *       Sound          everything on / off (M)
 *       Music          the soundtrack alone
 *       Auto-fire      hold-to-fire is automatic (pauses in the trench, so the Force bonus stays possible)
 *       Aim assist     lasers bend toward targets near your line
 *       Camera         chase or cockpit (C)
 *       Graphics       auto / high / medium / low; read once at boot, so a change offers Reload now
 *       Joystick       touch only: left (fire right) or right (fire left)
 *       Vibration      touch only, where the browser can vibrate (not iPhone Safari)
 *   - redrawOptions(): redraws an open sheet (M pressed while it is up); false if none is open.
 *   - applyLefty(): mirrors the touch controls from save.lefty (boot and on change).
 *
 * See also: main.ts (menu, pause, keys), store/local_scores.ts (setOption), fx/audio.ts, ui/feedback.ts
 * (vibration), styles.css (body.lefty); CONTRIBUTING.md "17. UI, menus and progress".
 */
import { isMusicOn, isMuted, toggleMusic, toggleMute } from "../fx/audio";
import { isTouch } from "../player/device";
import { QUALITIES, save, setOption } from "../store/local_scores";
import { closeSheet, showSheet } from "./menu";

/** The quality this page booted with (main.ts reads save.quality once, at startup). */
const BOOT_QUALITY = save.quality;
const QUALITY_NAME = { auto: "Auto", high: "High", mid: "Medium", low: "Low" } as const;
const CAN_VIBRATE = isTouch && typeof navigator.vibrate === "function";

let draw: (() => void) | null = null;
export const redrawOptions = () => (draw ? (draw(), true) : false);

export function applyLefty() {
    document.body.classList.toggle("lefty", isTouch && save.lefty);
}

const onOff = (v: boolean) => (v ? "On" : "Off");

export function options(then?: () => void, onAssist?: () => void) {
    const done = () => ((draw = null), closeSheet(), then?.());
    const redraw = () => draw?.();
    draw = () => {
        // A redraw keeps focus on the button just pressed (keyboard and gamepad users).
        const buttons = () => [...document.querySelectorAll<HTMLElement>("#sheet .sheet-actions button")];
        const at = buttons().indexOf(document.activeElement as HTMLElement);
        const changed = save.quality !== BOOT_QUALITY;
        showSheet({
            title: "Options",
            body: `<p class="cr-note">Auto-fire keeps the lasers going (it pauses in the trench, so the Force bonus stays possible). Aim assist bends your lasers toward targets close to your line, a little less each wave, and keeps the guns cooler. The cockpit view has no ship in sight. Graphics auto picks a level for this device; lower it if play stutters.</p>`,
            actions: [
                { label: `Sound: ${onOff(!isMuted())}`, kbd: "M", action: () => (toggleMute(), redraw()) },
                { label: `Music: ${onOff(isMusicOn())}`, action: () => (toggleMusic(), redraw()) },
                { label: `Auto-Fire: ${onOff(save.autofire)}`, action: () => (setOption("autofire", !save.autofire), redraw()) },
                {
                    label: `Aim Assist: ${onOff(save.assist)}`,
                    action: () => (setOption("assist", !save.assist), onAssist?.(), redraw()),
                },
                {
                    label: `Camera: ${save.camera === "chase" ? "Chase" : "Cockpit"}`,
                    kbd: "C",
                    action: () => (setOption("camera", save.camera === "chase" ? "cockpit" : "chase"), redraw()),
                },
                {
                    label: `Graphics: ${QUALITY_NAME[save.quality]}${changed ? " (Reload to Apply)" : ""}`,
                    action: () => (setOption("quality", QUALITIES[(QUALITIES.indexOf(save.quality) + 1) % QUALITIES.length]), redraw()),
                },
                ...(isTouch
                    ? [
                          {
                              label: `Joystick: ${save.lefty ? "Right · Fire Left" : "Left · Fire Right"}`,
                              action: () => (setOption("lefty", !save.lefty), applyLefty(), redraw()),
                          },
                      ]
                    : []),
                ...(CAN_VIBRATE
                    ? [{ label: `Vibration: ${onOff(save.vibrate)}`, action: () => (setOption("vibrate", !save.vibrate), redraw()) }]
                    : []),
                ...(changed ? [{ label: "Reload Now", action: () => location.reload() }] : []),
                { label: "Back", primary: true, kbd: "Esc", action: done },
            ],
            onBack: done,
        });
        if (at >= 0) buttons()[Math.min(at, buttons().length - 1)]?.focus({ preventScroll: true });
    };
    draw();
}
