/**
 * Main — composition root: boot, menus and run flow, commands, the frame loop, event routing.
 *
 * Purpose
 *   Wires the pure Game to the View, HUD, menus, input and audio. Owns the flow:
 *   boot -> main menu (over a live attract mode) -> run -> pause / game over -> menu.
 *
 * Operations
 *   - startup(): the boot sequence behind the splash, one STEPS stage at a time: detect the tier (or
 *     explain a missing WebGL2), build the View, build the attract game, pre-compile the shaders
 *     (view.warmup), wait for fonts (capped at 1.5 s), then show the main menu. step() fills the
 *     splash's targeting gauge, names the stage, and yields two frames so it paints even on slow devices.
 *   - showMenu() / startRun(n): switch between the splash menu and a run. Continue starts at the deepest
 *     wave reached; Wave select lists every one reached so far.
 *   - highScores() / hallOfFame() / offerScore(g): two top-ten tables: High scores on this device
 *     (core/save.ts) and the online Hall of Fame (db/scores.ts, schema trench_run; a note when the
 *     build has no Supabase settings). At game over one name prompt signs whichever the score makes.
 *   - onEvent(e, d): Game events -> sfx, effects, floating scores, HUD messages, progress saves, game over.
 *   - frame(): rAF loop: update the run (unless paused) or the attract game (flown by the autopilot),
 *     drive the HUD, the music (per stage, tempo from low shields), the engine hum and the collision
 *     warning tick, and view.sync().
 *   - Idle: when nothing simulates (paused, game over, a sheet over the menu, the menu under reduced
 *     motion, or the menu on a touch screen untouched for MENU_IDLE_MS), the loop draws SETTLE seconds
 *     more, then stops requesting frames and suspends audio. wake() restarts it on any key, pointer,
 *     wheel, resize, returning tab or gamepad button (pads are polled every 120 ms while idle).
 *   - Commands: Esc / P / Start pause, M mute, C camera, R restart wave (paused), arrows / d-pad in menus.
 *
 * Usage
 *   index.html loads this module; nothing imports it.
 *
 * Highlights
 *   - The attract mode cycles the three stages (dogfight, surface, trench), flown by core/bot.ts.
 *   - A hidden tab or lost focus pauses a run, and releases held keys.
 *   - window.__game exposes the live Game read-only for browser smoke tests; window.__running is
 *     false while the loop idles.
 *
 * See also: core/game.ts, render/view.ts, ui/menu.ts, ui/hud.ts, player/input.ts, fx/audio.ts;
 * CONTRIBUTING.md "3. Architecture" and "17. UI, menus and progress".
 */
import "./styles.css";
import { autopilot } from "./core/bot";
import { BOOM_HOLD, Game, type GameEvent, type EventData, type Stage } from "./core/game";
import { applyUiColors } from "./core/palette";
import { addLocalScore, localQualifies, markHelpSeen, record, save, setOption } from "./core/save";
import {
    isMuted,
    setEngine,
    setMusic,
    setMusicIntensity,
    sfx,
    suspendAudio,
    toggleMute,
    unlock,
    type MusicMode,
} from "./fx/audio";
import { clearInput, HELP, isTouch, pollPads, readInput, setPadHandler, setupInput } from "./player/input";
import { animatePreviews } from "./render/preview";
import { detectTier, Governor, TIER_SETTINGS, type TierSettings } from "./render/tier";
import { View } from "./render/view";
import { NAME_MAX, scoreboard, type ScoreRow } from "./db/scores";
import { cheer, drawHud, flash, floater, message } from "./ui/hud";
import { victoryLine } from "./core/names";
import { MODIFIER_NAME } from "./world/waves";
import {
    closeSheet,
    esc,
    hideIntro,
    howToBody,
    menuBack,
    menuNav,
    menuSelect,
    renderButtons,
    renderMainMenu,
    sheetOpen,
    showIntro,
    showSheet,
    waveSelectBody,
    wireHowTo,
} from "./ui/menu";

