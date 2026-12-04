/**
 * Effects — voxel explosions, sparks, shockwave rings and the flash light.
 *
 * Purpose
 *   Every burst of light in the game: TIE fighters blowing apart into glowing cubes, fireballs
 *   popping, laser sparks on a catwalk, the engine trail, the exhaust-port blast. All of it is
 *   cubes, so the effects match the voxel look of the ships.
 *
 * Operations
 *   - blast(x, y, z, colour, scale): a dramatic explosion: a core burst of hot cubes, a spray of
 *     tumbling debris in the ship's colour, a shockwave ring, and a flash of light.
 *   - fighterBlast(x, y, z, colour, scale): a craft's death (Imperial fighters, the player's ship),
 *     voxel and particle mixed and over in under a second: a white-hot core that collapses in a
 *     tenth of a second, flak streaks, the cube blast, pixel sparks, wing panels tumbling off as flat
 *     slabs, a wider white shockwave and two smaller secondary pops a beat later.
 *   - burst(x, y, z, n, speed): additive pixel sparks (square points) that cool white -> amber -> red.
 *   - sparks(x, y, z, colour, n): a small spray (spent fireballs, hull sparks).
 *   - hitSparks(x, y, z, colour, n): a laser strike, streaks thrown back toward the shooter.
 *   - trail(x, y, z, colour): one engine-trail cube; call it every frame or two.
 *   - scorch(x, y, z, colour, speed): a glowing mark where a bolt lands, riding the world past.
 *   - smoke(x, y, z, grey): a puff trailing a damaged ship (lighter in space, where dark smoke vanishes).
 *   - chunks(x, y, z, colour, n, speed, wall, floor): hull chunks from a destroyed turret, wall gun or
 *     mine that tumble on for a second or so, riding the world at `speed`, bouncing off the trench walls
 *     (|x| = wall, 0 for none) and the floor (y = floor).
 *   - muzzle(x, y, z, colour): a laser cannon's flash, gone in a few frames.
 *   - ring(x, y, z, colour, size): an expanding ring of cubes facing the camera.
 *   - update(dt): moves and shrinks everything; clear() removes it all (a new wave, a restart).
 *
 * Highlights
 *   - Fixed pools (one InstancedMesh for debris, one for rings) and one PointLight kept in the scene
 *     at zero intensity, so lights never change the shader programs and nothing allocates per frame.
 *   - Cubes shrink to nothing over their life rather than fading, which stays crisp and unlit.
 *
 * See also: render/view.ts (calls it from game events); CONTRIBUTING.md "15. Effects".
 */
import * as THREE from "three";
import { hdr, instanced } from "../render/voxel";

const DEBRIS = 640;
const RINGS = 10;
const RING_CUBES = 26;
/** Additive pixel sparks (square points, so they keep the pixel look) for fighter explosions. */
const POINTS_N = 900;
/** Where retired sparks wait: far behind the camera (it looks down -z), so they're clipped. */
const PARKED = [0, 0, 1e5];
/** Spark colour over a spark's life, 1 (new) .. 0: white-hot, amber, red, out. HDR. */
const SPARK_RAMP: [number, THREE.Color][] = [
    [1.0, new THREE.Color(3.2, 3.0, 2.2)],
    [0.65, new THREE.Color(3.0, 1.7, 0.45)],
    [0.3, new THREE.Color(1.6, 0.35, 0.1)],
    [0.0, new THREE.Color(0, 0, 0)],
];

interface Particle {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    max: number;
    size: number;
    rx: number;
    ry: number;
    spin: number;
    drag: number;
    /** Downward pull, units per second squared (smoke rises: negative). */
    grav: number;
    /** Height relative to width and depth (flat slabs: wing panels). */
    flat: number;
    /** 0: a tumbling cube. > 0: a streak along its velocity, length size + speed * stretch. */
    stretch: number;
    /** Bounce off walls at |x| = wall (0: none) and a floor at y = floor (NO_FLOOR: none). */
    wall: number;
    floor: number;
}

interface Ring {
    x: number;
    y: number;
    z: number;
    life: number;
    max: number;
    size: number;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const NO_FLOOR = -1e9;

export class Effects {
    private debris: THREE.InstancedMesh;
    private ringMesh: THREE.InstancedMesh;
    private parts: Particle[] = [];
    private rings: Ring[] = [];
    private flash: THREE.PointLight;
    private flashPower = 0;
    private d = new THREE.Object3D();
    private tmp = new THREE.Color();
    private zero = new THREE.Matrix4().makeScale(0, 0, 0);
    private cursor = 0;
    // Pixel sparks: positions, velocities and life in flat arrays, colours rewritten as they cool.
    private points: THREE.Points;
    private pPos = new Float32Array(POINTS_N * 3);
    private pCol = new Float32Array(POINTS_N * 3);
    private pVel = new Float32Array(POINTS_N * 3);
    private pLife = new Float32Array(POINTS_N);
    private pMax = new Float32Array(POINTS_N).fill(1);
    private pCursor = 0;
    private pLive = false;
    /** Delayed effects (secondary pops), in seconds. */
    private later: { t: number; f: () => void }[] = [];

