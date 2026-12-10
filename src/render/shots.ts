/**
 * Shots — everything fired: the lasers and fireballs as two instanced meshes, the proton torpedo, and
 * the pool of point lights the nearest shots carry.
 *
 * Purpose
 *   Keeps the per-shot instancing and light picking out of the view, which hands over the game each
 *   frame (after tribal-lands' view parts: each part owns its objects, the view composes them).
 *
 * Operations
 *   - new Shots(scene, lights): the meshes, and `lights` point lights (TierSettings.shotLights).
 *   - sync(game, t, dt, effects): places every laser, fireball and the torpedo (interpolated by
 *     game.alpha; the torpedo leaves a trail), and moves the lights onto the nearest shots.
 *   - REAR_SHOW: how far behind the ship's plane a chaser's shot is still drawn (the view's events
 *     skip effects for the rest).
 *
 * Highlights
 *   - The lights are always in the scene (at zero intensity when unused) so lit shaders never
 *     recompile; the torpedo wins a light first, then the nearest shots (lightCandidate).
 *   - No allocation per frame: one dummy transform, fixed candidate slots.
 *
 * See also: render/view.ts (owner), render/hazards.ts (fireballGeometry, torpedoGeometry), fx/effects.ts;
 * CONTRIBUTING.md "10. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { lerp } from "../core/math";
import { COLORS } from "../core/palette";
import type { Effects } from "../fx/effects";
import { fireballGeometry, torpedoGeometry } from "./hazards";
import { hdr, instanced } from "./voxel";

const MAX_SHOTS = 64;
/** Shot lights: [colour, intensity, range] for the torpedo, fireballs and bolts; candidates nearer than
 *  LIGHT_FAR (and no further behind than LIGHT_NEAR). */
type LightSpec = [number, number, number];
const LIGHT_TORP: LightSpec = [COLORS.torpedo, 60, 22];
const LIGHT_FIRE: LightSpec = [COLORS.fireball, 30, 13];
const LIGHT_BOLT: LightSpec = [COLORS.laser, 24, 12];
const LIGHT_FAR = -60;
const LIGHT_NEAR = 6;
/** A chaser's shot is drawn (and lit) only once it is this close behind the ship's plane: from behind
 *  the camera it would fill the view. */
export const REAR_SHOW = 2;

export class Shots {
    private fireballs: THREE.InstancedMesh;
    private lasers: THREE.InstancedMesh;
    private torpedo: THREE.Mesh;
    private dummy = new THREE.Object3D();
    private lights: THREE.PointLight[] = [];
    /** This frame's light candidates: [x, y, z, priority], and which spec each uses. */
    private lightAt: number[][] = [];
    private lightSpec: LightSpec[] = [];

    constructor(scene: THREE.Scene, lights: number) {
        this.fireballs = instanced(fireballGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), MAX_SHOTS);
        this.lasers = instanced(
            new THREE.BoxGeometry(0.11, 0.11, 2.8),
            new THREE.MeshBasicMaterial({ color: hdr(COLORS.laser, 3.2), toneMapped: false }),
            MAX_SHOTS
        );
        for (const m of [this.fireballs, this.lasers]) {
            m.count = 0;
            scene.add(m);
        }
        this.torpedo = new THREE.Mesh(torpedoGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
        this.torpedo.visible = false;
        scene.add(this.torpedo);
        for (let i = 0; i < lights; i++) {
            const l = new THREE.PointLight(0xffffff, 0, 10, 1.6);
            this.lights.push(l);
            this.lightAt.push([0, 0, 0, -Infinity]);
            this.lightSpec.push(LIGHT_BOLT);
            scene.add(l);
        }
    }

    sync(game: Game, t: number, dt: number, effects: Effects) {
        const a = game.alpha;
        const d = this.dummy;
        let nl = 0,
            nf = 0,
            torp = false;
        for (const c of this.lightAt) c[3] = -Infinity;
        for (const e of game.ents) {
            if (e.kind !== "laser" && e.kind !== "fireball" && e.kind !== "torpedo") continue;
            const x = lerp(e.px, e.x, a),
                y = lerp(e.py, e.y, a),
                z = lerp(e.pz, e.z, a);
            if (e.kind === "fireball" && e.mode === 1 && z > REAR_SHOW) continue;
            this.lightCandidate(x, y, z, e.kind === "torpedo" ? LIGHT_TORP : e.kind === "fireball" ? LIGHT_FIRE : LIGHT_BOLT);
            if (e.kind === "laser") {
                if (nl >= MAX_SHOTS) continue;
                d.position.set(x, y, z);
                // Pitch from the dive, yaw from aim assist (the bolt is a box along z, so either end leads).
                d.rotation.set(Math.atan2(-e.vy, e.vz), Math.atan(e.vx / e.vz), 0);
                d.scale.setScalar(1);
                d.updateMatrix();
                this.lasers.setMatrixAt(nl++, d.matrix);
            } else if (e.kind === "fireball") {
                if (nf >= MAX_SHOTS) continue;
                d.position.set(x, y, z);
                d.rotation.set(t * 3 + e.id, t * 4, 0);
                d.scale.setScalar(1 + 0.15 * Math.sin(t * 18 + e.id));
                d.updateMatrix();
                this.fireballs.setMatrixAt(nf++, d.matrix);
            } else {
                torp = true;
                this.torpedo.position.set(x, y, z);
                this.torpedo.rotation.z = t * 12;
                this.torpedo.scale.setScalar(1 + 0.15 * Math.sin(t * 30));
                if (dt > 0) effects.trail(x + (Math.random() - 0.5) * 0.2, y + (Math.random() - 0.5) * 0.2, z + 0.7, COLORS.torpedo);
            }
        }
        this.lasers.count = nl;
        this.fireballs.count = nf;
        this.lasers.instanceMatrix.needsUpdate = true;
        this.fireballs.instanceMatrix.needsUpdate = true;
        this.torpedo.visible = torp;
        this.lights.forEach((l, i) => {
            const c = this.lightAt[i];
            if (c[3] === -Infinity) return void (l.intensity = 0);
            const [colour, power, range] = this.lightSpec[i];
            l.position.set(c[0], c[1], c[2]);
            l.color.setHex(colour);
            l.intensity = power;
            l.distance = range;
        });
    }

    /** Keep the lights on the nearest shots (the torpedo first): replace the weakest candidate. */
    private lightCandidate(x: number, y: number, z: number, spec: LightSpec) {
        if (!this.lights.length || z < LIGHT_FAR || z > LIGHT_NEAR) return;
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
}