const ATTRACT_SECONDS = 7;
/** The attract mode's reel: one wave and stage at a time, so the title screen shows all three attack stages. */
const REEL: { n: number; stage: Stage }[] = [
    { n: 0, stage: "space" },
    { n: 2, stage: "surface" },
    { n: 1, stage: "trench" },
];
/** Menu focus directions (dx, dy) for arrow keys and pad d-pad / stick. */
const PAD_DIRS: Record<string, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const ARROWS: Record<string, [number, number]> = {
    ArrowUp: PAD_DIRS.up,
    ArrowDown: PAD_DIRS.down,
    ArrowLeft: PAD_DIRS.left,
    ArrowRight: PAD_DIRS.right,
};
const MUSIC_FOR: Record<Stage, MusicMode> = {
    space: "space",
    approach: "space",
    surface: "surface",
    trench: "trench",
    miss: "trench",
    boom: "menu",
};
const STAGE_BANNER: Partial<Record<Stage, string>> = {
    surface: "Death Star surface",
    trench: "The trench: fire at the port",
};

let view: View;
let settings: TierSettings;
let governor: Governor;
/** Frame-rate cap bookkeeping: time owed since the last rendered frame. */
let owed = 0;
let lastRender = 0;
let attract: Game;
let reel = 0;
let game: Game | null = null;
let shownGame: Game | null = null;
let paused = false;
let startN = 0;
let shownN = -1;
let last = performance.now();
let warnT = 0;
/** Seconds of hit-stop left: the run freezes for a beat when a shield is lost. */
let hitStop = 0;
const HIT_STOP = 0.07;
/** Seconds the loop keeps drawing once nothing simulates (effects settle, the game-over jingle ends), before it idles. */
const SETTLE = 2;
/** Touch screens: the menu's attract reel stops after this long without input, to save battery. */
const MENU_IDLE_MS = 45_000;
/** Reduced motion: no attract reel, so the menu idles too. */
const STILL = matchMedia("(prefers-reduced-motion: reduce)").matches;
// Idle: the loop stops requesting frames when nothing simulates; wake() restarts it.
let running = false;
let activeAt = 0;
let lastInput = performance.now();
/** The idle loop suspended a playing AudioContext, so waking resumes it. */
let audioIdled = false;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const body = document.body;

/** Boot stages, in order. The splash's targeting gauge fills one stage at a time. */
const STEPS = [
    "Charging the lasers",
    "Arming proton torpedoes",
    "Plotting the Death Star",
    "Polishing the voxels",
    "Calibrating targeting",
];

