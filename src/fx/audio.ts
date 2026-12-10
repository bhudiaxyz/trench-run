/**
 * Audio — tiny WebAudio synth: chiptune effects, an engine hum and a procedural soundtrack. No files.
 *
 * Purpose
 *   Gives every game event a sound and every attack stage a tune, in the spirit of 8- and 16-bit
 *   arcade music: square, saw and triangle voices, a noise channel, short envelopes. The music is
 *   original: heroic and driving, not a copy of any film theme.
 *
 * Operations
 *   - unlock(): creates the AudioContext (master -> sfx and music buses), the shared noise buffer and
 *     the engine hum, and starts the music scheduler; or resumes a suspended context.
 *   - tone() / noise(): an oscillator with pitch glide and exponential decay; a noise slice through a
 *     low-pass that sweeps down.
 *   - sfx: one entry per GameEvent, plus warning ticks and UI sounds.
 *   - Music: a look-ahead scheduler (every 25 ms, 0.12 s ahead on the audio clock) plays one of four
 *     loops chosen by setMusic(mode): menu (a slow heroic theme), space (a driving dogfight march),
 *     surface (a pulsing low ostinato) and trench (a fast sixteenth-note chase). setMusicIntensity(0..1)
 *     raises the tempo; main.ts drives it from how few shields are left.
 *   - setEngine(level): the engine hum's pitch and volume follow the world's speed.
 *   - toggleMute() / isMuted(): master on / off, persisted in localStorage 'tr-muted'.
 *   - toggleMusic() / isMusicOn(): the soundtrack alone (the music bus), persisted in 'tr-music'.
 *   - suspendAudio(): called while paused with nothing moving.
 *
 * Highlights
 *   - Before unlock() every call is a silent no-op (browsers block audio until a gesture).
 *   - Timing uses the audio clock, so the beat stays steady when frames hitch.
 *
 * See also: main.ts (event routing), core/rules.ts (GameEvent); CONTRIBUTING.md "16. Audio".
 */
import { clamp } from "../core/math";

export type MusicMode = "menu" | "space" | "surface" | "trench";

export const sfx = {
    laser: () => (tone(1500, 0.11, "sawtooth", 0.035, 260), tone(900, 0.08, "square", 0.02, 200)),
    torpedo: () => (noise(0.5, 0.1, 2400), tone(300, 0.6, "sawtooth", 0.06, 1100)),
    fireball: () => tone(240, 0.22, "square", 0.04, 90),
    pop: () => (tone(900, 0.07, "square", 0.05, 1500), noise(0.08, 0.06, 5000)),
    kill: () => (noise(0.5, 0.2, 3600), tone(160, 0.4, "sawtooth", 0.1, 40)),
    hit: () => (noise(0.45, 0.22, 1800), tone(120, 0.5, "sawtooth", 0.14, 40), tone(880, 0.5, "square", 0.05, 220)),
    spark: () => noise(0.04, 0.05, 6000),
    shield: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.12, "triangle", 0.1, f, now() + i * 0.07)),
    lock: () => [1568, 1568].forEach((f, i) => tone(f, 0.07, "square", 0.05, f, now() + i * 0.1)),
    stage: () => (noise(0.7, 0.06, 5000), tone(200, 0.7, "triangle", 0.07, 900)),
    port: () => {
        noise(1.6, 0.3, 5000);
        tone(90, 1.4, "sawtooth", 0.2, 25);
        [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.5, "triangle", 0.1, f, now() + 0.3 + i * 0.1));
    },
    miss: () => [494, 392, 311, 233].forEach((f, i) => tone(f, 0.25, "sawtooth", 0.07, f * 0.9, now() + i * 0.14)),
    force: () => [1046, 1318, 1568, 2093, 2637].forEach((f, i) => tone(f, 0.25, "sine", 0.07, f, now() + i * 0.08)),
    bonus: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.1, "square", 0.05, f, now() + i * 0.07)),
    clear: () => [523, 784, 659, 1046].forEach((f, i) => tone(f, 0.4, "triangle", 0.08, f, now() + i * 0.16)),
    die: () => (noise(1.2, 0.3, 4000), tone(660, 1.2, "sawtooth", 0.1, 40)),
    over: () => [392, 330, 262, 196].forEach((f, i) => tone(f, 0.45, "triangle", 0.12, f, now() + i * 0.32)),
    combo: () => [1318, 1760].forEach((f, i) => tone(f, 0.08, "square", 0.04, f * 1.06, now() + i * 0.06)),
    near: () => (noise(0.25, 0.08, 2600), tone(700, 0.2, "sine", 0.04, 1400)),
    // Bolts landing on the hull arrive many times a second: a faint, low tick.
    impact: () => noise(0.03, 0.012, 900),
    hurt: () => (noise(0.06, 0.06, 4200), tone(420, 0.06, "square", 0.03, 260)),
    overheat: () => (noise(0.5, 0.08, 1200), tone(500, 0.45, "sawtooth", 0.05, 120)),
    roll: () => noise(0.32, 0.07, 3000),
    clean: () => [659, 880, 1175, 1760].forEach((f, i) => tone(f, 0.16, "triangle", 0.08, f, now() + 0.5 + i * 0.08)),
    hunter: () => [880, 660, 880].forEach((f, i) => tone(f, 0.09, "square", 0.04, f, now() + i * 0.11)),
    chaser: () => [440, 587, 440, 587].forEach((f, i) => tone(f, 0.08, "sawtooth", 0.035, f, now() + i * 0.09)),
    formation: () => [988, 1318, 1568].forEach((f, i) => tone(f, 0.1, "triangle", 0.07, f, now() + i * 0.06)),
    speed: () => (noise(0.4, 0.05, 6000), tone(600, 0.4, "sine", 0.06, 2400, now() + 0.7)),
    // After the port's fanfare: two bright high pings.
    bullseye: () => [2093, 2637].forEach((f, i) => tone(f, 0.18, "triangle", 0.07, f, now() + 0.9 + i * 0.09)),
    warn: () => tone(2000, 0.03, "square", 0.025),
    uiMove: () => tone(1320, 0.035, "sine", 0.035, 1500),
    uiSelect: () => tone(660, 0.09, "triangle", 0.07, 1320),
};

