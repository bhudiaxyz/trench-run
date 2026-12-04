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
 *   5. The "Force" bonus: no lasers fired in the trench; a missed torpedo restarts the trench.
 *   6..10. Aim assist, the combo multiplier, near misses, the power node, wave modifiers.
 *   11..12. Touch flight, shield cells.
 */
import { autopilot } from "../src/core/bot.ts";
import { difficulty, progress } from "../src/core/difficulty.ts";
import {
    COMBO_STEP,
    COMBO_WINDOW,
    Game,
    MAX_SHIELDS,
    NODE_SLOW,
    POINTS,
    type GameEvent,
    type Stage,
} from "../src/core/game.ts";
import { SHIP_R, TICK, VMAX_X } from "../src/core/physics.ts";
import { addLocalScore, LOCAL_MAX, localQualifies, save } from "../src/core/save.ts";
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
        if (d.kind === "pickup") events.pickup = (events.pickup ?? 0) + 1;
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

// Reach into the Game's private helpers for set-piece tests.
type Inner = { mk: Function; damage: Function; setStage: Function };
const inner = (g: Game) => g as unknown as Inner;
const idle = { x: 0, y: 0, fire: false, torpedo: false };

section("6. Aim assist bends bolts onto a target just off the ship's line");
{
    const hits = (assist: number) => {
        const g = new Game(1, { stage: "surface", assist });
        g.ents = [];
        let kills = 0;
        g.onEvent = (e) => void (e === "kill" && kills++);
        // Far enough out that the surface dive brings the bolts down to bunker height.
        inner(g).mk("bunker", g.ship.x + 3.5, 0, -80, { hp: 1, r: 1.6, cool: 99, h: 1.8 });
        g.update(TICK, { x: 0, y: 0, fire: true, torpedo: false });
        for (let i = 0; i < 60; i++) g.update(TICK, idle);
        return kills;
    };
    ok(hits(0) === 0, "without assist the offset bunker is missed");
    ok(hits(1) === 1, "with assist the offset bunker is hit");
}

section("7. Combo: quick kills raise the multiplier; a hit resets it");
{
    const g = new Game(0);
    g.ents = [];
    const pts: number[] = [];
    g.onEvent = (e, d) => void (e === "kill" && pts.push(d.value ?? 0));
    for (let i = 0; i < 2 * COMBO_STEP; i++) inner(g).damage(inner(g).mk("tie", 0, 4, -60, { hp: 1 }), 1);
    ok(
        pts[0] === POINTS.tie && pts[COMBO_STEP] === POINTS.tie * 2,
        `multiplier rises after ${COMBO_STEP} kills (${pts.join(",")})`
    );
    ok(g.combo === 3, `combo x3 after ${2 * COMBO_STEP} kills (got ${g.combo})`);
    const f = inner(g).mk("fireball", g.ship.x, g.ship.y, -0.4, { r: 0.55, vz: 30 });
    f.pz = -2;
    g.update(TICK, idle);
    ok(g.combo === 1, "a hit resets the combo");
    for (let i = 0; i < COMBO_STEP; i++) inner(g).damage(inner(g).mk("tie", 0, 4, -60, { hp: 1 }), 1);
    for (let i = 0; i < 40 * (COMBO_WINDOW + 0.2); i++) g.update(TICK, idle);
    ok(g.combo === 1, "the combo lapses after COMBO_WINDOW without a kill");
}

section("8. Near miss: scraping past a catwalk scores and costs nothing");
{
    const g = new Game(1, { stage: "trench" });
    g.ents = g.ents.filter((e) => e.kind === "port");
    const ev: string[] = [];
    g.onEvent = (e) => ev.push(e);
    // Ship at y 4 (top edge 4.68): a bar 0.5 above clears the hit test but not the near-miss margin.
    inner(g).mk("catwalk", 0, g.ship.y + SHIP_R * 0.85 + 0.5, -6, { w: 0, h: 0.9, r: 0 });
    for (let i = 0; i < 20; i++) g.update(TICK, idle);
    ok(ev.filter((e) => e === "near").length === 1, `one near miss (${ev.join(",")})`);
    ok(g.shields === 6 && g.score === POINTS.near, `no shield lost, ${POINTS.near} points (score ${g.score})`);
}

section("9. Power node: from wave 5, destroying it slows the trench");
{
    for (let n = 0; n < 12; n++) {
        const nodes = (waveFor(n).surface ?? []).filter((i) => i.kind === "node").length;
        ok(nodes === (n + 1 >= 5 ? 1 : 0), `wave ${n + 1} power nodes ${nodes}`);
    }
    const g = new Game(4, { stage: "surface" });
    const node = g.ents.find((e) => e.kind === "node")!;
    ok(!!node && node.hp === 4, "the node takes four hits");
    inner(g).damage(node, 4);
    ok(g.nodeDown, "node destroyed");
    inner(g).setStage("trench");
    g.update(TICK, idle);
    ok(Math.abs(g.speed - g.wave.d.trenchSpeed * NODE_SLOW) < 1e-9, `trench slowed (${g.speed.toFixed(2)})`);
    g.load(5, "trench");
    g.update(TICK, idle);
    ok(Math.abs(g.speed - g.wave.d.trenchSpeed) < 1e-9, "the next wave's trench is full speed");
}

