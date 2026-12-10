/**
 * Player — the player's X-wing and everything that follows it: the engine glow and trails, battle
 * damage, the contact shadow, the shield shell, the daily ghost, the aim reticle and the port's lock
 * marker.
 *
 * Purpose
 *   Keeps the ship's state (bank, pitch, S-foils, flashes) out of the view, which hands over the game
 *   and the dive's offsets each frame and reads back the ship's bank for the camera (after
 *   tribal-lands' view parts).
 *
 * Operations
 *   - new PlayerShip(scene, engineLight): engineLight is TierSettings.engineLight.
 *   - sync(game, dt, t, sx, sy, frame): poses the ship at (sx, sy) and places the rest; frame carries
 *     the camera mode, the dive's pitch and terrain offsets, the surface (for the shadow's height), the
 *     effects pool and this frame's port entity.
 *   - roll: the ship's eased bank (the chase camera rolls with it).
 *   - hit() flashes the shield shell; die() hides the ship until reset(); setGhost(p) shows the daily
 *     ghost at p or hides it; hiddenObjects() for View.warmup().
 *
 * Highlights
 *   - Motion: the engines flare with the stick and the roll, the ship spins through an evasive roll.
 *   - Engine glow: a point light behind the ship lights the plating and the trench walls round it,
 *     brighter with thrust; always in the scene (dark when the ship is hidden), so shaders never
 *     recompile.
 *   - Damage: at two shields or fewer a wing smokes and sparks, more as shields run out.
 *   - No allocation per frame: the poses and marker colours are reused.
 *
 * See also: render/view.ts (owner), render/models.ts (xwingModel), store/local_ghosts.ts (the ghost);
 * CONTRIBUTING.md "10. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { clamp, smooth } from "../core/math";
import { COLORS } from "../core/palette";
import { ROLL_SECONDS, VMAX_X, VMAX_Y } from "../core/physics";
import type { Ent } from "../core/rules";
import type { Effects } from "../fx/effects";
import { xwingModel } from "./models";
import type { SurfaceField } from "./terrain";
import { blend, cubesMesh, hdr, idlePose, type Character, type Cube, type PoseState } from "./voxel";

const SHIP_SCALE = 0.8;
/** The shield shell's fade per second after a lost shield, and how many voxels make it. */
const SHELL_FADE = 3.2;
const SHELL_CUBES = 140;
/** The engine glow: intensity at full thrust, range, and where it sits behind the ship (z). */
const ENGINE_LIGHT = 9;
const ENGINE_RANGE = 9;
const ENGINE_Z = 2.2;
/** The daily ghost: a translucent X-wing in this colour. */
const GHOST_COLOR = 0x7fd8ff;
const GHOST_OPACITY = 0.3;
/** The reticle's and the port marker's colours: gold / warning, green on a lock. */
const RETICLE_GOLD = hdr(COLORS.gold, 2.4);
const RETICLE_LOCK = hdr(COLORS.port, 2.8);
const MARKER_WARN = hdr(COLORS.warn, 2.4);
const MARKER_LOCK = hdr(COLORS.port, 3);
/** The port's lock marker shows (and closes in) from this far ahead. */
const MARKER_RANGE = 150;
/** The reticle sits this far ahead of the ship. */
const RETICLE_Z = -22;

/** What the ship needs from the view each frame. */
export interface ShipFrame {
    cockpit: boolean;
    /** The dive's nose-down / nose-up, added to the stick's pitch. */
    divePitch: number;
    /** The trench's and the plating's offsets, and how far the ground has dropped after the port hit. */
    trenchY: number;
    plateY: number;
    pullDrop: number;
    surface: SurfaceField;
    effects: Effects;
    /** This frame's exhaust port, if one is in the trench. */
    port?: Ent;
}

export class PlayerShip {
    private ship: Character = xwingModel();
    private root = new THREE.Group();
    private pose: PoseState = idlePose();
    private open = 1;
    private pitch = 0;
    private trailFlip = 0;
    private shown = true;
    /** The ship's eased bank (the chase camera rolls with it). */
    roll = 0;