// Scales are semitone offsets from each track's root. Degree 0 is a rest; 1.. index SCALE (minor).
const SCALE = [0, 0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19];

interface Track {
    root: number;
    bpm: number;
    /** Notes per beat (2 = eighths, 4 = sixteenths). */
    div: number;
    lead: number[];
    bass: number[];
    /** Bass root per bar, semitones from root. */
    chords: number[];
    wave: OscillatorType;
    hats: boolean;
}

// Four original loops, written for this project.
const TRACKS: Record<MusicMode, Track> = {
    menu: {
        root: 50,
        bpm: 92,
        div: 2,
        wave: "triangle",
        hats: false,
        chords: [0, -4, -2, -5],
        bass: [1, 0, 1, 0, 1, 0, 1, 0],
        lead: [
            5, 0, 0, 7, 8, 0, 7, 0, 5, 0, 0, 3, 5, 0, 0, 0, 6, 0, 0, 8, 9, 0, 8, 0, 7, 0, 5, 0, 3, 0, 0, 0,
        ],
    },
    space: {
        root: 52,
        bpm: 132,
        div: 2,
        wave: "square",
        hats: true,
        chords: [0, 0, -4, -2, 0, 0, -5, -2],
        bass: [1, 0, 1, 1, 1, 0, 1, 1],
        lead: [
            5, 0, 5, 6, 8, 0, 6, 5, 3, 0, 5, 3, 6, 5, 3, 0, 5, 0, 5, 6, 8, 0, 9, 8, 6, 0, 8, 6, 5, 3, 5, 0,
            8, 0, 8, 9, 10, 0, 9, 8, 6, 0, 8, 6, 5, 6, 8, 0, 6, 5, 3, 5, 6, 8, 9, 8, 6, 8, 10, 9, 8, 6, 5, 0,
        ],
    },
    surface: {
        root: 45,
        bpm: 124,
        div: 4,
        wave: "sawtooth",
        hats: true,
        chords: [0, 0, 3, 3, -2, -2, 0, -5],
        bass: [1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1],
        lead: [
            0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 8, 0, 6, 0,
        ],
    },
    trench: {
        root: 47,
        bpm: 138,
        div: 4,
        wave: "square",
        hats: true,
        chords: [0, 0, 0, 0, -2, -2, -4, -5],
        bass: [1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1],
        lead: [
            8, 0, 8, 0, 9, 0, 8, 0, 6, 0, 6, 0, 8, 0, 6, 0, 5, 0, 5, 0, 6, 0, 5, 0, 3, 0, 5, 0, 6, 8, 9, 0,
        ],
    },
};

let ctx: AudioContext | null = null;
let master: GainNode;
let sfxBus: GainNode;
let musicBus: GainNode;
let noiseBuf: AudioBuffer;
let engine: OscillatorGain | null = null;
let muted = localStorage.getItem("tr-muted") === "1";
let music = localStorage.getItem("tr-music") !== "0";
const MUSIC_VOL = 0.3;
let intensity = 0;
let nextNote = 0;
let step = 0;
let mode: MusicMode = "menu";

