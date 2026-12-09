/**
 * View — the three.js scene: reads the Game each frame and draws it. It never changes the Game.
 *
 * Purpose
 *   Turns the simulation into the 2.5D picture: the ship on its flat plane (a chase camera behind it,
 *   or a cockpit view), the world rushing toward it along -z, in voxel pixel art with HDR glow and bloom.
 *
 * Operations
 *   - constructor(host, tierSettings): renderer, HDR composer (RenderPass -> UnrealBloomPass ->
 *     OutputPass), lights, fog, backdrop, terrain, effects, the X-wing, the reticle and port marker.
 *   - resize(): on host resize; sets the pixel ratio from the tier and budget, and the camera's field of
 *     view and distance so the whole flight box stays on screen (wider on tall, narrow phones).
 *   - sync(game, dt): one frame. Applies a new wave's sector, places the ship (banking, S-foils, flames),
 *     poses every entity (pooled models, instanced fireballs and lasers), scrolls the terrain, drives the
 *     backdrop per stage (Death Star, message, planet), moves the camera and renders.
 *   - event(e, data, game): turns a GameEvent into effects: explosions, sparks, shake.
 *   - project(x, y, z, out?): world to screen, for floating score text and the threat markers.
 *   - degrade(): one step down in quality for the Governor (resolution, then bloom, then dust).
 *   - warmup(): compile every shader before play (then a frame's breath before the first full render).
 *   - Build-ahead: sync() runs queued jobs for up to TierSettings.buildMs a frame (at least one), so
 *     nothing heavy is built on the frame it first appears: the wave's fighters as the dogfight starts,
 *     the surface turrets and every trench obstacle over the approach (or as a practice trench
 *     starts), the next wave's planet and Death Star during the finale.
 *   - cockpit: camera mode (false chase, true first person). threat: 0..1, how close a blocking
 *     obstacle on the ship's line is (main.ts ticks a warning sound from it).
 *   - setGhost(p): the daily challenge's ghost (store/local_ghosts.ts) at p, or hidden (null).
 *
 * Highlights
 *   - Obstacles on a collision course glow red and pulse (an idea from KR48VR/deathstar-trench-run).
 *   - Dives (view-only): onto the surface on the approach, into the trench on its first run, and the
 *     pull-out after the port hit (the terrain drops away, the camera watches the station go from
 *     space). Every offset is zero at both ends of its window, so each joins the chase camera.
 *   - Feedback voxels: a contact shadow under the ship, glowing scorches where bolts land on the
 *     surface, wall-gun muzzle flares, trench strips that strobe red as the port nears, and smoke
 *     and sparks from a ship down to two shields or fewer. Ion storm waves pull the fog in.
 *   - Hits: laser strikes throw streaks back toward the shooter; craft and turrets that have taken a
 *     hit smoke and spark; the hunter trails red; a lost shield flashes a voxel shell round the ship.
 *   - Motion: the engines flare with the stick and the roll, the ship spins through an evasive roll,
 *     the trench's floor lights streak with speed and the view widens on the run to the port and while
 *     boosting, the finale's camera drifts back and round, and between waves the stars stretch into a
 *     hyperspace jump and snap back (all eased to zero at the ends; none with reduced motion).
 *   - Light: the nearest bolts, fireballs and the torpedo each carry a point light (TierSettings
 *     shotLights, a fixed pool), so shots light the trench walls and the ship's wings as they fire;
 *     cannon flashes at the wingtips, a pulsing trail behind the torpedo.
 *   - Debris: destroyed turrets, wall guns and mines throw hull chunks that bounce down the trench.
 *   - The approach bends the plating down with distance (SurfaceField.setCurve), so the station's
 *     limb curves away at first and flattens as you dive.
 *   - Trench chasers sit behind the camera (core/rules.ts CHASER_Z) and get no model; the HUD marks them.
 *   - Distance fade: a near-black fog (FADE_NEAR..FADE_FAR), so the far play field is dim and
 *     brightens as it closes in; deeper (DEEP_NEAR..DEEP_FAR) over the surface and in the trench,
 *     eased between stages. The sky, planet and Death Star opt out of fog.
 *   - The chase camera looks straight down -z and follows the ship across only by FOLLOW_X, so the
 *     level (the trench's vanishing point) stays centred in portrait and landscape.
 *   - Models are pooled by kind; per-obstacle models (gates, catwalks, pillars, the port) are kept
 *     spare by shape once built (a retried trench rebuilds nothing) and freed when the sector changes.
 *   - Engine glow (TierSettings.engineLight): a point light behind the ship lights the plating and the
 *     trench walls round it, brighter with thrust.
 *   - No allocation per frame: poses, the camera's targets, the seen-set and marker colours are reused.
 *   - Render interpolation: every entity keeps its previous tick position; the view blends by game.alpha.
 *
 * See also: render/models.ts, render/hazards.ts, render/backdrop.ts, render/deathstar.ts, render/terrain.ts,
 * fx/effects.ts, core/game.ts, core/rules.ts;
 * CONTRIBUTING.md "10. Rendering".
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { Game } from "../core/game";
import { APPROACH_SECONDS, BOOM_HOLD, BOOM_SECONDS, blocks, isEnemy, type Ent, type EntKind, type EventData, type GameEvent, type Stage } from "../core/rules";
import { clamp, lerp, smooth } from "../core/math";
import { COLORS, sectorFor, type Sector } from "../core/palette";
import { ROLL_SECONDS, SHIP_R, VMAX_X, VMAX_Y } from "../core/physics";
import { Effects } from "../fx/effects";
import { DustField, SpaceSky, VoxelPlanet, VoxelText } from "./backdrop";
import { DeathStar } from "./deathstar";
import { catwalkModel, fireballGeometry, gateModel, pillarModel, portModel, torpedoGeometry } from "./hazards";
import { MODELS, xwingModel, type ModelId } from "./models";
import { SurfaceField, TRENCH_DEPTH, TRENCH_SLOT, TrenchField, WALL_FACE } from "./terrain";
import type { TierSettings } from "./tier";
import { REDUCED_MOTION } from "../player/device";
import { blend, cubesMesh, disposeObject, glowMaterials, hdr, idlePose, instanced, type Character, type Cube, type PoseState } from "./voxel";

const BLOOM_STRENGTH = 0.85;
/** A craft's death briefly lifts the bloom by up to this, decaying at PUNCH_DECAY per second. */
const PUNCH_MAX = 0.6;
const PUNCH_DECAY = 9;
/** The shield shell's fade per second after a lost shield, and how many voxels make it. */
const SHELL_FADE = 3.2;
const SHELL_CUBES = 140;
/** The run to the port widens the view by up to PORT_FOV degrees over the last PORT_RUSH units. */
const PORT_FOV = 6;
const PORT_RUSH = 160;
/** The finale camera's drift: sideways and back, at its widest (eased in and out with the watch). */
const FINALE_DRIFT_X = 5;
const FINALE_DRIFT_Z = 6;
const FOV = 58;
const SHIP_SCALE = 0.8;
const MAX_SHOTS = 64;
/** Fog range: full brightness nearer than FADE_NEAR, about a quarter at the spawn distance (~160). */
const FADE_NEAR = 18;
const FADE_FAR = 210;
/** Entities further than this (beyond FADE_FAR, so unseen) get no model yet. */
const MODEL_FAR = -230;
/** Over the Death Star's surface and in its trench the fade is deeper: distant plating, walls and
 *  obstacles sit darker and brighten steadily as they close on the ship. */