    constructor(scene: THREE.Scene) {
        for (let j = 0; j < POINTS_N * 3; j += 3) this.park(j);
        const pg = new THREE.BufferGeometry();
        pg.setAttribute("position", new THREE.BufferAttribute(this.pPos, 3));
        pg.setAttribute("color", new THREE.BufferAttribute(this.pCol, 3));
        this.points = new THREE.Points(
            pg,
            new THREE.PointsMaterial({
                size: 0.5,
                vertexColors: true,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
            })
        );
        this.points.frustumCulled = false;
        scene.add(this.points);
        const mat = () => new THREE.MeshBasicMaterial({ toneMapped: false });
        this.debris = instanced(new THREE.BoxGeometry(1, 1, 1), mat(), DEBRIS);
        this.ringMesh = instanced(new THREE.BoxGeometry(1, 1, 1), mat(), RINGS * RING_CUBES);
        for (const m of [this.debris, this.ringMesh]) {
            m.count = m === this.debris ? DEBRIS : RINGS * RING_CUBES;
            for (let i = 0; i < m.count; i++) {
                m.setMatrixAt(i, this.zero);
                m.setColorAt(i, this.tmp.setRGB(1, 1, 1));
            }
            scene.add(m);
        }
        for (let i = 0; i < DEBRIS; i++)
            this.parts.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.2, rx: 0, ry: 0, spin: 0, drag: 0, grav: 3, flat: 1, stretch: 0, wall: 0, floor: NO_FLOOR });
        this.flash = new THREE.PointLight(0xffb070, 0, 60, 1.6);
        scene.add(this.flash);
    }

    private emit(x: number, y: number, z: number, colour: THREE.Color, o: Partial<Particle>) {
        // Reuse the oldest slot (a ring buffer): a pool full of live cubes just recycles.
        const i = this.cursor++ % DEBRIS;
        const p = this.parts[i];
        Object.assign(p, { x, y, z, vx: 0, vy: 0, vz: 0, life: 1, max: 1, size: 0.2, rx: Math.random() * 6, ry: Math.random() * 6, spin: rnd(-8, 8), drag: 1.5, grav: 3, flat: 1, stretch: 0, wall: 0, floor: NO_FLOOR }, o);
        this.debris.setColorAt(i, colour);
        if (this.debris.instanceColor) this.debris.instanceColor.needsUpdate = true;
        p.life = p.max;
    }

    blast(x: number, y: number, z: number, colour: number, scale = 1) {
        const hot = hdr(0xffd890, 3);
        const hull = hdr(colour, 2.2);
        const white = hdr(0xffffff, 3.6);
        const n = Math.round(14 * scale);
        for (let i = 0; i < n; i++) {
            const a = rnd(0, Math.PI * 2),
                b = rnd(-1, 1),
                sp = rnd(4, 14) * scale;
            const k = Math.sqrt(1 - b * b);
            this.emit(x, y, z, i % 3 === 0 ? white : hot, {
                vx: Math.cos(a) * k * sp,
                vy: b * sp,
                vz: Math.sin(a) * k * sp,
                max: rnd(0.35, 0.8),
                size: rnd(0.22, 0.5) * scale,
            });
        }
        for (let i = 0; i < Math.round(18 * scale); i++) {
            const a = rnd(0, Math.PI * 2),
                b = rnd(-1, 1),
                sp = rnd(3, 11) * scale;
            const k = Math.sqrt(1 - b * b);
            this.emit(x, y, z, hull, {
                vx: Math.cos(a) * k * sp,
                vy: b * sp,
                vz: Math.sin(a) * k * sp,
                max: rnd(0.7, 1.5),
                size: rnd(0.12, 0.3) * scale,
                drag: 0.8,
            });
        }
        this.ring(x, y, z, 0xffd890, 3.2 * scale);
        this.flashPower = Math.max(this.flashPower, 18 * scale);
        this.flash.position.set(x, y, z + 3);
    }

    /** n pixel sparks thrown out at up to `speed`, cooling white -> amber -> red as they slow. */
    burst(x: number, y: number, z: number, n: number, speed: number) {
        for (let k = 0; k < n; k++) {
            const i = this.pCursor++ % POINTS_N;
            const a = rnd(0, Math.PI * 2),
                b = rnd(-1, 1),
                sp = speed * Math.cbrt(Math.random()),
                h = Math.sqrt(1 - b * b);
            this.pPos.set([x, y, z], i * 3);
            this.pVel.set([Math.cos(a) * h * sp, b * sp, Math.sin(a) * h * sp], i * 3);
            this.pLife[i] = this.pMax[i] = rnd(0.45, 1.1);
        }
        this.pLive = true;
    }

    /**
     * A fighter's death, voxel and particle mixed, all of it gone in under a second: a white-hot core
     * that collapses in a tenth of a second, a starburst of flak streaks, the cube blast, a spray of
     * pixel sparks, its wing panels tumbling off as flat slabs, a second, wider shockwave, and two
     * smaller secondary pops a beat later as the fuel cells go.
     */
    fighterBlast(x: number, y: number, z: number, colour: number, scale = 1) {
        // The core: big cubes that shrink to nothing fast, so the kill reads even without bloom.
        this.emit(x, y, z, hdr(0xffffff, 4.5), { max: 0.1, size: 1.8 * scale, spin: rnd(-3, 3) });
        this.emit(x, y, z, hdr(0xffc060, 3.4), { max: 0.16, size: 1.2 * scale, spin: rnd(-3, 3) });
        this.blast(x, y, z, colour, scale * 1.15);
        this.burst(x, y, z, Math.round(90 * scale), 16 * scale);
        const streak = hdr(0xffe0a0, 3.2);
        const glow = hdr(colour, 3);
        for (let i = 0, n = Math.round(16 * scale); i < n; i++) {
            const a = rnd(0, Math.PI * 2),
                b = rnd(-1, 1),
                sp = rnd(18, 32) * scale,
                h = Math.sqrt(1 - b * b);
            this.emit(x, y, z, i % 3 ? streak : glow, {
                vx: Math.cos(a) * h * sp,
                vy: b * sp,
                vz: Math.sin(a) * h * sp,
                max: rnd(0.16, 0.32),
                size: rnd(0.08, 0.14) * scale,
                drag: 4,
                grav: 0,
                stretch: 0.045,
            });
        }
        const hull = hdr(0x9aa2ad, 1.7);
        for (let i = 0; i < 2 + Math.round(scale); i++) {
            const a = rnd(0, Math.PI * 2);
            this.emit(x, y, z, hull, {
                vx: Math.cos(a) * rnd(6, 11),
                vy: rnd(-2, 4),
                vz: Math.sin(a) * rnd(3, 7),
                max: rnd(0.6, 0.9),
                size: rnd(0.7, 1.0) * scale,
                flat: 0.14,
                spin: rnd(-6, 6),
                drag: 0.5,
                grav: 2,
            });
        }
        this.flashPower = Math.max(this.flashPower, 34 * scale);
        for (const [t, k] of [
            [0.08, 0.55],
            [0.18, 0.4],
        ]) {
            const ox = rnd(-1.2, 1.2) * scale,
                oy = rnd(-0.8, 0.8) * scale;
            this.later.push({
                t,
                f: () => {
                    this.blast(x + ox, y + oy, z, colour, scale * k);
                    this.burst(x + ox, y + oy, z, Math.round(30 * scale), 10 * scale);
                },
            });
        }
        this.later.push({ t: 0.06, f: () => this.ring(x, y, z, 0xffffff, 5 * scale) });
    }

    sparks(x: number, y: number, z: number, colour: number, n = 6) {
        const c = hdr(colour, 2.8);
        for (let i = 0; i < n; i++)
            this.emit(x, y, z, c, {
                vx: rnd(-5, 5),
                vy: rnd(-3, 6),
                vz: rnd(-1, 9),
                max: rnd(0.2, 0.45),
                size: rnd(0.06, 0.14),
            });
    }

    /** A laser strike: hot streaks thrown back the way the bolt came (toward the camera, +z) in a cone. */
    hitSparks(x: number, y: number, z: number, colour: number, n = 7) {
        const hot = hdr(0xfff0c0, 3),
            c = hdr(colour, 2.8);
        for (let i = 0; i < n; i++) {
            const a = rnd(0, Math.PI * 2),
                spread = rnd(0.2, 0.8),
                sp = rnd(9, 18);
            this.emit(x, y, z + 0.3, i % 2 ? hot : c, {
                vx: Math.cos(a) * spread * sp,
                vy: Math.sin(a) * spread * sp,
                vz: sp,
                max: rnd(0.14, 0.3),
                size: rnd(0.08, 0.15),
                drag: 5,
                grav: 2,
                stretch: 0.035,
            });
        }
    }

    trail(x: number, y: number, z: number, colour: number) {
        this.emit(x, y, z, hdr(colour, 1.75), {
            vx: rnd(-0.3, 0.3),
            vy: rnd(-0.3, 0.3),
            vz: rnd(6, 10),
            max: 0.28,
            size: rnd(0.08, 0.16),
            drag: 0.2,
        });
    }

    /** A glowing scorch on the hull where a bolt lands: it rides the world toward the camera at `speed`. */
    scorch(x: number, y: number, z: number, colour: number, speed: number) {
        this.emit(x, y, z, hdr(colour, 2), {
            vz: speed,
            max: rnd(0.8, 1.2),
            size: rnd(0.3, 0.45),
            spin: 0,
            rx: 0,
            ry: 0,
            drag: 0,
            grav: 0,
        });
    }

    /** One puff of smoke from a damaged ship, drifting back and up; grey sets its tone. */
    smoke(x: number, y: number, z: number, grey = 0.18) {
        const c = this.tmp.setRGB(grey, grey * 1.05, grey * 1.2);
        this.emit(x, y, z, c, {
            vx: rnd(-0.6, 0.6),
            vy: rnd(0.3, 1),
            vz: rnd(6, 10),
            max: rnd(0.45, 0.7),
            size: rnd(0.16, 0.3),
            drag: 0.6,
            grav: -1,
        });
    }

    /** Hull chunks that tumble on, ride the world at `speed` and bounce off the walls and floor. */
    chunks(x: number, y: number, z: number, colour: number, n: number, speed: number, wall: number, floor: number) {
        const hull = hdr(colour, 1.4),
            hot = hdr(0xffb060, 2.6);
        for (let i = 0; i < n; i++)
            this.emit(x, y, z, i % 4 ? hull : hot, {
                vx: rnd(-9, 9),
                vy: rnd(2, 9),
                vz: speed + rnd(-4, 6),
                max: rnd(1.0, 1.7),
                size: rnd(0.22, 0.42),
                spin: rnd(-10, 10),
                drag: 0.15,
                grav: 16,
                wall,
                floor,
            });
    }

    /** A cannon's flash: one hot cube that is gone in a few frames. */
    muzzle(x: number, y: number, z: number, colour: number) {
        this.emit(x, y, z, hdr(colour, 4), { max: 0.06, size: 0.42, spin: 0, drag: 0, grav: 0, vz: -6 });
    }

    ring(x: number, y: number, z: number, colour: number, size = 3) {
        if (this.rings.length >= RINGS) this.rings.shift();
        this.rings.push({ x, y, z, life: 0.55, max: 0.55, size });
        this.ringColour = hdr(colour, 2.4);
        this.paintRings();
    }

    private ringColour = new THREE.Color(1, 1, 1);

    private paintRings() {
        // Rings share one colour at a time: the latest ring's (rings are brief, so this reads fine).
        for (let i = 0; i < RINGS * RING_CUBES; i++) this.ringMesh.setColorAt(i, this.ringColour);
        if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    }

    update(dt: number) {
        const d = this.d;
        for (let i = 0; i < DEBRIS; i++) {
            const p = this.parts[i];
            if (p.life <= 0) {
                if (p.size > 0) {
                    p.size = 0;
                    this.debris.setMatrixAt(i, this.zero);
                }
                continue;
            }
            p.life -= dt;
            const k = Math.exp(-p.drag * dt);
            p.vx *= k;
            p.vy = p.vy * k - p.grav * dt;
            p.vz *= k;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            if (p.y < p.floor) ((p.y = p.floor), (p.vy = Math.abs(p.vy) * 0.45), (p.vx *= 0.8), (p.spin *= 0.7));
            if (p.wall > 0 && Math.abs(p.x) > p.wall) ((p.x = Math.sign(p.x) * p.wall), (p.vx = -p.vx * 0.6));
            const f = Math.max(0, p.life / p.max);
            d.position.set(p.x, p.y, p.z);
            const s = Math.max(0.001, p.size * (0.25 + 0.75 * f));
            if (p.stretch > 0) {
                // Object3D.lookAt points +z along the velocity; the streak shortens as drag slows it.
                d.lookAt(p.x + p.vx, p.y + p.vy, p.z + p.vz);
                d.scale.set(s, s, s + Math.hypot(p.vx, p.vy, p.vz) * p.stretch);
            } else {
                d.rotation.set(p.rx + p.spin * (1 - f), p.ry + p.spin * 0.7 * (1 - f), 0);
                d.scale.set(s, s * p.flat, s);
            }
            d.updateMatrix();
            this.debris.setMatrixAt(i, d.matrix);
        }
        this.debris.instanceMatrix.needsUpdate = true;

        for (let r = 0; r < RINGS; r++) {
            const ring = this.rings[r];
            if (ring) ring.life -= dt;
            for (let c = 0; c < RING_CUBES; c++) {
                const idx = r * RING_CUBES + c;
                if (!ring || ring.life <= 0) {
                    this.ringMesh.setMatrixAt(idx, this.zero);
                    continue;
                }
                const f = ring.life / ring.max;
                const rad = ring.size * (1 - f * f) * 4 + 0.3;
                const a = (c / RING_CUBES) * Math.PI * 2;
                d.position.set(ring.x + Math.cos(a) * rad, ring.y + Math.sin(a) * rad, ring.z);
                d.rotation.set(0, 0, a);
                d.scale.set(0.35 * f + 0.05, 0.14 * f + 0.03, 0.14 * f + 0.03);
                d.updateMatrix();
                this.ringMesh.setMatrixAt(idx, d.matrix);
            }
        }
        this.rings = this.rings.filter((r) => r.life > 0);
        this.ringMesh.instanceMatrix.needsUpdate = true;

        // Delayed pops.
        if (this.later.length) {
            for (const l of this.later) if ((l.t -= dt) <= 0) l.f();
            this.later = this.later.filter((l) => l.t > 0);
        }

        // Pixel sparks: drag, a little gravity, and the cooling ramp (additive, so dark is gone).
        if (this.pLive) {
            let any = false;
            const k = Math.exp(-2.2 * dt);
            for (let i = 0; i < POINTS_N; i++) {
                if (this.pLife[i] <= 0) continue;
                const j = i * 3;
                if ((this.pLife[i] -= dt) <= 0) {
                    this.park(j);
                    any = true;
                    continue;
                }
                const t = Math.max(0, this.pLife[i] / this.pMax[i]);
                this.pVel[j] *= k;
                this.pVel[j + 1] = this.pVel[j + 1] * k - 2.5 * dt;
                this.pVel[j + 2] *= k;
                this.pPos[j] += this.pVel[j] * dt;
                this.pPos[j + 1] += this.pVel[j + 1] * dt;
                this.pPos[j + 2] += this.pVel[j + 2] * dt;
                this.sparkColour(t);
                this.pCol[j] = this.tmp.r;
                this.pCol[j + 1] = this.tmp.g;
                this.pCol[j + 2] = this.tmp.b;
                any = true;
            }
            this.pLive = any;
            this.points.geometry.attributes.position.needsUpdate = true;
            this.points.geometry.attributes.color.needsUpdate = true;
        }

        this.flashPower *= Math.exp(-dt * 7);
        this.flash.intensity = this.flashPower > 0.05 ? this.flashPower : 0;
    }

    /** The spark ramp at life t (1 new .. 0 out), into this.tmp. */
    private sparkColour(t: number) {
        for (let i = 1; i < SPARK_RAMP.length; i++) {
            const [t1, c1] = SPARK_RAMP[i];
            if (t >= t1) {
                const [t0, c0] = SPARK_RAMP[i - 1];
                return this.tmp.copy(c1).lerp(c0, (t - t1) / (t0 - t1));
            }
        }
        return this.tmp.setRGB(0, 0, 0);
    }

    /**
     * Retire spark j (its index * 3): black, and moved behind the camera. Black alone isn't enough:
     * the scene fog mixes every spark toward the fog colour, and additive blending then draws even
     * a black one as a faint dot, so a dead burst would hang in the air for the rest of the wave.
     */
    private park(j: number) {
        this.pCol.fill(0, j, j + 3);
        this.pPos.set(PARKED, j);
        this.pVel.fill(0, j, j + 3);
    }

    clear() {
        this.pLife.fill(0);
        for (let j = 0; j < POINTS_N * 3; j += 3) this.park(j);
        this.points.geometry.attributes.position.needsUpdate = true;
        this.points.geometry.attributes.color.needsUpdate = true;
        this.pLive = false;
        this.later = [];
        for (const p of this.parts) p.life = 0;
        this.rings = [];
        this.flashPower = 0;
        this.flash.intensity = 0;
    }

    dispose(scene: THREE.Scene) {
        scene.remove(this.points);
        this.points.geometry.dispose();
        (this.points.material as THREE.Material).dispose();
        for (const m of [this.debris, this.ringMesh]) {
            scene.remove(m);
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
            m.dispose();
        }
        scene.remove(this.flash);
    }
}
