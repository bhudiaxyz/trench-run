/**
 * Names — seeded wave names and the messages the Death Star's grid spells on the approach.
 *
 * Purpose
 *   Gives every wave a place to be ("Cinder Reach") and the approach a message, as in the 1983
 *   arcade game: its yellow grid lines spell "May the Force be with you" on odd-numbered waves
 *   and the developers' names on even ones. Here the even waves carry short pilot's lines in the
 *   spirit of the films instead.
 *
 * Operations
 *   - waveName(n): an adjective and a deep-space noun from the seeded stream, stable per wave.
 *   - approachMessage(n): the voxel text lines for wave n (n is 0-based, so wave 1 is odd).
 *   - victoryLine(n): the HUD cheer when wave n's Death Star is destroyed.
 *
 * See also: core/game.ts, render/backdrop.ts (voxel text); CONTRIBUTING.md "7. Procedural waves".
 */
import { rng } from "./random";

const ADJ = [
    "Cinder",
    "Halcyon",
    "Silent",
    "Gilded",
    "Hollow",
    "Crimson",
    "Distant",
    "Frozen",
    "Burning",
    "Fallen",
    "Shattered",
    "Pale",
    "Restless",
    "Iron",
    "Lonely",
    "Violet",
];
const NOUN = [
    "Reach",
    "Drift",
    "Gate",
    "Expanse",
    "Run",
    "Approach",
    "Gulf",
    "Narrows",
    "Verge",
    "Crossing",
    "Wake",
    "Passage",
    "Deep",
    "Shoal",
    "Rift",
    "Anchorage",
];

export function waveName(n: number): string {
    const r = rng(n * 104729 + 7);
    return `${ADJ[Math.floor(r() * ADJ.length)]} ${NOUN[Math.floor(r() * NOUN.length)]}`;
}

/** Odd-numbered waves (1, 3, 5 …) get the classic line; even ones a pilot's line. */
const FORCE = ["MAY THE FORCE", "BE WITH YOU"];

const PILOT_LINES: string[][] = [
    // Letters and spaces only (the voxel font has no digits), up to about 15 a line so phones fit them.
    ["RED FIVE", "STANDING BY"],
    ["USE THE FORCE", "LET GO"],
    ["A BAD FEELING", "ABOUT THIS"],
    ["TRUST YOUR", "FEELINGS"],
    ["ALMOST THERE", "HOLD STEADY"],
    ["STAY ON", "TARGET"],
];

export function approachMessage(n: number): string[] {
    return n % 2 === 0 ? FORCE : PILOT_LINES[Math.floor(n / 2) % PILOT_LINES.length];
}

/** The cheer when the torpedo goes in (HUD text, so any characters), one per wave in turn. */
const VICTORY_LINES = [
    "Great shot, kid",
    "One in a million",
    "Yahoo!",
    "You're all clear",
    "Impressive",
    "The Force is strong",
    "We did it!",
    "Nice shooting",
];

export const victoryLine = (n: number) => VICTORY_LINES[n % VICTORY_LINES.length];
