/**
 * Scores — the two top-ten tables and the game-over name prompt.
 *
 * Purpose
 *   High scores on this device (store/local_scores.ts) and the online Hall of Fame (store/remote_scores.ts, schema
 *   trench_run), shown as menu sheets; at game over one name prompt signs whichever the score makes.
 *
 * Operations
 *   - highScores(then?, mine?): this device's table; `mine` (a row) is highlighted.
 *   - hallOfFame(then?, mine?): the online table, or a note when the build has no Supabase settings
 *     or the board can't be reached; the row matching `mine` is highlighted.
 *   - offerScore(score, level, live, refocus): at game over, prompts for a call sign if the score
 *     qualifies for either table, then shows the best table it made. Skipping still keeps the run on
 *     this device (under the last name used).
 *
 * Usage
 *   main.ts calls highScores() / hallOfFame() from the main menu and offerScore() on the "over" event,
 *   passing `live` (is this run still the one on screen?) and `refocus` (give the game-over dialog
 *   its focus back), so this module never imports main.
 *
 * Highlights
 *   - Names and levels go into the markup through esc(); played_at is kept in a hidden <time>.
 *
 * See also: ui/menu.ts (sheets), store/remote_scores.ts, store/local_scores.ts; CONTRIBUTING.md "17. UI, menus and progress".
 */
import { addLocalScore, localQualifies, save, setOption } from "../store/local_scores";
import { NAME_MAX, scoreboard, type ScoreRow } from "../store/remote_scores";
import { closeSheet, esc, sheetOpen, showSheet } from "./menu";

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
export function highScores(then?: () => void, mine?: ScoreRow) {
    const note = save.best
        ? `<p class="cr-note">On this device. Your best is ${save.best}.</p>`
        : `<p class="cr-note">On this device.</p>`;
    scoresSheet("High Scores", note + scoresBody(save.scores, mine, "No scores yet. Finish a run to set one."), then);
}

/** The online Hall of Fame (board); the row matching `mine` is highlighted. */
export async function hallOfFame(then?: () => void, mine?: { username: string; score: number }) {
    const open = (body: string) => scoresSheet("Hall of Fame", body, then);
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
 * At game over: if `score` makes this device's High scores or the online Hall of Fame, one name
 * prompt signs both it qualifies for, then shows the best table it made. `live` is checked after the
 * board lookup (the player may have moved on); `refocus` hands focus back to the game-over dialog.
 */
export async function offerScore(score: number, level: string, live: () => boolean, refocus: () => void) {
    const local = localQualifies(score);
    let fame = false;
    if (board.enabled)
        try {
            fame = board.qualifies(score, await board.top());
        } catch (err) {
            console.warn(err);
        }
    if (!live() || (!local && !fame) || sheetOpen()) return;
    const form = document.createElement("form");
    form.className = "name-form";
    const made =
        fame && local ? "your High scores and the Hall of Fame" : fame ? "the Hall of Fame" : "your High scores";
    form.innerHTML = `<p class="cr-note">Score ${score} makes ${made}. Sign it, pilot.</p>
<label for="hs-name">Call sign</label>
<input id="hs-name" name="name" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" required />`;
    const input = form.querySelector("input")!;
    input.value = save.name;
    const send = async () => {
        const name = input.value.trim().slice(0, NAME_MAX);
        if (!name) return input.focus();
        setOption("name", name);
        const row = local ? addLocalScore(name, score, level) : undefined;
        if (fame)
            try {
                await board.submit(name, score, level);
            } catch (err) {
                console.warn(err);
            }
        if (!sheetOpen()) return;
        if (fame) hallOfFame(refocus, { username: name, score });
        else highScores(refocus, row);
    };
    const skip = () => {
        if (local) addLocalScore(save.name || "Pilot", score, level);
        closeSheet();
        refocus();
    };
    form.addEventListener("submit", (e) => (e.preventDefault(), send()));
    showSheet({
        title: "New High Score",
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
