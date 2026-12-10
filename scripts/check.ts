/**
 * check — headless sanity checks for the pure game logic (no browser, no GPU).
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
 *   13. The local High scores table.
 *   14..20. Laser heat, the evasive roll, the clean-trench bonus, the hunter, per-wave stats, the
 *      daily challenge's seeds and best, and the threat test for fireballs on course.
 *   21..26. Trench chasers, the trench boost and its speed bonus, formations, medals, trench
 *      practice, and the daily ghost's track.
 *   27. Quality tiers: the settings table's budgets, and the GPU classifier on real renderer strings
 *      (desktops, laptops and phones / tablets up to about seven years old).
 *   28. Voxel meshing: only faces open to air, later boxes paint over earlier ones, glow kept apart.
 */
import { autopilot } from "../src/core/bot.ts";
import { difficulty, FIRST_CHASERS, FIRST_FORMATIONS, FIRST_HUNTERS, progress } from "../src/core/difficulty.ts";
import { Game } from "../src/core/game.ts";
import { BOOST_POINTS, BULLSEYE_TOL, CHASER_DWELL, CHASER_Z, COMBO_STEP, COMBO_WINDOW, HEAT_RESUME, HUNTER_DWELL, MAX_SHIELDS, NODE_SLOW, POINTS, FORMATION_MIN, type GameEvent, type Stage, type WaveStats } from "../src/core/rules.ts";
import { BOOST, ROLL_CD, ROLL_SECONDS, SHIP_R, TICK, VMAX_X } from "../src/core/physics.ts";
import { addLocalScore, addMedals, LOCAL_MAX, localQualifies, recordDaily, save } from "../src/store/local_scores.ts";
import { ACE_SECONDS, MARKSMAN_SHOTS, medalsFor } from "../src/core/medals.ts";
import { GHOST_STEP, decodeGhost, ghostAt, Recorder } from "../src/store/local_ghosts.ts";
import { dailySalt, freeRects, PORT_TOL, validateTrench, waveFor } from "../src/world/waves.ts";
import { classifyGpu, TIER_SETTINGS } from "../src/render/tier.ts";
import { voxelFaces } from "../src/render/voxel.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => {
    if (!cond) {
        failed++;
        console.error("  FAIL:", msg);
    }
};
const section = (s: string) => console.log("\n" + s);

