/**
 * Cast — every entity's model in the scene: fighters, turrets, mines, the shield cell and the trench
 * obstacles, posed each frame, with the collision warning and battle damage.
 *
 * Purpose
 *   Keeps the per-entity bookkeeping (models by id, pools by kind, spare obstacle models by shape)
 *   out of the view, which only asks how close a blocking obstacle is (threat) and where the exhaust
 *   port is (after tribal-lands' render/walkers.ts).
 *
 * Operations
 *   - new Cast(scene).
 *   - plan(game, stage, jobs): queues the models a stage is about to need onto the view's build-ahead
 *     queue (the wave's fighters as the dogfight starts; the surface turrets and every trench obstacle
 *     over the approach, or as a practice trench starts).
 *   - sync(game, dt, t, sx, trenchY, effects): models for every entity nearer than MODEL_FAR (not the
 *     shots: render/shots.ts), interpolated by game.alpha; returns this frame's port entity, if any.
 *     threat: 0..1, how close a blocking obstacle on the ship's line is.
 *   - clearSector(): a new sector changes the obstacles' glow: per-obstacle models, live and spare,
 *     are freed (queued jobs from before are skipped); reset(): a new run returns every model.
 *
 * Highlights
 *   - Models are pooled by kind; per-obstacle models (gates, catwalks, pillars, the port) are kept
 *     spare by shape once built, so a retried trench rebuilds nothing.
 *   - Obstacles on a collision course glow red and pulse (an idea from KR48VR/deathstar-trench-run).
 *   - Craft and turrets that have taken a hit smoke and spark; the hunter trails red.
 *   - Trench chasers sit behind the camera (core/rules.ts CHASER_Z) and get no model.
 *   - No allocation per frame beyond a model's first build: the pose and the seen-set are reused.
 *
 * See also: render/view.ts (owner), render/models.ts (MODELS), render/hazards.ts (obstacles),
 * render/voxel.ts; CONTRIBUTING.md "10. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { clamp, lerp } from "../core/math";
import { COLORS } from "../core/palette";
import { SHIP_R } from "../core/physics";
import { blocks, isEnemy, type Ent, type EntKind, type Stage } from "../core/rules";
import type { Effects } from "../fx/effects";
import { catwalkModel, gateModel, pillarModel, portModel } from "./hazards";
import { MODELS, type ModelId } from "./models";
import { disposeObject, glowMaterials, idlePose, type Character, type PoseState } from "./voxel";

/** Entities further than this (beyond the fog, so unseen) get no model yet. */
const MODEL_FAR = -230;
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
/** The collision warning: obstacles on the ship's line within WARN_RANGE glow red (fully at the ship),
 *  and threat rises over the last THREAT_RANGE. */
const WARN_RANGE = 75;
const THREAT_RANGE = 60;
/** The hunter's engine trail (core/game.ts: a lone, fast TIE). */
const HUNTER_COLOR = 0xff3a30;

interface Live {
    c: Character;
    kind: EntKind;
    pooled: boolean;
    /** A per-obstacle model's obstacleKey (its spare list). */
    key?: string;
    glow?: THREE.MeshBasicMaterial[];
}

function stash<K>(map: Map<K, Character[]>, k: K, c: Character) {
    let list = map.get(k);
    if (!list) map.set(k, (list = []));
    list.push(c);
}

export class Cast {
    private live = new Map<number, Live>();
    private pool = new Map<EntKind, Character[]>();
    /** Per-obstacle models out of the scene (built ahead, or released), by obstacleKey. */
    private spare = new Map<string, Character[]>();
    /** Bumped by clearSector, so a queued obstacle build from the sector before is skipped. */
    private version = 0;
    private pose: PoseState = idlePose();
    private seen = new Set<number>();
    /** 0..1: how close a blocking obstacle on the ship's line is. */
    threat = 0;

    constructor(private scene: THREE.Scene) {}