section("10. Wave modifiers from wave 10");
{
    const seen = new Set<string>();
    for (let n = 0; n < 120; n++) {
        const w = waveFor(n);
        if (n + 1 < 10) ok(w.mod === null, `wave ${n + 1} has no modifier`);
        if (w.mod) seen.add(w.mod);
        if (w.mod === "barrage") ok(w.d.fireEvery < difficulty(n).fireEvery, `wave ${n + 1} barrage fires more`);
    }
    ok(seen.size === 3, `all three modifiers appear (${[...seen].join(",")})`);
    const aces = [...Array(120).keys()].find((n) => waveFor(n).mod === "aces")!;
    const g = new Game(aces);
    for (let i = 0; i < 40 * 6 && !g.ents.some((e) => e.kind === "tie"); i++) g.update(TICK, idle);
    const tie = g.ents.find((e) => e.kind === "tie");
    ok(!!tie && tie.hp === 2, `ace TIEs take two hits (wave ${aces + 1})`);
}

section("11. Touch flight answers faster and flies quicker");
{
    const settle = (touch: boolean) => {
        const g = new Game(0, { touch });
        g.ents = [];
        let ticks = 0;
        while (g.ship.vx < VMAX_X * 0.9 && ticks < 100) (g.update(TICK, { x: 1, y: 0, fire: false, torpedo: false }), ticks++);
        return { ticks, top: g.ship.vx };
    };
    const keys = settle(false),
        touch = settle(true);
    ok(touch.ticks < keys.ticks, `touch reaches 90% speed sooner (${touch.ticks} vs ${keys.ticks} ticks)`);
    ok(touch.top > VMAX_X * 0.9, "touch reaches speed");
}

section("12. Shield cells: some dogfights carry one; flying through it gives a shield back");
{
    let withCell = 0;
    for (let n = 0; n < 120; n++) {
        const p = waveFor(n).pickup;
        if (n === 0) ok(p === null, "wave 1 has no shield cell");
        if (!p) continue;
        withCell++;
        ok(p.t > 0 && p.t < waveFor(n).d.spaceSeconds, `wave ${n + 1} cell appears during the dogfight`);
    }
    ok(withCell > 20 && withCell < 80, `some waves, not all, carry a cell (${withCell} of 120)`);
    const n = [...Array(120).keys()].find((k) => waveFor(k).pickup)!;
    const take = (shields: number) => {
        const g = new Game(n);
        g.shields = shields;
        g.ship.invuln = 1; // blinking after a hit: still collectable
        const ev: string[] = [];
        g.onEvent = (e) => ev.push(e);
        g.ents = [];
        inner(g).mk("pickup", g.ship.x, g.ship.y, -0.4, { r: 1.2 }).pz = -2;
        g.update(TICK, idle);
        return { g, ev };
    };
    const a = take(3);
    ok(a.g.shields === 4 && a.ev.includes("shield"), `a cell gives a shield back (got ${a.g.shields})`);
    const b = take(MAX_SHIELDS);
    ok(b.g.shields === MAX_SHIELDS && b.g.score === POINTS.pickup, `full shields: points instead (score ${b.g.score})`);
    const c = new Game(n);
    c.ents = [];
    const cell = inner(c).mk("pickup", c.ship.x, c.ship.y + 0.5, -30, { r: 1.2 });
    const laser = inner(c).mk("laser", c.ship.x, c.ship.y + 0.5, -26, { vz: -125, r: 0.35, hp: 1 });
    laser.pz = -20;
    c.update(TICK, idle);
    ok(!cell.dead, "lasers pass through a shield cell");
    // The autopilot (it flies the attract mode) picks a wave's cell up.
    const f = fly(n, 1);
    ok((f.events.pickup ?? 0) === 1, `the autopilot collects the wave's cell (${f.events.pickup ?? 0})`);
}

section("13. The local High scores table: best first, ties to the earlier run, the top ten kept");
{
    save.scores = [];
    ok(!localQualifies(0), "a zero score never makes the table");
    for (let i = 0; i < LOCAL_MAX + 2; i++) addLocalScore(`p${i}`, (i % 5) * 100 + 100, "Wave 1", `2026-01-${10 + i}`);
    ok(save.scores.length === LOCAL_MAX, `the table keeps the top ${LOCAL_MAX} (${save.scores.length})`);
    const sc = save.scores.map((r) => r.score);
    ok(sc.every((v, i) => i === 0 || sc[i - 1] >= v), `best first (${sc.join(" ")})`);
    ok(save.scores[0].username === "p4", `a tie goes to whoever got there first (${save.scores[0].username})`);
    ok(!localQualifies(sc[sc.length - 1]), "equalling the lowest score doesn't knock it off");
    ok(addLocalScore("x", 50, "Wave 1") === undefined, "too low a score isn't added");
    ok(addLocalScore("top", 9999, "Wave 9")?.username === "top" && save.scores[0].username === "top", "a new best goes to the top");
    ok(save.scores.length === LOCAL_MAX, "still ten after a new best");
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
