/**
 * Tier — GPU classification into four quality tiers and the per-tier settings table.
 *
 * Purpose
 *   Scales visual cost to the device so phones, tablets and laptops up to about seven years old stay
 *   smooth while current desktops get the full look. A scene of instanced voxels is cheap, so the
 *   tiers only trade resolution, anti-aliasing, bloom, dust count, the shot lights, the engine glow
 *   and the sky's noise detail.
 *     high         desktop discrete GPU / Apple Silicon: DPR 2, 4x MSAA, bloom, engine glow, uncapped
 *     mobile-high  flagship phone / tablet (Galaxy S22 class: Adreno 7xx, Xclipse; any WebGL2 iPad /
 *                  iPhone): DPR 2 (<= 2.6 MP), 2x MSAA, bloom, engine glow, 60 fps cap
 *     mid          modern integrated GPU, 2019-21 phones (Galaxy S10: Adreno 640, Mali-G76): DPR 1.5
 *                  (<= 2.1 MP), 2x MSAA, bloom, 60 fps
 *     low          older Intel UHD/HD, budget phones, software GL: DPR 1, no MSAA, no bloom, a lighter
 *                  sky, 60 fps
 *
 * Operations
 *   - TIER_SETTINGS: one row per tier.
 *   - classifyGpu(probe): pure mapping from {renderer string, mobile, cores, memGB} to a tier
 *     (the same rules as the sibling thrust-force project, asserted there against real strings).
 *   - detectTier(preferred?): probes a throwaway WebGL2 context (high-performance, like the real
 *     renderer) for UNMASKED_RENDERER_WEBGL and releases it; returns 'none' without WebGL2, even when a
 *     tier is forced, so boot can explain why. Then `?tier=high|mobile-high|mid|low`, the Options
 *     choice (preferred), or the classifier picks the tier (thrust-force's order).
 *   - Governor: steps quality down at runtime if frames stay slow (resolution, then bloom,
 *     then dust), so a wrong guess on an old phone or tablet still ends up smooth.
 *
 * Usage
 *   main.ts: const tier = detectTier(save.quality); new View(el, TIER_SETTINGS[tier]). Add a field to
 *   TierSettings and all four rows.
 *
 * Highlights
 *   - classifyGpu is asserted against real renderer strings in scripts/check.ts.
 *
 * See also: render/view.ts, main.ts, scripts/check.ts; CONTRIBUTING.md "18. Quality tiers".
 */
export type Tier = "high" | "mobile-high" | "mid" | "low";

export interface TierSettings {
    /** Max device pixel ratio for the drawing buffer. */
    dprCap: number;
    /** Drawing-buffer pixel budget: DPR drops further on big screens (iPad Pro, 4K) to stay under it. */
    maxPixels: number;
    /** Render-rate cap (0 = the display's rate). The game ticks at 40 Hz, so 60 fps is plenty on phones. */
    maxFps: number;
    /** Render rate for the menu's attract reel once nobody has touched anything for IDLE_AFTER s (main.ts). */
    idleFps: number;
    /** Main-thread ms a frame for models built ahead of need (View's build queue); at least one job runs. */
    buildMs: number;
    /** fBm octaves in the nebula sky (render/backdrop.ts): its full-screen cost on weak GPUs. */
    skyOctaves: number;
    /** A point light at the engines that lights the plating and trench walls round the ship. Fixed per
     *  tier, like shotLights, so the lit shaders are compiled for it once. */
    engineLight: boolean;
    /** A last full-screen lens pass (render/view.ts): a soft vignette, and a brief chromatic fringe on hits
     *  and blasts. One texture-bound pass; the Governor drops it before bloom. */
    lens: boolean;
    /** MSAA samples on the post-processing render target (0 = off). */
    msaa: number;
    bloom: boolean;
    /** Dust streaks in the speed field. */
    particles: number;
    /** Point lights carried by the nearest bolts, fireballs and the torpedo (render/view.ts). Fixed per
     *  tier: every lit shader is compiled for this many, so the count never changes in play. */
    shotLights: number;
}

const MP = 1e6;
export const TIER_SETTINGS: Record<Tier, TierSettings> = {
    high: {
        dprCap: 2,
        maxPixels: 8.3 * MP,
        maxFps: 0,
        idleFps: 30,
        buildMs: 6,
        msaa: 4,
        bloom: true,
        particles: 260,
        shotLights: 6,
        skyOctaves: 5,
        engineLight: true,
        lens: true,
    },
    "mobile-high": {
        dprCap: 2,
        maxPixels: 2.6 * MP,
        maxFps: 60,
        idleFps: 30,
        buildMs: 4,
        msaa: 2,
        bloom: true,
        particles: 200,
        shotLights: 2,
        skyOctaves: 5,
        engineLight: true,
        lens: true,
    },
    mid: {
        dprCap: 1.5,
        maxPixels: 2.1 * MP,
        maxFps: 60,
        idleFps: 30,
        buildMs: 4,
        msaa: 2,
        bloom: true,
        particles: 200,
        shotLights: 1,
        skyOctaves: 5,
        engineLight: false,
        lens: true,
    },
    low: {
        dprCap: 1,
        maxPixels: 1.3 * MP,
        maxFps: 60,
        idleFps: 24,
        buildMs: 3,
        msaa: 0,
        bloom: false,
        particles: 200,
        shotLights: 0,
        skyOctaves: 4,
        engineLight: false,
        lens: false,
    },
};

