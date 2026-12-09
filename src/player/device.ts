/** Device media queries, read once at load. Guarded so modules that import this still run headless (scripts/check.ts). */
const query = (q: string) => typeof matchMedia === "function" && matchMedia(q).matches;

/** A touch-first device: the on-screen controls and the touch layout in styles.css (pointer: coarse). */
export const isTouch = query("(pointer: coarse)");
/** The player asked for less motion: no camera shake, sway or splash animation. */
export const REDUCED_MOTION = query("(prefers-reduced-motion: reduce)");
