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
 *     splash's targeting gauge, names the stage, and yields two frames so it paints even on slow devices
 *     (a task instead in a hidden tab, which gets no frames, so boot still finishes in the background).
 *     The tier is save.quality (Options) when set, else detected (render/tier.ts).
 *   - showMenu() / startRun(n, salt, practice): switch between the splash menu and a run. Continue
 *     starts at the deepest wave reached; Wave select lists every one reached so far; Daily challenge
 *     flies today's layouts from wave 1 (salt = dailySalt(), best kept per day), racing the day's best
 *     run as a ghost (store/local_ghosts.ts); Trench practice flies a reached wave's trench over and over,
 *     with nothing recorded; Medals lists the medals earned (core/medals.ts).
 *   - Screens (How to play, Wave select, the pause panel): ui/screens.ts; Options: ui/options.ts. High scores, Hall
 *     of fame and the game-over name prompt: ui/scores.ts.
 *   - onEvent(e, d): Game events -> sfx, the view's effects, ui/feedback.ts (HUD messages, floating
 *     scores, the wave-complete card), hit-stop, medals and progress saves, game over (a new daily
 *     best keeps the run's ghost).
 *   - frame(): rAF loop: update the run (unless paused) or the attract game (flown by the autopilot),
 *     drive the HUD, the threat markers (ui/threats.ts) and the targeting readout (ui/targeting.ts), record
 *     a daily run's track and place its ghost, the music (per stage, tempo from low shields), the engine hum and the collision
 *     warning tick, and view.sync().
 *   - Idle: when nothing simulates (paused, game over, a sheet over the menu, the menu under reduced
 *     motion, or the menu on a touch screen untouched for MENU_IDLE_MS), the loop draws SETTLE seconds
 *     more, then stops requesting frames and suspends audio. wake() restarts it on any key, pointer,
 *     wheel, resize, returning tab or gamepad button (pads are polled every 120 ms while idle). Frames are
 *     capped at the tier's maxFps, and the menu's reel drops to its idleFps after IDLE_AFTER s without input.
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
 * See also: core/game.ts, render/view.ts, ui/menu.ts, ui/hud.ts, ui/screens.ts, ui/feedback.ts, ui/scores.ts, player/input.ts, fx/audio.ts;
 * CONTRIBUTING.md "3. Architecture" and "17. UI, menus and progress".
 */
import "./styles.css";
import { autopilot } from "./core/bot";
import { Game } from "./core/game";
import type { GameEvent, EventData, Stage } from "./core/rules";
import { applyUiColors } from "./core/palette";
import { medalsFor } from "./core/medals";
import { ghostAt, loadGhost, Recorder, saveGhost, type GhostTrack } from "./store/local_ghosts";
import { addMedals, record, recordDaily, save, setOption } from "./store/local_scores";
import {
    setEngine,
    setMusic,
    setMusicIntensity,
    sfx,
    suspendAudio,
    toggleMute,
    unlock,
    type MusicMode,
} from "./fx/audio";
import { isTouch, REDUCED_MOTION } from "./player/device";
import { clearInput, HELP, pollPads, readInput, setPadHandler, setupInput } from "./player/input";
import { detectTier, Governor, TIER_SETTINGS, type Tier, type TierSettings } from "./render/tier";
import { View, type Projector } from "./render/view";
import { drawHud, message, scoreText } from "./ui/hud";
import { feedback } from "./ui/feedback";
import { hideResults } from "./ui/results";
import { howTo, medalsSheet, pausePanel, waveFacts, waveSelect } from "./ui/screens";
import { applyLefty, options, redrawOptions } from "./ui/options";
import { drawTargeting, hideTargeting } from "./ui/targeting";
import { clearThreats, drawThreats } from "./ui/threats";
import { hallOfFame, highScores, offerScore } from "./ui/scores";
import { dailySalt } from "./world/waves";
import { hideIntro, menuBack, menuNav, menuSelect, renderMainMenu, sheetOpen, showIntro } from "./ui/menu";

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
/** The run's wave seed salt: 0 the campaign, dailySalt() a daily challenge (Play again keeps it). */
let startSalt = 0;
let startPractice = false;
/** A daily run's track as it is flown, and the day's best run to race (store/local_ghosts.ts). */
let recorder: Recorder | null = null;
let ghost: GhostTrack | null = null;
const ghostPos = { x: 0, y: 0 };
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
/** Seconds without input before the menu's reel drops to the tier's idleFps (battery, fans). */
const IDLE_AFTER = 8;
// Idle: the loop stops requesting frames when nothing simulates; wake() restarts it.
let running = false;
let activeAt = 0;
let lastInput = performance.now();
/** The idle loop suspended a playing AudioContext, so waking resumes it. */
let audioIdled = false;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
/** View.project for the HUD (the view exists once startup has built it). */
const project: Projector = (x, y, z, out) => view.project(x, y, z, out);
const body = document.body;

/** Boot stages, in order. The splash's targeting gauge fills one stage at a time. */
const STEPS = [
    "Charging the lasers",
    "Arming proton torpedoes",
    "Plotting the Death Star",
    "Polishing the voxels",
    "Calibrating targeting",
];

/** Yield to the browser: the next animation frame, or in a hidden tab (no frames) the next task. */
const nextFrame = () => new Promise<void>((r) => (document.hidden ? setTimeout(r) : requestAnimationFrame(() => r())));

/** Show boot stage i, then yield two frames so the gauge and tip actually paint (slow devices). */
async function step(i: number) {
    $(".ls-gauge span").style.width = `${(i / STEPS.length) * 100}%`;
    $(".ls-tip").textContent = i < STEPS.length ? `${STEPS[i]}…` : "Ready";
    await nextFrame();
    await nextFrame();
}

/** Options' Graphics choice as a tier: high is the phone / tablet row on touch screens. */
const QUALITY_TIER = { auto: undefined, high: isTouch ? "mobile-high" : "high", mid: "mid", low: "low" } as const satisfies Record<
    typeof save.quality,
    Tier | undefined
>;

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
    const tier = detectTier(QUALITY_TIER[save.quality]);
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
    hideResults();
    clearThreats();
    hideTargeting();
    view.setGhost(null);
    const today = dailySalt();
    const dailyBest = save.daily.day === today ? save.daily.best : 0;
    $(".ls-best").textContent = [save.best ? `Best ${scoreText(save.best)}` : "", dailyBest ? `Today ${scoreText(dailyBest)}` : ""]
        .filter(Boolean)
        .join(" · ");
    renderMainMenu([
        ...(save.reached > 0
            ? [{ label: "Continue", hint: `Wave ${save.reached + 1}`, action: () => startRun(save.reached) }]
            : []),
        { label: "New game", action: () => (save.seenHelp ? startRun(0) : howTo(() => startRun(0))) },
        { label: "Wave select", disabled: save.reached === 0, action: () => waveSelect(startRun) },
        { label: "Daily challenge", hint: dailyBest ? `Best ${dailyBest}` : "New today", action: () => startRun(0, today) },
        {
            label: "Trench practice",
            action: () => waveSelect((n) => startRun(n, 0, true), "Trench practice"),
        },
        { label: "High scores", action: () => highScores() },
        { label: "Medals", action: () => medalsSheet() },
        { label: "Hall of fame", action: () => hallOfFame() },
        { label: "How to play", action: () => howTo() },
        { label: "Options", action: () => options(showMenu, applyAssist) },
    ]);
}

