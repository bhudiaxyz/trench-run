/**
 * Camera — the chase and cockpit camera, and the dives it flies with the terrain: onto the surface on
 * the approach, into the trench on its first run, and the pull-out after the port hit.
 *
 * Purpose
 *   One owner for the camera's state (after tribal-lands' render/camera.ts and voxel-planet's
 *   fp-camera.ts), so the view only asks for the dive's terrain offsets and places the camera once a
 *   frame.
 *
 * Operations
 *   - new ChaseCamera(): camera is the PerspectiveCamera (the view sets its aspect, then reframe()).
 *   - reframe(): field of view and chase distance so the whole flight box stays on screen, even on a
 *     tall phone. setCockpit(on): the camera mode (false chase, true first person).
 *   - dive(game, boomClock, portZ, dt): this frame's dive offsets, before anything is placed (trench
 *     obstacles ride the trench's offset): trenchY, plateY, pullDrop and approachU for the view,
 *     divePitch for the ship; the FOV kicks (the run to the port, boosting).
 *   - shake: 0.. the view raises it on hits and blasts; it decays in place(). hyperFov: the view's
 *     hyperspace jump between waves.
 *   - place(sx, sy, roll, dt): eases the camera behind (or into) the ship at (sx, sy) and sets its FOV.
 *
 * Highlights
 *   - The chase camera looks straight down -z and follows the ship across only by FOLLOW_X, so the
 *     level (the trench's vanishing point) stays centred in portrait and landscape.
 *   - Every dive offset is zero at both ends of its window, so each joins the chase camera seamlessly;
 *     the finale's drift, the roll and the FOV kicks stay off with reduced motion and in the cockpit.
 *
 * See also: render/view.ts (owner), render/terrain.ts (TRENCH_DEPTH), core/rules.ts (APPROACH_SECONDS,
 * BOOM_SECONDS, BOOM_HOLD); CONTRIBUTING.md "10. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { clamp, smooth } from "../core/math";
import { APPROACH_SECONDS, BOOM_HOLD, BOOM_SECONDS } from "../core/rules";
import { REDUCED_MOTION } from "../player/device";
import { TRENCH_DEPTH } from "./terrain";
import { blend } from "./voxel";

const FOV = 58;
const COCKPIT_FOV = 72;
/** How far the chase camera follows the ship across. Low keeps the level centred; reframe() sizes the
 *  view so a ship at the edge of the flight box (BOUNDS.wide.x = 9) still fits: 9 * (1 - FOLLOW_X) + 1.2 <= NEED_HALF_W. */
const FOLLOW_X = 0.35;
/** The half-width (world units at the ship's plane) reframe() keeps on screen. */
const NEED_HALF_W = 7.4;
/** The nearest the chase camera sits behind the ship (wide screens). */
const MIN_DIST = 9.5;
/** The run to the port widens the view by up to PORT_FOV degrees over the last PORT_RUSH units. */
const PORT_FOV = 6;
const PORT_RUSH = 160;
/** The finale camera's drift: sideways and back, at its widest (eased in and out with the watch). */
const FINALE_DRIFT_X = 5;
const FINALE_DRIFT_Z = 6;
/** The pull-out after the port hit: the terrain drops PULL_DROP below the ship over PULL_CLIMB
 *  seconds (the ship climbing out of the trench). */
export const PULL_DROP = 70;
const PULL_CLIMB = 1.8;
/** The trench boost widens the view by this much. */
const BOOST_FOV = 4;

