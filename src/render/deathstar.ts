/**
 * Death Star — the station behind the trench run, and its end.
 *
 * Purpose
 *   The wave's target in the backdrop: a front-hemisphere shell of cubes recoloured per sector, kept
 *   dull while whole (DEATH_STAR_K) so TIE fighters read against it, and the finale when the
 *   torpedo lands.
 *
 * Operations
 *   - deathStarVoxels(sector, R): the pure generator: an equatorial trench, city-block plating,
 *     panel lines, lit windows and a superlaser dish glowing green.
 *   - DeathStar: the instanced shell plus the explosion layers. explode(e) is the finale (after
 *     thrust-force's explosions): a faceted white-hot core, hull cubes that ignite, fly out and cool
 *     through an ember ramp, additive spark particles (a sphere and an equatorial disc) and additive
 *     shockwave rings. prepare(sector) builds a wave's station ahead; setSector swaps it in.
 *     hiddenObjects() lists the layers that start hidden, for View.warmup().
 *
 * Highlights
 *   - Built stations are kept per sector (backdrop.ts Built), as VoxelPlanet's; a station is put back
 *     together (explode(0)) before it is set aside.
 *   - explode(e) is stateless in e, so the finale scrubs cleanly and nothing allocates per frame.
 *
 * See also: render/backdrop.ts (sky, planet, SUN, Built), render/view.ts (the explosion timeline, scaled
 * to core/rules.ts BOOM_SECONDS); CONTRIBUTING.md "13. Backdrop".
 */
import * as THREE from "three";
import { rng, smooth } from "../core/math";
import { Noise3 } from "../core/noise3";
import { COLORS, type Sector } from "../core/palette";
import { Built, free, SUN } from "./backdrop";
import { cubesMesh, dotTexture, hash, hdr, instanced, type Cube } from "./voxel";

/** The Death Star's hull brightness while whole, so TIE fighters read against it: 0.223 shows at
 *  half the on-screen brightness 0.75 gave (through ACES and sRGB). */
const DEATH_STAR_K = 0.223;

export function deathStarVoxels(s: Sector, R = 22): (Cube & { glow: boolean })[] {
    const noise = new Noise3(4242);
    const out: (Cube & { glow: boolean })[] = [];
    // Shades of grey: the sector's hull tints, pulled halfway to neutral grey.
    const grey = (h: number) => {
        const c = new THREE.Color(h);
        const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        return c.lerp(new THREE.Color(l, l, l), 0.5);
    };
    const hull = grey(s.hull),
        light = grey(s.hullLight);
    /** Plating tones: each 4-voxel block takes one of these distinct greys. */
    const TONES = [0.62, 0.78, 0.92, 1.08];
    const dish = new THREE.Vector3(-0.5, 0.42, 0.76).normalize();
    const green = hdr(COLORS.port, 2.6);
    const lineGlow = hdr(s.glow, 1.7);
    const n = new THREE.Vector3();
    for (let x = -R; x <= R; x++)
        for (let y = -R; y <= R; y++)
            for (let z = -2; z <= R; z++) {
                const r = Math.sqrt(x * x + y * y + z * z);
                if (r > R + 0.1 || r < R - 3.4) continue;
                n.set(x, y, z).normalize();
                const ang = Math.acos(Math.min(1, n.dot(dish)));
                const trench = Math.abs(y) <= 1;
                // Each region keeps a shell 1.2 thick at its own depth: the surface, the superlaser
                // dish (a crater sunk 2.2 deep) and the equatorial trench (sunk 1.2).
                const lo = ang < 0.34 ? R - 3.4 : trench ? R - 2.4 : R - 1.2;
                const hi = ang < 0.34 ? R - 2.2 : trench ? R - 1.2 : R + 0.1;
                if (r > hi || r < lo) continue;
                const nn = noise.fbm(x * 0.25, y * 0.25, z * 0.25, 3, 2, 0.5);
                // Depth: the sun term in five hard steps (cel-shaded greys), and limb darkening toward
                // the rim (the camera looks along -z, so n.z is how squarely a cube faces it).
                const sun = Math.floor(Math.max(0, n.dot(SUN)) * 5 + 0.5) / 5;
                const limb = 0.5 + 0.5 * Math.max(0, n.z);
                let lit = (0.2 + 0.8 * sun) * limb;
                // The superlaser dish is concave: its far wall catches the sun, its near wall is shadowed.
                if (ang < 0.34) lit *= 0.55 + 0.9 * Math.max(0, -n.dot(SUN) * 0.5 + 0.5) * (ang / 0.34);
                // City blocks: 4-voxel cells, each one of a few distinct greys, so the hull reads as plating.
                const block = TONES[Math.floor(hash(x >> 2, y >> 2, z >> 2) * TONES.length)];
                let c = hull.clone().lerp(light, 0.35 + nn * 0.6).multiplyScalar(lit * block);
                let glow = false;
                if (ang < 0.07) {
                    c = green.clone();
                    glow = true;
                } else if (ang < 0.4 && ang >= 0.3) c = light.clone().multiplyScalar(lit * 1.2);
                else if (trench) c = hull.clone().multiplyScalar(lit * (y === 1 ? 0.35 : 0.6)); // shadow under the upper lip
                else if (y === -2) c = light.clone().multiplyScalar(lit * 1.15); // the sunlit lower lip
                else if (y === 2) c.multiplyScalar(0.7); // the upper lip's edge, turned from the sun
                else if (Math.abs(y) === 3 && (x + z) % 5 === 0) {
                    c = lineGlow.clone();
                    glow = true;
                } else if (x % 8 === 0 || y % 8 === 0 || z % 8 === 0) c.multiplyScalar(0.7);
                else if (hash(x, y, z) > 0.985) c = light.clone().multiplyScalar(0.6 + lit); // a lit window
                out.push({ x, y, z, c, glow });
            }
    return out;
}

