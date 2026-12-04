/**
 * Math — the small numeric helpers every layer shares (core, world, render).
 *
 * Purpose
 *   One copy of clamp, lerp and smooth, so the simulation and the view agree on them. Pure: no
 *   DOM, no three.js, so the headless checks use it too.
 *
 * Operations
 *   - clamp(v, lo, hi): v limited to [lo, hi].
 *   - lerp(a, b, t): a .. b by t (not clamped).
 *   - smooth(a, b, x): smoothstep, 0 at x <= a, 1 at x >= b, eased between.
 *
 * See also: core/random.ts (seeded streams); render/voxel.ts (blend, the frame-rate-free easing).
 */
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};
