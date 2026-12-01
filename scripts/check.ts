/**
 * check — headless sanity checks for the pure game logic (no browser, no three.js).
 *
 * Run with `npm run check`. Verifies, without a GPU:
 *   1. Every wave 1..120 generates, and every trench passes the reachability validator.
 *   2. The 1983 progression: wave 1 has no surface run, wave 2 has bunkers only, wave 3+ has towers;
 *      trench obstacles appear from wave 2; difficulty never decreases wave to wave band by band.
 *   3. The autopilot flies whole waves through space -> approach -> surface -> trench -> boom with
 *      no NaN, bounded entity counts and the expected scoring and shield rules.
 *   4. Shield rules: six shields, a hit costs one, a hit at zero ends the game; the bonus shield caps at six.
 *   5. The "Force" bonus: no lasers fired in the trench.
 */
import { autopilot } from "../src/core/bot.ts";
import { difficulty, progress } from "../src/core/difficulty.ts";
import { Game, MAX_SHIELDS, type GameEvent, type Stage } from "../src/core/game.ts";
import { TICK } from "../src/core/physics.ts";
import { freeRects, validateTrench, waveFor } from "../src/world/waves.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => {
    if (!cond) {
        failed++;
        console.error("  FAIL:", msg);
    }
};
const section = (s: string) => console.log("\n" + s);

section("1. Waves 1..120 generate and every trench is flyable");
for (let n = 0; n < 120; n++) {
    const w = waveFor(n);
    ok(validateTrench(w.trench.items, w.trench.port, w.d.trenchSpeed, w.trench.length), `wave ${n + 1} trench validates`);
    const wanted = w.d.blockers;
    const got = w.trench.items.filter((i) => freeRects(i)).length;
    ok(got === wanted || (wanted > 0 && got > 0), `wave ${n + 1} blockers ${got}/${wanted}`);
    ok(w.groups.length > 0 && w.groups.some((g) => g.kind === "vader"), `wave ${n + 1} has a dogfight with the Dark Lord`);
    for (let i = 1; i < w.groups.length; i++) ok(w.groups[i].t >= w.groups[i - 1].t, `wave ${n + 1} groups sorted`);
}
console.log("  120 waves ok");

section("2. 1983 progression");
ok(waveFor(0).surface === null, "wave 1 has no surface run");
const w2 = waveFor(1);
ok(!!w2.surface && w2.surface.every((i) => i.kind === "bunker") && w2.surface.length > 0, "wave 2: bunkers only");
const w3 = waveFor(2);
ok(!!w3.surface && w3.surface.some((i) => i.kind === "tower") && w3.surface.some((i) => i.kind === "bunker"), "wave 3: towers join bunkers");
ok(waveFor(0).trench.items.filter((i) => freeRects(i)).length === 0, "wave 1 trench is clear");
ok(waveFor(1).trench.items.some((i) => i.kind === "catwalk"), "wave 2 trench has catwalks");
ok(!waveFor(2).trench.items.some((i) => i.kind === "gate"), "gates wait until wave 4");
let prevT = -1;
for (let n = 0; n <= 50; n += 5) {
    const t = progress(n);
    ok(t > prevT, `progress rises at band ${n}`);
    prevT = t;
}
ok(difficulty(40).fireEvery < difficulty(0).fireEvery, "TIE fighters shoot more often later");
ok(difficulty(40).trenchSpeed > difficulty(0).trenchSpeed, "trench is faster later");

