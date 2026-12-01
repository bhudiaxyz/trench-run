/**
 * Palette — every colour: a sector theme per wave, ship and effect colours, UI colours.
 *
 * Purpose
 *   One place for the art direction. Each wave is flown past a different world, so the nebula,
 *   the voxel planet, the Death Star's glow lines and the trench lighting all come from a Sector.
 *   The twelve hand-picked sectors follow the Solar System palettes of the sibling voxel-planet
 *   project; waves beyond twelve get seeded sectors whose hue steps by the golden ratio, the same
 *   trick Mayhem Miner uses for its generated caverns, so neighbours sit far apart on the wheel.
 *
 * Operations
 *   - SECTORS: the twelve themes (Jupiter first, as the film's gas giant). sectorFor(n) returns
 *     one for wave n, generating from the seed past the list.
 *   - COLORS: fixed colours for the Rebel and Imperial ships, fireballs, lasers, the exhaust port
 *     and the Death Star's grid; the five-colour `flash` cycle; the UI colours.
 *   - applyUiColors(): writes COLORS.ui into CSS custom properties at start-up.
 *
 * Highlights
 *   - Pure (no three.js): HSL is converted to sRGB hex here, so scripts/check.ts runs headless.
 *     hdr(hex, k), the neon multiplier, lives in render/voxel.ts.
 *   - The backdrop stays dim and the play plane bright: glow colours are HDR, the nebula is not.
 *
 * See also: render/backdrop.ts, render/terrain.ts, render/view.ts; CONTRIBUTING.md "11. Palette and sectors".
 */
import { rng } from "./random";

export interface Sector {
    /** The world this wave passes: shown on the intro card and on the map of the sector select. */
    planet: string;
    /** Nebula colours: a bright and a deep one. */
    nebA: number;
    nebB: number;
    /** Star tint. */
    star: number;
    /** HDR accent: grid lines, trench strips, glow edges. */
    glow: number;
    /** Dark hull tints for the Death Star's surface panels and the trench walls. */
    hull: number;
    hullLight: number;
    /** The planet's colour bands, light to dark, and whether it has rings. */
    bands: number[];
    rings: boolean;
    /** Hemisphere light tints: from above and from below. */
    sky: number;
    ground: number;
    /** Key light (the sun). */
    sun: number;
}

