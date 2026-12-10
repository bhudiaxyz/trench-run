/**
 * View — the three.js scene: reads the Game each frame and draws it, composed with the view's parts
 * below. It never changes the Game.
 *
 * Purpose
 *   Turns the simulation into the 2.5D picture: the ship on its flat plane (a chase camera behind it,
 *   or a cockpit view), the world rushing toward it along -z, in voxel pixel art with HDR glow and bloom.
 *
 * Operations
 *   - constructor(host, tierSettings): renderer, HDR composer (RenderPass -> UnrealBloomPass ->
 *     OutputPass -> the lens pass where the tier has it), lights, fog, backdrop, terrain, effects and the parts.
 *   - resize(): on host resize; sets the pixel ratio from the tier and budget, then the camera's framing.
 *   - sync(game, dt): one frame. Applies a new wave's sector, runs the dive, syncs every part, drives
 *     the backdrop per stage (Death Star, message, planet, terrain, dust, fog) and renders.
 *   - event(e, data, game): turns a GameEvent into effects: explosions, sparks, shake.
 *   - project(x, y, z, out?): world to screen, for floating score text and the threat markers.
 *   - degrade(): one step down in quality for the Governor (resolution, then the lens pass, bloom, dust).
 *   - warmup(): compile every shader before play (then a frame's breath before the first full render).
 *   - Build-ahead: sync() runs queued jobs for up to TierSettings.buildMs a frame (at least one), so
 *     nothing heavy is built on the frame it first appears: the cast's models (Cast.plan) and, during
 *     the finale, the next wave's planet and Death Star.
 *   - setCockpit(on), setGhost(p), reset(); threat: 0..1, how close a blocking obstacle on the ship's
 *     line is (main.ts ticks a warning sound from it).
 *
 * Highlights
 *   - Its parts (after tribal-lands' view): render/camera.ts (ChaseCamera: framing, the dives, FOV kicks,
 *     shake), render/player.ts (PlayerShip: the X-wing, engine glow, shadow, shield shell, ghost,
 *     reticle and port marker), render/cast.ts (Cast: entity models, pools, collision warnings, damage),
 *     render/shots.ts (Shots: lasers, fireballs, the torpedo and the shot lights).
 *   - Feedback voxels: glowing scorches where bolts land on the surface, wall-gun muzzle flares, trench
 *     strips that strobe red as the port nears. Ion storm waves pull the fog in.
 *   - Motion: the trench's floor lights streak with speed, and between waves the stars stretch into a
 *     hyperspace jump and snap back (eased to zero at the ends; none with reduced motion).
 *   - Debris: destroyed turrets, wall guns and mines throw hull chunks that bounce down the trench.
 *   - The approach bends the plating down with distance (SurfaceField.setCurve), so the station's
 *     limb curves away at first and flattens as you dive.
 *   - Distance fade: a near-black fog (FADE_NEAR..FADE_FAR), so the far play field is dim and
 *     brightens as it closes in; deeper (DEEP_NEAR..DEEP_FAR) over the surface and in the trench,
 *     eased between stages. The sky, planet and Death Star opt out of fog.
 *   - Render interpolation: every entity keeps its previous tick position; the view blends by game.alpha.
 *
 * See also: the parts above, render/backdrop.ts, render/deathstar.ts, render/terrain.ts, fx/effects.ts,
 * core/game.ts, core/rules.ts; CONTRIBUTING.md "10. Rendering".
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { Game } from "../core/game";
import { APPROACH_SECONDS, BOOM_HOLD, BOOM_SECONDS, isEnemy, type EntKind, type EventData, type GameEvent, type Stage } from "../core/rules";
import { clamp, lerp, smooth } from "../core/math";
import { COLORS, sectorFor, type Sector } from "../core/palette";
import { Effects } from "../fx/effects";
import { REDUCED_MOTION } from "../player/device";
import { DustField, SpaceSky, VoxelPlanet, VoxelText } from "./backdrop";
import { ChaseCamera, PULL_DROP } from "./camera";
import { Cast } from "./cast";
import { DeathStar } from "./deathstar";
import { PlayerShip, type ShipFrame } from "./player";
import { REAR_SHOW, Shots } from "./shots";
import { SurfaceField, TRENCH_SLOT, TrenchField, WALL_FACE } from "./terrain";
import type { TierSettings } from "./tier";
import { blend } from "./voxel";

const BLOOM_STRENGTH = 0.85;
/** A craft's death briefly lifts the bloom by up to this, decaying at PUNCH_DECAY per second. */
const PUNCH_MAX = 0.6;
const PUNCH_DECAY = 9;
/** Fog range: full brightness nearer than FADE_NEAR, about a quarter at the spawn distance (~160). */
const FADE_NEAR = 18;
const FADE_FAR = 210;
/** Over the Death Star's surface and in its trench the fade is deeper: distant plating, walls and
 *  obstacles sit darker and brighten steadily as they close on the ship. */