export interface GpuProbe {
    renderer: string;
    mobile: boolean;
    cores: number;
    memGB?: number;
}

export function classifyGpu(p: GpuProbe): Tier {
    const r = p.renderer.toLowerCase();
    if (/swiftshader|llvmpipe|software|basic render/.test(r) || (p.memGB ?? 8) <= 2) return "low";
    if (p.mobile) {
        // Every WebGL2-capable iOS / iPadOS device (A10+, 2016-) starts at mobile-high; the
        // pixel budget and the Governor catch the oldest. Safari under-reports cores, so check Apple first.
        if (/apple/.test(r)) return "mobile-high";
        // PowerVR (MediaTek Helio and other budget SoCs): low, whatever the core count.
        if (/powervr/.test(r)) return "low";
        const adreno = /adreno[^0-9]*(\d{3})/.exec(r);
        if (adreno) return +adreno[1] >= 700 ? "mobile-high" : +adreno[1] >= 630 ? "mid" : "low";
        if (/xclipse|immortalis/.test(r)) return "mobile-high";
        const mali = /mali-g(\d+)/.exec(r);
        if (mali) return +mali[1] >= 710 ? "mobile-high" : +mali[1] >= 76 ? "mid" : "low";
        return p.cores >= 8 ? "mid" : "low";
    }
    if (p.cores <= 2) return "low";
    // Entry-level / old discrete GPUs (GTX 9xx, 1030-1050, MX, GT): mid rather than high.
    if (/gtx ?(9\d\d|10[3-5]0)|\bmx ?\d{2,3}\b|\bgt ?\d{3,4}\b|rx ?5[56]0\b/.test(r)) return "mid";
    // Safari reports "Apple GPU" on every Mac, Intel ones included: Apple Silicon has 8+ cores.
    if (/apple gpu/.test(r)) return p.cores >= 8 ? "high" : "mid";
    if (/nvidia|geforce|rtx|radeon (rx|pro)|\brx ?\d{3,4}|apple m\d|arc\(tm\) a\d{3}/.test(r)) return "high";
    if (/arc|iris|radeon|vega/.test(r)) return "mid";
    if (/intel/.test(r)) return "low";
    return p.cores >= 8 ? "mid" : "low";
}

/** `?tier=` wins, then the Options choice, then the GPU probe. */
export function detectTier(preferred?: Tier): Tier | "none" {
    let renderer = "";
    try {
        const gl = document.createElement("canvas").getContext("webgl2", { powerPreference: "high-performance" });
        if (!gl) return "none";
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
        gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
        return "none";
    }
    // Overrides only once WebGL2 is known to work, so a forced tier can't hide a missing WebGL2.
    const forced = new URLSearchParams(location.search).get("tier");
    if (forced && forced in TIER_SETTINGS) return forced as Tier;
    if (preferred && preferred in TIER_SETTINGS) return preferred;
    const ua = navigator.userAgent;
    const mobile = /Mobi|Android|iPad|iPhone/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    return classifyGpu({
        renderer,
        mobile,
        cores: navigator.hardwareConcurrency || 4,
        memGB: (navigator as { deviceMemory?: number }).deviceMemory,
    });
}

/**
 * Governor: a safety net under the tier guess. Fed the time between rendered frames, it asks
 * for one step down (onStep) when the average stays slower than SLOW_MS for WINDOW_S, then
 * waits a fresh window before judging again. Steps never go back up, so quality can't
 * oscillate. SLOW_MS sits below iOS Low Power Mode's 30 fps cap, which must not count as slow.
 * Frames over 250 ms are clamped to 250, so one stall can't trigger a step on its own.
 * reset() after a pause, a hidden tab or a wave build (shader and texture uploads hitch).
 */
export class Governor {
    static SLOW_MS = 38;
    static WINDOW_S = 3;
    private sum = 0;
    private n = 0;
    private elapsed = 0;

    private onStep: () => boolean;

    constructor(onStep: () => boolean) {
        this.onStep = onStep;
    }

    frame(ms: number) {
        if (ms <= 0) return;
        // Clamp, don't drop, long frames: one stall (GC, a wave build) barely moves the average,
        // but a device that is simply very slow (several hundred ms a frame) must still count.
        ms = Math.min(ms, 250);
        this.sum += ms;
        this.n++;
        this.elapsed += ms / 1000;
        if (this.elapsed < Governor.WINDOW_S) return;
        const slow = this.sum / this.n > Governor.SLOW_MS;
        this.reset();
        if (slow && !this.onStep()) this.frame = () => {}; // nothing left to shed
    }

    reset() {
        this.sum = this.n = this.elapsed = 0;
    }
}