/** Apply the aim-assist option to a run in progress. */
function applyAssist() {
    if (game) game.assist = save.assist ? 1 : 0;
}

function startRun(n: number, salt = 0, practice = false) {
    unlock();
    startN = n;
    startSalt = salt;
    startPractice = practice;
    game = new Game(n, { assist: save.assist ? 1 : 0, touch: isTouch, salt, practice, stage: practice ? "trench" : "space" });
    recorder = salt ? new Recorder() : null;
    ghost = salt ? loadGhost(salt) : null;
    game.onEvent = onEvent;
    shownN = -1;
    paused = false;
    warnT = 0;
    hitStop = 0;
    clearInput();
    hideResults();
    clearThreats();
    hideTargeting();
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
    feedback(e, d, g, project);
    if (e === "hit") hitStop = HIT_STOP;
    if (e === "clear" && !g.practice) addMedals(medalsFor(g.stats));
    if (e === "over") {
        record(g.score, g.n);
        const best = !!g.salt && recordDaily(g.salt, g.score);
        if (best && recorder) saveGhost(recorder.track(g.salt));
        const note = best ? "a new daily best" : "";
        showPause("over", note);
        const level = `${g.salt ? "Daily · " : ""}Wave ${g.n + 1} - ${g.wave.name}`;
        offerScore(g.score, level, () => game === g, () => showPause("over", note));
    }
}

function showPause(kind: "pause" | "over", note = "") {
    paused = true;
    clearInput();
    clearThreats();
    hideTargeting();
    setEngine(0);
    pausePanel(kind, game!, {
        again: () => startRun(startN, startSalt, startPractice),
        resume,
        restart,
        menu: showMenu,
        onAssist: applyAssist,
        note,
    });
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
        game.load(game.n, game.practice ? "trench" : "space");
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
    const touring = !game && !REDUCED_MOTION && !sheetOpen() && !(isTouch && now - lastInput > MENU_IDLE_MS);
    if ((game && !paused) || touring) activeAt = now;
    else if (now - activeAt > SETTLE * 1000) {
        // Idle: no frames, no GPU work, audio suspended, until wake().
        running = false;
        audioIdled = suspendAudio();
        return;
    }
    requestAnimationFrame(frame);
    // Cap the render rate (phones and tablets: 60 fps even on 90 / 120 Hz screens; the game ticks at 40 Hz,
    // so more frames only cost heat and battery), and the menu's reel lower once nobody is touching anything.
    // Time owed carries over, so a 90 Hz screen still averages 60.
    const fps = !game && now - lastInput > IDLE_AFTER * 1000 ? settings.idleFps : settings.maxFps;
    if (fps) {
        owed += now - lastRender;
        lastRender = now;
        const min = 1000 / fps;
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
            hideResults();
            showIntro(game.n, game.wave.name, game.sector.planet, waveFacts(game));
            if (!game.practice) record(game.score, game.n);
        }
        drawHud(game, save.best);
        if (!paused) {
            drawThreats(game, project);
            drawTargeting(game);
            if (game.phase === "play") recorder?.push(game.n, game.time, game.ship.x, game.ship.y);
        }
        view.setGhost(ghost && game.phase === "play" && ghostAt(ghost, game.n, game.time, ghostPos) ? ghostPos : null);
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
        view.setGhost(null);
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
            if (redrawOptions()) return;
            if (game && paused) showPause($("#pause").dataset.kind as "pause" | "over");
            else if (!game && !sheetOpen()) showMenu();
        }
        if (e.code === "KeyC" && game && !sheetOpen()) toggleCamera();
        if (game && paused && e.code === "KeyR" && game.phase !== "over") restart();
        if (game && paused && e.code === "KeyQ") showMenu();
        if (game && paused && e.code === "Enter" && game.phase === "over" && !sheetOpen()) startRun(startN, startSalt, startPractice);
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
applyLefty();
setupInput();
wireEvents();
startup().catch((err) => {
    console.error(err);
    bootError(`Couldn't start: ${err?.message ?? err}`, "Try ?tier=low in the address bar.");
});
