/**
 * Screens — the sheets and panels around a run: How to play, Options, Wave select (also for Trench
 * practice), Medals, and the pause / game-over panel.
 *
 * Purpose
 *   The menus' content and layout, kept out of main.ts. Each screen takes callbacks for whatever it
 *   changes in the run (start a wave, resume, restart), so this module never imports main.
 *
 * Operations
 *   - howTo(then?): the How to play sheet with its turntable previews; Start / Back runs `then`.
 *   - options(then?, onAssist?): Auto-fire, Aim assist, Camera, Graphics, Sound. onAssist applies the new
 *     aim assist to a run in progress. Graphics (auto, high, medium, low) is read at boot, so a change
 *     offers Reload now.
 *   - waveSelect(start, title?): every wave reached so far; picking one starts it (Trench practice
 *     passes its own start and title).
 *   - medalsSheet(): each medal (core/medals.ts), how to earn it, and how often you have.
 *   - pausePanel(kind, game, hooks): the pause or game-over panel (#pause) and its buttons.
 *   - waveFacts(game): the wave intro's one-line summary.
 *   - bindings(): the controls table (player/input.ts HELP), escaped.
 *
 * See also: ui/menu.ts (sheets, buttons), store/local_scores.ts (options), main.ts; CONTRIBUTING.md "17. UI, menus
 * and progress".
 */
import type { Game } from "../core/game";
import { MEDALS, type MedalId } from "../core/medals";
import { markHelpSeen, QUALITIES, save, setOption } from "../store/local_scores";
import { isMuted, toggleMute } from "../fx/audio";
import { HELP } from "../player/input";
import { animatePreviews } from "../render/preview";
import { MODIFIER_NAME } from "../world/waves";
import { closeSheet, esc, howToBody, renderButtons, showSheet, waveSelectBody, wireHowTo } from "./menu";

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
/** The quality this page booted with (main.ts reads save.quality once, at startup). */
const BOOT_QUALITY = save.quality;
const QUALITY_NAME = { auto: "auto", high: "high", mid: "medium", low: "low" } as const;

export function bindings() {
    return `<dl class="bindings">${HELP.map(([k, a]) => `<dt>${esc(k)}</dt><dd>${esc(a)}</dd>`).join("")}</dl>`;
}

export function howTo(then?: () => void) {
    let stopPreviews = () => {};
    const done = () => {
        stopPreviews();
        closeSheet();
        markHelpSeen();
        then?.();
    };
    showSheet({
        title: "How to play",
        body: howToBody(bindings()),
        actions: [{ label: then ? "Start" : "Back", primary: true, action: done }],
        onBack: done,
    });
    wireHowTo($("#sheet .sheet-body"));
    stopPreviews = animatePreviews($("#sheet .sheet-body"));
}

export function options(then?: () => void, onAssist?: () => void) {
    const draw = () => {
        const done = () => (closeSheet(), then?.());
        showSheet({
            title: "Options",
            body: `<p class="cr-note">Auto-fire keeps the lasers going (it pauses in the trench, so the Force bonus stays possible). Aim assist bends your lasers toward targets close to your line, a little less each wave, and keeps the guns cooler. The cockpit view has no ship in sight. Graphics auto picks a level for this device; lower it if play stutters.</p>`,
            actions: [
                {
                    label: `Auto-fire: ${save.autofire ? "on" : "off"}`,
                    action: () => (setOption("autofire", !save.autofire), draw()),
                },
                {
                    label: `Aim assist: ${save.assist ? "on" : "off"}`,
                    action: () => {
                        setOption("assist", !save.assist);
                        onAssist?.();
                        draw();
                    },
                },
                {
                    label: `Camera: ${save.camera === "chase" ? "chase" : "cockpit"}`,
                    kbd: "C",
                    action: () => (setOption("camera", save.camera === "chase" ? "cockpit" : "chase"), draw()),
                },
                {
                    label: `Graphics: ${QUALITY_NAME[save.quality]}${save.quality !== BOOT_QUALITY ? " (reload to apply)" : ""}`,
                    action: () => (setOption("quality", QUALITIES[(QUALITIES.indexOf(save.quality) + 1) % QUALITIES.length]), draw()),
                },
                { label: `Sound: ${isMuted() ? "off" : "on"}`, kbd: "M", action: () => (toggleMute(), draw()) },
                ...(save.quality !== BOOT_QUALITY ? [{ label: "Reload now", action: () => location.reload() }] : []),
                { label: "Back", primary: true, kbd: "Esc", action: done },
            ],
            onBack: done,
        });
    };
    draw();
}