const DEEP_NEAR = 6;
const DEEP_FAR = 150;
const BLAST_COLOR: Partial<Record<EntKind, number>> = {
    tie: COLORS.impGlow,
    interceptor: COLORS.impLens,
    bomber: COLORS.impLens,
    vader: 0xff4a4a,
    bunker: COLORS.fireball,
    tower: COLORS.fireball,
    node: 0x5ad8ff,
    wallgun: COLORS.fireball,
    mine: COLORS.impLens,
    fireball: COLORS.fireball,
};
const BLAST_SCALE: Partial<Record<EntKind, number>> = {
    tie: 1,
    interceptor: 0.9,
    bomber: 1.5,
    vader: 2,
    bunker: 1.2,
    tower: 1.5,
    node: 1.8,
    wallgun: 0.9,
    mine: 0.9,
};
/** Ground kinds that throw bouncing hull chunks when destroyed. */
const CHUNKY: Partial<Record<EntKind, boolean>> = { bunker: true, tower: true, node: true, wallgun: true, mine: true };
/** The Death Star's radius at scale 1 (22 voxels of 3 units). */
const DS_RADIUS = 66;
/** The approach's close-up: the station grows to 1 + DS_ZOOM times its size, its front kept at least
 *  DS_NEAR ahead of the ship (it is a front shell: growing pushes its centre back). */
const DS_ZOOM = 3.4;
const DS_NEAR = 40;
/** The approach's hand-over: the plating sweeps in over [PLATE_IN, PLATE_SWEPT] of the approach,
 *  brightening from PLATE_DIM to full by PLATE_LIT, so it reads as the station's close-up resolving. */
const PLATE_IN = 0.74;
const PLATE_SWEPT = 0.9;
const PLATE_LIT = 0.97;
const PLATE_DIM = 0.2;
/** The station blows PULL_DELAY seconds after the port hit, once the ship is climbing clear. */
const PULL_DELAY = 0.7;
/** Ion storm waves: the fog closes in. */
const ION_FAR = 115;
/** Hyperspace between waves: the stars stretch over the last HYPER_IN seconds of the wave-complete
 *  pause, rushing at up to HYPER_RUSH with HYPER_FOV more view, and snap back over HYPER_OUT. */
const HYPER_IN = 0.9;
const HYPER_OUT = 0.7;
const HYPER_RUSH = 700;
const HYPER_FOV = 10;
/** The approach's curve: the plating drops CURVE_K * d^2 at view distance d (about 20 at the horizon),
 *  easing to flat by the end of the dive. */
const CURVE_K = 3e-4;
/** The trench's strips strobe red over the last ALARM_RANGE units to the port. */
const ALARM_RANGE = 160;
/** The lens pass (TierSettings.lens): how far the corners darken, and the chromatic fringe (in UV at the
 *  corners) per unit of camera shake and of bloom punch, capped at LENS_FRINGE_MAX. */
const LENS_VIGNETTE = 0.32;
const LENS_FRINGE_SHAKE = 0.006;
const LENS_FRINGE_PUNCH = 0.01;
const LENS_FRINGE_MAX = 0.012;

/** The last pass, on display colours after OutputPass: a soft vignette (it keeps the eye on the play
 *  plane and the backdrop's edges dull) and a radial red / blue split that flares on hits and blasts. */
