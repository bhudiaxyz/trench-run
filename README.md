# Trench Run

A browser clone of the classic Star Wars game: dodge enemy fire, blast the fighters, race the trench, hit the target. A voxel, pixel-art homage to the 1983 vector arcade game *Star Wars*, in the browser. Dogfight TIE
fighters and the Dark Lord, skim the Death Star's surface under fire, then fly the trench and drop a
proton torpedo into the exhaust port. Do it again, harder.

Built with TypeScript, Vite and three.js. Plays on desktop, tablets and (especially) phones.

> An unofficial fan project. All art is procedural voxels and all sound is synthesised in the
> browser: no Lucasfilm assets.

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
   that rise to meet you. Destroy every turret for a bonus.
3. **Trench.** Fly it, dodging catwalks, gates, pillars, wall guns and mines. When the brackets turn
   green, fire the torpedo. A hit destroys the Death Star and awards a bonus shield. A miss costs a
   shield and you fly the trench again.

You have **six shields**; a hit with none left ends the run. **Use the Force:** hit the port without
having fired a laser in the trench for a bonus.

## Controls

| | Fly | Fire | Torpedo | Other |
| --- | --- | --- | --- | --- |
| Keyboard | Arrows / WASD | Space (hold) | X, B or Shift | Esc / P pause, C camera, M sound |
| Gamepad | Left stick / d-pad | A, RT, RB | B, X, LT | Start pause |
| Touch | Analog stick | ● | ◎ | ❚❚ pause |

## What is in it

- **Voxel rigs.** An X-wing whose S-foils open, with a pilot (Pip, from Mayhem Miner) and an astromech
  (Blip) aboard; a Y-wing; TIE fighters, interceptors, bombers and the Dark Lord; seeker mines, bunkers,
  rising laser towers and wall guns; fireballs, torpedoes; catwalks, gates, pillars and the exhaust port.
- **Procedural everything.** Waves are seeded and unbounded. Every trench is proven flyable by a
  validator (the counterpart of Mayhem Miner's solver). Twelve sectors from the Solar System, then
  generated ones, recolour the nebula, the voxel planet, the Death Star and the trench lighting.
- **Modern twist.** HDR neon and bloom, a pixel-art nebula sky, a voxel Death Star that explodes cube
  by cube, a banking chase camera (or cockpit view), and obstacles that glow red when you are on a collision course.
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

Reuses much of Mayhem Miner (voxel rigs, palette and seeded generation, splash, menu, input, audio) and
voxel-planet (sky shader, Solar System palettes, noise), after the thrust-force project's layout. Reference
points: Wikipedia's article on the 1983 game, KR48VR/deathstar-trench-run and PhiloLabs/fable51-worlds.

MIT licensed.