/** Cooling embers, after thrust-force: t = life left, 1 (white-hot) .. 0 (soot). HDR. */
const EMBER: [number, THREE.Color][] = [
    [1.0, new THREE.Color(3.0, 2.9, 1.8)],
    [0.7, new THREE.Color(3.0, 1.8, 0.4)],
    [0.45, new THREE.Color(3.0, 0.6, 0.15)],
    [0.15, new THREE.Color(0.5, 0.1, 0.05)],
    [0.0, new THREE.Color(0.12, 0.08, 0.08)],
];
function ember(t: number, out: THREE.Color) {
    for (let i = 1; i < EMBER.length; i++) {
        const [t1, c1] = EMBER[i];
        if (t >= t1) return out.copy(c1).lerp(EMBER[i - 1][1], Math.min(1, (t - t1) / (EMBER[i - 1][0] - t1)));
    }
    return out.copy(EMBER[EMBER.length - 1][1]);
}

const SPARKS = 1400;
/** Light beams bursting out of the core. */
const BEAMS = 20;
/**
 * The Death Star, and its end. explode(e) is stateless in e (0 whole .. ~1.7 gone), so the finale
 * scrubs cleanly and nothing allocates per frame. It layers, after thrust-force's ship explosions:
 *   - a faceted white-hot core that swells out of the station, flickers, swells again as the inner
 *     reactor goes, and burns out;
 *   - the hull cubes, igniting in a wave that races out from the impact point (a white-hot fracture
 *     line at the wavefront), flying out and tumbling while they cool white -> amber -> red -> soot
 *     (a third stay hull-grey chunks; the dish stays green);
 *   - voxel light beams bursting out of the core, and a horizontal lens streak through the flash;
 *   - additive spark particles: a spherical spray, and a flat equatorial disc that reads as a ring;
 *   - five additive shockwave rings: a wide tilted equatorial one, a later amber one, a hot
 *     camera-facing bubble, a polar ring at right angles to the equator, and a late, faint, huge one;
 *   - two follow-up detonations in the debris field (fireball and ring each): amber, then a larger
 *     white-blue last gasp.
 */