section("1. Waves 1..120 generate and every trench is flyable, at the boost speed too");
for (let n = 0; n < 120; n++) {
    const w = waveFor(n);
    ok(validateTrench(w.trench.items, w.trench.port, w.d.trenchSpeed * BOOST, w.trench.length), `wave ${n + 1} trench validates`);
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
type Inner = { mk: Function; damage: Function; setStage: Function; portHit: Function; spawnGroup: Function; collide: Function };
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

section("14. Laser heat: held fire overheats, the guns lock, then come back once cooled");
{
    const held = (assist: number) => {
        const g = new Game(0, { assist });
        g.ents = [];
        let t = 0;
        while (!g.overheated && t < 20) (g.update(TICK, { ...idle, fire: true }), (t += TICK));
        return { g, t };
    };
    const { g, t } = held(0);
    ok(g.overheated && t > 2 && t < 4.5, `held fire overheats in about three seconds (${t.toFixed(2)} s)`);
    const shots = g.stats.shots;
    g.update(TICK * 4, { ...idle, fire: true });
    ok(g.stats.shots === shots, "overheated guns don't fire");
    let c = 0;
    while (g.overheated && c < 10) (g.update(TICK, idle), (c += TICK));
    ok(!g.overheated && g.heat <= HEAT_RESUME + 1e-9 && c > 0.5 && c < 2, `they come back once cooled (${c.toFixed(2)} s)`);
    ok(held(1).t >= 20, "with aim assist, held fire never overheats");
}

section("15. Evasive roll: fireballs pass through a rolling ship; then a cooldown");
{
    const g = new Game(0);
    g.ents = [];
    const x0 = g.ship.x;
    g.update(TICK, { ...idle, roll: 1 });
    ok(g.ship.roll > 0 && g.ship.x > x0 + 0.3, `the roll throws the ship sideways (${(g.ship.x - x0).toFixed(2)})`);
    const f = inner(g).mk("fireball", g.ship.x, g.ship.y, -0.4, { r: 0.55, vz: 30 });
    f.pz = -2;
    g.update(TICK, idle);
    ok(g.shields === 6, "a fireball passes through a rolling ship");
    for (let i = 0; i < 40 * ROLL_SECONDS; i++) g.update(TICK, idle);
    const x1 = g.ship.x;
    g.update(TICK, { ...idle, roll: -1 });
    ok(g.ship.roll === 0 && g.ship.x > x1 - 0.3, "no second roll during the cooldown");
    for (let i = 0; i < 40 * ROLL_CD; i++) g.update(TICK, idle);
    g.update(TICK, { ...idle, roll: -1 });
    ok(g.ship.roll > 0, "the roll is back after ROLL_CD");
}

section("16. Clean trench: a port hit without losing a shield in the run scores POINTS.clean");
{
    const run = (hurt: boolean) => {
        const g = new Game(0, { stage: "trench" });
        const ev: string[] = [];
        g.onEvent = (e) => ev.push(e);
        if (hurt) {
            const f = inner(g).mk("fireball", g.ship.x, g.ship.y, -0.4, { r: 0.55, vz: 30 });
            f.pz = -2;
            g.update(TICK, idle);
        }
        inner(g).portHit(g.ents.find((e) => e.kind === "port"));
        return ev;
    };
    ok(run(false).includes("clean"), "an untouched run is clean");
    ok(!run(true).includes("clean"), "a shield lost in the run spoils it");
}

section("17. The hunter: from wave FIRST_HUNTERS, worth POINTS.hunter, and it leaves if ignored");
{
    ok(waveFor(FIRST_HUNTERS - 2).hunter === null && !!waveFor(FIRST_HUNTERS - 1).hunter, `hunters from wave ${FIRST_HUNTERS}`);
    const g = new Game(FIRST_HUNTERS - 1);
    let spawned = false;
    g.onEvent = (e) => void (e === "hunter" && (spawned = true));
    for (let i = 0; i < 40 * 60 && !spawned; i++) g.update(TICK, idle);
    const h = g.ents.find((e) => e.hunter)!;
    ok(spawned && !!h && h.hp === 2, "the hunter joins the dogfight with two hit points");
    for (let i = 0; i < 40 * 10 && h.mode === 0; i++) g.update(TICK, idle); // flying in
    let left = 0;
    for (let i = 0; i < 40 * HUNTER_DWELL && h.mode !== 3; i++) {
        g.ship.y = 0.8; // far from its line: ignored
        g.update(TICK, idle);
        left += TICK;
    }
    ok(h.mode === 3 && left < HUNTER_DWELL * 0.75, `ignored, it leaves early (${left.toFixed(1)} s)`);
    const g2 = new Game(0);
    g2.ents = [];
    const pts: number[] = [];
    g2.onEvent = (e, d) => void (e === "kill" && pts.push(d.value ?? 0));
    const k = inner(g2).mk("tie", 0, 4, -40, { hp: 1, hunter: true });
    inner(g2).damage(k, 1);
    ok(pts[0] === POINTS.hunter, `a hunter kill is worth ${POINTS.hunter} (${pts[0]})`);
}

section("18. Per-wave stats for the wave-complete card");
{
    const g = new Game(1, { god: true });
    let atClear: WaveStats | undefined;
    let kills = 0;
    g.onEvent = (e) => {
        if (e === "kill") kills++;
        if (e === "clear") atClear = { ...g.stats };
    };
    for (let i = 0; i < 40 * 60 * 3 && !atClear; i++) g.update(TICK, autopilot(g));
    const st = atClear!;
    ok(!!st && st.shots > 0 && st.hits > 0 && st.hits <= st.shots, `shots and hits counted (${st?.hits}/${st?.shots})`);
    ok(!!st && st.kills > 0 && st.kills <= kills && st.start === 0, `kills counted (${st?.kills} of ${kills} kill events)`);
    for (let i = 0; i < 40 * 4 && g.n === 1; i++) g.update(TICK, autopilot(g));
    ok(g.n === 2 && g.stats.shots === 0 && g.stats.start === g.score, "the next wave starts fresh stats");
}

section("19. Daily challenge: new layouts every day, every trench flyable, a best per day");
{
    const day = dailySalt(new Date(Date.UTC(2026, 11, 4)));
    ok(day === 20261204, `the salt is the UTC date (${day})`);
    for (let d = 0; d < 5; d++)
        for (let n = 0; n < 12; n++) {
            const w = waveFor(n, day + d);
            ok(validateTrench(w.trench.items, w.trench.port, w.d.trenchSpeed, w.trench.length), `day ${d} wave ${n + 1} validates`);
        }
    ok(JSON.stringify(waveFor(3, day).trench) !== JSON.stringify(waveFor(3).trench), "a daily wave differs from the campaign's");
    ok(waveFor(3, day).d.trenchSpeed === waveFor(3).d.trenchSpeed, "at the same difficulty");
    save.daily = { day: 0, best: 0 };
    ok(recordDaily(day, 500) && !recordDaily(day, 400) && save.daily.best === 500, "the day's best only rises");
    ok(recordDaily(day + 1, 100) && save.daily.best === 100, "a new day starts again");
    const g = new Game(0, { god: true, salt: day });
    for (let i = 0; i < 40 * 60 * 6 && g.n < 1; i++) g.update(TICK, autopilot(g));
    ok(g.n === 1 && g.wave === waveFor(1, day), "a daily run flies its own waves");
}

section("20. Threats: a fireball aimed at the ship is on course; one wide of it isn't");
{
    const g = new Game(0);
    g.ents = [];
    const aimed = inner(g).mk("fireball", g.ship.x, g.ship.y, -30, { r: 0.55, vz: 30 });
    const wide = inner(g).mk("fireball", g.ship.x + 6, g.ship.y, -30, { r: 0.55, vz: 30 });
    const far = inner(g).mk("fireball", g.ship.x, g.ship.y, -120, { r: 0.55, vz: 30 });
    ok(g.onCourse(aimed) && !g.onCourse(wide) && !g.onCourse(far), "only the close, aimed fireball is a threat");
}

section("21. Trench chasers: from FIRST_CHASERS they drop in behind, fire forward, and break off");
{
    ok(waveFor(FIRST_CHASERS - 2).chasers === null && !!waveFor(FIRST_CHASERS - 1).chasers, `chasers from wave ${FIRST_CHASERS}`);
    const n = FIRST_CHASERS - 1;
    const g = new Game(n, { stage: "trench" });
    g.ents = []; // no obstacles, and no port: the run doesn't end before they break off
    const ev: string[] = [];
    g.onEvent = (e, d) => ev.push(e === "chaser" ? `chaser${d.value}` : e);
    for (let i = 0; i < 40 * 60 && !ev.includes(`chaser${g.wave.chasers!.count}`); i++) g.update(TICK, idle);
    const ch = g.ents.filter((e) => e.mode === 4);
    ok(ch.length === g.wave.chasers!.count && ch.every((e) => e.z === CHASER_Z), `${ch.length} chasers sit behind the ship`);
    // Their shots come from behind and hit a ship that holds still.
    for (let i = 0; i < 40 * 4 && g.shields === 6; i++) g.update(TICK, idle);
    ok(g.shields < 6, `a chaser's shot hits from behind (shields ${g.shields})`);
    const rear = inner(g).mk("fireball", g.ship.x, g.ship.y, 0.4, { r: 0.55, mode: 1, vz: -26 });
    rear.pz = 1.1;
    ok(g.onCourse(rear), "a shot from behind counts as on course");
    for (let i = 0; i < 40 * (CHASER_DWELL + 1) && !ev.includes("chaser0"); i++) g.update(TICK, idle);
    ok(ev.includes("chaser0") && !g.ents.some((e) => e.mode === 4), "they break off after CHASER_DWELL");
    const r = new Game(n, { stage: "trench" });
    r.ents = [];
    r.update(TICK, { ...idle, roll: 1 });
    const f = inner(r).mk("fireball", r.ship.x, r.ship.y, 0.4, { r: 0.55, mode: 1, vz: -26 });
    f.pz = 1.1;
    r.update(TICK, idle);
    ok(r.shields === 6, "a roll lets a chaser's shot pass through");
}

section("22. Trench boost: BOOST x the speed while held, and a speed bonus with the port hit");
{
    const g = new Game(2, { stage: "trench" });
    g.update(TICK, idle);
    const base = g.speed;
    g.update(TICK, { ...idle, boost: true });
    ok(Math.abs(g.speed - base * BOOST) < 1e-9 && g.boosting, `boosted ${g.speed.toFixed(1)} vs ${base.toFixed(1)}`);
    for (let i = 0; i < 40 * 2 - 1; i++) g.update(TICK, { ...idle, boost: true });
    const pts: number[] = [];
    g.onEvent = (e, d) => void (e === "speed" && pts.push(d.value ?? 0));
    inner(g).portHit(g.ents.find((e) => e.kind === "port"));
    ok(pts[0] === Math.round((2 * BOOST_POINTS) / 50) * 50, `two seconds boosted pays ${pts[0]}`);
    const s = new Game(2, { stage: "space" });
    s.update(TICK, { ...idle, boost: true });
    ok(!s.boosting, "no boost outside the trench");
}

section("23. Formations: pincers and columns from FIRST_FORMATIONS; downing one whole pays a bonus");
{
    const pats = new Set<string>();
    for (let n = 0; n < 120; n++)
        for (const gr of waveFor(n).groups) {
            if (gr.pattern === "pincer" || gr.pattern === "column") {
                pats.add(gr.pattern);
                ok(n + 1 >= FIRST_FORMATIONS && gr.count >= 3, `wave ${n + 1}: ${gr.pattern} of ${gr.count}`);
            }
        }
    ok(pats.size === 2, `both new patterns appear (${[...pats].join(",")})`);
    const g = new Game(5);
    g.ents = [];
    inner(g).spawnGroup({ t: 0, kind: "tie", count: 4, x: 0, y: 4, pattern: "pincer" });
    const xs = g.ents.map((e) => Math.sign(e.x));
    ok(xs.filter((s) => s < 0).length === 2 && xs.filter((s) => s > 0).length === 2, `a pincer comes from both sides (${xs.join(",")})`);
    const ev: [string, number][] = [];
    g.onEvent = (e, d) => void ev.push([e, d.value ?? 0]);
    for (const e of [...g.ents]) inner(g).damage(e, 1);
    const fm = ev.filter(([e]) => e === "formation");
    ok(fm.length === 1 && fm[0][1] >= POINTS.formation * 4, `a whole formation pays (${fm[0]?.[1]})`);
    ok(g.stats.formations === 1, "and is counted for the medals");
    inner(g).spawnGroup({ t: 0, kind: "tie", count: FORMATION_MIN, x: 0, y: 4, pattern: "line" });
    const left = g.ents.filter((e) => !e.dead);
    left[0].dead = true; // one gets away
    ev.length = 0;
    for (const e of left.slice(1)) inner(g).damage(e, 1);
    ok(!ev.some(([e]) => e === "formation"), "no bonus when one gets away");
}

section("24. Medals from a wave's stats");
{
    const base: WaveStats = { shots: 0, hits: 0, kills: 0, near: 0, bestCombo: 1, shieldsLost: 1, start: 0, formations: 0, force: false, hunterKill: -1 };
    ok(medalsFor(base).length === 0, "nothing for an ordinary wave");
    ok(medalsFor({ ...base, shieldsLost: 0 }).includes("untouched"), "untouched: no shield lost");
    ok(medalsFor({ ...base, shots: MARKSMAN_SHOTS, hits: MARKSMAN_SHOTS }).includes("marksman"), "marksman: a high hit rate");
    ok(!medalsFor({ ...base, shots: 4, hits: 4 }).includes("marksman"), "but not on a handful of shots");
    ok(medalsFor({ ...base, hunterKill: ACE_SECONDS - 1 }).includes("ace") && !medalsFor({ ...base, hunterKill: ACE_SECONDS + 1 }).includes("ace"), "ace: the hunter, fast");
    ok(medalsFor({ ...base, force: true }).includes("force") && medalsFor({ ...base, formations: 2 }).includes("leader"), "the Force and flight leader");
    save.medals = {};
    addMedals(["ace", "ace", "force"]);
    ok(save.medals.ace === 2 && save.medals.force === 1, "medals are counted in the save");
    const g = new Game(0, { stage: "trench" });
    inner(g).portHit(g.ents.find((e) => e.kind === "port"));
    ok(g.stats.force, "a Force port hit is recorded in the stats");
}

section("25. Trench practice: hits cost nothing, and the same trench comes round again");
{
    const g = new Game(3, { stage: "trench", practice: true });
    const ev: string[] = [];
    g.onEvent = (e) => ev.push(e);
    const f = inner(g).mk("fireball", g.ship.x, g.ship.y, -0.4, { r: 0.55, vz: 30 });
    f.pz = -2;
    g.update(TICK, idle);
    ok(ev.includes("hit") && g.shields === 6, "a hit flashes but costs no shield");
    inner(g).portHit(g.ents.find((e) => e.kind === "port"));
    for (let i = 0; i < 40 * 12 && g.stage !== "trench"; i++) g.update(TICK, idle);
    ok(g.n === 3 && g.stage === "trench", `the same wave's trench again (wave ${g.n + 1}, ${g.stage})`);
}

section("26. The daily ghost: a recorded track plays back, and a restarted wave cuts it");
{
    const rec = new Recorder();
    for (let t = 0; t < 3; t += TICK) rec.push(0, t, Math.sin(t) * 8, 4 + Math.cos(t) * 3);
    const tr = decodeGhost(rec.track(20261204));
    const at = { x: 0, y: 0 };
    ok(ghostAt(tr, 0, 1.23, at) && Math.abs(at.x - Math.sin(1.23) * 8) < 0.1 && Math.abs(at.y - (4 + Math.cos(1.23) * 3)) < 0.05, `the ghost follows the path (${at.x.toFixed(2)}, ${at.y.toFixed(2)})`);
    ok(!ghostAt(tr, 0, 5, at) && !ghostAt(tr, 1, 0, at), "and ends where the track does");
    rec.push(0, 1, 0, 1); // the wave restarted
    const cut = decodeGhost(rec.track(1));
    ok(cut[0].length === (Math.floor(1 / GHOST_STEP) + 1) * 2, `a restart cuts the track back (${cut[0].length / 2} samples)`);
}

section("27. Quality tiers: budgets, and the GPU classifier on real renderer strings");
{
    const order = ["high", "mobile-high", "mid", "low"] as const;
    for (const k of ["mobile-high", "mid", "low"] as const) ok(TIER_SETTINGS[k].maxFps === 60, `${k} caps at 60 fps (phones, tablets)`);
    for (let i = 0; i < order.length; i++) {
        const s = TIER_SETTINGS[order[i]];
        // A 1080p-class screen fits every tier at a 1x ratio, and nothing grows as tiers get cheaper.
        ok(s.maxPixels >= 1280 * 1000 && s.idleFps > 0 && (s.maxFps === 0 || s.idleFps < s.maxFps), `${order[i]}: pixel budget and idle rate`);
        ok(s.buildMs > 0 && s.skyOctaves >= 3 && s.skyOctaves <= 5, `${order[i]}: build budget and sky detail`);
        if (i) {
            const p = TIER_SETTINGS[order[i - 1]];
            ok(s.maxPixels <= p.maxPixels && s.shotLights <= p.shotLights && s.msaa <= p.msaa && s.skyOctaves <= p.skyOctaves && (p.lens || !s.lens) && (p.engineLight || !s.engineLight), `${order[i]} costs no more than ${order[i - 1]}`);
        }
    }
    const t = (renderer: string, mobile = false, cores = 8, memGB?: number) => classifyGpu({ renderer, mobile, cores, memGB });
    const cases: [string, ReturnType<typeof t>, string][] = [
        // Desktops and laptops.
        [t("ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)"), "high", "RTX 4070"],
        [t("ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11)"), "high", "GTX 1650 (2019)"],
        [t("ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti Direct3D11)"), "mid", "GTX 1050 Ti (entry discrete)"],
        [t("ANGLE (NVIDIA, NVIDIA GeForce MX250 Direct3D11)"), "mid", "MX250 (2019 laptop)"],
        [t("Apple M1"), "high", "Apple M1"],
        [t("Apple GPU", false, 8), "high", "Safari on Apple Silicon"],
        [t("Apple GPU", false, 4), "mid", "Safari on an Intel Mac"],
        [t("ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)"), "mid", "Iris Xe"],
        [t("ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics Direct3D11)"), "mid", "Vega 8 (2018-19 Ryzen laptop)"],
        [t("ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)"), "low", "UHD 620 (2017-19 laptop)"],
        [t("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))"), "low", "SwiftShader"],
        [t("ANGLE (NVIDIA GeForce RTX 3060)", false, 8, 2), "low", "2 GB RAM"],
        // Phones and tablets.
        [t("Apple GPU", true, 4), "mobile-high", "any iPad / iPhone (Safari masks the model)"],
        [t("Adreno (TM) 730", true), "mobile-high", "Galaxy S22 / S22 Ultra (Snapdragon)"],
        [t("Samsung Xclipse 920", true), "mobile-high", "Galaxy S22 / S22 Ultra (Exynos)"],
        [t("Mali-G710", true), "mobile-high", "Pixel 7 class"],
        [t("Adreno (TM) 640", true), "mid", "Galaxy S10 (2019, Snapdragon)"],
        [t("Mali-G76", true), "mid", "Galaxy S10 (2019, Exynos)"],
        [t("Adreno (TM) 618", true), "low", "budget 2019-20"],
        [t("Mali-G52", true), "low", "Mali-G52"],
        [t("PowerVR Rogue GE8320", true), "low", "PowerVR (budget MediaTek)"],
    ];
    for (const [got, want, what] of cases) ok(got === want, `${what}: ${want} (got ${got})`);
}

section("28. Voxel meshing: faces open to air only, later boxes paint over, glow apart");
{
    // Two cubes side by side share a face: 10 faces of 2 triangles, 3 vertices each.
    const pair = voxelFaces([[0, 0, 0, 2, 1, 1, 0x808080]]);
    ok(pair.solid.pos.length === 10 * 6 * 3 && !pair.glow.pos.length, `a 2x1x1 box has 10 faces (${pair.solid.pos.length / 18})`);
    // A 3x3x3 block hides its centre: only the outer 54 faces, wherever the boxes overlap.
    const block = voxelFaces([
        [0, 0, 0, 3, 3, 3, 0x808080],
        [1, 1, 1, 1, 1, 1, 0x404040],
    ]);
    ok(block.solid.pos.length === 54 * 18, `a 3x3x3 block has 54 faces (${block.solid.pos.length / 18})`);
    // A later glowing box repaints: the painted voxel moves to the glow set, at its HDR strength.
    const lit = voxelFaces([
        [0, 0, 0, 2, 1, 1, 0x808080],
        [1, 0, 0, 1, 1, 1, 0xff0000, 2],
    ]);
    ok(lit.solid.pos.length === 5 * 18 && lit.glow.pos.length === 5 * 18 && lit.glow.col[0] === 2, "a later glow box paints over");
    // Negative coordinates (models centre on the origin).
    ok(voxelFaces([[-5, -3, -2, 1, 1, 1, 0x808080]]).solid.pos.length === 6 * 18, "a cube at negative coordinates");
}

section("29. Bullseye and roll dodges: a centred torpedo pays a bonus; rolling through a shot is a close call");
{
    const shot = (dx: number) => {
        const g = new Game(0, { stage: "trench" });
        const ev: string[] = [];
        g.onEvent = (e) => ev.push(e);
        const p = g.ents.find((e) => e.kind === "port")!;
        const t = inner(g).mk("torpedo", p.x + dx, p.y, p.z);
        t.pz = p.z + 1;
        inner(g).collide();
        return ev;
    };
    const centre = shot(0),
        edge = shot((BULLSEYE_TOL + PORT_TOL) / 2);
    ok(centre.includes("port") && centre.includes("bullseye"), "a centred torpedo is a bullseye");
    ok(edge.includes("port") && !edge.includes("bullseye"), "a hit outside BULLSEYE_TOL is a plain hit");
    const g = new Game(0, { stage: "trench" });
    g.ents = [];
    const near: string[] = [];
    g.onEvent = (e, d) => void (e === "near" && near.push(d.kind ?? ""));
    g.update(TICK, { ...idle, roll: 1 });
    const f = inner(g).mk("fireball", g.ship.x, g.ship.y, -0.4, { r: 0.55, vz: 30 });
    f.pz = -2;
    const score = g.score;
    for (let i = 0; i < 3; i++) g.update(TICK, idle);
    ok(g.shields === 6 && near.length === 1 && near[0] === "fireball", `a roll through a fireball dodges it once (${near.length})`);
    ok(g.score > score && g.stats.near === 1, "the dodge scores and counts as a close call");
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
