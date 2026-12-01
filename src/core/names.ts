/**
 * Names — seeded wave names and the messages the Death Star's grid spells on the approach.
 *
 * Purpose
 *   Gives every wave a place to be ("Cinder Reach") and the approach a message, as in the 1983
 *   arcade game: its yellow grid lines spell "May the Force be with you" on odd-numbered waves
 *   and the developers' names on even ones. Here the even waves carry short crew lines instead.
 *
 * Operations
 *   - waveName(n): an adjective and a deep-space noun from the seeded stream, stable per wave.
 *   - approachMessage(n): the voxel text lines for wave n (n is 0-based, so wave 1 is odd).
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

/** Odd-numbered waves (1, 3, 5 …) get the classic line; even ones get a crew credit. */
const FORCE = ["MAY THE FORCE", "BE WITH YOU"];
const CREDITS: string[][] = [
    ["RED FIVE", "STANDING BY"],
    ["BUILT WITH", "THREE JS"],
    ["PIP AND BLIP", "FLY AGAIN"],
    ["VOXELS ALL", "THE WAY DOWN"],
    ["HOMAGE TO", "THE 1983 ARCADE"],
    ["STAY ON", "TARGET"],
];

export function approachMessage(n: number): string[] {
    return n % 2 === 0 ? FORCE : CREDITS[Math.floor(n / 2) % CREDITS.length];
}