/** HSL (0..1 each) to an sRGB hex integer. Pure, so this module runs headless. */
const c = (h: number, s: number, l: number) => {
    h = ((h % 1) + 1) % 1;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => {
        const k = (n + h * 12) % 12;
        return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    const q = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
    return (q(f(0)) << 16) | (q(f(8)) << 8) | q(f(4));
};

export const SECTORS: Sector[] = [
    {
        planet: "Jupiter",
        nebA: 0xd8884a,
        nebB: 0x3a4a9a,
        star: 0xfff0d8,
        glow: 0xffc83a,
        hull: 0x3a3d4a,
        hullLight: 0x7a7f90,
        bands: [0xf0e0c8, 0xd8b890, 0xb08860, 0x9a6a48],
        rings: false,
        sky: 0xd8c0a0,
        ground: 0x30283a,
        sun: 0xfff0d8,
    },
    {
        planet: "Saturn",
        nebA: 0xe8c878,
        nebB: 0x6a3a8a,
        star: 0xfff4d0,
        glow: 0xffd25a,
        hull: 0x3e4048,
        hullLight: 0x80838c,
        bands: [0xf4e8c0, 0xe8d49a, 0xc8b070, 0xa08850],
        rings: true,
        sky: 0xe0d0a8,
        ground: 0x2a2838,
        sun: 0xfff4d0,
    },
    {
        planet: "Mars",
        nebA: 0xd8683c,
        nebB: 0x5a2a4a,
        star: 0xffe8d8,
        glow: 0xff9a3a,
        hull: 0x433a3c,
        hullLight: 0x8a7a78,
        bands: [0xc88a5e, 0xb06a48, 0x94563a, 0x7e4028],
        rings: false,
        sky: 0xd0a080,
        ground: 0x3a2428,
        sun: 0xffe4d0,
    },
    {
        planet: "Neptune",
        nebA: 0x4a7aff,
        nebB: 0x1a2a7a,
        star: 0xd8e4ff,
        glow: 0x66d8ff,
        hull: 0x353c52,
        hullLight: 0x74809c,
        bands: [0x7a94ff, 0x5a74e8, 0x3a54c0, 0x2a3a90],
        rings: false,
        sky: 0x90a8ff,
        ground: 0x1a2038,
        sun: 0xe0ecff,
    },
    {
        planet: "Uranus",
        nebA: 0x66e0e0,
        nebB: 0x3a3a8a,
        star: 0xe0ffff,
        glow: 0x7affea,
        hull: 0x38444c,
        hullLight: 0x7c9098,
        bands: [0xb8f0f4, 0x9ae0e8, 0x7cc8d4, 0x5aa8b8],
        rings: true,
        sky: 0xa0e0e8,
        ground: 0x1c2c34,
        sun: 0xf0ffff,
    },
    {
        planet: "Venus",
        nebA: 0xf0c060,
        nebB: 0x7a3a2a,
        star: 0xfff0c8,
        glow: 0xffb040,
        hull: 0x44403a,
        hullLight: 0x8c8678,
        bands: [0xf0d890, 0xe0c070, 0xc8a050, 0xa07a38],
        rings: false,
        sky: 0xe8d098,
        ground: 0x30281c,
        sun: 0xfff0c8,
    },
    {
        planet: "Mercury",
        nebA: 0xa8a0c0,
        nebB: 0x2a3050,
        star: 0xf0f0ff,
        glow: 0xffe08a,
        hull: 0x3c3c44,
        hullLight: 0x8a8890,
        bands: [0xa09a90, 0x8a8580, 0x6e6a66, 0x55524e],
        rings: false,
        sky: 0xb8b0b0,
        ground: 0x202028,
        sun: 0xffffff,
    },
    {
        planet: "Titan",
        nebA: 0xe89a3a,
        nebB: 0x4a3a2a,
        star: 0xffe8c0,
        glow: 0xffa83a,
        hull: 0x44382c,
        hullLight: 0x8a7458,
        bands: [0xe8b060, 0xd09040, 0xb07430, 0x8a5a24],
        rings: false,
        sky: 0xe0b878,
        ground: 0x2c2018,
        sun: 0xffe0b0,
    },
    {
        planet: "Europa",
        nebA: 0x9ad0ff,
        nebB: 0x2a3a6a,
        star: 0xeaf4ff,
        glow: 0x8ae8ff,
        hull: 0x3a4250,
        hullLight: 0x8a96a8,
        bands: [0xf0f6ff, 0xd8e8f4, 0xb8d0e4, 0x8a5a48],
        rings: false,
        sky: 0xc8e0f4,
        ground: 0x1c2430,
        sun: 0xf4faff,
    },
    {
        planet: "Io",
        nebA: 0xe8e050,
        nebB: 0x5a2a2a,
        star: 0xfffbd0,
        glow: 0xfff05a,
        hull: 0x403c30,
        hullLight: 0x8c8660,
        bands: [0xf4ec6a, 0xe0c840, 0xc07a30, 0x703820],
        rings: false,
        sky: 0xe8e0a0,
        ground: 0x2c2814,
        sun: 0xfffbd0,
    },
    {
        planet: "Luna",
        nebA: 0xb0b8d8,
        nebB: 0x20284a,
        star: 0xffffff,
        glow: 0xe8f0ff,
        hull: 0x383a44,
        hullLight: 0x8a8c98,
        bands: [0xd8d8d8, 0xb8b8bc, 0x98989c, 0x707078],
        rings: false,
        sky: 0xc8ccd8,
        ground: 0x1c1c24,
        sun: 0xffffff,
    },
    {
        planet: "Earth",
        nebA: 0x5ab0ff,
        nebB: 0x1a3a5a,
        star: 0xf0f8ff,
        glow: 0x7affb0,
        hull: 0x343e48,
        hullLight: 0x74889a,
        bands: [0x5a9ae8, 0x3a7ad0, 0x4aa05a, 0xf0f4f8],
        rings: false,
        sky: 0x98c8ff,
        ground: 0x1a2430,
        sun: 0xfff8f0,
    },
];

const GENERATED_NAMES = ["Kepler", "Tycho", "Halley", "Vesta", "Ceres", "Pallas", "Eris", "Haumea", "Sedna", "Orcus"];

function generatedSector(n: number): Sector {
    const r = rng(n * 7919 + 13);
    // Golden-ratio hue steps keep neighbouring waves far apart on the colour wheel.
    const h = (n * 0.618034) % 1;
    const sat = 0.45 + r() * 0.4;
    const planetName = `${GENERATED_NAMES[n % GENERATED_NAMES.length]}-${100 + Math.floor(r() * 900)}`;
    return {
        planet: planetName,
        nebA: c(h, sat, 0.55),
        nebB: c(h + 0.18 + r() * 0.1, sat * 0.8, 0.22),
        star: c(h + 0.1, 0.4, 0.92),
        glow: c(h + 0.5 + (r() - 0.5) * 0.1, 1, 0.62),
        hull: c(h, sat * 0.25, 0.25),
        hullLight: c(h, sat * 0.2, 0.52),
        bands: [c(h, sat, 0.78), c(h + 0.03, sat, 0.62), c(h + 0.06, sat, 0.48), c(h + 0.09, sat, 0.34)],
        rings: r() < 0.3,
        sky: c(h, 0.35, 0.78),
        ground: c(h + 0.5, 0.3, 0.14),
        sun: c(h, 0.2, 0.96),
    };
}

const cache = new Map<number, Sector>();
export function sectorFor(n: number): Sector {
    if (n < SECTORS.length) return SECTORS[n];
    let s = cache.get(n);
    if (!s) cache.set(n, (s = generatedSector(n)));
    return s;
}

export const COLORS = {
    // Rebel (the player's side): white-grey hull, red squadron stripes, orange engines.
    rebelHull: 0xe4e8f0,
    rebelShade: 0x9aa2b2,
    rebelRed: 0xd8382a,
    rebelCanopy: 0x2a5a9a,
    engine: 0xff9a3a,
    laser: 0xff4a3a,
    torpedo: 0x66d8ff,
    // Pilot (Pip): the night-shift miner, now in a flight suit.
    suit: 0xf08a2a,
    suitDark: 0xb85e18,
    helmet: 0xeceef4,
    visor: 0x4ab0ff,
    skin: 0xf0b890,
    boots: 0x3a2a20,
    // Imperial: cold grey, dark glass, red or cyan lenses.
    impHull: 0x5a5e6a,
    impDark: 0x23252d,
    impLight: 0x8a8f9c,
    impLens: 0xff3a3a,
    impGlow: 0x66ffd0,
    vaderHull: 0x1c1d24,
    // Hazards and effects.
    fireball: 0xff7a2a,
    fireballCore: 0xfff0c0,
    port: 0x6aff9a,
    portRing: 0xffffff,
    warn: 0xff4a4a,
    gold: 0xffd25a,
    dust: 0x8a96b8,
    flash: [0x66f0ff, 0xff6ad0, 0xffe066, 0x7aff8a, 0xffffff],
    ui: {
        bg: "#04060f",
        ink: "#eaf0ff",
        dim: "#8fa3c8",
        accent: "#ffd25a",
        air: "#6ad8ff",
        danger: "#ff4a4a",
    },
};

export function applyUiColors() {
    const s = document.documentElement.style;
    for (const [k, v] of Object.entries(COLORS.ui)) s.setProperty(`--${k}`, v);
}