/** Show boot stage i, then yield two frames so the gauge and tip actually paint (slow devices). */
async function step(i: number) {
    $(".ls-gauge span").style.width = `${(i / STEPS.length) * 100}%`;
    $(".ls-tip").textContent = i < STEPS.length ? `${STEPS[i]}…` : "Ready";
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

function bootError(sub: string, tip: string) {
    $(".ls-sub").textContent = sub;
    $(".ls-sub").classList.add("error");
    $(".ls-tip").textContent = tip;
}

function newAttract() {
    const r = REEL[reel % REEL.length];
    reel++;
    attract = new Game(r.n, { demo: true, stage: r.stage });
    attract.onEvent = (e, d) => view?.event(e, d, attract);
}

async function startup() {
    await step(0);
    const tier = detectTier();
    if (tier === "none")
        return bootError(
            "This game needs WebGL2, which this browser doesn't provide.",
            "Try a current Chrome, Edge, Firefox or Safari."
        );
    document.documentElement.dataset.tier = tier;
    await step(1);
    settings = TIER_SETTINGS[tier];
    view = new View($("#app"), settings);
    governor = new Governor(() => view.degrade());
    view.onContextLost = () => {
        if (game && !paused && game.phase !== "over") showPause("pause");
    };
    await step(2);
    newAttract();
    view.sync(attract, 0);
    await step(3);
    await view.warmup();
    await step(4);
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
    await step(STEPS.length);
    wake();
    showMenu();
}

function showMenu() {
    game = null;
    paused = false;
    body.classList.remove("playing");
    $("#pause").classList.remove("open");
    $("#hud").hidden = true;
    hideIntro();
    setMusic("menu");
    setEngine(0);
    $("#boot").classList.add("ready");
    $(".ls-best").textContent = save.best ? `Best ${String(save.best).padStart(7, "0")}` : "";
    renderMainMenu([
        ...(save.reached > 0
            ? [{ label: "Continue", hint: `Wave ${save.reached + 1}`, action: () => startRun(save.reached) }]
            : []),
        { label: "New game", action: () => (save.seenHelp ? startRun(0) : howTo(() => startRun(0))) },
        { label: "Wave select", disabled: save.reached === 0, action: waveSelect },
        { label: "High scores", action: () => highScores() },
        { label: "Hall of fame", action: () => hallOfFame() },
        { label: "How to play", action: () => howTo() },
        { label: "Options", action: () => options(showMenu) },
        { label: isMuted() ? "Sound: off" : "Sound: on", action: () => (toggleMute(), showMenu()) },
    ]);
}

function waveSelect() {
    showSheet({
        title: "Wave select",
        body: waveSelectBody(save.reached, (n) => (closeSheet(), startRun(n))),
        actions: [{ label: "Back", kbd: "Esc", action: closeSheet }],
    });
}

/** The online Hall of Fame: schema trench_run on the shared games project. */
const board = scoreboard("trench_run");

/** "Dec-2026" (UTC, like played_at): kept hidden in the board's markup for debugging, not shown. */
const monthYear = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleString("en", { month: "short", timeZone: "UTC" })}-${d.getUTCFullYear()}`;
};

function scoresBody(rows: ScoreRow[], mine?: ScoreRow, empty = "No scores yet. Be the first on the board.") {
    if (!rows.length) return `<p class="cr-note">${empty}</p>`;
    const li = (r: ScoreRow) =>
        `<li${r === mine ? ` class="mine"` : ""}><span>${esc(r.username)}</span><em>${esc(r.level_reached ?? "")}</em><b>${r.score}</b><time datetime="${esc(r.played_at)}" hidden>${monthYear(r.played_at)}</time></li>`;
    return `<ol class="scores">${rows.map(li).join("")}</ol>`;
}

/** A scores sheet; `then` runs on Back (the game-over dialog gets its focus back). */
function scoresSheet(title: string, body: string, then?: () => void) {
    const back = () => (closeSheet(), then?.());
    showSheet({ title, body, actions: [{ label: "Back", primary: true, kbd: "Esc", action: back }], onBack: back });
}

/** This device's High scores (save.scores); `mine` is highlighted. */
function highScores(then?: () => void, mine?: ScoreRow) {
    const note = save.best
        ? `<p class="cr-note">On this device. Your best is ${save.best}.</p>`
        : `<p class="cr-note">On this device.</p>`;
    scoresSheet("High scores", note + scoresBody(save.scores, mine, "No scores yet. Finish a run to set one."), then);
}

/** The online Hall of Fame (board); the row matching `mine` is highlighted. */
async function hallOfFame(then?: () => void, mine?: { username: string; score: number }) {
    const open = (body: string) => scoresSheet("Hall of fame", body, then);
    if (!board.enabled) return open(`<p class="cr-note">The Hall of Fame isn't available in this version.</p>`);
    open(`<p class="cr-note">Loading&hellip;</p>`);
    try {
        const rows = await board.top();
        const hit = mine && rows.find((r) => r.username === mine.username && r.score === mine.score);
        if (sheetOpen()) open(scoresBody(rows, hit));
    } catch (err) {
        console.warn(err);
        if (sheetOpen()) open(`<p class="cr-note">The Hall of Fame can't be reached right now.</p>`);
    }
}

/**
 * At game over: if the score makes this device's High scores or the online Hall of Fame, one
 * name prompt signs both it qualifies for, then shows the best table it made. Skipping still
 * keeps the run on this device (under the last name used).
 */
async function offerScore(g: Game) {
    const local = localQualifies(g.score);
    let fame = false;
    if (board.enabled)
        try {
            fame = board.qualifies(g.score, await board.top());
        } catch (err) {
            console.warn(err);
        }
    if (game !== g || (!local && !fame) || sheetOpen()) return;
    const level = `Wave ${g.n + 1} - ${g.wave.name}`;
    const refocus = () => showPause("over");
    const form = document.createElement("form");
    form.className = "name-form";
    const made =
        fame && local ? "your High scores and the Hall of Fame" : fame ? "the Hall of Fame" : "your High scores";
    form.innerHTML = `<p class="cr-note">Score ${g.score} makes ${made}. Sign it, pilot.</p>
<label for="hs-name">Call sign</label>
<input id="hs-name" name="name" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" required />`;
    const input = form.querySelector("input")!;
    input.value = save.name;
    const send = async () => {
        const name = input.value.trim().slice(0, NAME_MAX);
        if (!name) return input.focus();
        setOption("name", name);
        const row = local ? addLocalScore(name, g.score, level) : undefined;
        if (fame)
            try {
                await board.submit(name, g.score, level);
            } catch (err) {
                console.warn(err);
            }
        if (!sheetOpen()) return;
        if (fame) hallOfFame(refocus, { username: name, score: g.score });
        else highScores(refocus, row);
    };
    const skip = () => {
        if (local) addLocalScore(save.name || "Pilot", g.score, level);
        closeSheet();
        refocus();
    };
    form.addEventListener("submit", (e) => (e.preventDefault(), send()));
    showSheet({
        title: "New high score",
        body: form,
        actions: [
            { label: "Submit", kbd: "Enter", primary: true, action: send },
            { label: "Skip", kbd: "Esc", action: skip },
        ],
        onBack: skip,
    });
    input.focus({ preventScroll: true });
    input.select();
}