    plan(game: Game, stage: Stage, jobs: (() => void)[]) {
        const w = game.wave;
        const pooled = (kind: EntKind, n: number) => {
            for (let i = this.pool.get(kind)?.length ?? 0; i < n; i++) jobs.push(() => stash(this.pool, kind, pooledModel(kind)));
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
            const version = this.version;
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
                    jobs.push(() => this.version === version && stash(this.spare, k, shapes.get(k)!()));
            });
        }
    }

    sync(game: Game, dt: number, t: number, sx: number, trenchY: number, effects: Effects): Ent | undefined {
        const a = game.alpha;
        const ship = game.ship;
        const seen = this.seen;
        seen.clear();
        let threat = 0;
        let port: Ent | undefined;
        for (const e of game.ents) {
            if (e.kind === "laser" || e.kind === "fireball" || e.kind === "torpedo") continue;
            const x = lerp(e.px, e.x, a),
                y = lerp(e.py, e.y, a),
                z = lerp(e.pz, e.z, a);
            // Trench chasers sit behind the camera: no model (on a tall phone it would fill the foreground).
            if (z < MODEL_FAR || (e.mode === 4 && isEnemy(e.kind))) continue;
            let l = this.live.get(e.id);
            if (!l) this.live.set(e.id, (l = this.acquire(e, game)));
            seen.add(e.id);
            const g = l.c.group;
            g.position.set(x, 0, z);
            const base = Object.assign(this.pose, IDLE_POSE);
            base.t = t + e.id;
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
                g.position.y = y + trenchY;
            } else if (e.kind === "bunker") {
                g.rotation.y = Math.PI;
                base.open = e.rise;
            } else if (e.kind === "tower") {
                g.rotation.y = Math.PI;
                base.open = e.rise;
                base.aux = clamp(Math.atan2(sx - e.x, Math.max(1, -e.z)), -1.1, 1.1);
            } else if (e.kind === "wallgun") {
                g.position.set(e.ax, e.y + trenchY, z);
                const dx = sx - e.ax,
                    dz = -e.z;
                g.rotation.y = e.ax > 0 ? Math.PI : 0;
                base.aux = clamp(e.ax > 0 ? Math.atan2(dz, -dx) : Math.atan2(-dz, dx), -0.9, 0.9);
            } else if (e.kind === "catwalk") {
                // Trench obstacles ride the trench's offset (lower until the ship has dropped in).
                g.position.set(0, e.y + trenchY, z);
            } else if (e.kind === "gate" || e.kind === "port") {
                g.position.set(0, trenchY, z);
                if (e.kind === "port") port = e;
            } else if (e.kind === "pillar") {
                g.position.set(e.x, trenchY, z);
            }
            // Collision warning: an obstacle on the ship's line glows red and pulses as it closes in.
            if (l.glow && z > -WARN_RANGE && z < 2) {
                const on = blocks(e, ship.x, ship.y, SHIP_R * 1.5);
                const w = on ? clamp(1 - -z / WARN_RANGE, 0.2, 1) * (0.65 + 0.35 * Math.sin(t * 14)) : 0;
                for (const m of l.glow) m.color.setRGB(1, 1 - 0.85 * w, 1 - 0.9 * w);
                if (on) threat = Math.max(threat, clamp(1 - -z / THREAT_RANGE, 0, 1));
            }
            l.c.pose(base);
            // Damage: a craft or turret that has taken a hit smokes, and now and then sparks; the hunter trails red.
            if (dt > 0 && (e.hits > 0 || e.hunter)) {
                const hy = g.position.y + (e.h ? e.h * 0.6 : 0);
                // Lighter smoke than the player's (it reads against space) and burning embers.
                if (e.hits > 0 && Math.random() < dt * 16) effects.smoke(x + (Math.random() - 0.5) * 1.2, hy + 0.3, z + 0.8, 0.42);
                if (e.hits > 0 && Math.random() < dt * 12) effects.trail(x + (Math.random() - 0.5), hy, z + 0.8, COLORS.fireball);
                if (e.hits > 0 && Math.random() < dt * 4) effects.sparks(x, hy, z + 0.6, COLORS.warn, 2);
                if (e.hunter && Math.random() < dt * 30) effects.trail(x, g.position.y, z + 1.4, HUNTER_COLOR);
            }
        }
        // Return the models of entities that are gone.
        this.live.forEach((l, id) => {
            if (!seen.has(id)) {
                this.release(l);
                this.live.delete(id);
            }
        });
        this.threat = threat;
        return port;
    }

    clearSector() {
        this.version++;
        this.live.forEach((l, id) => {
            if (l.pooled) return;
            this.scene.remove(l.c.group);
            disposeObject(l.c.group);
            this.live.delete(id);
        });
        this.spare.forEach((list) => list.forEach((c) => disposeObject(c.group)));
        this.spare.clear();
    }

    reset() {
        this.live.forEach((l) => this.release(l));
        this.live.clear();
    }

    private acquire(e: Ent, game: Game): Live {
        const kind = e.kind;
        const pooled = POOLED.includes(kind);
        const key = pooled ? undefined : obstacleKey(kind, e.x, e.y, e.w, e.h);
        const c = pooled
            ? (this.pool.get(kind)?.pop() ?? pooledModel(kind))
            : (this.spare.get(key!)?.pop() ?? obstacleModel(kind, e.x, e.y, e.w, e.h, game.sector.glow));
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
        if (l.pooled) stash(this.pool, l.kind, l.c);
        else stash(this.spare, l.key!, l.c);
    }
}