section("3. The autopilot flies waves end to end");
function fly(n0: number, waves: number, opts: { force?: boolean; shoot?: boolean } = {}) {
    const g = new Game(n0, { god: true });
    const seen: Stage[] = [g.stage];
    const events: Record<string, number> = {};
    g.onEvent = (e: GameEvent, d) => {
        events[e] = (events[e] ?? 0) + 1;
        if (e === "stage" && d.stage && seen[seen.length - 1] !== d.stage) seen.push(d.stage);
    };
    let maxEnts = 0;
    const target = n0 + waves;
    for (let i = 0; i < 40 * 60 * 6 && g.n < target; i++) {
        const input = autopilot(g);
        if (opts.force) input.fire = g.stage === "trench" ? false : input.fire;
        if (opts.shoot && g.stage === "trench") input.fire = true;
        g.update(TICK, input);
        maxEnts = Math.max(maxEnts, g.ents.length);
        if (!Number.isFinite(g.ship.x) || !Number.isFinite(g.ship.y)) {
            ok(false, "ship position finite");
            break;
        }
        for (const e of g.ents) if (!Number.isFinite(e.x + e.y + e.z)) ok(false, `entity ${e.kind} finite`);
    }
    return { g, seen, events, maxEnts };
}
const a = fly(0, 1);
console.log("  wave 1 stages:", a.seen.join(" > "), "| score", a.g.score, "| events", JSON.stringify(a.events));
ok(a.g.n === 1, "wave 1 completed");
ok(!a.seen.includes("surface"), "wave 1 skips the surface");
ok(a.seen.includes("approach") && a.seen.includes("trench") && a.seen.includes("boom"), "wave 1: approach, trench, boom");
ok((a.events.port ?? 0) === 1, "the exhaust port was hit once");
ok((a.events.clear ?? 0) === 1, "one wave-complete pause after the Death Star goes");
ok(a.g.shields <= MAX_SHIELDS, "shields capped at six");
ok(a.maxEnts < 120, `entity count bounded (${a.maxEnts})`);

const b = fly(1, 2);
console.log("  waves 2-3 stages:", b.seen.join(" > "), "| score", b.g.score);
ok(b.seen.includes("surface"), "wave 2 has a surface run");
ok(b.g.n === 3, "waves 2 and 3 completed");
ok((b.events.kill ?? 0) > 10, "enemies were destroyed");

const c = fly(5, 1);
console.log("  wave 6 stages:", c.seen.join(" > "), "| ents max", c.maxEnts);
ok(c.g.n === 6, "wave 6 completed");

const d = fly(3, 1, { force: true });
ok((d.events.force ?? 0) === 1, "Force bonus awarded when no lasers fired in the trench");
const d2 = fly(3, 1, { shoot: true });
ok((d2.events.force ?? 0) === 0, "no Force bonus when lasers are fired in the trench");

section("4. Shield rules");
{
    const g = new Game(0);
    const ev: string[] = [];
    g.onEvent = (e) => ev.push(e);
    ok(g.shields === 6, "starts with six shields");
    // Park fireballs on the ship, one at a time, and let each one hit.
    const hitOnce = () => {
        g.ship.invuln = 0;
        const f = (g as unknown as { mk: Function }).mk("fireball", g.ship.x, g.ship.y, -0.4, { r: 0.55, vz: 30 });
        f.pz = -2;
        g.update(TICK, { x: 0, y: 0, fire: false, torpedo: false });
    };
    for (let i = 5; i >= 0; i--) {
        hitOnce();
        ok(g.shields === i, `shield lost: ${i} left (got ${g.shields})`);
    }
    ok(g.phase === "play", "still alive at zero shields");
    hitOnce();
    ok(g.phase === "dead", "a hit at zero shields ends the run");
    for (let i = 0; i < 40 * 4; i++) g.update(TICK, { x: 0, y: 0, fire: false, torpedo: false });
    ok(g.phase === "over", "game over follows");
    ok(ev.includes("die") && ev.includes("over"), "die and over events fired");
}

section("5. A missed torpedo costs a shield and the trench is flown again");
{
    const g = new Game(0, { stage: "trench" });
    const ev: string[] = [];
    g.onEvent = (e) => ev.push(e);
    // Fly straight and never fire: the port arrives and is missed.
    for (let i = 0; i < 40 * 40 && !ev.includes("miss"); i++) g.update(TICK, { x: -1, y: 0, fire: false, torpedo: false });
    ok(ev.includes("miss"), "flying past the port is a miss");
    ok(g.shields === 5, `a shield is lost on a miss (got ${g.shields})`);
    for (let i = 0; i < 40 * 4; i++) g.update(TICK, { x: 0, y: 0, fire: false, torpedo: false });
    ok(g.stage === "trench" && g.attempts === 1, `the trench restarts (stage ${g.stage}, attempts ${g.attempts})`);
    ok(g.ents.filter((e) => e.kind === "port").length === 1, "exactly one port after the retry");
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
