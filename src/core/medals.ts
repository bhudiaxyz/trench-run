/**
 * Medals — per-wave badges earned from the wave's stats.
 *
 * Purpose
 *   Small goals beyond the score: fly a wave untouched, shoot straight, catch the hunter fast, use
 *   the Force. The wave-complete card shows the ones a wave earned; store/local_scores.ts counts them, and
 *   the Medals sheet lists them all.
 *
 * Operations
 *   - MEDALS: each medal's name and how to earn it, in display order.
 *   - medalsFor(stats): the medals a wave's WaveStats earn.
 *
 * Highlights
 *   - Pure, no DOM: scripts/check.ts asserts each rule.
 *
 * See also: core/rules.ts (WaveStats), ui/results.ts, ui/screens.ts (medalsSheet), store/local_scores.ts.
 */
import type { WaveStats } from "./rules";

export type MedalId = "untouched" | "marksman" | "ace" | "force" | "leader";

/** Marksman: at least MARKSMAN_RATE of bolts hit, over at least MARKSMAN_SHOTS. */
export const MARKSMAN_SHOTS = 30;
export const MARKSMAN_RATE = 0.6;
/** Ace: the hunter shot down within ACE_SECONDS of its arrival. */
export const ACE_SECONDS = 7;
/** Flight leader: this many formations downed whole in one wave. */
export const LEADER_FORMATIONS = 2;

export const MEDALS: Record<MedalId, { name: string; how: string }> = {
    untouched: { name: "Untouched", how: "Finish a wave without losing a shield" },
    marksman: { name: "Marksman", how: `Hit with ${MARKSMAN_RATE * 100}% of your bolts (${MARKSMAN_SHOTS} or more) in a wave` },
    ace: { name: "Ace", how: `Shoot the hunter down within ${ACE_SECONDS} seconds of its arrival` },
    force: { name: "The Force", how: "Hit the exhaust port without firing a laser in the trench" },
    leader: { name: "Flight leader", how: `Down ${LEADER_FORMATIONS} whole formations in one wave` },
};

export function medalsFor(s: WaveStats): MedalId[] {
    const out: MedalId[] = [];
    if (s.shieldsLost === 0) out.push("untouched");
    if (s.shots >= MARKSMAN_SHOTS && s.hits / s.shots >= MARKSMAN_RATE) out.push("marksman");
    if (s.hunterKill >= 0 && s.hunterKill <= ACE_SECONDS) out.push("ace");
    if (s.force) out.push("force");
    if (s.formations >= LEADER_FORMATIONS) out.push("leader");
    return out;
}
