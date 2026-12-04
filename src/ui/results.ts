/**
 * Results — the wave-complete card, shown in the quiet beat after the Death Star goes.
 *
 * Purpose
 *   Shows how the wave went, so the pause before the next one rewards a good run and shows where
 *   the points came from: kills, hit rate, close calls, best combo, shields lost, the wave's score.
 *
 * Operations
 *   - showResults(game, bonus): fills and shows the card from game.stats (on the "clear" event).
 *   - hideResults(): hides it (the next wave starts, a restart, the menu).
 *
 * Highlights
 *   - The card is a status region, so screen readers read it once as it appears.
 *   - Text is set with textContent only.
 *
 * See also: core/game.ts (WaveStats), main.ts (event routing), styles.css (.results); CONTRIBUTING.md
 * "17. UI, menus and progress".
 */
import type { Game } from "../core/game";

const el = () => document.getElementById("results")!;

export function showResults(g: Game, bonus: number) {
    const s = g.stats;
    const rows: [string, string][] = [
        ["Kills", `${s.kills}`],
        ["Hit rate", s.shots ? `${Math.round((100 * s.hits) / s.shots)}%` : "—"],
        ["Close calls", `${s.near}`],
        ["Best combo", `×${s.bestCombo}`],
        ["Shields lost", `${s.shieldsLost}`],
        ["Wave score", `${g.score - s.start}`],
    ];
    const card = el();
    const title = document.createElement("h2");
    title.textContent = `Wave ${g.n + 1} complete`;
    const sub = document.createElement("p");
    sub.textContent = `Wave bonus +${bonus}`;
    const dl = document.createElement("dl");
    for (const [k, v] of rows) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        dl.append(dt, dd);
    }
    card.replaceChildren(title, sub, dl);
    card.hidden = false;
}

export function hideResults() {
    el().hidden = true;
}