const DEEP_NEAR = 6;
const DEEP_FAR = 150;
/** How far the chase camera follows the ship across. Low keeps the level centred; reframe() sizes the
 *  view so a ship at the edge of the flight box (BOUNDS.wide.x = 9) still fits: 9 * (1 - FOLLOW_X) + 1.2 <= NEED_HALF_W. */
const FOLLOW_X = 0.35;
/** The half-width (world units at the ship's plane) reframe() keeps on screen. */
const NEED_HALF_W = 7.4;

/** Display scale per model kind (the models are authored small; hitboxes are in world units). */
const SCALE: Partial<Record<EntKind, [number, number, number]>> = {
    tie: [1.5, 1.5, 1.5],
    interceptor: [1.5, 1.5, 1.5],
    bomber: [1.4, 1.4, 1.4],
    vader: [1.6, 1.6, 1.6],
    mine: [1.2, 1.2, 1.2],
    bunker: [1.6, 1, 1.6],
    tower: [1.6, 1, 1.6],
    node: [1.3, 1, 1.3],
    // Its frame then spans about 2.5 units, close to the 2-unit catch radius (PICKUP_R + the ship's).
    pickup: [2, 2, 2],
    wallgun: [1.3, 1.3, 1.3],
};
const POOLED: EntKind[] = ["tie", "interceptor", "bomber", "vader", "mine", "bunker", "tower", "node", "pickup", "wallgun"];
/** Entity kinds whose model has another name. */
const MODEL_OF: Partial<Record<EntKind, ModelId>> = { mine: "probe" };
const pooledModel = (kind: EntKind) => MODELS[MODEL_OF[kind] ?? (kind as ModelId)]();
/** Built ahead per pooled ground kind (surface turrets, wall guns, mines): about as many as are in view at once. */
const GROUND_AHEAD = 5;
/** A per-obstacle model's shape: equal keys build identical models (the sector's glow aside). */
const obstacleKey = (kind: EntKind, x: number, y: number, w: number, h: number) =>
    kind === "gate" ? `gate:${x},${y},${w},${h}` : kind === "pillar" ? `pillar:${w}` : kind === "port" ? `port:${x},${y}` : kind;
/** A per-obstacle model (catwalk, gate, pillar or the port), coloured by the sector's glow. */
const obstacleModel = (kind: EntKind, x: number, y: number, w: number, h: number, glow: number) =>
    kind === "catwalk" ? catwalkModel(glow) : kind === "gate" ? gateModel(x, y, w, h, glow) : kind === "pillar" ? pillarModel(w, glow) : portModel(x, y);
const IDLE_POSE = idlePose();
/** The reticle's and the port marker's colours: gold / warning, green on a lock. */
const RETICLE_GOLD = hdr(COLORS.gold, 2.4);
const RETICLE_LOCK = hdr(COLORS.port, 2.8);
const MARKER_WARN = hdr(COLORS.warn, 2.4);
const MARKER_LOCK = hdr(COLORS.port, 3);
/** The port's lock marker shows (and closes in) from this far ahead. */
const MARKER_RANGE = 150;
/** The engine glow: intensity at full thrust, range, and where it sits behind the ship (z). */
const ENGINE_LIGHT = 9;
const ENGINE_RANGE = 9;
const ENGINE_Z = 2.2;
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
/** The hunter's engine trail (core/game.ts: a lone, fast TIE). */
const HUNTER_COLOR = 0xff3a30;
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
/** The pull-out after the port hit: the terrain drops PULL_DROP below the ship over PULL_CLIMB
 *  seconds (the ship climbing out of the trench), and the station blows PULL_DELAY seconds in. */
/** The Death Star's radius at scale 1 (22 voxels of 3 units). */
const DS_RADIUS = 66;
const PULL_DROP = 70;
const PULL_CLIMB = 1.8;
const PULL_DELAY = 0.7;
/** Ion storm waves: the fog closes in. */
const ION_FAR = 115;
/** Hyperspace between waves: the stars stretch over the last HYPER_IN seconds of the wave-complete
 *  pause, rushing at up to HYPER_RUSH with HYPER_FOV more view, and snap back over HYPER_OUT. */
const HYPER_IN = 0.9;
const HYPER_OUT = 0.7;
const HYPER_RUSH = 700;
const HYPER_FOV = 10;
/** The trench boost widens the view by this much. */
const BOOST_FOV = 4;
/** The approach's curve: the plating drops CURVE_K * d^2 at view distance d (about 20 at the horizon),
 *  easing to flat by the end of the dive. */
const CURVE_K = 3e-4;
/** The daily ghost: a translucent X-wing in this colour. */
const GHOST_COLOR = 0x7fd8ff;
const GHOST_OPACITY = 0.3;
/** Shot lights: [colour, intensity, range] for the torpedo, fireballs and bolts; candidates nearer than
 *  LIGHT_FAR. */
const LIGHT_TORP: [number, number, number] = [COLORS.torpedo, 60, 22];
const LIGHT_FIRE: [number, number, number] = [COLORS.fireball, 30, 13];
const LIGHT_BOLT: [number, number, number] = [COLORS.laser, 24, 12];
const LIGHT_FAR = -60;
/** A chaser's shot is drawn (and lit) only once it is this close behind the ship's plane: from behind
 *  the camera it would fill the view. */
const REAR_SHOW = 2;
/** Ground kinds that throw bouncing hull chunks when destroyed. */
const CHUNKY: Partial<Record<EntKind, boolean>> = { bunker: true, tower: true, node: true, wallgun: true, mine: true };