interface OscillatorGain {
    o: OscillatorNode;
    g: GainNode;
}

export function unlock() {
    if (ctx) return void ctx.resume();
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.6;
    master.connect(ctx.destination);
    sfxBus = ctx.createGain();
    musicBus = ctx.createGain();
    musicBus.gain.value = music ? MUSIC_VOL : 0;
    sfxBus.connect(master);
    musicBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // The engine hum: a low saw through a low-pass, always running, silent until setEngine().
    const o = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = "sawtooth";
    o.frequency.value = 60;
    lp.type = "lowpass";
    lp.frequency.value = 280;
    g.gain.value = 0;
    o.connect(lp).connect(g).connect(sfxBus);
    o.start();
    engine = { o, g };
    nextNote = ctx.currentTime + 0.1;
    setInterval(schedule, 25);
}

export function toggleMute() {
    muted = !muted;
    localStorage.setItem("tr-muted", muted ? "1" : "0");
    if (ctx) master.gain.value = muted ? 0 : 0.6;
    return muted;
}

export const isMuted = () => muted;

export function toggleMusic() {
    music = !music;
    localStorage.setItem("tr-music", music ? "1" : "0");
    if (ctx) musicBus.gain.value = music ? MUSIC_VOL : 0;
    return music;
}

export const isMusicOn = () => music;

/** Suspends a running context; true if it was running (so an idle loop knows to resume it). */
export function suspendAudio(): boolean {
    if (ctx?.state !== "running") return false;
    void ctx.suspend();
    return true;
}

export function setMusic(m: MusicMode) {
    if (m === mode) return;
    mode = m;
    step = 0;
    if (ctx) nextNote = Math.max(nextNote, ctx.currentTime + 0.05);
}

/** 0 = calm, 1 = nearly out of shields. */
export function setMusicIntensity(v: number) {
    intensity += (clamp(v, 0, 1) - intensity) * 0.05;
}

/** level 0..1: the engine hum's pitch and loudness (the world's speed). */
export function setEngine(level: number) {
    if (!ctx || !engine) return;
    const l = clamp(level, 0, 1);
    engine.o.frequency.setTargetAtTime(48 + l * 70, ctx.currentTime, 0.1);
    engine.g.gain.setTargetAtTime(muted ? 0 : 0.035 + l * 0.05, ctx.currentTime, 0.15);
}

const now = () => ctx?.currentTime ?? 0;
const midi = (m: number) => 440 * 2 ** ((m - 69) / 12);

function tone(freq: number, dur: number, type: OscillatorType, vol: number, to = freq, at = 0, bus = sfxBus) {
    if (!ctx) return;
    const t = at || ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur);
}

function noise(dur: number, vol: number, cutoff: number, at = 0, bus = sfxBus) {
    if (!ctx) return;
    const t = at || ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(cutoff, t);
    lp.frequency.exponentialRampToValueAtTime(60, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(lp).connect(g).connect(bus);
    src.start(t, Math.random() * 0.8);
    src.stop(t + dur);
}

function schedule() {
    if (!ctx || ctx.state !== "running") return;
    // Silent: play nothing but keep the clock current, so turning sound back on doesn't fire every
    // missed note at once.
    if (muted || !music) return void (nextNote = ctx.currentTime + 0.05);
    const tr = TRACKS[mode];
    const note = 60 / (tr.bpm * (1 + 0.28 * intensity)) / tr.div;
    while (nextNote < ctx.currentTime + 0.12) {
        const i = step % tr.lead.length;
        const perBar = tr.lead.length / tr.chords.length;
        const bar = Math.floor(i / perBar) % tr.chords.length;
        const deg = tr.lead[i];
        if (deg) {
            const f = midi(tr.root + 12 + SCALE[deg]);
            tone(f, note * 0.9, tr.wave, 0.045, f, nextNote, musicBus);
        }
        const bi = step % tr.bass.length;
        if (tr.bass[bi]) {
            const b = midi(tr.root - 12 + tr.chords[bar]);
            tone(b, note * 1.7, "triangle", 0.12, b, nextNote, musicBus);
        }
        if (tr.hats && step % (tr.div) === Math.floor(tr.div / 2))
            noise(0.03, 0.035 + 0.04 * intensity, 8000, nextNote, musicBus);
        nextNote += note;
        step++;
    }
}