export function waveSelect(start: (n: number) => void, title = "Wave select") {
    showSheet({
        title,
        body: waveSelectBody(save.reached, (n) => (closeSheet(), start(n))),
        actions: [{ label: "Back", kbd: "Esc", action: closeSheet }],
    });
}

export function medalsSheet() {
    const rows = (Object.keys(MEDALS) as MedalId[])
        .map((id) => {
            const n = save.medals[id] ?? 0;
            return `<li${n ? ` class="won"` : ""}><b>${esc(MEDALS[id].name)}</b><span>${esc(MEDALS[id].how)}</span><em>${n ? `×${n}` : "—"}</em></li>`;
        })
        .join("");
    showSheet({
        title: "Medals",
        body: `<p class="cr-note">Earned wave by wave, shown on the wave-complete card.</p><ul class="medal-list">${rows}</ul>`,
        actions: [{ label: "Back", primary: true, kbd: "Esc", action: closeSheet }],
    });
}

export interface PauseHooks {
    again: () => void;
    resume: () => void;
    restart: () => void;
    menu: () => void;
    onAssist: () => void;
    /** A line under the game-over score (the daily challenge's best), or "". */
    note?: string;
}

export function pausePanel(kind: "pause" | "over", g: Game, hooks: PauseHooks) {
    const redraw = () => pausePanel(kind, g, hooks);
    const el = $("#pause");
    el.dataset.kind = kind;
    $("#pause-title").textContent = kind === "over" ? "Game over" : "Paused";
    const daily = g.practice ? "Trench practice · " : g.salt ? "Daily challenge · " : "";
    $("#pause .p-score").textContent =
        kind === "over"
            ? `${daily}Score ${g.score} · best ${Math.max(save.best, g.score)} · reached wave ${g.n + 1}${hooks.note ? ` · ${hooks.note}` : ""}`
            : `${daily}Wave ${g.n + 1} · ${g.wave.name} · score ${g.score}`;
    renderButtons($("#pause nav"), [
        ...(kind === "over"
            ? [{ label: "Play again", kbd: "Enter", primary: true, action: hooks.again }]
            : [
                  { label: "Resume", kbd: "Esc", primary: true, action: hooks.resume },
                  { label: "Restart wave", kbd: "R", action: hooks.restart },
                  { label: "Options", action: () => options(redraw, hooks.onAssist) },
              ]),
        { label: isMuted() ? "Sound: off" : "Sound: on", kbd: "M", action: () => (toggleMute(), redraw()) },
        { label: "Main menu", kbd: "Q", action: hooks.menu },
    ]);
    $("#pause .bindings").innerHTML = bindings();
    el.classList.add("open");
    el.querySelector<HTMLElement>("nav button")?.focus({ preventScroll: true });
}

export function waveFacts(g: Game) {
    const w = g.wave;
    const turrets = w.surface
        ? `${w.d.bunkers} bunkers${w.d.towers ? ` · ${w.d.towers} towers` : ""}`
        : "no surface run";
    const obstacles = w.trench.items.filter((i) => i.kind !== "wallgun" && i.kind !== "mine").length;
    const mod = w.mod ? ` · ${MODIFIER_NAME[w.mod]}` : "";
    return `${w.d.spaceSeconds}s dogfight · ${turrets} · ${obstacles} trench obstacles${mod}`;
}