interface Live {
    c: Character;
    kind: EntKind;
    pooled: boolean;
    /** A per-obstacle model's obstacleKey (its spare list). */
    key?: string;
    glow?: THREE.MeshBasicMaterial[];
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
    readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1500);
    private composer: EffectComposer;
    private bloom?: UnrealBloomPass;
    private dprScale = 1;
    private lost = false;
    /** Called when the GPU context is lost (main.ts pauses the run). */
    onContextLost = () => {};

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

    private ship: Character = xwingModel();
    private shipRoot = new THREE.Group();
    private reticle = new THREE.Group();
    private portMarker = new THREE.Group();
    private markerMats: THREE.MeshBasicMaterial[] = [];

    private live = new Map<number, Live>();
    private pool = new Map<EntKind, Character[]>();
    private fireballs: THREE.InstancedMesh;
    private lasers: THREE.InstancedMesh;
    private torpedo: THREE.Mesh;
    private dummy = new THREE.Object3D();

    private sectorN = -1;
    private t = 0;
    private roll = 0;
    private pitch = 0;
    private open = 1;
    private shake = 0;
    /** Extra bloom strength from a recent explosion. */
    private punch = 0;
    /** The shield shell round the ship after a hit: 1 just hit .. 0 gone. */
    private shellK = 0;
    private shell: THREE.InstancedMesh;
    /** Extra field of view on the run to the port, and the finale camera's drift (see updateDive). */
    private rushFov = 0;
    private driftX = 0;
    private driftZ = 0;
    private trailFlip = 0;
    private lastStage = "";
    private boomClock = 0;
    private camPos = new THREE.Vector3(0, 5, 10);
    private camLook = new THREE.Vector3(0, 3.5, -30);
    private shipVisible = true;
    /** The daily ghost (setGhost). */
    private ghostShip: Character = xwingModel();
    private ghostRoot = new THREE.Group();
    private ghostOn = false;
    private ghostX = 0;
    private ghostY = 0;
    private ghostRoll = 0;
    private ghostPose: PoseState = idlePose();
    /** Seconds since a new wave began after a hyperspace jump (HYPER_OUT and over: none). */
    private hyperT = HYPER_OUT;
    private hyperFov = 0;
    private boostFov = 0;
    private shotLights: THREE.PointLight[] = [];
    private engineLight?: THREE.PointLight;
    /** Work spread over frames (TierSettings.buildMs): models and backdrop built before they are needed. */
    private jobs: (() => void)[] = [];
    /** Per-obstacle models out of the scene (built ahead, or released), by obstacleKey. */
    private spare = new Map<string, Character[]>();
    /** Reused every frame (no allocation): the ship's pose, an entity's, the seen-set, camera targets. */
    private shipPose: PoseState = idlePose();
    private entPose: PoseState = idlePose();
    private seen = new Set<number>();
    private camTo = new THREE.Vector3();
    private camAt = new THREE.Vector3();
    /** This frame's light candidates: [x, y, z, priority], and which spec each uses. */
    private lightAt: number[][] = [];
    private lightSpec: [number, number, number][] = [];
    /** A dark voxel blob on the ground under the ship, to judge height. */
    private shadow = new THREE.Group();
    private shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false });
    /** The exhaust port's z while it is ahead in the trench, else null (drives the alarm strobe). */
    private portZ: number | null = null;

    /** Camera mode: false = chase, true = cockpit. */
    cockpit = false;
    /** 0..1: how close a blocking obstacle on the ship's line is. */
    threat = 0;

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

        // The player's X-wing.
        this.shipRoot.scale.setScalar(SHIP_SCALE);
        this.shipRoot.add(this.ship.group);
        this.scene.add(this.shipRoot);
        // The shadow: a stepped cross of thin slabs, so its edge reads as voxels.
        const slab = new THREE.BoxGeometry(1, 0.02, 1);
        for (const [w, l] of [
            [2.6, 1.2],
            [1.6, 2.2],
            [0.8, 2.8],
        ]) {
            const m = new THREE.Mesh(slab, this.shadowMat);
            m.scale.set(w, 1, l);
            this.shadow.add(m);
        }
        this.shadow.visible = false;
        this.scene.add(this.shadow);
        // The ghost: the X-wing in one translucent unlit material.
        const ghostMat = new THREE.MeshBasicMaterial({
            color: hdr(GHOST_COLOR, 0.9),
            transparent: true,
            opacity: GHOST_OPACITY,
            depthWrite: false,
            toneMapped: false,
        });
        this.ghostShip.group.traverse((n) => {
            const m = n as THREE.Mesh;
            if (!m.isMesh) return;
            (m.material as THREE.Material).dispose();
            m.material = ghostMat;
        });
        this.ghostRoot.scale.setScalar(SHIP_SCALE);
        this.ghostRoot.add(this.ghostShip.group);
        this.ghostRoot.visible = false;
        this.scene.add(this.ghostRoot);
        // Shot lights: always in the scene (at zero intensity when unused) so lit shaders never recompile.
        for (let i = 0; i < ts.shotLights; i++) {
            const l = new THREE.PointLight(0xffffff, 0, 10, 1.6);
            this.shotLights.push(l);
            this.lightAt.push([0, 0, 0, -Infinity]);
            this.lightSpec.push(LIGHT_BOLT);
            this.scene.add(l);
        }
        if (ts.engineLight) {
            // Always in the scene (dark when the ship is hidden), so the lit shaders never recompile.
            this.engineLight = new THREE.PointLight(COLORS.engine, 0, ENGINE_RANGE, 1.6);
            this.scene.add(this.engineLight);
        }
        // The shield shell: voxels spread evenly over an ellipsoid round the ship (a Fibonacci sphere).
        const cubes: Cube[] = [];
        const ga = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < SHELL_CUBES; i++) {
            const yy = 1 - (2 * (i + 0.5)) / SHELL_CUBES,
                rr = Math.sqrt(1 - yy * yy);
            cubes.push({ x: Math.cos(ga * i) * rr * 10, y: yy * 10, z: Math.sin(ga * i) * rr * 10, c: hdr(COLORS.torpedo, 1.2) });
        }
        this.shell = cubesMesh(cubes, 0.08, true);
        this.shell.visible = false;
        this.scene.add(this.shell);

        // Aim reticle and the port's lock marker: square brackets of glowing bars.
        const bar = (w: number, h: number, x: number, y: number, g: THREE.Group, c: number) => {
            const m = new THREE.MeshBasicMaterial({ color: hdr(c, 2.4), toneMapped: false, fog: false });
            const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), m);
            b.position.set(x, y, 0);
            g.add(b);
            this.markerMats.push(m);
            return m;
        };
        const ringOf = (g: THREE.Group, s: number, t: number, c: number) => {
            bar(s * 2 + t, t, 0, s, g, c);
            bar(s * 2 + t, t, 0, -s, g, c);
            bar(t, s * 2 + t, s, 0, g, c);
            bar(t, s * 2 + t, -s, 0, g, c);
        };
        ringOf(this.reticle, 0.55, 0.06, COLORS.gold);
        bar(0.1, 0.1, 0, 0, this.reticle, COLORS.gold);
        ringOf(this.portMarker, 1.25, 0.1, COLORS.warn);
        this.portMarker.visible = false;
        this.scene.add(this.reticle, this.portMarker);

        // Instanced projectiles.
        this.fireballs = instanced(
            fireballGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
            MAX_SHOTS
        );
        this.lasers = instanced(
            new THREE.BoxGeometry(0.11, 0.11, 2.8),
            new THREE.MeshBasicMaterial({ color: hdr(COLORS.laser, 3.2), toneMapped: false }),
            MAX_SHOTS
        );
        for (const m of [this.fireballs, this.lasers]) {
            m.count = 0;
            this.scene.add(m);
        }
        this.torpedo = new THREE.Mesh(
            torpedoGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
        );
        this.torpedo.visible = false;
        this.scene.add(this.torpedo);

        // HDR (half-float) target where the GPU can render to it; some older Android GPUs can't, and
        // would show nothing, so they get 8-bit (glows clip a little, everything else is the same).
        const ext = this.renderer.extensions;
        const hdrOk = ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");
        const target = new THREE.WebGLRenderTarget(1, 1, {
            type: hdrOk ? THREE.HalfFloatType : THREE.UnsignedByteType,
            samples: ts.msaa,
        });
        this.composer = new EffectComposer(this.renderer, target);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        if (ts.bloom) {
            const b = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM_STRENGTH, 0.45, 0.8);
            this.composer.addPass(b);
            this.bloom = b;
        }
        this.composer.addPass(new OutputPass());
        this.resize();
        // The host's size is set by CSS (on portrait phones it leaves room for the controls).
        new ResizeObserver(() => this.resize()).observe(host);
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
        this.camera.aspect = w / h;
        this.reframe();
    }

    private camDist = 9.5;
    /** The field of view reframe() chose; the approach dive widens it briefly. */
    private baseFov = FOV;
    /** Progress through the approach, 0..1 (0 in every other stage). */
    private approachU = 0;
    /** The dives (onto the surface, into the trench): camera lift and look-down, FOV kick, roll, the
     *  ship's pitch and the streaks' surge. All 0 outside a dive. */
    private diveLift = 0;
    private diveLook = 0;
    private diveFov = 0;
    private diveRoll = 0;
    private divePitch = 0;
    private diveRush = 0;
    /** The pull-out: how far the terrain has dropped below the climbing ship (boom stage). */
    private pullDrop = 0;
    /** This wave is an ion storm (shorter sight). */
    private ion = false;
    /** 0 (space's fade) .. 1 (the deeper surface and trench fade), eased between stages. */
    private deep = 0;
    /** Vertical offsets for the trench (and everything in it) and for the plating it is cut into. */
    private trenchY = 0;
    private plateY = 0;
    /** Field of view and chase distance: keep the whole flight box on screen, even on a tall phone. */
    private reframe() {
        const aspect = this.camera.aspect;
        const fov = this.cockpit ? 72 : aspect >= 1.2 ? FOV : clamp(FOV + (1.2 - aspect) * 40, FOV, 80);
        this.camera.fov = this.baseFov = fov;
        const tan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
        this.camDist = Math.max(9.5, NEED_HALF_W / (tan * aspect));
        this.camera.updateProjectionMatrix();
    }

    setCockpit(on: boolean) {
        if (this.cockpit === on) return;
        this.cockpit = on;
        this.reframe();
    }

    /** One step down in quality for the Governor: resolution (x0.8 a step to DPR 1), then bloom, then dust. */
    degrade(): boolean {
        const step = (what: string) => (console.info(`[trench-run] smoother frames: ${what}`), true);
        if (this.renderer.getPixelRatio() > 1.01) {
            this.dprScale *= 0.8;
            this.resize();
            return step(`resolution x${this.renderer.getPixelRatio().toFixed(2)}`);
        }
        if (this.bloom?.enabled) return ((this.bloom.enabled = false), step("bloom off"));
        if (this.dust.lines.visible) return ((this.dust.lines.visible = false), step("dust off"));
        return false;
    }

    /** Compile every shader in the scene, and render once through the composer, before play. */
    async warmup() {
        // compile() skips invisible objects; show the explosion's parts for the pass.
        const hidden = [...this.deathStar.hiddenObjects(), this.shadow, this.shell, this.ghostRoot];
        for (const o of hidden) o.visible = true;
        // A context loss mid-compile makes three's readiness poll throw (restore drops its material
        // records) and its promise never settles; stop waiting then, the restored context recompiles on use.
        const el = this.renderer.domElement;
        let onLost = () => {};
        const lost = new Promise<void>((r) => (onLost = r));
        el.addEventListener("webglcontextlost", onLost, { once: true });
        await Promise.race([this.renderer.compileAsync(this.scene, this.camera), lost]);
        el.removeEventListener("webglcontextlost", onLost);
        for (const o of hidden) o.visible = false;
        // A breath for the page (the splash repaints) before the first full frame uploads everything.
        await new Promise((r) => setTimeout(r));
        this.composer.render();
        this.effects.clear();
    }

    /** World position to screen pixels in the host (for floating text). */
    /** World to canvas pixels, into `out` (no allocation: the threat markers call it every frame). A point
     *  behind the camera is mirrored, so it still lies on the side of the screen it is on. */
    project(x: number, y: number, z: number, out: ScreenPoint = { x: 0, y: 0, visible: false }): ScreenPoint {
        const v = this.projV.set(x, y, z).project(this.camera);
        const el = this.renderer.domElement;
        const k = v.z > 1 ? -1 : 1;
        out.x = ((k * v.x + 1) / 2) * el.clientWidth;
        out.y = ((1 - k * v.y) / 2) * el.clientHeight;
        out.visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
        return out;
    }
    private projV = new THREE.Vector3();

    /** Show the daily ghost at p (ship-plane x, y), or hide it. */
    setGhost(p: { x: number; y: number } | null) {
        this.ghostOn = !!p;
        if (p) ((this.ghostX = p.x), (this.ghostY = p.y));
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
        // Gate and catwalk glow come from the sector; rebuild any live or spare per-obstacle models.
        this.live.forEach((l, id) => {
            if (l.pooled) return;
            this.scene.remove(l.c.group);
            disposeObject(l.c.group);
            this.live.delete(id);
        });
        this.spare.forEach((list) => list.forEach((c) => disposeObject(c.group)));
        this.spare.clear();
    }

    // ---- Events ------------------------------------------------------------------------------------

    event(e: GameEvent, d: EventData, game: Game) {
        const fx = this.effects;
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
            this.shake = Math.max(this.shake, 0.12 + (BLAST_SCALE[k] ?? 1) * 0.08);
            if (fighter) this.punch = Math.min(PUNCH_MAX, this.punch + 0.2 * (BLAST_SCALE[k] ?? 1));
            if (CHUNKY[k]) {
                // Hull chunks bounce down the trench (off its walls and floor) or along the plating.
                const inTrench = game.stage === "trench" && game.entryZ > 0;
                const floor = inTrench ? this.trenchY + 0.15 : this.surface.heightAt(d.x, d.z, game.scroll) + this.plateY;
                const n = Math.round(8 * (BLAST_SCALE[k] ?? 1));
                fx.chunks(d.x, d.y, d.z, COLORS.fireball, n, game.speed, inTrench ? WALL_FACE : 0, floor);
            }
        } else if (e === "spark") fx.hitSparks(d.x, d.y, d.z + 1, COLORS.gold, 6);
        else if (e === "hurt") fx.hitSparks(d.x, d.y, d.z, BLAST_COLOR[d.kind ?? "tie"] ?? COLORS.gold, 9);
        else if (e === "hit") {
            this.shake = 0.7;
            this.shellK = 1;
            fx.sparks(game.ship.x, game.ship.y, 0, COLORS.warn, 14);
        } else if (e === "shield" || (e === "bonus" && d.kind === "pickup")) {
            fx.ring(game.ship.x, game.ship.y, 0, COLORS.torpedo, 2.5);
            if (d.kind === "pickup") fx.sparks(d.x, d.y, d.z, COLORS.torpedo, 14); // the cell bursts as you take it
        }
        else if (e === "port") {
            fx.blast(d.x, d.y, d.z, COLORS.port, 3.6);
            fx.ring(d.x, d.y, d.z, 0xffffff, 6);
            this.shake = 1.4;
            this.boomClock = 0;
        } else if (e === "miss") {
            fx.blast(d.x, d.y, d.z, COLORS.warn, 1.6);
            this.shake = 0.9;
        } else if (e === "die") {
            // Smaller than its 2.6 plain blast: the ship sits right in front of the camera.
            fx.fighterBlast(game.ship.x, game.ship.y, 0, COLORS.engine, 1.3);
            fx.ring(game.ship.x, game.ship.y, 0, 0xffffff, 4);
            this.shake = 1.2;
            this.punch = PUNCH_MAX * 0.5;
            this.shipVisible = false;
        } else if (e === "force") fx.ring(game.ship.x, game.ship.y, 0, COLORS.gold, 5);
    }

    // ---- Models ------------------------------------------------------------------------------------

    private acquire(e: Ent, game: Game): Live {
        const kind = e.kind;
        const glow = game.sector.glow;
        const pooled = POOLED.includes(kind);
        const key = pooled ? undefined : obstacleKey(kind, e.x, e.y, e.w, e.h);
        const c = pooled
            ? (this.pool.get(kind)?.pop() ?? pooledModel(kind))
            : (this.spare.get(key!)?.pop() ?? obstacleModel(kind, e.x, e.y, e.w, e.h, glow));
        const live: Live = { c, kind, pooled, key };
        if (kind === "catwalk" || kind === "gate" || kind === "pillar") live.glow = glowMaterials(c.group);
        const s = SCALE[kind];
        if (s) c.group.scale.set(s[0], s[1], s[2]);
        this.scene.add(c.group);
        return live;
    }

    private release(l: Live) {
        this.scene.remove(l.c.group);
        // The collision warning tints the glow: a model set aside goes back to its plain colour.
        if (l.glow) for (const m of l.glow) m.color.setRGB(1, 1, 1);
        if (l.pooled) this.stash(this.pool, l.kind, l.c);
        else this.stash(this.spare, l.key!, l.c);
    }

    private stash<K>(map: Map<K, Character[]>, k: K, c: Character) {
        let list = map.get(k);
        if (!list) map.set(k, (list = []));
        list.push(c);
    }

    /** Queue the builds a stage is about to need (called as each stage begins). */
    private planAhead(game: Game, stage: Stage) {
        const w = game.wave;
        const pooled = (kind: EntKind, n: number) => {
            for (let i = this.pool.get(kind)?.length ?? 0; i < n; i++) this.jobs.push(() => this.stash(this.pool, kind, pooledModel(kind)));
        };
        if (stage === "space") {
            // The wave's fighters: as many of each kind as its biggest group, before they arrive.
            const most = new Map<EntKind, number>();
            for (const g of w.groups) most.set(g.kind, Math.max(most.get(g.kind) ?? 0, g.count));
            most.forEach((n, kind) => pooled(kind, n));
        } else if (stage === "approach" || (stage === "trench" && game.practice)) {
            const ground = new Map<EntKind, number>();
            for (const it of w.surface ?? []) ground.set(it.kind, (ground.get(it.kind) ?? 0) + 1);
            const shapes = new Map<string, () => Character>();
            const need = new Map<string, number>();
            const sectorN = this.sectorN;
            const glow = game.sector.glow;
            const shape = (kind: EntKind, x: number, y: number, w: number, h: number) => {
                const k = obstacleKey(kind, x, y, w, h);
                need.set(k, (need.get(k) ?? 0) + 1);
                shapes.set(k, () => obstacleModel(kind, x, y, w, h, glow));
            };
            for (const it of w.trench.items) {
                if (it.kind === "wallgun" || it.kind === "mine") ground.set(it.kind, (ground.get(it.kind) ?? 0) + 1);
                else shape(it.kind, it.x, it.y, it.w, it.h);
            }
            shape("port", w.trench.port.x, w.trench.port.y, 0, 0);
            ground.forEach((n, kind) => pooled(kind, Math.min(n, GROUND_AHEAD)));
            need.forEach((n, k) => {
                for (let i = this.spare.get(k)?.length ?? 0; i < n; i++)
                    // A sector change in between frees the spares and changes the glow: skip a stale job.
                    this.jobs.push(() => this.sectorN === sectorN && this.stash(this.spare, k, shapes.get(k)!()));
            });
        } else if (stage === "boom" && !game.practice) {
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
        this.live.forEach((l) => this.release(l));
        this.live.clear();
        this.effects.clear();
        this.shipVisible = true;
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

        // New stage: a swoosh of motion is handled by sfx; reset the finale clock and the Death Star.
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
        this.updateDive(game);

        // ---- The ship
        const k = blend(dt, 8);
        this.roll += (clamp(s.vx * 0.075, -0.75, 0.75) - this.roll) * k;
        this.pitch += (clamp(s.vy * 0.035, -0.35, 0.35) + this.divePitch - this.pitch) * k;
        this.open += ((stage === "approach" ? 0.25 : 1) - this.open) * blend(dt, 4);
        const showShip = this.shipVisible && game.phase !== "over" && !this.cockpit;
        const blink = s.invuln > 0 && !game.god && Math.floor(t * 14) % 2 === 0;
        this.shipRoot.visible = showShip && !blink;
        this.shipRoot.position.set(sx, sy, 0);
        // The engines flare with the stick (and hardest through a roll); the ship spins once through a roll.
        const steer = clamp(Math.hypot(s.vx / VMAX_X, s.vy / VMAX_Y), 0, 1);
        const rolling = s.roll > 0 ? 1 - s.roll / ROLL_SECONDS : 0;
        const spin = s.roll > 0 ? s.rollDir * Math.PI * 2 * smooth(0, 1, rolling) : 0;
        const pose = this.shipPose;
        pose.dt = dt;
        pose.t = t;
        pose.roll = this.roll + spin;
        pose.pitch = this.pitch;
        pose.open = this.open;
        pose.thrust = clamp(0.5 + game.speed / 140, 0.5, 1) + 0.35 * steer + (s.roll > 0 ? 0.4 : 0);
        pose.aux = 0;
        pose.flash = s.invuln > 1.2 && !game.god ? 0.7 : 0;
        this.ship.pose(pose);
        if (this.engineLight) {
            this.engineLight.position.set(sx, sy - 0.2, ENGINE_Z);
            this.engineLight.intensity = this.shipRoot.visible ? ENGINE_LIGHT * (pose.thrust / 1.35) * (0.92 + 0.08 * Math.sin(t * 37)) : 0;
        }
        if (showShip && dt > 0) {
            this.trailFlip ^= 1;
            if (this.trailFlip) for (const ox of [-1.15, 1.15]) for (const oy of [-0.45, 0.45]) this.effects.trail(sx + ox, sy + oy, 1.4, COLORS.engine);
            // Damage: at two shields or fewer a wing smokes and sparks, more as shields run out.
            if (game.phase === "play" && !game.god && game.shields <= 2) {
                const wing = this.trailFlip ? 1.3 : -1.3;
                if (Math.random() < [0.7, 0.45, 0.25][game.shields]) this.effects.smoke(sx + wing, sy + 0.15, 0.6);
                if (Math.random() < 0.05 * (3 - game.shields)) this.effects.sparks(sx + wing, sy, 0.4, COLORS.warn, 2);
            }
        }
        this.placeShadow(game, sx, sy, showShip);
        // The shield shell: flashes on a lost shield and fades as it swells.
        this.shellK = Math.max(0, this.shellK - dt * SHELL_FADE);
        this.shell.visible = this.shellK > 0 && showShip;
        if (this.shell.visible) {
            const g = 1 + 0.25 * (1 - this.shellK);
            this.shell.position.set(sx, sy, 0);
            this.shell.scale.set(2.3 * g, 1.2 * g, 2.1 * g);
            this.shell.rotation.y = t * 1.5;
            (this.shell.material as THREE.MeshBasicMaterial).opacity = this.shellK * (0.4 + 0.15 * Math.sin(t * 40));
        }
        // The daily ghost: banks with its own drift, engines at the ship's thrust.
        this.ghostRoot.visible = this.ghostOn && game.phase === "play";
        if (this.ghostRoot.visible) {
            const dx = this.ghostX - this.ghostRoot.position.x;
            this.ghostRoll += (clamp(dx / Math.max(dt, 1e-3) * 0.075, -0.75, 0.75) - this.ghostRoll) * k;
            this.ghostRoot.position.set(this.ghostX, this.ghostY, 0);
            const gp = Object.assign(this.ghostPose, pose);
            gp.roll = this.ghostRoll;
            gp.pitch = gp.flash = 0;
            this.ghostShip.pose(gp);
        }
        this.reticle.visible = game.phase === "play" && (stage === "space" || stage === "surface" || stage === "trench");
        this.reticle.position.set(sx, sy, -22);
        this.reticle.scale.setScalar(2.2 + 0.12 * Math.sin(t * 6));

        // ---- Entities
        this.syncEntities(game, a, dt, sx, sy);

        // ---- Terrain and backdrop per stage
        this.syncBackdrop(game, dt);

        // ---- Effects, camera, render
        this.effects.update(dt);
        this.shake = Math.max(0, this.shake - dt * 2.2);
        this.punch *= Math.exp(-dt * PUNCH_DECAY);
        if (this.bloom) this.bloom.strength = BLOOM_STRENGTH + this.punch;
        this.moveCamera(sx, sy, dt);
        if (!this.lost) this.composer.render();
    }

    /** The contact shadow sits on the surface panels or the trench floor, smaller and fainter with height. */
    private placeShadow(game: Game, sx: number, sy: number, showShip: boolean) {
        const st = game.stage;
        const inTrench = (st === "trench" || st === "miss" || st === "boom") && game.entryZ > 0;
        const onSurface = st === "surface" || ((st === "trench" || st === "miss" || st === "boom") && !inTrench);
        // Gone once the ship climbs out after the port hit (the ground drops away).
        this.shadow.visible = showShip && (inTrench || onSurface) && this.pullDrop < 0.5;
        if (!this.shadow.visible) return;
        // On the trench floor or the plating, wherever the dive has them (trenchY, plateY).
        const ground = inTrench ? 0.24 + this.trenchY : this.surface.heightAt(sx, 0, game.scroll) + 0.03 + this.plateY;
        const k = clamp(1.25 - (sy - ground) * 0.12, 0.45, 1.1);
        this.shadow.position.set(sx, ground, 0);
        this.shadow.scale.set(k * SHIP_SCALE, 1, k * SHIP_SCALE);
        this.shadowMat.opacity = 0.55 * k;
    }

    private syncEntities(game: Game, a: number, dt: number, sx: number, sy: number) {
        const ship = game.ship;
        const seen = this.seen;
        seen.clear();
        let nl = 0,
            nf = 0;
        let threat = 0;
        let portEnt: Ent | undefined;
        let torp: Ent | undefined;
        const d = this.dummy;
        for (const c of this.lightAt) c[3] = -Infinity;
        for (const e of game.ents) {
            const x = lerp(e.px, e.x, a),
                y = lerp(e.py, e.y, a),
                z = lerp(e.pz, e.z, a);
            if (e.kind === "fireball" && e.mode === 1 && z > REAR_SHOW) continue;
            if (e.kind === "laser" || e.kind === "fireball" || e.kind === "torpedo")
                this.lightCandidate(x, y, z, e.kind === "torpedo" ? LIGHT_TORP : e.kind === "fireball" ? LIGHT_FIRE : LIGHT_BOLT);
            if (e.kind === "laser") {
                if (nl >= MAX_SHOTS) continue;
                d.position.set(x, y, z);
                // Pitch from the dive, yaw from aim assist (the bolt is a box along z, so either end leads).
                d.rotation.set(Math.atan2(-e.vy, e.vz), Math.atan(e.vx / e.vz), 0);
                d.scale.setScalar(1);
                d.updateMatrix();
                this.lasers.setMatrixAt(nl++, d.matrix);
                continue;
            }
            if (e.kind === "fireball") {
                if (nf >= MAX_SHOTS) continue;
                d.position.set(x, y, z);
                d.rotation.set(this.t * 3 + e.id, this.t * 4, 0);
                d.scale.setScalar(1 + 0.15 * Math.sin(this.t * 18 + e.id));
                d.updateMatrix();
                this.fireballs.setMatrixAt(nf++, d.matrix);
                continue;
            }
            if (e.kind === "torpedo") {
                torp = e;
                this.torpedo.position.set(x, y, z);
                this.torpedo.rotation.z = this.t * 12;
                this.torpedo.scale.setScalar(1 + 0.15 * Math.sin(this.t * 30));
                if (dt > 0) this.effects.trail(x + (Math.random() - 0.5) * 0.2, y + (Math.random() - 0.5) * 0.2, z + 0.7, COLORS.torpedo);
                continue;
            }
            // Trench chasers sit behind the camera: no model (on a tall phone it would fill the foreground).
            if (z < MODEL_FAR || (e.mode === 4 && isEnemy(e.kind))) continue;
            let l = this.live.get(e.id);
            if (!l) this.live.set(e.id, (l = this.acquire(e, game)));
            seen.add(e.id);
            const g = l.c.group;
            g.position.set(x, 0, z);
            const base = Object.assign(this.entPose, IDLE_POSE);
            base.t = this.t + e.id;
            base.dt = dt;
            base.flash = e.flash > 0 ? 0.6 : 0;
            if (isEnemy(e.kind)) {
                g.position.y = y;
                g.rotation.y = Math.PI;
                base.roll = clamp((e.x - e.px) * 3.2, -0.8, 0.8);
                base.pitch = clamp((e.y - e.py) * -1.5, -0.4, 0.4);
            } else if (e.kind === "pickup") {
                g.position.y = y;
            } else if (e.kind === "mine") {
                g.position.y = y + this.trenchY;
            } else if (e.kind === "bunker") {
                g.rotation.y = Math.PI;
                base.open = e.rise;
            } else if (e.kind === "tower") {
                g.rotation.y = Math.PI;
                base.open = e.rise;
                base.aux = clamp(Math.atan2(sx - e.x, Math.max(1, -e.z)), -1.1, 1.1);
            } else if (e.kind === "wallgun") {
                g.position.set(e.ax, e.y + this.trenchY, z);
                const dx = sx - e.ax,
                    dz = -e.z;
                g.rotation.y = e.ax > 0 ? Math.PI : 0;
                base.aux = clamp(e.ax > 0 ? Math.atan2(dz, -dx) : Math.atan2(-dz, dx), -0.9, 0.9);
            } else if (e.kind === "catwalk") {
                // Trench obstacles ride the trench's offset (lower until the ship has dropped in).
                g.position.set(0, e.y + this.trenchY, z);
            } else if (e.kind === "gate" || e.kind === "port") {
                g.position.set(0, this.trenchY, z);
                if (e.kind === "port") portEnt = e;
            } else if (e.kind === "pillar") {
                g.position.set(e.x, this.trenchY, z);
            }
            // Collision warning: an obstacle on the ship's line glows red and pulses as it closes in.
            if (l.glow && z > -75 && z < 2) {
                const on = blocks(e, ship.x, ship.y, SHIP_R * 1.5);
                const w = on ? clamp(1 - -z / 75, 0.2, 1) * (0.65 + 0.35 * Math.sin(this.t * 14)) : 0;
                for (const m of l.glow) m.color.setRGB(1, 1 - 0.85 * w, 1 - 0.9 * w);
                if (on) threat = Math.max(threat, clamp(1 - -z / 60, 0, 1));
            }
            l.c.pose(base);
            // Damage: a craft or turret that has taken a hit smokes, and now and then sparks; the hunter trails red.
            if (dt > 0 && (e.hits > 0 || e.hunter)) {
                const hy = g.position.y + (e.h ? e.h * 0.6 : 0);
                // Lighter smoke than the player's (it reads against space) and burning embers.
                if (e.hits > 0 && Math.random() < dt * 16) this.effects.smoke(x + (Math.random() - 0.5) * 1.2, hy + 0.3, z + 0.8, 0.42);
                if (e.hits > 0 && Math.random() < dt * 12) this.effects.trail(x + (Math.random() - 0.5), hy, z + 0.8, COLORS.fireball);
                if (e.hits > 0 && Math.random() < dt * 4) this.effects.sparks(x, hy, z + 0.6, COLORS.warn, 2);
                if (e.hunter && Math.random() < dt * 30) this.effects.trail(x, g.position.y, z + 1.4, HUNTER_COLOR);
            }
        }
        // Return the models of entities that are gone.
        this.live.forEach((l, id) => {
            if (!seen.has(id)) {
                this.release(l);
                this.live.delete(id);
            }
        });
        this.lasers.count = nl;
        this.fireballs.count = nf;
        this.lasers.instanceMatrix.needsUpdate = true;
        this.fireballs.instanceMatrix.needsUpdate = true;
        this.torpedo.visible = !!torp;
        this.threat = threat;
        this.shotLights.forEach((l, i) => {
            const c = this.lightAt[i];
            if (c[3] === -Infinity) return void (l.intensity = 0);
            const [colour, power, range] = this.lightSpec[i];
            l.position.set(c[0], c[1], c[2]);
            l.color.setHex(colour);
            l.intensity = power;
            l.distance = range;
        });

        // The port's lock marker: brackets that close in and turn green when the shot is lined up.
        this.portZ = portEnt && !portEnt.dead && game.stage === "trench" ? portEnt.z : null;
        const showMarker = !!portEnt && !portEnt.dead && game.stage === "trench" && portEnt.z > -MARKER_RANGE;
        this.portMarker.visible = showMarker;
        if (showMarker && portEnt) {
            this.portMarker.position.set(portEnt.x, portEnt.y + this.trenchY, portEnt.z + 1);
            const near = clamp(1 - -portEnt.z / MARKER_RANGE, 0, 1);
            this.portMarker.scale.setScalar(1 + (1 - near) * 1.2);
            const c = game.lock ? MARKER_LOCK : MARKER_WARN;
            for (let i = this.markerMats.length - 4; i < this.markerMats.length; i++) this.markerMats[i].color.copy(c);
        }
        // The reticle turns green on a lock.
        for (let i = 0; i < 5; i++) this.markerMats[i].color.copy(game.lock ? RETICLE_LOCK : RETICLE_GOLD);
    }

    /** Keep the shot lights on the nearest shots (the torpedo first): replace the weakest candidate. */
    private lightCandidate(x: number, y: number, z: number, spec: [number, number, number]) {
        if (!this.shotLights.length || z < LIGHT_FAR || z > 6) return;
        const pri = (spec === LIGHT_TORP ? 100 : 0) - Math.abs(z);
        let w = 0;
        for (let i = 1; i < this.lightAt.length; i++) if (this.lightAt[i][3] < this.lightAt[w][3]) w = i;
        const c = this.lightAt[w];
        if (pri <= c[3]) return;
        c[0] = x;
        c[1] = y;
        c[2] = z;
        c[3] = pri;
        this.lightSpec[w] = spec;
    }

    /**
     * The dives, computed before anything is placed (trench obstacles ride the trench's offset). Each
     * offset is zero at both ends of its window, so each joins the plain chase camera seamlessly.
     */
    private updateDive(game: Game) {
        const stage = game.stage;
        // Onto the surface: u runs 0..1 over the approach; bump = sin(pi u) drives the streak surge.
        // The swoop is lopsided: dive peaks at 45% and is gone by 85%, so the last stretch is level
        // flight over the arriving plating; zoom holds tight through the middle and lets go by the cut;
        // flare skims the camera lower and lifts the nose a touch as it levels out.
        const u = (this.approachU = stage === "approach" ? clamp(game.stageT / APPROACH_SECONDS, 0, 1) : 0);
        const bump = Math.sin(Math.PI * u);
        const dive = u < 0.45 ? smooth(0, 0.45, u) : 1 - smooth(0.45, 0.85, u);
        const zoom = smooth(0.05, 0.5, u) * (1 - smooth(0.7, 1, u));
        const flare = Math.sin(Math.PI * smooth(0.65, 1, u));
        // Into the trench. The trench is cut into the surface: its floor sits TRENCH_DEPTH below the
        // plating. Before the entrance the whole trench is drawn that much lower, so you look down into
        // the slot; just past it the ship drops in (p 0 -> 1) as the trench rises around it to its game
        // height. Every run, retries too: a retry also starts outside the entrance.
        const inTrenchStage = stage === "trench" || stage === "miss" || stage === "boom";
        const p = inTrenchStage ? smooth(-5, 50, game.entryZ) : 0;
        // The camera's look down into the slot, from 30 before the entrance to 50 inside.
        const tv = stage === "trench" ? clamp((game.entryZ + 30) / 80, 0, 1) : 0;
        const tb = Math.sin(Math.PI * tv);
        // Out of the Death Star (boom): the ship climbs out (the terrain drops away beneath it, nose up),
        // the camera tilts up to watch the station go from space, and it all eases back before the next
        // wave's dogfight begins.
        const bc = stage === "boom" ? this.boomClock : 0;
        const climb = stage === "boom" ? smooth(0, PULL_CLIMB, bc) : 0;
        const watch = stage === "boom" ? smooth(0.2, 1.6, bc) * (1 - smooth(BOOM_SECONDS + BOOM_HOLD - 1.6, BOOM_SECONDS + BOOM_HOLD - 0.1, bc)) : 0;
        this.pullDrop = PULL_DROP * climb;
        this.trenchY = -TRENCH_DEPTH * (1 - p) - this.pullDrop;
        this.plateY = inTrenchStage ? TRENCH_DEPTH * p - this.pullDrop : 0;
        this.diveLift = 2.4 * dive - 0.9 * flare + 3 * tb + 1.5 * watch;
        this.diveLook = 7 * dive - 1.6 * flare + 9 * tb - 6 * watch;
        // The approach zooms in toward the surface (narrower); the trench dive and the pull-out widen.
        this.diveFov = -15 * zoom + 7 * tb + 4 * watch;
        this.diveRoll = 0.1 * Math.sin(2 * Math.PI * u);
        // Nose down as it drops into the slot, then level; nose up as it climbs out.
        this.divePitch = -0.45 * Math.sin(Math.PI * p) + 0.45 * Math.sin(Math.PI * climb);
        this.diveRush = 70 * bump + 50 * tb;
        // The run to the port: the view widens a little as it closes (the strips strobe too).
        this.rushFov = stage === "trench" && this.portZ !== null ? PORT_FOV * smooth(-PORT_RUSH, -20, this.portZ) : 0;
        // The finale: once the ship has climbed clear the camera drifts back and to one side, yawing onto
        // the explosion; it eases home with the watch before the next wave.
        const drift = smooth(PULL_CLIMB, BOOM_SECONDS, bc) * watch;
        this.driftX = FINALE_DRIFT_X * drift;
        this.driftZ = FINALE_DRIFT_Z * drift;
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
            const grow = smooth(0.15, 0.85, u),
                settle = smooth(0.1, 0.75, u);
            const s = 1 + 2.2 * grow;
            const top = lerp(42 + DS_RADIUS, -4, settle); // the station's top, from the sky to just under the plating
            ds.scale.setScalar(s);
            ds.position.set(lerp(-70, 0, grow), top - DS_RADIUS * s, lerp(-360, -330, grow));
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
            if (e < 0.6) this.shake = Math.max(this.shake, 0.5 * (1 - e / 0.6));
            const jolt = Math.max(0, 1 - Math.abs(e - 0.97) / 0.06, 1 - Math.abs(e - 1.28) / 0.06);
            this.shake = Math.max(this.shake, 0.4 * jolt);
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
        this.sky.update(this.t, this.camera.position);

        // Surface: slides in on the approach, runs under the surface stage, stops at the trench's entrance.
        const surfaceOn = stage === "approach" || stage === "surface" || stage === "trench" || stage === "miss" || stage === "boom";
        this.surface.group.visible = surfaceOn;
        if (surfaceOn) {
            let edge = 500,
                entry = -500;
            // On the approach the plating sweeps in from the horizon toward you, once the station's top
            // has settled under it (the station's own close-up); in the trench stages it is the plating
            // the trench is cut into (plateY).
            // Held back until the station fills the view (from 78%, once it has nearly finished growing),
            // then quick: done by 92%, so the near zone is covered before the camera's look-down would
            // show the station's curve dropping away beneath the plating.
            if (stage === "approach") edge = lerp(-390, 30, smooth(0.78, 0.92, this.approachU));
            else if (stage !== "surface") entry = game.entryZ;
            // The station's limb: the plating curves away as it arrives and flattens as you level out.
            this.surface.setCurve(stage === "approach" ? CURVE_K * (1 - smooth(0.8, 1, this.approachU)) : 0);
            this.surface.update(game.scroll, edge, entry, pulse);
            this.surface.group.position.y = stage === "approach" ? 0 : this.plateY;
        }
        const trenchOn = stage === "trench" || stage === "miss" || stage === "boom";
        const trenchShown = trenchOn && this.pullDrop < PULL_DROP * 0.98;
        this.trench.group.visible = trenchShown;
        this.trench.group.position.y = this.trenchY;
        // The rim: the plating either side of the slot, beyond the entrance, flush with the walls' tops.
        this.rim.group.visible = trenchShown;
        if (trenchShown) {
            this.rim.update(game.scroll, game.entryZ, -500, pulse);
            this.rim.group.position.y = this.plateY;
        }
        if (trenchOn) {
            // Alarm: the strips strobe red over the last 160 units to the port (a steady tint with reduced motion).
            const near = this.portZ === null ? 0 : clamp(1 - -this.portZ / 160, 0, 1);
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
        this.hyperFov = HYPER_FOV * hyper;
        this.boostFov += ((game.boosting && !REDUCED_MOTION ? BOOST_FOV : 0) - this.boostFov) * blend(dt, 4);
        const flying = (game.stage === "space" ? 34 : game.speed + this.diveRush) + HYPER_RUSH * hyper;
        this.dust.update(flying, dt);

        // Distance fade: deeper over the surface and in the trench (it eases in as the plating arrives
        // on the approach, and back out as the ship climbs clear after the port hit, so the explosion
        // reads in open space). Ion storms keep their shorter sight on top.
        const overStation =
            stage === "surface" || stage === "trench" || stage === "miss" || (stage === "approach" && this.approachU > 0.78);
        const deepTarget = overStation && this.pullDrop < PULL_DROP * 0.5 ? 1 : 0;
        this.deep += (deepTarget - this.deep) * blend(dt || 0.016, 2.5);
        const fog = this.scene.fog as THREE.Fog;
        fog.near = lerp(FADE_NEAR, DEEP_NEAR, this.deep);
        fog.far = lerp(this.ion ? ION_FAR : FADE_FAR, this.ion ? ION_FAR * 0.7 : DEEP_FAR, this.deep);
        this.hemi.intensity = stage === "trench" ? 1.1 : 1.5;
    }

    private moveCamera(sx: number, sy: number, dt: number) {
        const c = this.camera;
        const tp = this.camTo;
        const tl = this.camAt;
        if (this.cockpit) {
            tp.set(sx, sy + 0.55, 1.4);
            tl.set(sx, sy + 0.3, -40);
        } else {
            // The camera looks straight down -z (no yaw, a fixed downward tilt), so the level's centre
            // line, the trench's vanishing point, stays in the middle of the view in either
            // orientation. A tall screen pulls the camera back and up but keeps the same tilt.
            const d = this.camDist;
            tp.set(sx * FOLLOW_X, 4.3 + (sy - 4) * 0.5 + (d - 9.5) * 0.12, d);
            tl.set(tp.x, tp.y - 0.9 - (sy - 4) * 0.05, d - 41.5);
            // The dives (approach, trench entry): the camera rises and looks down, then levels out
            // (every offset is 0 at both ends, so it joins the chase camera seamlessly).
            tp.y += this.diveLift;
            tl.y -= this.diveLook;
            if (!REDUCED_MOTION) ((tp.x += this.driftX), (tp.z += this.driftZ));
        }
        const k = this.cockpit ? 1 : blend(dt || 0.016, 10);
        this.camPos.lerp(tp, k);
        this.camLook.lerp(tl, k);
        c.position.copy(this.camPos);
        if (this.shake > 0) {
            const m = this.shake * 0.35;
            c.position.x += (Math.random() - 0.5) * m;
            c.position.y += (Math.random() - 0.5) * m;
        }
        c.lookAt(this.camLook);
        // A gentle roll into turns, plus, on the approach, a banking S through the dive.
        const calm = this.cockpit || REDUCED_MOTION;
        c.rotation.z += -this.roll * 0.12 + (calm ? 0 : this.diveRoll);
        // A rush of speed in a dive: the field of view widens, then settles.
        const fov = this.baseFov + (calm ? 0 : this.diveFov + this.rushFov + this.hyperFov + this.boostFov);
        if (c.fov !== fov) {
            c.fov = fov;
            c.updateProjectionMatrix();
        }
    }
}