function lensPass() {
    return new ShaderPass({
        uniforms: { tDiffuse: { value: null }, uFringe: { value: 0 }, uVignette: { value: LENS_VIGNETTE } },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
            uniform sampler2D tDiffuse;
            uniform float uFringe, uVignette;
            varying vec2 vUv;
            void main() {
                vec2 d = vUv - 0.5;
                float r2 = dot(d, d);
                vec2 off = d * (uFringe * 2.0 * r2 / 0.5);
                vec4 c = texture2D(tDiffuse, vUv);
                c.r = texture2D(tDiffuse, vUv + off).r;
                c.b = texture2D(tDiffuse, vUv - off).b;
                c.rgb *= 1.0 - uVignette * smoothstep(0.08, 0.5, r2);
                gl_FragColor = c;
            }`,
    });
}

/** A point on the canvas, in CSS pixels; visible when it is in front of the camera and on screen. */
export interface ScreenPoint {
    x: number;
    y: number;
    visible: boolean;
}
/** View.project's shape, for the HUD modules that place things over the canvas. */
export type Projector = (x: number, y: number, z: number, out?: ScreenPoint) => ScreenPoint;

export class View {
    readonly renderer: THREE.WebGLRenderer;
    readonly scene = new THREE.Scene();
    private composer: EffectComposer;
    private bloom?: UnrealBloomPass;
    private lens?: ShaderPass;
    private dprScale = 1;
    private lost = false;
    /** Called when the GPU context is lost (main.ts pauses the run). */
    onContextLost = () => {};

    private cam = new ChaseCamera();
    private player: PlayerShip;
    private cast: Cast;
    private shots: Shots;
    private sky: SpaceSky;
    private planet = new VoxelPlanet();
    private deathStar = new DeathStar();
    private text = new VoxelText();
    private dust: DustField;
    private surface = new SurfaceField();
    /** The plating either side of the trench's slot, beyond the entrance. */
    private rim = new SurfaceField(TRENCH_SLOT);
    private trench = new TrenchField();
    private effects: Effects;
    private hemi = new THREE.HemisphereLight(0xffffff, 0x223344, 1.5);
    private sun = new THREE.DirectionalLight(0xffffff, 2.4);

    private sectorN = -1;
    private t = 0;
    /** Extra bloom strength from a recent explosion. */
    private punch = 0;
    private lastStage = "";
    private boomClock = 0;
    /** Seconds since a new wave began after a hyperspace jump (HYPER_OUT and over: none). */
    private hyperT = HYPER_OUT;
    /** This wave is an ion storm (shorter sight). */
    private ion = false;
    /** 0 (space's fade) .. 1 (the deeper surface and trench fade), eased between stages. */
    private deep = 0;
    /** The exhaust port's z while it is ahead in the trench, else null (drives the alarm strobe). */
    private portZ: number | null = null;
    /** Work spread over frames (TierSettings.buildMs): models and backdrop built before they are needed. */
    private jobs: (() => void)[] = [];
    /** What the ship needs each frame (reused: no allocation). */
    private shipFrame: ShipFrame;
    private projV = new THREE.Vector3();

    constructor(
        host: HTMLElement,
        private ts: TierSettings
    ) {
        this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        // Trench walls and the surface are cut by clipping planes in their materials.
        this.renderer.localClippingEnabled = true;
        host.append(this.renderer.domElement);
        // Mobile browsers drop the GPU context under memory pressure or in the background. Calling
        // preventDefault lets it be restored; until then nothing renders, and main.ts pauses the run.
        const el = this.renderer.domElement;
        el.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            this.lost = true;
            this.onContextLost();
        });
        el.addEventListener("webglcontextrestored", () => (this.lost = false));

        // Distance fade: a near-black fog, so the far play field is dim and brightens as it closes in.
        this.scene.fog = new THREE.Fog(0x05070f, FADE_NEAR, FADE_FAR);
        this.sun.position.set(-6, 10, 8);
        this.sky = new SpaceSky(ts.skyOctaves);
        this.scene.add(this.hemi, this.sun, this.sky.mesh, this.planet.group, this.deathStar.group, this.text.group);
        this.dust = new DustField(ts.particles);
        this.scene.add(this.dust.lines, this.surface.group, this.rim.group, this.trench.group);
        this.effects = new Effects(this.scene);
        this.player = new PlayerShip(this.scene, ts.engineLight);
        this.cast = new Cast(this.scene);
        this.shots = new Shots(this.scene, ts.shotLights);
        this.shipFrame = { cockpit: false, divePitch: 0, trenchY: 0, plateY: 0, pullDrop: 0, surface: this.surface, effects: this.effects };

        // HDR (half-float) target where the GPU can render to it; some older Android GPUs can't, and
        // would show nothing, so they get 8-bit (glows clip a little, everything else is the same).
        const ext = this.renderer.extensions;
        const hdrOk = ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");
        const target = new THREE.WebGLRenderTarget(1, 1, {
            type: hdrOk ? THREE.HalfFloatType : THREE.UnsignedByteType,
            samples: ts.msaa,
        });
        this.composer = new EffectComposer(this.renderer, target);
        this.composer.addPass(new RenderPass(this.scene, this.cam.camera));
        if (ts.bloom) {
            const b = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM_STRENGTH, 0.45, 0.8);
            this.composer.addPass(b);
            this.bloom = b;
        }
        this.composer.addPass(new OutputPass());
        if (ts.lens) this.composer.addPass((this.lens = lensPass()));
        this.resize();
        // The host's size is set by CSS (on portrait phones it leaves room for the controls).
        new ResizeObserver(() => this.resize()).observe(host);
    }

    /** 0..1: how close a blocking obstacle on the ship's line is. */
    get threat() {
        return this.cast.threat;
    }

    resize() {
        const host = this.renderer.domElement.parentElement!;
        const w = Math.max(1, host.clientWidth),
            h = Math.max(1, host.clientHeight);
        // DPR: the tier cap, lowered further to keep big screens under the pixel budget, times the governor's scale.
        const budget = Math.sqrt(this.ts.maxPixels / (w * h));
        this.renderer.setPixelRatio(Math.max(0.6, Math.min(devicePixelRatio, this.ts.dprCap, budget) * this.dprScale));
        this.renderer.setSize(w, h);
        this.composer.setPixelRatio(this.renderer.getPixelRatio());
        this.composer.setSize(w, h);
        this.cam.camera.aspect = w / h;
        this.cam.reframe();
    }

    setCockpit(on: boolean) {
        this.cam.setCockpit(on);
    }

    /** One step down in quality for the Governor: resolution (x0.8 a step to DPR 1), then the lens pass,
     *  bloom, and dust. */
    degrade(): boolean {
        const step = (what: string) => (console.info(`[trench-run] smoother frames: ${what}`), true);
        if (this.renderer.getPixelRatio() > 1.01) {
            this.dprScale *= 0.8;
            this.resize();
            return step(`resolution x${this.renderer.getPixelRatio().toFixed(2)}`);
        }
        if (this.lens?.enabled) return ((this.lens.enabled = false), step("lens off"));
        if (this.bloom?.enabled) return ((this.bloom.enabled = false), step("bloom off"));
        if (this.dust.lines.visible) return ((this.dust.lines.visible = false), step("dust off"));
        return false;
    }

    /** Compile every shader in the scene, and render once through the composer, before play. */
    async warmup() {
        // compile() skips invisible objects; show the explosion's parts for the pass.
        const hidden = [...this.deathStar.hiddenObjects(), ...this.player.hiddenObjects()];
        for (const o of hidden) o.visible = true;
        // A context loss mid-compile makes three's readiness poll throw (restore drops its material
        // records) and its promise never settles; stop waiting then, the restored context recompiles on use.
        const el = this.renderer.domElement;
        let onLost = () => {};
        const lost = new Promise<void>((r) => (onLost = r));
        el.addEventListener("webglcontextlost", onLost, { once: true });
        await Promise.race([this.renderer.compileAsync(this.scene, this.cam.camera), lost]);
        el.removeEventListener("webglcontextlost", onLost);
        for (const o of hidden) o.visible = false;
        // A breath for the page (the splash repaints) before the first full frame uploads everything.
        await new Promise((r) => setTimeout(r));
        this.composer.render();
        this.effects.clear();
    }

    /** World to canvas pixels, into `out` (no allocation: the threat markers call it every frame). A point
     *  behind the camera is mirrored, so it still lies on the side of the screen it is on. */
    project(x: number, y: number, z: number, out: ScreenPoint = { x: 0, y: 0, visible: false }): ScreenPoint {
        const v = this.projV.set(x, y, z).project(this.cam.camera);
        const el = this.renderer.domElement;
        const k = v.z > 1 ? -1 : 1;
        out.x = ((k * v.x + 1) / 2) * el.clientWidth;
        out.y = ((1 - k * v.y) / 2) * el.clientHeight;
        out.visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
        return out;
    }

    /** Show the daily ghost at p (ship-plane x, y), or hide it. */
    setGhost(p: { x: number; y: number } | null) {
        this.player.setGhost(p);
    }

    // ---- Sector ------------------------------------------------------------------------------------

    private applySector(s: Sector, n: number, message: string[], ion: boolean) {
        this.sectorN = n;
        this.sky.setSector(s);
        this.planet.setSector(s, 1000 + n);
        this.deathStar.setSector(s);
        this.surface.setSector(s);
        this.rim.setSector(s);
        this.trench.setSector(s);
        this.text.set(message, s.glow);
        this.hemi.color.setHex(s.sky);
        this.hemi.groundColor.setHex(s.ground);
        this.sun.color.setHex(s.sun);
        const fog = this.scene.fog as THREE.Fog;
        fog.color.setHex(s.ground).multiplyScalar(0.12);
        // An ion storm: the fog closes in (syncBackdrop) and takes on a faint charge of the sector's glow.
        this.ion = ion;
        if (ion) fog.color.lerp(new THREE.Color(s.glow), 0.06);
        this.dust.setColor(s.star);
        // Far scenery: a planet off to one side, the Death Star on the other.
        this.planet.group.position.set(190, 70, -560);
        this.planet.group.scale.setScalar(7.5);
        this.deathStar.group.position.set(-70, 42, -400);
        // Gate and catwalk glow come from the sector: per-obstacle models are rebuilt.
        this.cast.clearSector();
    }

    // ---- Events ------------------------------------------------------------------------------------

    event(e: GameEvent, d: EventData, game: Game) {
        const fx = this.effects;
        const cam = this.cam;
        if (e === "laser") {
            // The cannons that just fired (core/game.ts: the gun count has already moved on).
            const yo = (game.ship.gun - 1) % 2 === 0 ? 0.38 : -0.38;
            for (const sx of [-1, 1]) fx.muzzle(game.ship.x + sx * 1.05, game.ship.y + yo, -1.4, COLORS.laser);
        } else if (e === "fireball") {
            if (d.z > REAR_SHOW) return; // a chaser's, behind the camera
            fx.sparks(d.x, d.y, d.z, COLORS.fireball, 3);
            // A wall gun's muzzle flare: a small hot ring that blooms against the trench wall.
            if (d.kind === "wallgun") fx.ring(d.x * 0.92, d.y, d.z, COLORS.warn, 0.6);
        } else if (e === "impact") {
            const h = this.surface.heightAt(d.x, d.z, game.scroll);
            fx.hitSparks(d.x, h, d.z, COLORS.laser, 3);
            fx.scorch(d.x, h + 0.02, d.z, COLORS.fireball, game.speed);
        } else if (e === "pop") {
            fx.hitSparks(d.x, d.y, d.z, COLORS.fireball, 8);
            fx.ring(d.x, d.y, d.z, COLORS.fireball, 0.8);
        } else if (e === "kill") {
            const k = d.kind ?? "tie";
            const fighter = isEnemy(k);
            (fighter ? fx.fighterBlast : fx.blast).call(fx, d.x, d.y, d.z, BLAST_COLOR[k] ?? COLORS.fireball, BLAST_SCALE[k] ?? 1);
            cam.shake = Math.max(cam.shake, 0.12 + (BLAST_SCALE[k] ?? 1) * 0.08);
            if (fighter) this.punch = Math.min(PUNCH_MAX, this.punch + 0.2 * (BLAST_SCALE[k] ?? 1));
            if (CHUNKY[k]) {
                // Hull chunks bounce down the trench (off its walls and floor) or along the plating.
                const inTrench = game.stage === "trench" && game.entryZ > 0;
                const floor = inTrench ? cam.trenchY + 0.15 : this.surface.heightAt(d.x, d.z, game.scroll) + cam.plateY;
                const n = Math.round(8 * (BLAST_SCALE[k] ?? 1));
                fx.chunks(d.x, d.y, d.z, COLORS.fireball, n, game.speed, inTrench ? WALL_FACE : 0, floor);
            }
        } else if (e === "spark") fx.hitSparks(d.x, d.y, d.z + 1, COLORS.gold, 6);
        else if (e === "hurt") fx.hitSparks(d.x, d.y, d.z, BLAST_COLOR[d.kind ?? "tie"] ?? COLORS.gold, 9);
        else if (e === "hit") {
            cam.shake = 0.7;
            this.player.hit();
            fx.sparks(game.ship.x, game.ship.y, 0, COLORS.warn, 14);
        } else if (e === "shield" || (e === "bonus" && d.kind === "pickup")) {
            fx.ring(game.ship.x, game.ship.y, 0, COLORS.torpedo, 2.5);
            if (d.kind === "pickup") fx.sparks(d.x, d.y, d.z, COLORS.torpedo, 14); // the cell bursts as you take it
        } else if (e === "port") {
            fx.blast(d.x, d.y, d.z, COLORS.port, 3.6);
            fx.ring(d.x, d.y, d.z, 0xffffff, 6);
            cam.shake = 1.4;
            this.boomClock = 0;
        } else if (e === "miss") {
            fx.blast(d.x, d.y, d.z, COLORS.warn, 1.6);
            cam.shake = 0.9;
        } else if (e === "die") {
            // Smaller than its 2.6 plain blast: the ship sits right in front of the camera.
            fx.fighterBlast(game.ship.x, game.ship.y, 0, COLORS.engine, 1.3);
            fx.ring(game.ship.x, game.ship.y, 0, 0xffffff, 4);
            cam.shake = 1.2;
            this.punch = PUNCH_MAX * 0.5;
            this.player.die();
        } else if (e === "force") fx.ring(game.ship.x, game.ship.y, 0, COLORS.gold, 5);
    }

    // ---- Build-ahead -------------------------------------------------------------------------------

    /** Queue the builds a stage is about to need (called as each stage begins). */
    private planAhead(game: Game, stage: Stage) {
        this.cast.plan(game, stage, this.jobs);
        if (stage === "boom" && !game.practice) {
            const n = game.n + 1,
                s = sectorFor(n);
            this.jobs.push(
                () => this.deathStar.prepare(s),
                () => this.planet.prepare(s, 1000 + n)
            );
        }
    }

    /** Run queued jobs for up to the tier's buildMs (always at least one, so the queue drains). */
    private pump() {
        const end = performance.now() + this.ts.buildMs;
        do this.jobs.shift()!();
        while (this.jobs.length && performance.now() < end);
    }

    /** Remove every live model (a new run). */
    reset() {
        this.cast.reset();
        this.effects.clear();
        this.player.reset();
        this.sectorN = -1;
        // A new game starts its stage afresh (its build-ahead is planned again).
        this.lastStage = "";
    }

    // ---- Frame -------------------------------------------------------------------------------------

    sync(game: Game, dt: number) {
        this.t += dt;
        const t = this.t;
        const a = game.alpha;
        if (this.sectorN !== game.n) {
            // A wave following another (not a fresh run or a restart): the jump into it snaps back.
            this.hyperT = this.sectorN >= 0 && game.stage === "space" ? 0 : HYPER_OUT;
            this.applySector(game.sector, game.n, game.wave.message, game.wave.mod === "ion");
        }
        this.hyperT += dt;
        const stage = game.stage;
        const s = game.ship;
        const sx = lerp(s.px, s.x, a),
            sy = lerp(s.py, s.y, a);

        // New stage: reset the finale clock and the Death Star, and plan the stage's builds.
        if (stage !== this.lastStage) {
            if (stage === "space") this.deathStar.reset();
            if (stage === "boom") this.boomClock = 0;
            // A clean slate as the surface run and the trench begin, so nothing from the stage before
            // can linger (every effect would have faded already: the longest lives about 1.6 s).
            if (stage === "surface" || stage === "trench") this.effects.clear();
            this.lastStage = stage;
            this.planAhead(game, stage);
        }
        if (this.jobs.length) this.pump();
        const cam = this.cam;
        cam.dive(game, this.boomClock, this.portZ, dt);

        const port = this.cast.sync(game, dt, t, sx, cam.trenchY, this.effects);
        this.portZ = port && !port.dead && stage === "trench" ? port.z : null;
        this.shots.sync(game, t, dt, this.effects);
        const f = this.shipFrame;
        f.cockpit = cam.cockpit;
        f.divePitch = cam.divePitch;
        f.trenchY = cam.trenchY;
        f.plateY = cam.plateY;
        f.pullDrop = cam.pullDrop;
        f.port = port;
        this.player.sync(game, dt, t, sx, sy, f);

        this.syncBackdrop(game, dt);

        this.effects.update(dt);
        this.punch *= Math.exp(-dt * PUNCH_DECAY);
        if (this.bloom) this.bloom.strength = BLOOM_STRENGTH + this.punch;
        // The fringe is motion-like: none with reduced motion (the vignette stays).
        if (this.lens)
            this.lens.uniforms.uFringe.value = REDUCED_MOTION
                ? 0
                : Math.min(LENS_FRINGE_MAX, cam.shake * LENS_FRINGE_SHAKE + this.punch * LENS_FRINGE_PUNCH);
        cam.place(sx, sy, this.player.roll, dt);
        if (!this.lost) this.composer.render();
    }

    private syncBackdrop(game: Game, dt: number) {
        const stage = game.stage;
        const pulse = 0.85 + 0.25 * Math.sin(this.t * 3);
        const frac = game.stageT;

        // The Death Star: looms during the dogfight, fills the sky on the approach, sinks under the horizon
        // as the surface rises, and bursts at the end.
        const ds = this.deathStar.group;
        let dsVisible = false;
        if (stage === "space") {
            dsVisible = true;
            const p = clamp(frac / game.wave.d.spaceSeconds, 0, 1);
            ds.position.set(-70, 42, lerp(-420, -360, p));
            this.deathStar.setBrightness(1);
        } else if (stage === "approach") {
            dsVisible = true;
            // One continuous move rather than a crossfade: the station swings from the sky to dead ahead
            // and below while it grows, its top settling just under the horizon, so you dive at it and
            // level out over it. The surface plating then sweeps in from the horizon just above its top
            // (below), reading as its close-up, and covers it entirely by the end: no pop at the cut.
            const u = clamp(frac / APPROACH_SECONDS, 0, 1);
            // It finishes growing by 70%, a beat of close-up before the plating takes over.
            const grow = smooth(0.1, 0.7, u),
                settle = smooth(0.1, 0.7, u);
            const s = 1 + DS_ZOOM * grow;
            const top = lerp(42 + DS_RADIUS, -4, settle); // the station's top, from the sky to just under the plating
            ds.scale.setScalar(s);
            ds.position.set(lerp(-70, 0, grow), top - DS_RADIUS * s, Math.min(lerp(-360, -330, grow), -DS_NEAR - DS_RADIUS * s));
            // Toward the equator: the station rolls a quarter turn (the camera tilting onto its equator),
            // so its equatorial trench stands upright and runs over the top you dive onto, straight ahead
            // of the ship: the line the trench run will follow.
            ds.rotation.z = (Math.PI / 2) * settle;
            // Brighter as it fills the view, toward the plating's tone, so the hand-over isn't a jump.
            this.deathStar.setBrightness(1 + 1.2 * settle);
        } else if (stage === "boom") {
            dsVisible = true;
            this.boomClock += dt;
            ds.position.set(-20, 38, -170);
            // The station goes a beat after the hit (PULL_DELAY), once the ship is climbing clear. e reaches
            // 1 at 80% of BOOM_SECONDS, so its tail (e 1.75: the last debris, the faint final ring) ends
            // just before BOOM_SECONDS + BOOM_HOLD, when the next wave starts.
            const e = clamp((this.boomClock - PULL_DELAY) / (BOOM_SECONDS * 0.8 - PULL_DELAY), 0, 1.75);
            this.deathStar.explode(e);
            // A rumble that outlasts the flash while the shockwave rings pass, and a jolt at each
            // follow-up detonation (e 0.95, 1.25: DeathStar's pops).
            if (e < 0.6) this.cam.shake = Math.max(this.cam.shake, 0.5 * (1 - e / 0.6));
            const jolt = Math.max(0, 1 - Math.abs(e - 0.97) / 0.06, 1 - Math.abs(e - 1.28) / 0.06);
            this.cam.shake = Math.max(this.cam.shake, 0.4 * jolt);
        }
        ds.visible = dsVisible;
        if (stage !== "approach") {
            ds.scale.setScalar(1);
            ds.rotation.z = 0;
        }
        this.deathStar.group.rotation.y = 0;

        // The message the grid spells, flying in over the Death Star's face.
        const showText = stage === "approach";
        this.text.group.visible = showText;
        if (showText) {
            const u = clamp(frac / APPROACH_SECONDS, 0, 1);
            this.text.group.position.set(0, lerp(9, 17, u), lerp(-300, -30, u * u * 0.6 + u * 0.4));
            this.text.group.rotation.x = 0.35;
            this.text.setOpacity(clamp(Math.min(u * 6, (1 - u) * 5), 0, 1));
        }

        this.planet.update(this.t);
        this.sky.update(this.t, this.cam.camera.position);

        // Surface: slides in on the approach, runs under the surface stage, stops at the trench's entrance.
        const surfaceOn = stage === "approach" || stage === "surface" || stage === "trench" || stage === "miss" || stage === "boom";
        this.surface.group.visible = surfaceOn;
        if (surfaceOn) {
            let edge = 500,
                entry = -500;
            // On the approach the plating sweeps in from the horizon toward you, once the station's top
            // has settled under it (the station's own close-up); in the trench stages it is the plating
            // the trench is cut into (plateY).
            // Held back until the station's close-up fills the view (PLATE_IN), then quick: done by
            // PLATE_SWEPT, so the near zone is covered before the camera's look-down would show the
            // station's curve dropping away beneath the plating. It fades up from dim as it comes.
            const au = this.cam.approachU;
            if (stage === "approach") edge = lerp(-390, 30, smooth(PLATE_IN, PLATE_SWEPT, au));
            else if (stage !== "surface") entry = game.entryZ;
            // The station's limb: the plating curves away as it arrives and flattens as you level out.
            this.surface.setCurve(stage === "approach" ? CURVE_K * (1 - smooth(0.8, 1, au)) : 0);
            this.surface.setFade(stage === "approach" ? lerp(PLATE_DIM, 1, smooth(PLATE_IN, PLATE_LIT, au)) : 1);
            this.surface.update(game.scroll, edge, entry, pulse);
            this.surface.group.position.y = stage === "approach" ? 0 : this.cam.plateY;
        }
        const trenchOn = stage === "trench" || stage === "miss" || stage === "boom";
        const trenchShown = trenchOn && this.cam.pullDrop < PULL_DROP * 0.98;
        this.trench.group.visible = trenchShown;
        this.trench.group.position.y = this.cam.trenchY;
        // The rim: the plating either side of the slot, beyond the entrance, flush with the walls' tops.
        this.rim.group.visible = trenchShown;
        if (trenchShown) {
            this.rim.update(game.scroll, game.entryZ, -500, pulse);
            this.rim.group.position.y = this.cam.plateY;
        }
        if (trenchOn) {
            // Alarm: the strips strobe red over the last 160 units to the port (a steady tint with reduced motion).
            const near = this.portZ === null ? 0 : clamp(1 - -this.portZ / ALARM_RANGE, 0, 1);
            // The on phase saturates early: a partial blend with the bright base strips reads as pink, not red.
            const alarm = REDUCED_MOTION ? near * 0.6 : Math.sin(this.t * 11) > 0 ? Math.min(1, near * 2) : near * 0.15;
            // Speed streaks on the floor lights: faster trenches streak more, and the run to the port most.
            const streak = clamp((game.speed - 50) / 80, 0, 0.7) + 0.3 * near;
            this.trench.update(game.scroll, game.entryZ, pulse, alarm, streak);
        }

        // Dust streaks: the speed field. Stars drift slowly in space; everything rushes by lower down.
        // On the approach the streaks surge mid-dive (a rush of speed), then settle to the surface run.
        // Hyperspace: in over the end of the wave-complete pause (not in practice, which flies the same
        // wave again), out over the next wave's first moments.
        let hyper = 0;
        if (!REDUCED_MOTION) {
            if (stage === "boom" && !game.practice) hyper = smooth(BOOM_SECONDS + BOOM_HOLD - HYPER_IN, BOOM_SECONDS + BOOM_HOLD, game.stageT);
            else if (stage === "space") hyper = 1 - smooth(0, HYPER_OUT, this.hyperT);
        }
        this.cam.hyperFov = HYPER_FOV * hyper;
        const flying = (game.stage === "space" ? 34 : game.speed + this.cam.diveRush) + HYPER_RUSH * hyper;
        this.dust.update(flying, dt);

        // Distance fade: deeper over the surface and in the trench (it eases in as the plating arrives
        // on the approach, and back out as the ship climbs clear after the port hit, so the explosion
        // reads in open space). Ion storms keep their shorter sight on top.
        const overStation =
            stage === "surface" || stage === "trench" || stage === "miss" || (stage === "approach" && this.cam.approachU > PLATE_IN);
        const deepTarget = overStation && this.cam.pullDrop < PULL_DROP * 0.5 ? 1 : 0;
        this.deep += (deepTarget - this.deep) * blend(dt || 0.016, 2.5);
        const fog = this.scene.fog as THREE.Fog;
        fog.near = lerp(FADE_NEAR, DEEP_NEAR, this.deep);
        fog.far = lerp(this.ion ? ION_FAR : FADE_FAR, this.ion ? ION_FAR * 0.7 : DEEP_FAR, this.deep);
        this.hemi.intensity = stage === "trench" ? 1.1 : 1.5;
    }
}