export class DeathStar {
    readonly group = new THREE.Group();
    private mesh?: THREE.InstancedMesh;
    private cubes: (Cube & { glow: boolean })[] = [];
    private rnd: number[] = [];
    private dummy = new THREE.Object3D();
    private exploded = false;
    private size = 3;
    private col = new THREE.Color();
    private v = new THREE.Vector3();
    private core: THREE.Mesh;
    private rings: { mesh: THREE.Mesh; delay: number; grow: number; life: number }[] = [];
    private sparks: THREE.Points;
    /** Per spark: direction (3); speed, life, colour (0 hot, 1 amber, 2 red, 3 sector glow). */
    private sDir = new Float32Array(SPARKS * 3);
    private sProp = new Float32Array(SPARKS * 3);
    private glow = new THREE.Color();
    /** Per cube: when it ignites (e), a wave out from the impact point plus a little jitter. */
    private ignite: number[] = [];
    private beams: THREE.InstancedMesh;
    private beamDir: THREE.Vector3[] = [];
    private beamLen: number[] = [];
    private streak: THREE.Mesh;
    /** Secondary detonations in the debris field (the reactor fragments going), each a faceted
     *  fireball with its own shockwave ring: when (e), where (× the radius), how big, how long. */
    private pops: { ball: THREE.Mesh; ring: THREE.Mesh; at: number; pos: THREE.Vector3; size: number; life: number }[] = [];
    private q = new THREE.Quaternion();
    private zAxis = new THREE.Vector3(0, 0, 1);

