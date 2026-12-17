# Trench Run

A browser-based reimagining of the classic Star Wars game: dodge enemy fire, blast the fighters, race the trench, hit the target. 

A voxel-based homage to the 1983 arcade game: dogfight, skim the surface, torpedo the exhaust port, then do it again, harder.

Built with TypeScript, Vite and three.js. Plays on desktop, tablets and mobile phones.

> An unofficial fan project. All art is procedural voxels and all sound is synthesised in the
> browser: no Lucasfilm assets used.

## Play

```bash
npm install
npm run dev        # http://localhost:5192/trench-run/
```

`npm run build` makes a static site in `dist/` (it deploys to GitHub Pages with the included workflow).

## The three stages of a wave

1. **Dogfight.** Survive TIE fighters (and, from wave 4 and 6, interceptors and bombers) and the Dark
   Lord for a set time. Their fireballs can be shot down.
2. **Surface** (not in wave 1). Skim the Death Star. Wave 2: artillery bunkers. Wave 3 on: laser towers
   that rise to meet you. Destroy every turret for a bonus. From wave 5 a power node stands on the
   surface: four hits bring it down, and the trench runs slower for that wave.
3. **Trench.** Fly it, dodging catwalks, gates, pillars, wall guns and mines. When the brackets turn
   green, fire the torpedo. A hit destroys the Death Star and awards a bonus shield, and after a short
   pause the next wave begins. A miss costs a shield and you fly the trench again.

You have **six shields**; a hit with none left ends the run. From wave 2, some dogfights carry a
glowing **shield cell**: fly through it to win a shield back (or points if you're full). **Use the Force:** hit the port without
having fired a laser in the trench for a bonus. Quick kills build a **combo** of up to ×4 until you
take a hit, and scraping past a trench obstacle (or rolling through a fireball) scores a **close call**.
Put the torpedo dead centre for a **bullseye** bonus. From wave 10 some waves bring
a twist: an ion storm that shortens your sight, an ace squadron of tougher fighters, or a barrage.
**Aim assist** (on by default on touch screens, in Options) bends your lasers toward nearby targets.
Options also sets **Graphics** (auto, or high, medium or low if play stutters), **Sound** (or press M) and
**Music**; on a phone or tablet it puts the **joystick on the left or right** and turns **vibration** on or off.

Hold the trigger too long and your **guns overheat** for a moment (aim assist keeps them cooler).
A **barrel roll** throws you sideways and lets fireballs pass through you. From wave 4 a **hunter**
joins each dogfight: a fast TIE that dodges your sights and gets away if you don't chase it. Fly a
trench without losing a shield for a **clean run** bonus. After each wave a card shows your kills,
hit rate, close calls, best combo and shields lost. Red markers pick out fireballs about to hit you.
The **Daily challenge** gives everyone the same new layouts each day, with a best score for the day,
and you race a ghost of your best run that day.

Hold **boost** in the trench to fly it faster for a speed bonus at the port. From wave 3 fighters may
come at you as a **pincer** or a **column**: down a whole formation for a bonus. From wave 7
**chasers** drop in behind you in the trench; watch the red markers and jink or roll. In the trench a
**targeting computer** counts down the range to the port. Earn **medals** (Untouched, Marksman, Ace,
The Force, Flight leader) wave by wave, and learn a hard trench in **Trench practice**, where hits
cost nothing.

## Controls

| | Fly | Fire | Torpedo | Other |
| --- | --- | --- | --- | --- |
| Keyboard | Arrows / WASD | Space (hold) | X, B or Shift | Double-tap ← → roll, E (hold) boost, Esc / P pause, C camera, M sound |
| Gamepad | Left stick / d-pad | A, RT, RB | B, X, LT | LB roll, Y boost, Start pause |
| Touch | Analog stick | ● | ◎ | Flick the stick twice to roll, » (hold) boost, ❚❚ pause |

## What is in it

- **Voxel rigs.** An X-wing whose S-foils open, with a pilot (Pip, from Mayhem Miner) and an astromech
  (Blip) aboard; a Y-wing; TIE fighters, interceptors, bombers and the Dark Lord; seeker mines, bunkers,
  rising laser towers, power nodes and wall guns; fireballs, torpedoes; catwalks, gates, pillars and the exhaust port.
- **Procedural everything.** Waves are seeded and unbounded. Every trench is proven flyable by a
  validator (the counterpart of Mayhem Miner's solver). Twelve sectors from the Solar System, then
  generated ones, recolour the nebula, the voxel planet, the Death Star and the trench lighting.
- **Modern twist.** HDR neon and bloom; a subdued pixel-art nebula sky; a voxel Death Star whose finale
  mixes flying, cooling hull cubes with spark particles and shockwave rings; greebled, plated voxel
  surfaces and trench walls; things in the distance that brighten as they close in; a banking chase
  camera (or cockpit view) that keeps the level centred; obstacles that glow red when you are on a
  collision course; a voxel shadow under your ship, glowing scorches where lasers hit the hull, trench
  lights that strobe red as the port nears, and smoke from a ship low on shields; short, punchy voxel
explosions, laser sparks that fly back at you, damaged fighters that smoke and burn, a voxel shield
shell when you're hit, engines that flare as you steer, trench lights that streak as you speed up,
and a finale camera that drifts back to take in the explosion; shots that light up the trench walls,
hull chunks that bounce down the trench, the station's horizon curving away as you dive, and a
hyperspace jump into each new wave.
- **Space-opera look.** Hollow gold title capitals, wide-tracked menus and a HUD like a targeting readout.
- **Phone first.** A controls strip or gutters keep thumbs off the action; the field of view widens on
  tall screens; a quality governor keeps frame rates smooth.

## Scripts

| | |
| --- | --- |
| `npm run dev` / `build` / `preview` | Vite |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run check` | Headless logic checks: waves, validator, 1983 progression, whole-run autopilot flights |
| `python scripts/smoke.py` | Playwright browser smoke test on desktop and phones (needs `npm run preview`) |

`?tier=high|mobile-high|mid|low` in the address bar forces a quality tier.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the architecture, rules, generation and rendering.

## Acknowledgements

Reuses much of [Mayhem Miner](https://github.com/bhudiaxyz/mayhem-miner) (voxel rigs, palette and seeded generation, splash, menu, input, audio) and
[Voxel Planet](https://github.com/bhudiaxyz/voxel-planet) (sky shader, Solar System palettes, noise), after the [Thrust Force](https://github.com/bhudiaxyz/thrust-force) project's layout. Reference
points: Wikipedia's article on the 1983 game, [deathstar-trench-run](https://github.com/KR48VR/deathstar-trench-run) and [fable51-worlds](https://github.com/PhiloLabs/fable51-worlds/tree/main/death-star-trench-run).

## License

Released under the [MIT License](LICENSE). _Star Wars_ is a trademark of its owners; this is an independent, non-commercial homage.  All levels, names, characters, art, sound and music are original and generated in code.