    private engineLight?: THREE.PointLight;
    /** A dark voxel blob on the ground under the ship, to judge height. */
    private shadow = new THREE.Group();
    private shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false });
    /** The shield shell round the ship after a hit: 1 just hit .. 0 gone. */
    private shell: THREE.InstancedMesh;
    private shellK = 0;

    private ghostShip: Character = xwingModel();
    private ghostRoot = new THREE.Group();
    private ghostPose: PoseState = idlePose();
    private ghostOn = false;
    private ghostX = 0;
    private ghostY = 0;
    private ghostRoll = 0;

    private reticle = new THREE.Group();
    private portMarker = new THREE.Group();
    /** The reticle's five bars, then the port marker's four. */
    private markerMats: THREE.MeshBasicMaterial[] = [];

    constructor(scene: THREE.Scene, engineLight: boolean) {
        this.root.scale.setScalar(SHIP_SCALE);
        this.root.add(this.ship.group);
        scene.add(this.root);
        if (engineLight) {
            this.engineLight = new THREE.PointLight(COLORS.engine, 0, ENGINE_RANGE, 1.6);
            scene.add(this.engineLight);
        }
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
        scene.add(this.shadow);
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
        scene.add(this.ghostRoot);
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
        scene.add(this.shell);
        // Aim reticle and the port's lock marker: square brackets of glowing bars.
        const bar = (w: number, h: number, x: number, y: number, g: THREE.Group, c: number) => {
            const m = new THREE.MeshBasicMaterial({ color: hdr(c, 2.4), toneMapped: false, fog: false });
            const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), m);
            b.position.set(x, y, 0);
            g.add(b);
            this.markerMats.push(m);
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
        scene.add(this.reticle, this.portMarker);
    }

    hiddenObjects(): THREE.Object3D[] {
        return [this.shadow, this.shell, this.ghostRoot];
    }

    hit() {
        this.shellK = 1;
    }

    die() {
        this.shown = false;
    }

    reset() {
        this.shown = true;
    }

    setGhost(p: { x: number; y: number } | null) {
        this.ghostOn = !!p;
        if (p) ((this.ghostX = p.x), (this.ghostY = p.y));
    }

    sync(game: Game, dt: number, t: number, sx: number, sy: number, f: ShipFrame) {
        const s = game.ship;
        const stage = game.stage;
        const k = blend(dt, 8);
        this.roll += (clamp(s.vx * 0.075, -0.75, 0.75) - this.roll) * k;
        this.pitch += (clamp(s.vy * 0.035, -0.35, 0.35) + f.divePitch - this.pitch) * k;
        this.open += ((stage === "approach" ? 0.25 : 1) - this.open) * blend(dt, 4);
        const showShip = this.shown && game.phase !== "over" && !f.cockpit;
        const blink = s.invuln > 0 && !game.god && Math.floor(t * 14) % 2 === 0;
        this.root.visible = showShip && !blink;
        this.root.position.set(sx, sy, 0);
        // The engines flare with the stick (and hardest through a roll); the ship spins once through a roll.
        const steer = clamp(Math.hypot(s.vx / VMAX_X, s.vy / VMAX_Y), 0, 1);
        const rolling = s.roll > 0 ? 1 - s.roll / ROLL_SECONDS : 0;
        const spin = s.roll > 0 ? s.rollDir * Math.PI * 2 * smooth(0, 1, rolling) : 0;
        const pose = this.pose;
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
            this.engineLight.intensity = this.root.visible ? ENGINE_LIGHT * (pose.thrust / 1.35) * (0.92 + 0.08 * Math.sin(t * 37)) : 0;
        }
        if (showShip && dt > 0) {
            this.trailFlip ^= 1;
            if (this.trailFlip) for (const ox of [-1.15, 1.15]) for (const oy of [-0.45, 0.45]) f.effects.trail(sx + ox, sy + oy, 1.4, COLORS.engine);
            // Damage: at two shields or fewer a wing smokes and sparks, more as shields run out.
            if (game.phase === "play" && !game.god && game.shields <= 2) {
                const wing = this.trailFlip ? 1.3 : -1.3;
                if (Math.random() < [0.7, 0.45, 0.25][game.shields]) f.effects.smoke(sx + wing, sy + 0.15, 0.6);
                if (Math.random() < 0.05 * (3 - game.shields)) f.effects.sparks(sx + wing, sy, 0.4, COLORS.warn, 2);
            }
        }
        this.placeShadow(game, sx, sy, showShip, f);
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
            this.ghostRoll += (clamp((dx / Math.max(dt, 1e-3)) * 0.075, -0.75, 0.75) - this.ghostRoll) * k;
            this.ghostRoot.position.set(this.ghostX, this.ghostY, 0);
            const gp = Object.assign(this.ghostPose, pose);
            gp.roll = this.ghostRoll;
            gp.pitch = gp.flash = 0;
            this.ghostShip.pose(gp);
        }
        this.reticle.visible = game.phase === "play" && (stage === "space" || stage === "surface" || stage === "trench");
        this.reticle.position.set(sx, sy, RETICLE_Z);
        this.reticle.scale.setScalar(2.2 + 0.12 * Math.sin(t * 6));
        this.placeMarker(game, f);
    }

    /** The contact shadow sits on the surface panels or the trench floor, smaller and fainter with height. */
    private placeShadow(game: Game, sx: number, sy: number, showShip: boolean, f: ShipFrame) {
        const st = game.stage;
        const inTrench = (st === "trench" || st === "miss" || st === "boom") && game.entryZ > 0;
        const onSurface = st === "surface" || ((st === "trench" || st === "miss" || st === "boom") && !inTrench);
        // Gone once the ship climbs out after the port hit (the ground drops away).
        this.shadow.visible = showShip && (inTrench || onSurface) && f.pullDrop < 0.5;
        if (!this.shadow.visible) return;
        // On the trench floor or the plating, wherever the dive has them (trenchY, plateY).
        const ground = inTrench ? 0.24 + f.trenchY : f.surface.heightAt(sx, 0, game.scroll) + 0.03 + f.plateY;
        const k = clamp(1.25 - (sy - ground) * 0.12, 0.45, 1.1);
        this.shadow.position.set(sx, ground, 0);
        this.shadow.scale.set(k * SHIP_SCALE, 1, k * SHIP_SCALE);
        this.shadowMat.opacity = 0.55 * k;
    }

    /** The port's lock marker: brackets that close in and turn green when the shot is lined up; the
     *  reticle turns green on a lock too. */
    private placeMarker(game: Game, f: ShipFrame) {
        const p = f.port;
        const show = !!p && !p.dead && game.stage === "trench" && p.z > -MARKER_RANGE;
        this.portMarker.visible = show;
        if (show && p) {
            this.portMarker.position.set(p.x, p.y + f.trenchY, p.z + 1);
            const near = clamp(1 - -p.z / MARKER_RANGE, 0, 1);
            this.portMarker.scale.setScalar(1 + (1 - near) * 1.2);
            const c = game.lock ? MARKER_LOCK : MARKER_WARN;
            for (let i = 5; i < this.markerMats.length; i++) this.markerMats[i].color.copy(c);
        }
        for (let i = 0; i < 5; i++) this.markerMats[i].color.copy(game.lock ? RETICLE_LOCK : RETICLE_GOLD);
    }
}
