# AGENTS

Instructions for coding agents working in this repository. Explicit user instructions take priority.

## Project facts

- Trench Run: a voxel, pixel-art homage to the 1983 vector arcade space shooter. Each wave is a dogfight, an approach, a surface run and a trench run with a torpedo shot, then the Death Star explodes and a short pause leads into the next, harder wave. TypeScript, Vite, three.js, nipplejs; package manager npm. `CONTRIBUTING.md` is the design document; source file headers cite its sections (`CONTRIBUTING.md "13. Backdrop"`).
- Commands:
  - `npm run dev`: dev server on port 5192 (`/trench-run/`).
  - `npm run typecheck`.
  - `npm run check`: headless asserts in `scripts/check.ts` (waves 1 to 120 generate and every trench is flyable, the 1983 progression, whole-wave autopilot flights, shield, miss and wave-complete rules). This is the test suite; there is no test framework.
  - `npm run build`.
  - `python scripts/smoke.py [out_dir]`: Playwright browser smoke test (desktop, portrait and landscape phone) with a screenshot of every stage; needs `npm run preview` running on 5192.
  - `npm run format`: Prettier (run it on the files you touch only).
- `src/core/` is pure (no DOM, no three.js) so it runs headless in `scripts/check.ts`. `src/render/` reads game state and never writes it. The simulation is fixed-step (40 Hz, `TICK`); the view interpolates by `game.alpha`.
- Stages and their timings live in `core/rules.ts` (`APPROACH_SECONDS`, `BOOM_SECONDS`, `BOOM_HOLD`, `MISS_SECONDS`). The `boom` stage plays the explosion, then the `clear` event awards the wave bonus and starts the `BOOM_HOLD` pause before the next wave. The view's explosion timeline (`render/view.ts`, `DeathStar.explode(e)` in `render/deathstar.ts`) is scaled to these, so change them together.
- Waves are seeded (`world/waves.ts`); the trench validator proves a route exists. Any change to flight speed, bounds (`core/physics.ts`) or obstacles must keep `npm run check` passing.
- Every craft, obstacle and effect is voxels (`render/voxel.ts`, `render/models.ts`, `render/hazards.ts`, `render/backdrop.ts`, `render/deathstar.ts`, `render/terrain.ts`, `fx/effects.ts`). Don't add sprites or 2D art in play. Surface detail is procedural (hash and noise driven greebles and plating), never textures loaded from files.
- The look: a dim, pixelated nebula (`NEBULA_K`) and a dimmed Death Star (`DEATH_STAR_K`) behind a bright HDR play plane; a near-black distance fog (`FADE_NEAR`, `FADE_FAR`) so far things are dim and brighten as they close. Keep the backdrop subdued so it never competes with play.
- The chrome is space-opera, and must stay distinct from Mayhem Miner (no Press Start 2P, no Inter, no rounded pixel panels): Michroma for display text, News Cycle for body text, hollow gold capitals for the splash title, square black-glass panels with thin gold rules, title case (New Game) for menu items, buttons and sheet titles, wide-tracked uppercase for small labels and the HUD. UI colours are `COLORS.ui` in `core/palette.ts`, written to CSS variables; `src/styles.css` holds the chrome. Use original styling, not film logos, typefaces or text.
- The chase camera keeps the level centred: it looks straight down -z and follows the ship across only by `FOLLOW_X`; `reframe()` widens the view on tall screens so the whole flight box fits. Keep `9 * (1 - FOLLOW_X) + 1.2 <= NEED_HALF_W` if either changes.
- Rendering quality is tiered (`render/tier.ts`); test with `?tier=high|mobile-high|mid|low`. The touch layout comes from `pointer: coarse` CSS in `src/styles.css`: a control strip below the view in portrait, mirrored gutters in landscape.
- Keep the `tr-save` localStorage format backward-compatible (`store/local_scores.ts`). Don't invalidate players' progress.
- All art, names, sound and music are original and procedural. Don't copy assets, music or text from films or existing games.

## Working

- Read the files the user names first, then expand only as far as needed (callers, consumers, the related check). Use `rg` and targeted globs; skip `node_modules`, `dist` and lockfiles.
- Make the smallest change that fully solves the task. No unrelated refactors, cleanup, dependency changes or formatting.
- Follow existing conventions and reuse existing helpers (`hdr`, `hash`, `rng`, `Noise3`, `cubesMesh`) before adding new ones. Avoid abstractions for a single use.
- No `any`, `@ts-ignore` or loosened compiler settings to make code compile. Use assertions only where the invariant is real.
- Browser code: no Node-only APIs. Clean up listeners, observers, timers and GPU resources when their lifecycle ends. Avoid allocation and DOM queries in the frame loop; effects use fixed pools and instanced meshes.
- Objects that start hidden must be shown during `View.warmup()` so their shaders compile before play (see `DeathStar.hiddenObjects()`).
- Keep accessibility: focus indicators, labels, keyboard and gamepad navigation (menus are plain buttons, `ui/menu.ts`), and `prefers-reduced-motion` (splash animations stop).
- Insert names and labels with `textContent` or the existing escaper, never raw HTML.
- Don't add, remove or upgrade dependencies unless the task needs it.

## Comments and docs

- Substantive source files start with a structured header: Purpose, Operations, Usage, Highlights, See also. Keep it accurate when the file changes; don't add one to config or trivial files.
- Inline comments explain non-obvious constraints, invariants and browser or GPU quirks, never what the code plainly does. No diary notes or instructions to agents in source.
- When a change invalidates documentation, update it in the same change. Technical detail goes in `CONTRIBUTING.md`. `README.md` stays player-facing. Controls shown in-game come from `HELP` in `player/input.ts`.

## Testing and verification

- New rules, timings or generation changes get an assert in `scripts/check.ts`. Keep checks deterministic. Never weaken an assert to make it pass; when a tuning value changes on purpose, update the expected value and say so.
- After a change, run the narrowest relevant check: usually `npm run typecheck` and `npm run check`. Add `npm run build` and the smoke test for UI, entry-point or build changes.
- Visual changes: look at the running app (Playwright screenshots work with `--use-angle=swiftshader`; `window.__game.load(n, stage)` jumps to any stage, including `boom`) on a desktop viewport and a touch phone in both orientations.
- If something can't be verified, say exactly what and why. Don't claim it works.

## Safety

- Preserve user changes unrelated to the task. Don't revert code because it differs from what you expected.
- Never commit, push, change branches, rewrite history or delete files unless asked.
- Don't bypass hooks or checks (`--no-verify`, disabled asserts).
- Never expose secrets. Browser-exposed env values are public.

## Reporting

- Be concise. Give the root cause first on failures, and state what was verified and what wasn't.
- Keep post-change summaries short (about five bullets). Reviews, plans and explanations the user asks for can be as long as they need.