    constructor() {
        const additive = () =>
            new THREE.MeshBasicMaterial({
                toneMapped: false,
                transparent: true,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide,
                fog: false,
            });
        // Faceted (low-poly), so the blast keeps the game's blocky look.
        this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), additive());
        (this.core.material as THREE.MeshBasicMaterial).color.setRGB(1.6, 1.3, 0.9);
        this.core.visible = false;
        this.group.add(this.core);

        const ringGeo = new THREE.RingGeometry(0.86, 1, 64);
        const tilt = -Math.PI / 2 + 0.42; // the equatorial plane, tipped toward the camera
        // [delay, grow, life, rotation x, rotation y, colour]
        const specs: [number, number, number, number, number, [number, number, number]][] = [
            [0.04, 5.2, 1.0, tilt, 0, [1.8, 2.4, 3.0]],
            [0.16, 3.4, 0.9, tilt, 0, [3.0, 1.5, 0.4]],
            [0.0, 2.2, 0.55, 0, 0, [3.0, 2.6, 1.8]],
            [0.1, 4.0, 0.95, 0, Math.PI / 2 - 0.55, [2.6, 2.2, 3.0]], // polar, across the equator
            [0.34, 8.0, 1.25, tilt, 0, [1.0, 0.9, 1.4]], // late, faint and huge
        ];
        for (const [delay, grow, life, rx, ry, c] of specs) {
            const mesh = new THREE.Mesh(ringGeo, additive());
            (mesh.material as THREE.MeshBasicMaterial).color.setRGB(c[0], c[1], c[2]);
            mesh.rotation.set(rx, ry, 0);
            mesh.visible = false;
            this.rings.push({ mesh, delay, grow, life });
            this.group.add(mesh);
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
        geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
        this.sparks = new THREE.Points(
            geo,
            new THREE.PointsMaterial({
                size: 2.6,
                map: dotTexture(),
                vertexColors: true,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
                fog: false,
            })
        );
        this.sparks.frustumCulled = false;
        this.sparks.visible = false;
        const r = rng(4243);
        const ringAxis = new THREE.Euler(tilt, 0, 0);
        for (let i = 0; i < SPARKS; i++) {
            const disc = i % 10 < 3; // 30% fly flat along the equator
            const a = r() * Math.PI * 2;
            if (disc) this.v.set(Math.cos(a), Math.sin(a), (r() - 0.5) * 0.06).applyEuler(ringAxis);
            else {
                const b = r() * 2 - 1,
                    k = Math.sqrt(1 - b * b);
                this.v.set(Math.cos(a) * k, b, Math.sin(a) * k);
            }
            this.sDir.set([this.v.x, this.v.y, this.v.z], i * 3);
            this.sProp.set([disc ? 200 + r() * 90 : 40 + r() * 190, 0.5 + r() * 0.9, disc ? 3 : Math.floor(r() * 3)], i * 3);
        }
        this.group.add(this.sparks);

        // Light beams: long thin voxel shafts out of the core, mostly across the face we see.
        const beamMat = additive();
        beamMat.color.setRGB(2.6, 2.2, 1.5);
        this.beams = instanced(new THREE.BoxGeometry(1, 1, 1), beamMat, BEAMS);
        this.beams.visible = false;
        for (let i = 0; i < BEAMS; i++) {
            const a = r() * Math.PI * 2;
            this.beamDir.push(new THREE.Vector3(Math.cos(a), Math.sin(a), (r() - 0.3) * 0.6).normalize());
            this.beamLen.push(1.6 + r() * 2.6);
        }
        this.group.add(this.beams);

        // The lens streak: a thin horizontal bar through the flash.
        this.streak = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.01), additive());
        (this.streak.material as THREE.MeshBasicMaterial).color.setRGB(2.2, 2.0, 2.6);
        this.streak.visible = false;
        this.group.add(this.streak);

        // Two follow-up detonations before the next wave: an amber one off to one side, then a larger
        // white-blue last gasp close to the centre (e 0.95 and 1.25: about 5.8 s and 7.4 s into the finale).
        const popSpecs: [number, [number, number, number], number, number, [number, number, number]][] = [
            [0.95, [0.45, 0.22, 0.3], 0.5, 0.5, [3.0, 1.6, 0.5]],
            // Ends at e 1.7, inside the timeline's 1.75 clamp: nothing may freeze part-way at the end.
            [1.25, [-0.08, -0.06, 0.25], 0.7, 0.45, [2.4, 2.4, 3.0]],
        ];
        for (const [at, [px, py, pz], size, life, c] of popSpecs) {
            const ball = new THREE.Mesh(this.core.geometry, additive());
            (ball.material as THREE.MeshBasicMaterial).color.setRGB(c[0], c[1], c[2]);
            const ring = new THREE.Mesh(ringGeo, additive());
            (ring.material as THREE.MeshBasicMaterial).color.setRGB(c[0] * 0.8, c[1] * 0.8, c[2] * 0.8);
            ball.visible = ring.visible = false;
            this.group.add(ball, ring);
            this.pops.push({ ball, ring, at, pos: new THREE.Vector3(px, py, pz), size, life });
        }
    }

    private build(s: Sector) {
        const cubes = deathStarVoxels(s);
        const r = rng(99);
        const rnd = cubes.map(() => r());
        // The torpedo goes in at the equatorial trench, front and centre: ignition races out from there.
        const R = 22;
        const ignite = cubes.map((c, i) => (Math.hypot(c.x, c.y, c.z - R) / (2 * R)) * 0.26 + rnd[i] * 0.04);
        const mesh = cubesMesh(cubes, this.size);
        (mesh.material as THREE.MeshBasicMaterial).color.setScalar(DEATH_STAR_K);
        return { cubes, rnd, ignite, mesh };
    }
    private built = new Built<Sector, ReturnType<DeathStar["build"]>>((b) => free(b.mesh));

    private shown?: ReturnType<DeathStar["build"]>;

    private get(s: Sector) {
        let b = this.built.get(s);
        if (!b) this.built.put(s, (b = this.build(s)), this.shown);
        return b;
    }

    /** Build a sector's station ahead of setSector (the current one may still be exploding). */
    prepare(s: Sector) {
        this.get(s);
    }

    setSector(s: Sector) {
        // Put the old station back together before it is set aside: a cached mesh is reused whole.
        if (this.exploded) this.explode(0);
        if (this.mesh) this.group.remove(this.mesh);
        this.shown = this.get(s);
        ({ cubes: this.cubes, rnd: this.rnd, ignite: this.ignite, mesh: this.mesh } = this.shown);
        this.group.add(this.mesh);
        this.glow.copy(hdr(s.glow, 2.2));
        // A new station is whole: hide every part of the last one's explosion here, because clearing
        // `exploded` below makes reset() a no-op (the next wave's sector arrives before its reset).
        for (const o of this.hiddenObjects()) o.visible = false;
        this.exploded = false;
    }

    /** The hull's brightness while whole, as a multiple of DEATH_STAR_K (the approach brightens it as
     *  it fills the view). Ignored once it has blown: explode() owns the colour then. */
    setBrightness(k: number) {
        if (this.mesh && !this.exploded) (this.mesh.material as THREE.MeshBasicMaterial).color.setScalar(DEATH_STAR_K * k);
    }

    /** Put every cube back (after an explosion). */
    reset() {
        if (!this.mesh || !this.exploded) return;
        this.explode(0);
        this.exploded = false;
    }

    /** e: 0 (whole) .. ~1.7 (gone). */
    explode(e: number) {
        if (!this.mesh) return;
        const d = this.dummy,
            v = this.v,
            col = this.col,
            mesh = this.mesh;
        const R = 22 * this.size;
        // Full brightness once it blows: the blast should dominate the screen.
        (mesh.material as THREE.MeshBasicMaterial).color.setScalar(DEATH_STAR_K + (1 - DEATH_STAR_K) * smooth(0, 0.1, e));
        for (let i = 0; i < this.cubes.length; i++) {
            const c = this.cubes[i],
                rn = this.rnd[i];
            // Ignition races out from the impact point in a wave.
            const ee = Math.max(0, e - this.ignite[i]);
            // Outward and slowing (1 - exp): debris spreads into a cloud rather than flying through
            // the camera; the camera-ward component is damped for the same reason.
            v.set(c.x, c.y, c.z);
            const len = v.length() || 1;
            const out = (14 + 46 * rn) * (1 - Math.exp(-2.4 * ee)) + ee * 4;
            v.multiplyScalar((1 + out / len) * this.size);
            if (v.z > 0) v.z *= 0.6;
            d.position.copy(v);
            d.rotation.set(ee * rn * 9, ee * (1 - rn) * 7, ee * rn * 5);
            d.scale.setScalar(Math.max(0.001, 1 - ee * (0.5 + 0.4 * rn)));
            d.updateMatrix();
            mesh.setMatrixAt(i, d.matrix);
            const front = this.ignite[i] - e;
            if (ee <= 0 && e > 0 && front < 0.035) mesh.setColorAt(i, EMBER[0][1]); // the fracture line, just ahead of the wave
            else if (ee <= 0) mesh.setColorAt(i, c.c);
            else {
                const t = 1 - Math.min(1, ee / (0.55 + 0.6 * rn)); // life left
                if (c.glow) col.copy(c.c).multiplyScalar(0.4 + t);
                else if (rn > 0.66) col.copy(c.c).multiplyScalar(0.45 + t * 1.6); // hull-grey chunks
                else ember(t, col);
                mesh.setColorAt(i, col);
            }
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

        const cm = this.core.material as THREE.MeshBasicMaterial;
        this.core.visible = e > 0 && e < 0.95;
        // Swells, flickers as it burns, then swells again as the inner reactor goes (e ~ 0.45).
        const second = smooth(0.38, 0.48, e) * (1 - smooth(0.48, 0.9, e));
        this.core.scale.setScalar(R * (0.3 + 0.75 * smooth(0, 0.4, e) + 0.35 * second));
        this.core.rotation.set(e * 2, e * 3, 0);
        const flicker = e < 0.35 ? 0.82 + 0.18 * Math.sin(e * 140) : 1;
        cm.opacity = (0.85 * smooth(0, 0.04, e) * (1 - smooth(0.1, 0.6, e)) + 0.55 * second) * flicker;

        // Light beams: shoot out early, stretch, and fade.
        this.beams.visible = e > 0.01 && e < 0.55;
        if (this.beams.visible) {
            const grow = smooth(0.01, 0.2, e),
                fade = 1 - smooth(0.18, 0.55, e);
            (this.beams.material as THREE.MeshBasicMaterial).opacity = 0.75 * fade * flicker;
            for (let i = 0; i < BEAMS; i++) {
                const len = R * this.beamLen[i] * grow;
                const dir = this.beamDir[i];
                this.q.setFromUnitVectors(this.zAxis, dir);
                d.position.copy(dir).multiplyScalar(R * 0.3 + len / 2);
                d.quaternion.copy(this.q);
                d.scale.set(R * 0.045, R * 0.045, Math.max(0.001, len));
                d.updateMatrix();
                this.beams.setMatrixAt(i, d.matrix);
            }
            this.beams.instanceMatrix.needsUpdate = true;
            d.rotation.set(0, 0, 0); // the shared dummy goes back to Euler use for the hull cubes
        }

        // The lens streak: a flash of a horizontal bar across the screen, then gone.
        this.streak.visible = e > 0 && e < 0.4;
        if (this.streak.visible) {
            const s = smooth(0, 0.05, e) * (1 - smooth(0.06, 0.4, e));
            this.streak.scale.set(R * (4 + 10 * smooth(0, 0.2, e)), R * 0.035, 1);
            this.streak.position.set(0, 0, R * 1.2);
            (this.streak.material as THREE.MeshBasicMaterial).opacity = 0.9 * s;
        }

        for (const r of this.rings) {
            const t = (e - r.delay) / r.life;
            r.mesh.visible = t > 0 && t < 1;
            if (!r.mesh.visible) continue;
            r.mesh.scale.setScalar(R * (0.6 + r.grow * (1 - (1 - t) * (1 - t))));
            (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * (1 - t);
        }

        // Sparks decelerate (1 - exp) and fade over their own life.
        this.sparks.visible = e > 0 && e < 1.7;
        if (this.sparks.visible) {
            const pos = this.sparks.geometry.attributes.position.array as Float32Array;
            const cl = this.sparks.geometry.attributes.color.array as Float32Array;
            const fly = 1 - Math.exp(-2.6 * e);
            for (let i = 0; i < SPARKS; i++) {
                const i3 = i * 3;
                const rad = R * 0.5 + this.sProp[i3] * 1.4 * fly;
                pos[i3] = this.sDir[i3] * rad;
                pos[i3 + 1] = this.sDir[i3 + 1] * rad;
                pos[i3 + 2] = this.sDir[i3 + 2] * rad;
                const f = Math.max(0, 1 - e / this.sProp[i3 + 1]);
                const kind = this.sProp[i3 + 2];
                if (kind === 3) col.copy(this.glow).lerp(EMBER[0][1], f * 0.5);
                else col.copy(EMBER[kind + 1][1]);
                col.multiplyScalar(0.6 * f * f);
                cl[i3] = col.r;
                cl[i3 + 1] = col.g;
                cl[i3 + 2] = col.b;
            }
            this.sparks.geometry.attributes.position.needsUpdate = true;
            this.sparks.geometry.attributes.color.needsUpdate = true;
        }
        // The follow-up detonations: each swells fast, burns out, and throws its own ring.
        for (const p of this.pops) {
            const t = (e - p.at) / p.life;
            const on = t > 0 && t < 1;
            p.ball.visible = p.ring.visible = on;
            if (!on) continue;
            const r = R * p.size;
            p.ball.position.copy(p.pos).multiplyScalar(R);
            p.ball.scale.setScalar(r * (0.25 + 0.75 * smooth(0, 0.3, t)));
            p.ball.rotation.set(t * 3, t * 4, 0);
            (p.ball.material as THREE.MeshBasicMaterial).opacity = 0.9 * smooth(0, 0.06, t) * (1 - smooth(0.2, 0.85, t));
            p.ring.position.copy(p.ball.position);
            p.ring.scale.setScalar(r * (0.6 + 3 * (1 - (1 - t) * (1 - t))));
            (p.ring.material as THREE.MeshBasicMaterial).opacity = (1 - t) * (1 - t);
        }
        this.exploded = e > 0;
    }

    /** Parts that start hidden, so View.warmup() can compile their shaders before play. */
    hiddenObjects(): THREE.Object3D[] {
        return [
            this.core,
            this.sparks,
            this.beams,
            this.streak,
            ...this.rings.map((r) => r.mesh),
            ...this.pops.flatMap((p) => [p.ball, p.ring]),
        ];
    }

    dispose() {
        this.core.geometry.dispose();
        (this.core.material as THREE.Material).dispose();
        this.rings[0].mesh.geometry.dispose();
        for (const r of this.rings) (r.mesh.material as THREE.Material).dispose();
        this.beams.geometry.dispose();
        (this.beams.material as THREE.Material).dispose();
        this.beams.dispose();
        this.streak.geometry.dispose();
        // The pops share the core's and the rings' geometry (disposed above and below): materials only.
        for (const p of this.pops) {
            (p.ball.material as THREE.Material).dispose();
            (p.ring.material as THREE.Material).dispose();
        }
        (this.streak.material as THREE.Material).dispose();
        this.sparks.geometry.dispose();
        const sm = this.sparks.material as THREE.PointsMaterial;
        sm.map?.dispose();
        sm.dispose();
        this.built.clear();
        this.mesh = this.shown = undefined;
    }
}
