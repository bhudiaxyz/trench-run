# Trench Run: design

A browser game in TypeScript, Vite and three.js: a voxel, pixel-art homage to the 1983 vector arcade
game *Star Wars*. Fly a dogfight against TIE fighters, skim the Death Star's surface, then fly the
trench and fire a proton torpedo into the exhaust port. Then do it again, harder.

It is an unofficial fan project: all art is procedural voxels and all sound is synthesised in the
browser, with no Lucasfilm assets.

## Contents

1. [Goals](#1-goals)
2. [The phases of the original, and where they live](#2-the-phases-of-the-original-and-where-they-live)
3. [Architecture](#3-architecture)
4. [Reuse map](#4-reuse-map)
5. [Flight](#5-flight)
6. [Coordinates and time](#6-coordinates-and-time)
7. [Procedural waves](#7-procedural-waves)
8. [Game rules](#8-game-rules)
9. [Input](#9-input)
10. [Rendering](#10-rendering)
11. [Palette and sectors](#11-palette-and-sectors)
12. [Voxel models](#12-voxel-models)
13. [Backdrop](#13-backdrop)
14. [Terrain](#14-terrain)
15. [Effects](#15-effects)
16. [Audio](#16-audio)
17. [UI, menus and progress](#17-ui-menus-and-progress)
18. [Quality tiers](#18-quality-tiers)
19. [Checks and tooling](#19-checks-and-tooling)

## 1. Goals

- **Faithful phases.** The structure of the 1983 game, as described at
  <https://en.wikipedia.org/wiki/Star_Wars_(1983_video_game)>: see section 2.
- **A modern twist, with better fidelity.** Where the original drew green-white wireframes, Trench Run
  builds everything from voxel cubes with HDR neon glow and bloom, a procedural nebula sky, a
  voxel planet and Death Star, voxel explosions, a chase camera with banking, and a collision
  warning that glows red on whatever is on your line.
- **Play first.** The backdrop is subdued (a dim nebula, a dimmed Death Star) and far objects fade
  into a dark distance, so the eye stays on the play plane.
- **Phone first.** Desktop, tablet and especially phones: an analog touch stick, fire and torpedo
  buttons, a layout that leaves the thumbs off the action, and a quality governor.
- **Reuse.** As much of Mayhem Miner (voxel rigs, palette and seeded generation, splash, menu, input,
  tiers, audio) and voxel-planet (sky shader, Solar System palettes, noise) as fits.

## 2. The phases of the original, and where they live

| 1983 game | Trench Run |
| --- | --- |
| **Space (dogfight).** Survive a set time against TIE fighters and Darth Vader. Enemy fire is fireballs; you can shoot them. | Stage `space`: timed (26 to 44 s by wave). TIE fighters, from wave 4 interceptors, from wave 6 bombers, and the Dark Lord (4 hits) with two wingmen mid-fight. Fireballs are shootable. |
| **Approach.** The Death Star's grid spells "MAY THE FORCE BE WITH YOU" (odd waves) or the developers' names (even waves). | Stage `approach`: the Death Star looms, voxel letters spell the message (odd waves the classic line, even waves a pilot's line in the spirit of the films), and you dive onto its equator as the surface plating materialises over it. |
| **Surface.** Omitted in wave 1. Wave 2: artillery bunkers. Wave 3 on: laser towers that rise. Bonus for destroying every turret. | Stage `surface`, as described, and a 10,000-point bonus for destroying every turret. Lasers dive to the ground so ground targets are hittable from any height. |
| **Trench.** Obstacles from wave 2, more later. Fire a proton torpedo at the exhaust port. A hit destroys the Death Star and awards a bonus shield (max six). A miss loses a shield and the trench is flown again. "Use the Force": hit without having fired. | Stage `trench`: catwalks from wave 2, wall guns from 3, gates from 4, pillars from 6, seeker mines from 8. Torpedo lock brackets. Hit: bonus shield, 25,000 points, and 10,000 more for the Force. Miss: stage `miss`, a shield lost, trench restarts. |
| **Six shields.** A hit with none left ends the game. | The same. Pips in the HUD; a hit at zero ends the run. |
| **Repeat, harder.** | Stage `boom`: the Death Star explodes (`BOOM_SECONDS`), then a `BOOM_HOLD` pause on "Wave N complete" (the `clear` event, the wave bonus) before the next wave. `difficulty(n)` climbs in bands of five waves (section 7). |

## 3. Architecture

```
core/    pure rules, no DOM, no three.js (runs headless under Node)
  game.ts        the simulation: stages, entities, collisions, shields, scoring, events
  rules.ts       the shared types (Stage, Ent, GameEvent, WaveStats), timings, POINTS and tuning
  medals.ts      per-wave medals from the wave's stats
  physics.ts     fixed tick, ship movement, flight bounds, the roll and the boost
  difficulty.ts  per-wave knobs in bands
  palette.ts     sectors, colours (pure: HSL to hex done here)
  names.ts       wave names, approach messages
  bot.ts         autopilot: the title-screen attract mode and the tests' pilot
  math.ts        clamp, lerp, smooth and the seeded rng; noise3.ts Perlin fBm
world/waves.ts   procedural generation and the trench validator
render/          three.js (reads the Game, never writes it)
  view.ts        scene orchestration: renderer, composer, sector, events, backdrop, build-ahead; its parts:
                 camera.ts (chase camera, dives), player.ts (the X-wing, shadow, shell, ghost, reticle),
                 cast.ts (entity models, pools, collision warnings), shots.ts (lasers, fireballs, torpedo, lights)
  voxel.ts       the voxel mesher, rig helpers, material helpers, instanced() and cubesMesh()
  models.ts      the roster (craft) and MODELS registry; hazards.ts turrets, pickup, shots, obstacles
  backdrop.ts    sky shader, planet, voxel text, dust; deathstar.ts the station and its explosion
  terrain.ts     surface and trench; preview.ts How-to turntables; tier.ts quality
fx/              effects.ts (voxel explosions), audio.ts (WebAudio synth)
player/          input.ts (keyboard, touch stick and buttons, gamepads), device.ts (isTouch and
                 REDUCED_MOTION media queries, safe headless)
ui/              hud.ts, menu.ts, screens.ts (How to play, Wave select, Medals, pause), options.ts,
                 feedback.ts (events to HUD), threats.ts (threat markers), targeting.ts (the trench's
                 range readout), results.ts (the wave card), scores.ts (High scores, Hall of Fame, the
                 name prompt)
store/           persistence: local_scores.ts (localStorage progress, options, High scores, daily best,
                 medals), local_ghosts.ts (the daily challenge's best run, flown again as a ghost),
                 remote_scores.ts (the online Hall of Fame over Supabase's REST API; game-agnostic;
                 db/high_scores.sql)
main.ts          composition root: state, run flow, the frame loop, input wiring
```

One-way data flow: `main.ts` feeds `Input` into `Game.update`, the Game emits events, and `View`,
HUD, effects and audio read its state. The simulation is fixed-step (40 Hz); the view interpolates
by `game.alpha`, so play is identical on any refresh rate.

## 4. Reuse map

| From | What was reused or adapted |
| --- | --- |
| Mayhem Miner | `voxelFaces` and `part()` (voxel mesher and joint rigs), the Pip rig, seeded generation (`n * 7919 + 1337`, generate-and-test with a solver), difficulty bands, `generatedTheme` hue stepping, splash, menu, sheets, carousels, pause, intro card, HUD style, tiers and the Governor, HDR composer and bloom, effects approach, chiptune synth, input split (keys, nipplejs, pads), preview turntables, smoke test, workflow. |
| voxel-planet | The Milky Way and nebula fBm GLSL (now pixelated and posterised), Solar System palettes (the twelve sectors), `Noise3`, voxel planet shells, the idea of one sky per world. |
| thrust-force | Project layout, tier detection, menu and splash patterns, the `check` script style, and the layered explosion (ember-ramp cubes, additive spark particles, additive shockwave rings) blended into the Death Star's finale. |
| KR48VR/deathstar-trench-run | Obstacles that glow red on a collision course, a ticking proximity warning, and the "use the Force" finale. |
| PhiloLabs/fable51-worlds | The ambition: procedural spacecraft, station geometry, stars, lasers and explosions, all generated. |

## 5. Flight

The ship flies on a flat plane: x across, y up, z = 0. The world rushes toward it along +z; things spawn at
negative z (about -150 for enemies, farther for ground and trench things). The input is two analog axes;
velocity eases toward `input * VMAX` (10 across, 8 up), so a nudge is a nudge and a push is quick.
On touch screens the ship answers much faster (`ACCEL_TOUCH` 26 against 9: 90% of the target speed
in about 0.09 s) and flies 30% quicker (`TOUCH_SPEED`), and the stick reaches full speed at 45% of
its travel (`FULL` in `player/input.ts`): a thumb on a small stick can't feather like a key. The
validator assumes 72% of the keyboard speed, so the touch profile never makes a trench harder to prove.
The flight box is `x in +-9, y in 0.8..7.2` in the open, narrowing to `+-4.4` once the trench walls
close round (`Game.boundX`, eased, starting 70 units before the entrance). The camera sits behind
(chase) or at the canopy (cockpit) and widens its field of view on tall screens so the whole box fits.

**Evasive roll.** `Input.roll` (-1 or 1) starts `ROLL_SECONDS` (0.42 s) of sideways flight at
`ROLL_SPEED` (1.7) times top speed, then `ROLL_CD` (1.4 s) before the next. Fireballs pass through a
rolling ship, and one that would have hit scores a close call ("Dodged", `POINTS.near` times the combo,
once per fireball: `Ent.dodged`); obstacles, fighters and mines still hit. The validator ignores rolls, so they only add routes.

**Boost.** Holding `Input.boost` in the trench runs it at `BOOST` (1.25x). The validator proves every
trench at that speed (a slower run only has more time), which left every campaign layout unchanged:
all 120 already passed at 1.3x. Each second boosted in a trench attempt scores `BOOST_POINTS` (600)
with the port hit (the `speed` event).

## 6. Coordinates and time

World units: the ship is about 2.7 wide; the trench inner walls are at +-6. One voxel is 1/8 unit.
`TICK = 1/40 s`. Every entity stores its previous position for render interpolation.

## 7. Procedural waves

`waveFor(n)` (`world/waves.ts`) is seeded, so a wave is the same everywhere. It builds a dogfight
schedule (spawn groups with patterns), the surface's turrets, and the trench.

**The validator** is this project's counterpart to Mayhem Miner's solver. A trench is only accepted if a
route exists. It walks the blockers in order, keeping the places the ship could be as rectangles. Each
step it grows them by how far the ship can fly in the time available (using 72% of top speed across and
70% up, so it is conservative), then intersects with the blocker's free space (below or above a catwalk,
the window of a gate, either side of a pillar). An empty set means no route. After the last blocker the
ship must be able to line up with the port. Generation retries with new seeds, then falls back to a clear
trench. `scripts/check.ts` validates waves 1 to 120.

**Difficulty** (`core/difficulty.ts`) climbs in bands of five waves to wave 50, with a creep inside each
band: TIE fire rate, fireball speed and homing (from wave 6), dogfight length and group size, turret
counts, trench length, speed and obstacle counts. Bands are named Recruit, Cadet, Wingman, Veteran, Ace,
Elite, Commander, Legend, Master, Mayhem. New enemies and obstacles arrive one at a time (`FIRST_*`).

**Power node and modifiers.** From wave 5 (`FIRST_NODES`) the surface run carries one power node at
its midpoint, placed across from its nearest turret. From wave 10 (`FIRST_MODIFIERS`) a seeded 60% of
waves get a modifier (`Wave.mod`): `ion` (the view's fog far plane drops to `ION_FAR`, 115), `aces`
(dogfight groups at 60% size, every fighter one hit tougher) or `barrage` (`fireEvery` x 0.8). The
intro card names it. Neither touches the trench, so the validator is unaffected.

**Hunter.** From wave 4 (`FIRST_HUNTERS`, its own random stream) every dogfight has one hunter
(`Wave.hunter`): a TIE at `HUNTER_SPEED` (1.35x) with two hit points, worth `POINTS.hunter` (4,000).
It jinks off the ship's line when it is in your sights, and leaves after `HUNTER_DWELL` (8 s), its
stay running down `HUNTER_IGNORED` (2x) as fast while you are not chasing it.

**Daily challenge.** `waveFor(n, salt)`: salt 0 is the campaign (its seeds unchanged); the daily
challenge passes `dailySalt()`, the UTC date as yyyymmdd, so every player gets the same new layouts
that day at the campaign's difficulty. Each generated trench still goes through the validator.

**Formations.** Spawn patterns are line, vee, swarm and stack, and from wave 3 (`FIRST_FORMATIONS`,
own stream) 40% of groups of three or more fly as a `pincer` (each half from its own side, wide) or
a `column` (one behind another, 9 apart, so they attack in turn). Every group of `FORMATION_MIN` (3)
or more is a formation: shooting all of it down pays `POINTS.formation` (750) per fighter, times the
combo (the `formation` event). One that gets away (or is rammed) spoils it.

**Trench chasers.** From wave 7 (`FIRST_CHASERS`, own stream; three from wave 16) fighters drop in
behind the ship 30-50% of the way down the trench (`Wave.chasers`). They sit at `CHASER_Z` (13),
behind the camera and inside the cull line, shadow the ship, and fire forward (`Ent.mode` 4; their
shots are fireballs with mode 1, which neither home nor ride the world) for `CHASER_DWELL` (9 s),
then break off. They can't be shot: jink or roll. The view gives them no model (on a tall phone the
pulled-back camera would put one in the foreground) and draws their shots only once past the camera;
`ui/threats.ts` marks each with a red chevron above the bottom bar, blinking just before it fires.
The validator is unaffected (they are not obstacles).

## 8. Game rules

See `core/game.ts` for the full header (its types and constants are in `core/rules.ts`). Highlights: six shields, 1.5 s of grace after a hit; lasers
are spent on hit and stopped by bars, gates and pillars; fireballs are shootable (33 points); the
torpedo magnetises toward the port if you fired lined up, and hits within `PORT_TOL`; a missed
torpedo or flying past the port costs a shield and restarts the trench; a hit at zero shields
starts a 2.4 s death pause, then game over. A port hit starts `boom`: 7.6 s of explosion (long enough to savour), then the
`clear` event (wave bonus, "Wave N complete") and a 2.8 s pause before the next wave. Scoring: TIE 1000, interceptor 1500, bomber 2000, Dark Lord
5000, bunker 250, tower 500, power node 1500, wall gun 200, mine 150, near miss 100, port 25,000,
Force 10,000, all turrets 10,000, wave clear 2500.

**Combo.** Each kill (fireballs included) restarts a `COMBO_WINDOW` (2.5 s) chain; every
`COMBO_STEP` (3) kills in a chain raise the multiplier, to `COMBO_MAX` (x4). It multiplies kill and
near-miss points, and resets when a shield is lost or the chain lapses. **Near miss:** a trench
obstacle that crosses the ship's plane without a hit, but within `NEAR_MARGIN` (0.9) of one, scores
once. **Power node:** four hits, not a turret (it doesn't count toward the all-turrets bonus);
destroying it sets `nodeDown`, and that wave's trench (and miss and boom) run at `NODE_SLOW` (0.85).
A slower trench gives the ship more time, so every validated route stays flyable.

**Shield cells.** From wave 2 (`FIRST_PICKUPS`) a seeded 40% of waves (`PICKUP_CHANCE`, on its own
random stream so nothing else a wave generates changed) carry one shield cell (`Wave.pickup`): it
appears 35-70% of the way through the dogfight at a reachable spot and drifts in at `PICKUP_SPEED`
(30) with a gentle bob. Flying through it (within `PICKUP_R` 1.2 of the ship's radius) gives a
shield back, to the six maximum, or `POINTS.pickup` (2,500) when full. It is collected even while
the ship blinks after a hit, lasers pass through it, and it is gone when the dogfight ends. The
autopilot goes for one close ahead, so the attract mode shows it. Its glow is unlit, so the model
gets its depth from per-voxel tone (deep blue on the lower back to pale ice at the lit centre).

**Victory line.** When the torpedo goes in, a large hollow-gold cheer (`victoryLine(n)` in
`core/names.ts`, one per wave in turn) shows on its own HUD line (`#h-cheer`) above the status
messages, which the port, Force and bonus-shield events overwrite on the same tick.

**Laser heat.** Each volley adds `HEAT_SHOT` (0.12; x `HEAT_ASSIST`, 0.6, with aim assist on), and
heat cools at `HEAT_COOL` (0.55 a second). At 1 the guns lock (`overheat` event) until heat falls to
`HEAT_RESUME` (0.45), about a second. Held fire without assist overheats in about three seconds; with
assist it never does, so touch play (assist and auto-fire on by default) is unaffected. The autopilot
lets go at 0.85.

**Clean run.** A port hit in a trench attempt that lost no shield scores `POINTS.clean` (5,000), on top
of the port and any Force bonus.

**Bullseye.** A torpedo within `BULLSEYE_TOL` (40% of `PORT_TOL`, each axis) of the port's centre scores
`POINTS.bullseye` (5,000) with the hit.

**Wave stats.** `Game.stats` (`WaveStats`) counts each wave's bolts fired and hits, kills, close calls,
best combo, shields lost, formations downed, the Force bonus, the seconds from the hunter's arrival to
its kill and the score it started from; `load()` starts it fresh. `ui/results.ts` shows it in the
wave-complete pause.

**Medals** (`core/medals.ts`, from the wave's stats): Untouched (no shield lost), Marksman
(`MARKSMAN_RATE` 60% of at least `MARKSMAN_SHOTS` 30 bolts hit), Ace (the hunter down within
`ACE_SECONDS`, 7, of arriving), The Force, and Flight leader (`LEADER_FORMATIONS`, 2, formations
downed). The wave card lists the wave's; `save.medals` counts them (not in trench practice), and the
Medals sheet shows each with how to earn it.

**Trench practice** (`GameOpts.practice`): a reached wave's trench, from its entrance. A hit flashes
and spoils the clean run but costs no shield; each port hit plays the finale and flies the same
trench again. Nothing is recorded (best, reached, medals, scores).

**Aim assist** (`Game.assist`, 0..1): when a target (fighter, turret, node, wall gun or mine) sits
within `ASSIST_CONE` (0.09, as |offset| / distance) of the ship's line, between 6 and 110 ahead, each
bolt gets a sideways velocity toward where it will meet the target, scaled by `assist x (1 - 0.5 x
progress)`. Ground targets bend in x only and keep the surface dive.

## 9. Input

Keyboard (arrows or WASD to fly, Space to fire, X, B or Shift for the torpedo, a double-tap of left or
right to roll, E held to boost, Esc or P to pause, C camera, M sound), gamepad (left stick or d-pad;
A, RT or RB fire; B, X or LT torpedo; LB roll toward the stick; Y boost; Start pause), touch (an
analog nipplejs stick, flicked twice to one side to roll, a fire button, a torpedo button that
lights on lock, and a small boost button above it, lit in the trench). Double taps and
flicks count within `DOUBLE_TAP_MS` (280 ms). Auto-fire is an
option (default on for touch) and pauses in the trench so the Force bonus stays possible. Aim assist
is another (`save.assist`, default on for touch). Losing a shield freezes the run for a 70 ms
hit-stop (`HIT_STOP` in `main.ts`) under the red edge flash.
On touch screens the view shrinks to leave a strip below (portrait) or gutters beside (landscape) for the
controls, so thumbs never cover the action.

## 10. Rendering

An HDR half-float target through `RenderPass`, `UnrealBloomPass`, `OutputPass` (ACES tone mapping), then
the lens pass where the tier has it. `View` composes its parts, as tribal-lands' view does: `ChaseCamera`
(`camera.ts`), `PlayerShip` (`player.ts`), `Cast` (`cast.ts`) and `Shots` (`shots.ts`).
Glow voxels use `MeshBasicMaterial` with HDR vertex colours and `toneMapped: false`, so they bloom.
Fog (dark, sector-tinted) hides spawn and loop points. Entities (`Cast`): models are pooled by kind
(`Map<kind, Character[]>`), per-obstacle models (gate, catwalk, pillar, port) are kept spare by shape
(`obstacleKey`) once built, so a retried trench rebuilds nothing, and freed when the sector changes;
fireballs and lasers are single instanced meshes. The camera banks into turns and shakes on
hits and blasts. The Governor steps quality down at runtime (resolution, the lens pass, bloom, dust).

**Build-ahead.** Nothing heavy is built on the frame it first appears. As each stage begins, `View`
queues jobs and `sync()` runs them for up to the tier's `buildMs` a frame (at least one): the wave's
fighters (as many of a kind as its biggest group) as the dogfight starts; surface turrets, wall guns,
mines and every trench obstacle and the port over the approach (or as a practice trench starts); the
next wave's planet and Death Star during the finale. Built planets and stations are kept for the last
four sectors (`BUILT_KEEP`), so the menu's reel swaps them in. `voxelFaces` meshes over a dense typed
grid (a 46k-voxel gate in a few ms, not tens), and the frame loop allocates nothing (poses, camera
targets, marker colours and the dust streaks reuse their objects).

**Sky cost.** The nebula sky draws after the opaque scene at the far plane (`xyww`, depth test on), so
its fBm noise runs only on open sky, not under the plating and trench walls; the low tier uses four
octaves (`skyOctaves`) instead of five.

**Lens pass** (`lens`, every tier but low): a last full-screen pass on display colours, a soft vignette
(`LENS_VIGNETTE`, which keeps the eye on the play plane and the backdrop's edges dull) and a radial red /
blue split that flares with camera shake and bloom punch (capped at `LENS_FRINGE_MAX`; none with reduced
motion). One texture-bound pass; the Governor drops it before bloom.

**Engine glow** (`engineLight`, high and mobile-high): a point light behind the ship, brighter with
thrust, lights the plating and the trench walls round it. It is always in the scene (dark when the ship
is hidden), like the shot lights, so no shader recompiles.

**Distance fade.** The fog is near-black (the sector's ground tint x 0.12) from `FADE_NEAR` (18) to
`FADE_FAR` (210): an enemy at the spawn distance shows at about a quarter of its brightness and
brightens as it closes. The sky, planet and Death Star opt out of fog. Over the Death Star's surface
and in its trench the fade is deeper (`DEEP_NEAR` 6 to `DEEP_FAR` 150), so distant plating, walls and
obstacles sit darker and brighten steadily as they close on the ship. It eases in over about a
second as the plating arrives on the approach, and back out as the ship climbs clear after the port
hit, so the explosion reads in open space; ion storms keep their shorter sight on top (70% of
`ION_FAR`).

**Dives and the pull-out** (view-only: the Game's ship, rules and stage timings are untouched).
Every offset below is zero at both ends of its window, so each joins the plain chase camera seamlessly.

- **Onto the surface** (the approach, `approachU` 0..1), one continuous move rather than a crossfade:
  the Death Star swings from the sky to dead ahead and below while it grows (to x4.4, its centre pushed back
  so its front stays `DS_NEAR` ahead), its top settling just under the horizon by 70% of the way, so you dive at it and level out over it; it
  brightens toward the plating's tone as it fills the view. It also rolls a quarter turn, so its
  equatorial trench stands upright and runs over the top you dive onto, straight ahead of the ship:
  you arrive on the equator, along the line the trench run will follow. The station finishes growing
  by 70% of the way, a beat of close-up. Only then (`PLATE_IN`, 74%) does the surface plating sweep in, quickly,
  from the horizon toward you along the equator, just above the station's top, reading as its
  close-up; it covers the station entirely by 90% (`PLATE_SWEPT`), so it is gone with no pop, and fades up from dim
  (`PLATE_DIM`) to full by 97% (`SurfaceField.setFade`). The camera's zoom holds until 78%. The camera lifts and
  looks down, banks through a gentle S, zooms in (the field of view narrows) and the speed streaks
  surge mid-dive.
- **Into the trench.** The trench is cut into the surface: its floor sits `TRENCH_DEPTH` (9.6, the
  walls' height) below the plating. A second surface field (the rim, `SurfaceField(TRENCH_SLOT)`)
  runs beyond the entrance with the slot left out and its two edges outlined in glow, flush with the
  walls' tops, so the trench reads from afar as a channel through the plating. Before the entrance
  the whole trench (and everything in it) is drawn `TRENCH_DEPTH` lower, so you look down into the
  slot; from 5 before the entrance to 50 inside the ship drops in (the trench rises around it to its
  game height, the plating rises above it, the nose pitches down then levels), every run, retries
  too. From 30 before to 50 inside the camera lifts and looks down into the slot, with the FOV and
  streak rush. Game coordinates never change, so collisions and the validator are untouched.
- **Out of the Death Star** (the `boom` stage): the X-wing climbs out nose-up as the trench and
  surface drop 70 units away beneath it (`PULL_DROP` over `PULL_CLIMB`, 1.8 s); the station blows
  `PULL_DELAY` (0.7 s) after the hit, once you are climbing clear; the explosion reaches e = 1 at
  80% of `BOOM_SECONDS` and its tail (e 1.75) ends just before the next wave starts (10.1 s of the
  10.4 s); the camera tilts up to watch it from space and eases
  back before the next wave's dogfight. The bank and FOV kicks stay off under `prefers-reduced-motion`.

**Feedback voxels.** A contact shadow (three stacked thin slabs, a stepped cross) sits on the panel
top under the ship (`SurfaceField.heightAt`) or on the trench floor, smaller and fainter with
height. A bolt that lands on the surface (the `impact` event) throws sparks and leaves a glowing
scorch cube that rides the world past. Wall guns flare a small ring at the muzzle. Over the last 160
units to the port the trench's glow strips strobe red (a steady tint under `prefers-reduced-motion`).
At two shields or fewer a wing trails smoke and sparks.

**Shot lights.** `TierSettings.shotLights` point lights (high 6, mobile-high 2, mid 1, low 0) ride the
nearest bolts, fireballs and the torpedo (first) within 60 ahead, so shots light the trench walls,
the plating and the ship's wings as it fires. The pool is fixed and stays in the scene at zero
intensity, so lit shaders never recompile. Each volley also flashes a cube at the two cannons that
fired, and the torpedo pulses with a trail.

**Approach curve.** On the approach the plating is bent down with view distance in its vertex shader
(`SurfaceField.setCurve`, `y -= CURVE_K d^2`, about 20 units at the horizon), easing flat from 80% to
the end: the station's limb curves away and flattens as you level out. The bend is injected after
three's `project_vertex` chunk, before clipping and fog read `mvPosition`, so both follow it.

**Hyperspace.** Over the last `HYPER_IN` (0.9 s) of the wave-complete pause the dust streaks rush at
up to `HYPER_RUSH` and the view widens by `HYPER_FOV`; the next wave starts mid-jump and they snap
back over `HYPER_OUT` (0.7 s). Not in trench practice, not on a fresh run or a restart, and not under
`prefers-reduced-motion`. Boosting widens the view by `BOOST_FOV` (4).

**The ghost.** A daily run records the ship's path (`store/local_ghosts.ts`: two bytes a sample, 20 a
second, per wave, under `tr-ghost`, apart from `tr-save`); a run that sets the day's best keeps it,
and later daily runs that day show it as a translucent X-wing (`View.setGhost`) to race. A position
track rather than inputs: no second simulation, and analog input needs no quantising.

**Centring.** The chase camera looks straight down -z with a fixed small downward tilt, and follows the
ship across only by `FOLLOW_X` (0.35), so the level's centre line (the trench's vanishing point) stays in
the middle of the view. On tall screens `reframe()` pulls the camera back (and up, with the same tilt)
so the whole flight box fits; on touch screens the view sits above the control strip (portrait) or
between mirrored gutters (landscape), so it is centred in both.

## 11. Palette and sectors

Twelve hand-picked sectors from voxel-planet's Solar System (Jupiter first, then Saturn, Mars, Neptune,
Uranus, Venus, Mercury, Titan, Europa, Io, Luna, Earth) then generated ones with golden-ratio hues. A
sector sets the nebula, star tint, glow colour (grid lines, trench strips, gate frames), hull tints,
planet bands and rings, and the light colours. `COLORS` holds the fixed ship colours: Rebel white,
red and orange; Imperial cold grey with red or cyan lenses.

## 12. Voxel models

`render/models.ts` is the roster, built from `render/voxel.ts` boxes; `render/hazards.ts` holds the
turrets, the shield cell, the projectiles and the trench obstacles. The Imperial fighters' hulls
are drawn at `IMPERIAL_K` (1.527, 15% brighter on screen) so they read against the dull backdrop. Ships are authored facing -z
and the Imperials are turned round in the view. Rigs: the X-wing's four S-foils open and close, its engine
flames flicker, the pilot's head turns into the bank and the astromech's dome swings; towers rise and
their heads yaw to track you; wall guns swivel; mines tumble. Roster: Pip (pilot), Blip (astromech),
X-wing, Y-wing, TIE fighter, interceptor, bomber, the Dark Lord, seeker mine, bunker, laser tower, power
node (a ring rides up its glowing core), wall gun,
fireball, and the catwalk, gate, pillar and exhaust port.

## 13. Backdrop

`SpaceSky`: a camera-following sphere with the fBm nebula and Milky Way shader, sampled on a coarse
direction grid and posterised, so every patch and star is a chunky pixel. The nebula is drawn at
`NEBULA_K` (0.083 in linear light: through ACES's toe, about 20% of its undimmed brightness on
screen, 33% of the earlier 0.35), so it stays a faint texture behind play. Stars are sparse
(`STAR_RATE`, 0.475% of sky cells) and drawn at `STAR_K` (0.254 linear, about 70% on screen, since
ACES compresses highlights), so TIE fighters don't hide among them. The faintest (most distant)
stars are cut by a further `FAR_STAR_K` (0.401 linear, half as bright on screen), easing back to
full for the brightest, which gives the star field depth. The planet and its ring are drawn at a
fixed mean luminance (`PLANET_LUM`, 0.01 linear), whatever the sector's colours: each sector's
multiplier is that over its own mean, so a pale Saturn is cut more than a dark Neptune and its ring
matches its body. The speed streaks are at `DUST_OPACITY` (0.186, about 52% of the earlier 0.7).

**The galaxy.** A spiral galaxy sits up and left of the Death Star (`GAL_DIR`, `GAL_SIZE`), drawn in
the sky shader on the nebula's coarse grid so it is voxels too: a tilted disc with two log-spiral
arms, a warm core and clumpy clusters, posterised, at `GAL_K` (0.04: about the nebula's level). It is
the nebula's light source: clouds within about 30 degrees of it are brightened (by up to `GAL_LIGHT`,
0.8) and warmed by its
light, falling off with angle, and clouds in front of it cut dark dust lanes across its disc.

**Keep the backdrop dull.** Every backdrop item stays dim so play objects read against it, in a
fixed order, brightest first: the Death Star, then the planet and its ring, then the nebula and the
galaxy. Measured on screen in the wave 1, 2 and 5 dogfights (mean sRGB): Death Star about 24-41,
planet 16-30, nebula and galaxy 13-23. A percentage cut is meant on screen: the frame goes through ACES (exposure 1.05) and sRGB, whose toe
crushes low values and shoulder compresses highlights, so each constant above was solved through
that curve rather than scaled linearly. `VoxelPlanet`
and `DeathStar` are instanced cube shells (unlit, sun term baked in). The planet has latitude bands and
thresholded-noise storm spots, shaded for depth like the Death Star: the sun term in six hard steps,
a darker band along the terminator and limb darkening toward the rim. The Death Star has a carved superlaser dish, a sunk equatorial trench,
city-block plating (4-voxel cells, each one of four distinct greys), panel lines, glow lines and
scattered lit windows. For depth the hull is pulled halfway to neutral grey and shaded like voxel
pixel art: the sun term in five hard steps, limb darkening toward the rim, a concave dish (its far
wall lit, its near wall shadowed), and the equatorial trench with a shadowed upper lip and a sunlit
lower one. It and is drawn at `DEATH_STAR_K` (0.223 linear, half the on-screen brightness of the earlier
0.75, so TIE fighters read against it) while whole.

**The explosion.** `DeathStar.explode(e)` is stateless in `e` (0 whole to about 1.7 gone; the view maps
the `boom` clock onto it, covering the explosion and the pause). It blends the original cube-by-cube
burst with thrust-force's layered explosion:

- a faceted (icosahedron) white-hot core that swells out of the station, flickers as it burns,
  swells again as the inner reactor goes (e about 0.45), and burns out;
- hull cubes that ignite in a wave racing out from the impact point (the front of the equatorial
  trench), with a white-hot fracture line just ahead of it, then fly outward on a decelerating curve
  (damped toward the camera so nothing flies through it), tumble and shrink, cooling white, amber,
  red, soot through an ember ramp; a third stay hull-grey chunks and the dish stays green;
- 20 voxel light beams that shoot out of the core and fade, and a horizontal lens streak through
  the first flash;
- 1,400 additive spark particles: a spherical spray, and 30% in a flat equatorial disc that reads as a
  ring of matter;
- five additive shockwave rings: a wide one in the tilted equatorial plane, a later amber one, a
  hot camera-facing bubble, a polar ring at right angles to the equator, and a late, faint, huge one;
- two follow-up detonations in the debris field as the reactor fragments go, each a faceted
  fireball with its own ring and a camera jolt: an amber one off to one side (e 0.95, about 5.8 s
  in) and a larger white-blue last gasp near the centre (e 1.25, about 7.4 s), both done before the next wave.

The hull returns to full brightness as it blows. Hidden parts are shown during `View.warmup()` so
their shaders compile before play.

`VoxelText` spells the approach message in 5x7 glowing letters. `DustField` streaks rush at the camera,
longer the faster you go.

## 14. Terrain

Both the surface and the trench are periodic instanced panel fields scrolled by `scroll mod period`, so
cost never grows with distance. Material clipping planes are in world space: the surface has a leading edge
that slides in during the approach and the trench entrance beyond which it gives way; the trench walls
exist only beyond the entrance, so you dive into the trench seamlessly.

**Procedural detail.** Each field has a second instanced layer of greebles from `hash()`: on the surface,
vents, pipes, stacks with caps, cooling fins, lit sensor blocks and flush hatches (kept under 1.5 high
inside the flight box so they never read as something to dodge), and beyond |x| = 12, outside the box,
taller stepped superstructures, masts with lit tips and dishes that frame the lane; in the trench,
conduit runs along the tiers, vent boxes, service hatches and rib frames every sixth row (standing under 0.3 proud of the wall face, so nothing reaches into the flight box). Panels
are tinted in plating patterns: 2x2 plates of alternating tone, darker seam rows, then noise.

## 15. Effects

`fx/effects.ts`: a craft's death (`fighterBlast`: the Imperial fighters and the player's ship) is
punchy but brief, voxels and particles mixed: a white-hot core that collapses in a tenth of a
second, a starburst of flak streaks (debris cubes stretched along their velocity), the cube blast, a
spray of additive pixel sparks (a 900-point pool of square points, cooling white, amber, red), wing
panels tumbling off as flat slabs, a wider white shockwave and two smaller secondary pops a beat
later; the view lifts the bloom briefly (`PUNCH_MAX`). Laser strikes (`hitSparks`) throw hot
streaks back toward the shooter, on craft and turrets that survive the hit (`hurt` event), shot-down
fireballs, obstacles and the hull. Anything that has taken a hit (`Ent.hits`) smokes (lighter in
space), burns and sparks until it dies; the hunter trails red. A lost shield flashes a see-through
shell of voxels round the ship (`SHELL_CUBES`, fading at `SHELL_FADE`). Destroyed turrets, wall guns
and mines throw hull chunks (`chunks`) that ride the world and bounce off the trench walls and floor
(or the plating) for a second or so. The view clears every effect as the surface run and the trench begin, so nothing can carry
over from the stage before (all would have faded anyway: the longest lives about 1.5 s). One
instanced cube pool (640) for debris, sparks, scorches and smoke, one for shockwave rings, and a single
point light kept at zero intensity until a blast, so lights never change the shader programs. The Death
Star's finale has its own layered effect (section 13).

## 16. Audio

A tiny WebAudio synth: chiptune effects (a saw laser chirp, noise blasts, a big port explosion), an
engine hum that follows speed, and four original loops (menu, space, surface, trench) with tempo rising as
shields run low. Nothing is a copy of any film theme.

## 17. UI, menus and progress

Splash with a loading gauge that fills with real boot steps, becoming the main menu over a live attract
mode flown by the autopilot (dogfight, surface, trench in turn).

**Style.** Space-opera chrome, distinct from Mayhem Miner's pixel look: Michroma (wide extended capitals)
for titles, buttons and the HUD; News Cycle (a News Gothic revival) for reading text. The title is hollow
gold capitals with a glow over a gold rule, the tagline is tilted back slightly like a text crawl, and
buttons, panels and the wave card are square black glass edged in thin gold rules; menu items, buttons
and sheet titles are in title case (New Game), labels and the HUD in wide-tracked capitals; hover fills
gold with dark text. The main menu is two columns, half the screen each on a phone held upright (each
hint under its label); short screens shrink the splash emblem, landscape phones drop it. All of it is original styling, not film logos.

 Continue, New game, Wave select, Daily challenge, Trench practice, High scores, Medals, Hall of fame,
How to play (mission, controls, then one carousel of animated previews per stage: your squadron, the dogfight, the surface, the trench), Options (`ui/options.ts`:
sound, music, auto-fire, aim assist, camera, graphics; on touch screens the joystick side and vibration;
sound also on M and in the pause panel). A press redraws the sheet with focus kept on that button. Joystick: right
(`save.lefty`) sets `body.lefty`, which mirrors the stick and the fire, torpedo and boost buttons; each button's
`--x` is its offset from its own edge, so both sides share one set of offsets. Vibration (`save.vibrate`) shows only
where `navigator.vibrate` exists (not iPhone Safari). Music has its own key, `tr-music`, beside `tr-muted`. Graphics (`save.quality`: auto, high, medium,
low) is read once at boot, so changing it offers Reload now; high is the mobile-high row on touch screens. Pause, game over, a wave title card. Progress (best score, deepest wave, options, this device's High scores,
the day's daily-challenge best in `save.daily`, medal counts in `save.medals`) lives in `localStorage` under `tr-save`; new
fields merge over defaults, so older saves load unchanged. The daily ghost has its own key, `tr-ghost`.

**HUD additions.** A Guns heat bar in the bottom bar (red and blinking while overheated).
`ui/threats.ts` marks dangers from a fixed pool of 12 elements: a red diamond on each fireball
`Game.onCourse()` says will reach the ship within 2 s, red brackets on the hunter, and edge
chevrons for attacking fighters (or those fireballs) off screen, and red chevrons for trench chasers.
It is decorative (`aria-hidden`). In the trench, once the port is within 420, the targeting readout
(`ui/targeting.ts`, below the top bar) counts the range down, closes its rails, and shows the port's
offset from your line as a small square to centre; it turns green on a lock. The Force and Boost tags
sit beside the torpedo prompt.
The wave-complete card (`ui/results.ts`, a status region) shows the wave's stats through the
`BOOM_HOLD` pause and hides as the next wave starts. Game events reach the HUD through
`ui/feedback.ts`, the sheets and pause panel live in `ui/screens.ts` and Options in `ui/options.ts`, so `main.ts` keeps only
the run's state and flow.

**Two score tables.** High scores is this device's top ten (`save.scores`, the same row shape as the
online table; `localQualifies()` / `addLocalScore()` in `store/local_scores.ts`, checked in `scripts/check.ts`).
The Hall of Fame is everyone's top ten, online. A game over that makes either asks once for a call
sign (remembered in `tr-save` as `name`) and signs every table it made, then shows the Hall of Fame if
it made that, else High scores (`ui/scores.ts`); Skip still keeps the run on this device, under the last name used.
The Hall of Fame needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` at build time; without them
it says it isn't available, nothing is sent, and High scores works as before. Same layout as
bedrock-dash. `src/store/remote_scores.ts` is
game-agnostic and dependency-free, meant to be copied as-is into the other games: `scoreboard(schema,
limit)` gives `top()`, `qualifies()` and `submit()` over PostgREST, with the key in `apikey` only (so
`sb_publishable_…` keys work) and `Accept-Profile` / `Content-Profile` picking the game's schema.
Every game gets its own schema on the shared project, made by `db/high_scores.sql` (replace
`trench_run`, run it in the SQL editor, then add the schema under Data API → Exposed schemas). The
anon key is public, so the SQL lets it read and insert only, never update or delete; `played_at` is
stamped by the server; usernames are 1–16 trimmed characters; `level_reached` is free text the game shows as-is (Trench Run sends `Wave n - <wave name>`, the wave the run ended on, like `Wave 1 - Cinder Reach`). The table keeps every row and the
client reads the top `limit`, so each game chooses its board size without a schema change. Locally,
put the two values in `.env.local` (git-ignored); for GitHub Pages, as `github-pages` environment
secrets, which the deploy workflow's build job reads (it names that environment).

## 18. Quality tiers

`high`, `mobile-high`, `mid`, `low`, chosen from the GPU string (`classifyGpu`, asserted in
`scripts/check.ts` against real renderer strings: desktops, laptops, a Galaxy S22 / S22 Ultra on
Adreno 730 or Xclipse 920 and any iPad at mobile-high, 2019 phones such as the Galaxy S10 at mid,
budget phones and Intel UHD at low), with a runtime Governor that steps resolution, the lens pass, bloom and dust down
if frames stay slow. The probe runs first; then `?tier=`, the Options choice (`save.quality`) or the
classifier picks the tier (thrust-force's order), so a forced tier can't hide a missing WebGL2. Tiers
also set the shot-light count, the engine glow and the lens pass (section 10), the sky's octaves, the build-ahead
budget (`buildMs`) and the pixel budget (`maxPixels`; mobile-high 2.6 MP as in thrust-force, so a big
iPad drops its ratio before the fill rate does). Boot steps yield a frame each (a task in a hidden tab,
which gets no frames), and `warmup()` gives the page a breath between compiling and the first frame.

**Idle** (`main.ts`, the approach of thrust-force). Phones and tablets cap rendering at `maxFps`, and the
menu's attract reel drops to `idleFps` after `IDLE_AFTER` (8 s) without input. When
nothing simulates (paused, game over, a sheet open over the menu, the menu under
`prefers-reduced-motion`, or the menu on a touch screen with no input for `MENU_IDLE_MS`, 45 s), the
loop keeps drawing for `SETTLE` (2 s) so effects come to rest and the game-over jingle ends, then
stops requesting frames and suspends audio: no CPU or GPU work while idle, and the canvas keeps its
last frame. `wake()` restarts it on any key, pointer, wheel or resize, a returning tab, or a gamepad
button (pads have no events, so they are polled every 120 ms while idle), and resumes the audio the
idle suspended. The smoke test checks that a paused run idles and that resuming wakes it.

## 19. Checks and tooling

- `npm run check`: headless logic checks (waves, progression, validator, full autopilot runs, shield,
  miss and wave-complete rules, aim assist, combo, near miss, power node, modifiers, laser heat, the
  roll, the clean-run bonus, the hunter, wave stats, the daily challenge's seeds and best, the
  fireball threat test, trench chasers, the boost and its bonus (every trench validated at the boost
  speed), formations, medals, trench practice, the daily ghost's track, the tier table and GPU
  classifier, and voxel meshing). No browser needed.
- `npm run typecheck`, `npm run build`.
- `python scripts/smoke.py`: browser smoke test on desktop and two phone layouts (Playwright), with a
  screenshot of every stage.