export class ChaseCamera {
    readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1500);
    cockpit = false;
    /** 0..: camera shake, raised by the view, decaying in place(). */
    shake = 0;
    /** Extra field of view from the hyperspace jump between waves (the view sets it). */
    hyperFov = 0;
    /** Progress through the approach, 0..1 (0 in every other stage). */
    approachU = 0;
    /** The pull-out: how far the terrain has dropped below the climbing ship (boom stage). */
    pullDrop = 0;
    /** Vertical offsets for the trench (and everything in it) and for the plating it is cut into. */
    trenchY = 0;
    plateY = 0;
    /** The ship's nose-down into the slot and nose-up out of it. */
    divePitch = 0;

    private camDist = MIN_DIST;
    /** The field of view reframe() chose; the dives widen or narrow it briefly. */
    private baseFov = FOV;
    /** The dives: camera lift and look-down, FOV kick, roll and the streaks' surge. All 0 outside a dive. */
    private diveLift = 0;
    private diveLook = 0;
    private diveFov = 0;
    private diveRoll = 0;
    /** The streaks' surge in a dive (the view adds it to the dust's speed). */
    diveRush = 0;
    /** Extra field of view on the run to the port and while boosting, and the finale camera's drift. */
    private rushFov = 0;
    private boostFov = 0;
    private driftX = 0;
    private driftZ = 0;
    private pos = new THREE.Vector3(0, 5, 10);
    private look = new THREE.Vector3(0, 3.5, -30);
    /** Reused every frame (no allocation): the camera's targets. */
    private to = new THREE.Vector3();
    private at = new THREE.Vector3();

    reframe() {
        const c = this.camera;
        const aspect = c.aspect;
        const fov = this.cockpit ? COCKPIT_FOV : aspect >= 1.2 ? FOV : clamp(FOV + (1.2 - aspect) * 40, FOV, 80);
        c.fov = this.baseFov = fov;
        const tan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
        this.camDist = Math.max(MIN_DIST, NEED_HALF_W / (tan * aspect));
        c.updateProjectionMatrix();
    }

    setCockpit(on: boolean) {
        if (this.cockpit === on) return;
        this.cockpit = on;
        this.reframe();
    }

    dive(game: Game, boomClock: number, portZ: number | null, dt: number) {
        const stage = game.stage;
        // Onto the surface: u runs 0..1 over the approach; bump = sin(pi u) drives the streak surge.
        // The swoop is lopsided: dive peaks at 45% and is gone by 85%, so the last stretch is level
        // flight over the arriving plating; zoom holds tight through the station's close-up and lets go as the plating arrives;
        // flare skims the camera lower and lifts the nose a touch as it levels out.
        const u = (this.approachU = stage === "approach" ? clamp(game.stageT / APPROACH_SECONDS, 0, 1) : 0);
        const bump = Math.sin(Math.PI * u);
        const dive = u < 0.45 ? smooth(0, 0.45, u) : 1 - smooth(0.45, 0.85, u);
        const zoom = smooth(0.05, 0.5, u) * (1 - smooth(0.78, 1, u));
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
        const bc = stage === "boom" ? boomClock : 0;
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
        this.rushFov = stage === "trench" && portZ !== null ? PORT_FOV * smooth(-PORT_RUSH, -20, portZ) : 0;
        this.boostFov += ((game.boosting && !REDUCED_MOTION ? BOOST_FOV : 0) - this.boostFov) * blend(dt, 4);
        // The finale: once the ship has climbed clear the camera drifts back and to one side, yawing onto
        // the explosion; it eases home with the watch before the next wave.
        const drift = smooth(PULL_CLIMB, BOOM_SECONDS, bc) * watch;
        this.driftX = FINALE_DRIFT_X * drift;
        this.driftZ = FINALE_DRIFT_Z * drift;
    }

    place(sx: number, sy: number, roll: number, dt: number) {
        const c = this.camera;
        const tp = this.to;
        const tl = this.at;
        if (this.cockpit) {
            tp.set(sx, sy + 0.55, 1.4);
            tl.set(sx, sy + 0.3, -40);
        } else {
            // The camera looks straight down -z (no yaw, a fixed downward tilt), so the level's centre
            // line, the trench's vanishing point, stays in the middle of the view in either
            // orientation. A tall screen pulls the camera back and up but keeps the same tilt.
            const d = this.camDist;
            tp.set(sx * FOLLOW_X, 4.3 + (sy - 4) * 0.5 + (d - MIN_DIST) * 0.12, d);
            tl.set(tp.x, tp.y - 0.9 - (sy - 4) * 0.05, d - 41.5);
            // The dives (approach, trench entry): the camera rises and looks down, then levels out
            // (every offset is 0 at both ends, so it joins the chase camera seamlessly).
            tp.y += this.diveLift;
            tl.y -= this.diveLook;
            if (!REDUCED_MOTION) ((tp.x += this.driftX), (tp.z += this.driftZ));
        }
        const k = this.cockpit ? 1 : blend(dt || 0.016, 10);
        this.pos.lerp(tp, k);
        this.look.lerp(tl, k);
        c.position.copy(this.pos);
        this.shake = Math.max(0, this.shake - dt * 2.2);
        if (this.shake > 0) {
            const m = this.shake * 0.35;
            c.position.x += (Math.random() - 0.5) * m;
            c.position.y += (Math.random() - 0.5) * m;
        }
        c.lookAt(this.look);
        // A gentle roll into turns, plus, on the approach, a banking S through the dive.
        const calm = this.cockpit || REDUCED_MOTION;
        c.rotation.z += -roll * 0.12 + (calm ? 0 : this.diveRoll);
        // A rush of speed in a dive: the field of view widens, then settles.
        const fov = this.baseFov + (calm ? 0 : this.diveFov + this.rushFov + this.hyperFov + this.boostFov);
        if (c.fov !== fov) {
            c.fov = fov;
            c.updateProjectionMatrix();
        }
    }
}