function howTo(then?: () => void) {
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

function options(then?: () => void) {
    const draw = () => {
        const done = () => (closeSheet(), then?.());
        showSheet({
            title: "Options",
            body: `<p class="cr-note">Auto-fire keeps the lasers going (it pauses in the trench, so the Force bonus stays possible). Aim assist bends your lasers toward targets close to your line, a little less each wave. The cockpit view has no ship in sight.</p>`,
            actions: [
                {
                    label: `Auto-fire: ${save.autofire ? "on" : "off"}`,
                    action: () => (setOption("autofire", !save.autofire), draw()),
                },
                {
                    label: `Aim assist: ${save.assist ? "on" : "off"}`,
                    action: () => {
                        setOption("assist", !save.assist);
                        if (game) game.assist = save.assist ? 1 : 0;
                        draw();
                    },
                },
                {
                    label: `Camera: ${save.camera === "chase" ? "chase" : "cockpit"}`,
                    kbd: "C",
                    action: () => (setOption("camera", save.camera === "chase" ? "cockpit" : "chase"), draw()),
                },
                { label: `Sound: ${isMuted() ? "off" : "on"}`, kbd: "M", action: () => (toggleMute(), draw()) },
                { label: "Back", primary: true, kbd: "Esc", action: done },
            ],
            onBack: done,
        });
    };
    draw();
}

function bindings() {
    return `<dl class="bindings">${HELP.map(([k, a]) => `<dt>${k}</dt><dd>${a}</dd>`).join("")}</dl>`;
}

function startRun(n: number) {
    unlock();
    startN = n;
    game = new Game(n, { assist: save.assist ? 1 : 0, touch: isTouch });
    game.onEvent = onEvent;
    shownN = -1;
    paused = false;
    warnT = 0;
    hitStop = 0;
    clearInput();
    $("#boot").classList.remove("ready");
    $("#pause").classList.remove("open");
    $("#hud").hidden = false;
    body.classList.add("playing");
    if (isTouch) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
}

function onEvent(e: GameEvent, d: EventData) {
    const g = game!;
    sfx[e]?.();
    view.event(e, d, g);
    const at = (v: string, kind = "") => {
        const p = view.project(d.x, d.y, d.z);
        if (p.visible) floater(p.x, p.y, v, kind);
    };
    const floaterAtShip = (v: string, kind: string) => {
        const p = view.project(g.ship.x, g.ship.y + 1.6, 0);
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
        navigator.vibrate?.(90);
        hitStop = HIT_STOP;
    } else if (e === "combo") {
        floaterAtShip(`Combo ×${d.value}`, "combo");
    } else if (e === "near") {
        floaterAtShip(`Close call +${d.value}`, "small");
        navigator.vibrate?.(20);
    } else if (e === "port") {
        cheer(victoryLine(g.n));
        message("The Death Star is destroyed");
        flash("boom");
        navigator.vibrate?.([60, 40, 120]);
    } else if (e === "force") {
        message(`You used the Force +${d.value}`, 2800);
    } else if (e === "clear") message(`Wave ${g.n + 1} complete +${d.value}`, BOOM_HOLD * 1000);
    else if (e === "shield") {
        message(d.kind === "pickup" ? "Shield cell: +1 shield" : g.shields >= 6 ? "Shields full" : "Bonus shield");
        if (d.kind === "pickup") navigator.vibrate?.(40);
    } else if (e === "miss") {
        message(d.value ? "You flew past the port" : "Torpedo hit the wall");
        flash("hit");
    } else if (e === "die") {
        flash("hit");
        navigator.vibrate?.(160);
    } else if (e === "stage") {
        const m = STAGE_BANNER[d.stage!];
        if (m) message(m, 1800);
        // The voxel text shows it; the hidden status line still announces it to screen readers.
        else if (d.stage === "approach") message(g.wave.message.join(" "), 4200, false);
    }
    if (e === "over") {
        record(g.score, g.n);
        showPause("over");
        offerScore(g);
    }
}

function showPause(kind: "pause" | "over") {
    const g = game!;
    paused = true;
    clearInput();
    setEngine(0);
    const el = $("#pause");
    el.dataset.kind = kind;
    $("#pause-title").textContent = kind === "over" ? "Game over" : "Paused";
    $("#pause .p-score").textContent =
        kind === "over"
            ? `Score ${g.score} · best ${Math.max(save.best, g.score)} · reached wave ${g.n + 1}`
            : `Wave ${g.n + 1} · ${g.wave.name} · score ${g.score}`;
    renderButtons($("#pause nav"), [
        ...(kind === "over"
            ? [{ label: "Play again", kbd: "Enter", primary: true, action: () => startRun(startN) }]
            : [
                  { label: "Resume", kbd: "Esc", primary: true, action: resume },
                  { label: "Restart wave", kbd: "R", action: restart },
                  { label: "Options", action: () => options(() => showPause(kind)) },
              ]),
        { label: isMuted() ? "Sound: off" : "Sound: on", kbd: "M", action: () => (toggleMute(), showPause(kind)) },
        { label: "Main menu", kbd: "Q", action: showMenu },
    ]);
    $("#pause .bindings").innerHTML = bindings();
    el.classList.add("open");
    el.querySelector<HTMLElement>("nav button")?.focus({ preventScroll: true });
}

function resume() {
    if (!game || game.phase === "over") return;
    paused = false;
    $("#pause").classList.remove("open");
    unlock();
}

function restart() {
    if (!game) return;
    resume();
    if (game.phase === "play") {
        game.load(game.n, "space");
        shownN = -1;
    }
}

function togglePause() {
    if (!game || game.phase === "over") return;
    if (paused) resume();
    else {
        showPause("pause");
        suspendAudio();
    }
}

function toggleCamera() {
    setOption("camera", save.camera === "chase" ? "cockpit" : "chase");
    if (game && !paused) message(`Camera: ${save.camera}`, 900);
}

function waveFacts(g: Game) {
    const w = g.wave;
    const turrets = w.surface
        ? `${w.d.bunkers} bunkers${w.d.towers ? ` · ${w.d.towers} towers` : ""}`
        : "no surface run";
    const obstacles = w.trench.items.filter((i) => i.kind !== "wallgun" && i.kind !== "mine").length;
    const mod = w.mod ? ` · ${MODIFIER_NAME[w.mod]}` : "";
    return `${w.d.spaceSeconds}s dogfight · ${turrets} · ${obstacles} trench obstacles${mod}`;
}

/** Restart an idle loop (any input, resize, a returning tab) and note the input for the menu's idle timer. */
function wake() {
    lastInput = activeAt = performance.now();
    if (audioIdled) ((audioIdled = false), unlock());
    if (running || !view) return;
    running = true;
    last = lastRender = performance.now();
    owed = 0;
    requestAnimationFrame(frame);
}

function frame(now: number) {
    // The menu reel plays unless a sheet covers it, motion is reduced, or a touch device has sat untouched.
    const touring = !game && !STILL && !sheetOpen() && !(isTouch && now - lastInput > MENU_IDLE_MS);
    if ((game && !paused) || touring) activeAt = now;
    else if (now - activeAt > SETTLE * 1000) {
        // Idle: no frames, no GPU work, audio suspended, until wake().
        running = false;
        audioIdled = suspendAudio();
        return;
    }
    requestAnimationFrame(frame);
    // Cap the render rate (phones and tablets: 60 fps even on 90 / 120 Hz screens; the game ticks at 40 Hz,
    // so more frames only cost heat and battery). Time owed carries over, so a 90 Hz screen still averages 60.
    if (settings.maxFps) {
        owed += now - lastRender;
        lastRender = now;
        const min = 1000 / settings.maxFps;
        if (owed < min - 1) return;
        owed = Math.min(owed - min, min);
    }
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    // The governor watches steady play only (menus and pauses idle; wave builds hitch).
    if (game && !paused && game.phase === "play") governor.frame(now - last);
    last = now;
    view.setCockpit(save.camera === "cockpit");
    let current: Game;
    if (game) {
        current = game;
        if (paused) pollPads();
        else if (hitStop > 0) ((hitStop -= dt), pollPads());
        else game.update(dt, readInput(save.autofire && game.stage !== "trench"));
        if (game.n !== shownN) {
            shownN = game.n;
            governor.reset();
            showIntro(game.n, game.wave.name, game.sector.planet, waveFacts(game));
            record(game.score, game.n);
        }
        drawHud(game, save.best);
        const playing = game.phase === "play" && !paused;
        setMusic(MUSIC_FOR[game.stage]);
        setMusicIntensity(playing ? (game.shields <= 1 ? 1 : game.shields <= 3 ? 0.4 : 0) : 0);
        setEngine(playing ? game.speed / 95 : 0);
        // A ticking warning as an obstacle on your line closes in.
        if (playing && view.threat > 0.15) {
            warnT -= dt;
            if (warnT <= 0) {
                sfx.warn();
                warnT = 0.4 - 0.32 * view.threat;
            }
        }
    } else {
        current = attract;
        pollPads();
        if (touring) {
            attract.update(dt, autopilot(attract));
            if (attract.time > ATTRACT_SECONDS || attract.phase !== "play") newAttract();
        }
    }
    if (current !== shownGame) {
        shownGame = current;
        view.reset();
    }
    view.sync(current, game && (paused || hitStop > 0) ? 0 : dt);
}

function inMenu() {
    return !game || paused || sheetOpen();
}

function wireEvents() {
    addEventListener("keydown", (e) => {
        if (e.repeat || (e.target instanceof HTMLInputElement && e.code !== "Escape")) return;
        if (e.code === "Escape" || (e.code === "KeyP" && !sheetOpen())) {
            if (menuBack()) return;
            if (game && game.phase !== "over") togglePause();
            return;
        }
        if (e.code === "KeyM") {
            toggleMute();
            if (game && paused) showPause($("#pause").dataset.kind as "pause" | "over");
            else if (!game && !sheetOpen()) showMenu();
        }
        if (e.code === "KeyC" && game && !sheetOpen()) toggleCamera();
        if (game && paused && e.code === "KeyR" && game.phase !== "over") restart();
        if (game && paused && e.code === "KeyQ") showMenu();
        if (game && paused && e.code === "Enter" && game.phase === "over" && !sheetOpen()) startRun(startN);
        const arrow = ARROWS[e.code];
        if (inMenu() && arrow) {
            e.preventDefault();
            menuNav(...arrow);
        }
    });
    setPadHandler((b) => {
        wake();
        if (b === "pause") return togglePause();
        if (!inMenu()) return;
        if (b in PAD_DIRS) menuNav(...PAD_DIRS[b]);
        else if (b === "select") menuSelect();
        else if (b === "back" && !menuBack() && game && paused && game.phase !== "over") resume();
    });
    $("#t-pause").addEventListener("pointerdown", (e) => (e.preventDefault(), togglePause()));
    addEventListener("blur", clearInput);
    document.addEventListener("visibilitychange", () => {
        governor?.reset();
        if (document.hidden && game && !paused && game.phase !== "over") togglePause();
        if (!document.hidden) wake();
    });
    // Any input or resize wakes an idle loop (a resize clears the canvas, so it must redraw).
    // Gamepads fire no events, so they are polled slowly while idle; their handler wakes the loop.
    for (const ev of ["keydown", "pointerdown", "pointermove", "wheel", "resize"] as const)
        addEventListener(ev, wake, { passive: true });
    setInterval(() => !running && pollPads(), 120);
    $(".ls-controls").textContent = isTouch
        ? "Tap a menu item to begin"
        : HELP.map(([k, a]) => `${k}: ${a}`).join("   ·   ");
    Object.defineProperty(window, "__game", { get: () => game });
    Object.defineProperty(window, "__running", { get: () => running });
}

applyUiColors();
setupInput();
wireEvents();
startup().catch((err) => {
    console.error(err);
    bootError(`Couldn't start: ${err?.message ?? err}`, "Try ?tier=low in the address bar.");
});
