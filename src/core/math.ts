/**
 * Math — the small numeric helpers every layer shares (core, world, render), and the seeded RNG.
 *
 * Purpose
 *   One copy of clamp, lerp and smooth, so the simulation and the view agree on them, and the one
 *   seeded generator every procedural system uses, so generated waves and their names are the same
 *   on every run and machine. Pure: no DOM, no three.js, no imports, so any module (and the headless
 *   checks) can use it without import cycles.
 *
 * Operations
 *   - clamp(v, lo, hi): v limited to [lo, hi].
 *   - lerp(a, b, t): a .. b by t (not clamped).
 *   - smooth(a, b, x): smoothstep, 0 at x <= a, 1 at x >= b, eased between.
 *   - rng(seed): a mulberry32 generator, () => number in [0, 1). 32-bit state, fast, good enough for
 *     content generation (not for cryptography).
 *
 * Usage
 *   const r = rng(seed); r(). Give each consumer its own seed formula (world/waves.ts n * 7919 + 1337
 *   and its retries, render/backdrop.ts planets and the Death Star) so their sequences don't correlate.
 *   Gameplay-time randomness (particles) uses Math.random() on purpose: only content must repeat.
 *
 * See also: render/voxel.ts (blend, the frame-rate-free easing); world/waves.ts, render/backdrop.ts.
 */
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

export function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
