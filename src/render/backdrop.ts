/**
 * Backdrop — everything far away: the pixel-art nebula sky, a voxel planet, the Death Star, the
 * approach message in voxel letters, and the dust streaks that sell the speed.
 *
 * Purpose
 *   The scenery behind the flat play plane. Each wave flies past a different world (core/palette.ts
 *   Sector), so the nebula, planet bands, Death Star hull and glow lines are all recoloured per wave.
 *
 * Operations
 *   - SpaceSky: a camera-following sphere with a fragment shader: fBm nebula and a Milky Way band
 *     (the GLSL of the sibling voxel-planet project's sky), posterised and sampled on a coarse
 *     direction grid so every nebula patch and star is a chunky pixel. Slow drift keeps it alive.
 *   - VoxelPlanet: a half-shell of cubes shaded by latitude bands and Noise3, with optional rings.
 *   - DeathStar: a front-hemisphere shell of cubes with an equatorial trench, panel lines and a
 *     superlaser dish glowing green. setScale / explode(e) drive the approach and the finale; on
 *     explode every cube flies outward, tumbling and shrinking.
 *   - VoxelText: lines of glowing 5x7-pixel letters made of cubes (the grid that "spells out" the
 *     message on the approach, as in the 1983 game).
 *   - DustField: line-segment streaks that rush toward the camera, longer the faster you fly.
 *   - planetVoxels / deathStarVoxels / textVoxels: the pure generators behind the instanced meshes.
 *
 * Highlights
 *   - All instanced cubes are unlit (colour baked with a sun term), so a few thousand cubes cost one
 *     draw each and no lights; glow colours are HDR (bloom picks them up).
 *   - setSector(sector) recolours without rebuilding geometry where it can.
 *
 * See also: core/palette.ts, render/view.ts; DESIGN.md "13. Backdrop".
 */
import * as THREE from "three";
import { Noise3 } from "../core/noise3";
import { COLORS, type Sector } from "../core/palette";
import { rng } from "../core/random";
import { hdr } from "./voxel";

// ---- Sky --------------------------------------------------------------------------------------------

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uNebA;
uniform vec3 uNebB;
uniform vec3 uStar;
uniform vec3 uDrift;
uniform float uTime;
uniform float uPix;

float h3(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float n3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
        mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y),
        f.z);
}
float fbm(vec3 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 5; i++) {
        s += a * n3(p);
        p = p * 2.03 + vec3(1.7, 9.2, 3.1);
        a *= 0.5;
    }
    return s;
}
void main() {
    vec3 d = normalize(vDir);
    // Sample the nebula on a coarse direction grid: each patch is a chunky pixel.
    vec3 q = normalize((floor(d * uPix) + 0.5) / uPix);
    vec3 p = q * 2.4 + uDrift;
    float n1 = fbm(p);
    float n2 = fbm(p * 2.1 + vec3(7.3, 1.1, 4.9));
    float neb = smoothstep(0.46, 0.80, n1);
    vec3 col = mix(uNebB, uNebA, smoothstep(0.35, 0.75, n2)) * neb * (0.25 + 0.55 * n2);
    // The Milky Way: a soft band across the sky.
    float bd = dot(q, normalize(vec3(0.25, 0.92, 0.3))) * 3.2;
    float band = exp(-bd * bd);
    col += mix(uNebB, uStar, 0.35) * band * 0.22 * (0.5 + n1);
    col = floor(col * 6.0 + 0.5) / 6.0;
    // Stars: one cell, one pixel.
    vec3 sc = floor(d * uPix * 1.7);
    float r = h3(sc);
    float st = step(0.9905, r);
    float tw = 0.65 + 0.35 * sin(uTime * 2.0 + r * 60.0);
    float mag = (r - 0.9905) / 0.0095;
    col += uStar * st * tw * (0.6 + 1.6 * mag);
    gl_FragColor = vec4(col, 1.0);
}`;

export class SpaceSky {
    readonly mesh: THREE.Mesh;
    private mat: THREE.ShaderMaterial;

    constructor(pixels = 140) {
        this.mat = new THREE.ShaderMaterial({
            vertexShader: SKY_VERT,
            fragmentShader: SKY_FRAG,
            uniforms: {
                uNebA: { value: new THREE.Color() },
                uNebB: { value: new THREE.Color() },
                uStar: { value: new THREE.Color() },
                uDrift: { value: new THREE.Vector3() },
                uTime: { value: 0 },
                uPix: { value: pixels },
            },
            side: THREE.BackSide,
            depthWrite: false,
            depthTest: false,
            fog: false,
        });
        this.mesh = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 20), this.mat);
        this.mesh.renderOrder = -100;
        this.mesh.frustumCulled = false;
    }

    setSector(s: Sector) {
        this.mat.uniforms.uNebA.value.setHex(s.nebA);
        this.mat.uniforms.uNebB.value.setHex(s.nebB);
        this.mat.uniforms.uStar.value.setHex(s.star);
    }

    update(t: number, cam: THREE.Vector3) {
        this.mesh.position.copy(cam);
        this.mat.uniforms.uTime.value = t;
        this.mat.uniforms.uDrift.value.set(t * 0.004, t * 0.0015, t * 0.003);
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.mat.dispose();
    }
}

// ---- Instanced cube sets ------------------------------------------------------------------------------

export interface Cube {
    x: number;
    y: number;
    z: number;
    c: THREE.Color;
}

function cubesMesh(cubes: Cube[], size: number, transparent = false): THREE.InstancedMesh {
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent, fog: false });
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), mat, Math.max(1, cubes.length));
    const d = new THREE.Object3D();
    cubes.forEach((c, i) => {
        d.position.set(c.x * size, c.y * size, c.z * size);
        d.updateMatrix();
        m.setMatrixAt(i, d.matrix);
        m.setColorAt(i, c.c);
    });
    m.count = cubes.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.frustumCulled = false;
    return m;
}

const SUN = new THREE.Vector3(-0.5, 0.55, 0.7).normalize();

// ---- Planet -----------------------------------------------------------------------------------------

export function planetVoxels(s: Sector, seed: number, R = 14): Cube[] {
    const noise = new Noise3(seed);
    const out: Cube[] = [];
    const bands = s.bands.map((h) => new THREE.Color(h));
    for (let x = -R; x <= R; x++)
        for (let y = -R; y <= R; y++)
            for (let z = -2; z <= R; z++) {
                const r = Math.sqrt(x * x + y * y + z * z);
                if (r > R + 0.2 || r < R - 1.3) continue;
                const n = new THREE.Vector3(x, y, z).normalize();
                const lat = y / R;
                const wob = noise.fbm(x * 0.12, y * 0.35, z * 0.12, 3, 2, 0.5);
                const t = (lat * 0.5 + 0.5) * bands.length * 1.6 + wob * 3.2;
                const band = bands[((Math.floor(t) % bands.length) + bands.length) % bands.length];
                const lit = 0.18 + 0.82 * Math.max(0, n.dot(SUN));
                const c = band.clone().multiplyScalar(lit * (0.92 + 0.16 * noise.get(x * 0.5, y * 0.5, z * 0.5)));
                out.push({ x, y, z, c });
            }
    return out;
}

export function ringVoxels(s: Sector, R = 14): Cube[] {
    const out: Cube[] = [];
    const r = rng(77);
    const cols = s.bands.map((h) => new THREE.Color(h));
    const tilt = new THREE.Euler(1.2, 0, 0.35);
    const v = new THREE.Vector3();
    for (let a = 0; a < 360; a += 1.5)
        for (let rad = R * 1.45; rad < R * 2.35; rad += 1) {
            if (r() < 0.22 || (rad > R * 1.85 && rad < R * 1.95)) continue; // a gap, like Cassini
            const ang = (a * Math.PI) / 180;
            v.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad).applyEuler(tilt);
            // Hide the part passing behind the planet.
            if (v.z < 0 && Math.hypot(v.x, v.y) < R) continue;
            const c = cols[Math.floor(r() * cols.length)].clone().multiplyScalar(0.55 + 0.35 * r());
            out.push({ x: Math.round(v.x), y: Math.round(v.y), z: Math.round(v.z), c });
        }
    return out;
}

export class VoxelPlanet {
    readonly group = new THREE.Group();
    private body?: THREE.InstancedMesh;
    private ring?: THREE.InstancedMesh;

    setSector(s: Sector, seed: number) {
        this.clear();
        this.body = cubesMesh(planetVoxels(s, seed), 1);
        this.group.add(this.body);
        if (s.rings) {
            this.ring = cubesMesh(ringVoxels(s), 1);
            this.group.add(this.ring);
        }
    }

    private clear() {
        for (const m of [this.body, this.ring]) {
            if (!m) continue;
            this.group.remove(m);
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
            m.dispose();
        }
        this.body = this.ring = undefined;
    }

    update(t: number) {
        this.group.rotation.y = Math.sin(t * 0.05) * 0.08;
    }

    dispose() {
        this.clear();
    }
}

// ---- Death Star -------------------------------------------------------------------------------------

export function deathStarVoxels(s: Sector, R = 22): (Cube & { glow: boolean })[] {
    const noise = new Noise3(4242);
    const out: (Cube & { glow: boolean })[] = [];
    const hull = new THREE.Color(s.hull),
        light = new THREE.Color(s.hullLight);
    const dish = new THREE.Vector3(-0.5, 0.42, 0.76).normalize();
    const green = hdr(COLORS.port, 2.6);
    const lineGlow = hdr(s.glow, 1.7);
    for (let x = -R; x <= R; x++)
        for (let y = -R; y <= R; y++)
            for (let z = -2; z <= R; z++) {
                const r = Math.sqrt(x * x + y * y + z * z);
                if (r > R + 0.1 || r < R - 3.4) continue;
                const n = new THREE.Vector3(x, y, z).normalize();
                const ang = Math.acos(Math.min(1, n.dot(dish)));
                const trench = Math.abs(y) <= 1;
                // Each region keeps a shell 1.2 thick at its own depth: the surface, the superlaser
                // dish (a crater sunk 2.2 deep) and the equatorial trench (sunk 1.2).
                const lo = ang < 0.34 ? R - 3.4 : trench ? R - 2.4 : R - 1.2;
                const hi = ang < 0.34 ? R - 2.2 : trench ? R - 1.2 : R + 0.1;
                if (r > hi || r < lo) continue;
                const nn = noise.fbm(x * 0.25, y * 0.25, z * 0.25, 3, 2, 0.5);
                const lit = 0.3 + 0.7 * Math.max(0, n.dot(SUN));
                let c = hull.clone().lerp(light, 0.35 + nn * 0.6).multiplyScalar(lit);
                let glow = false;
                if (ang < 0.07) {
                    c = green.clone();
                    glow = true;
                } else if (ang < 0.4 && ang >= 0.3) c = light.clone().multiplyScalar(lit * 1.2);
                else if (trench) c = hull.clone().multiplyScalar(lit * 0.6);
                else if (Math.abs(y) === 3 && (x + z) % 5 === 0) {
                    c = lineGlow.clone();
                    glow = true;
                } else if (x % 8 === 0 || y % 8 === 0 || z % 8 === 0) c.multiplyScalar(0.7);
                out.push({ x, y, z, c, glow });
            }
    return out;
}

export class DeathStar {
    readonly group = new THREE.Group();
    private mesh?: THREE.InstancedMesh;
    private cubes: (Cube & { glow: boolean })[] = [];
    private rnd: number[] = [];
    private dummy = new THREE.Object3D();
    private exploded = false;
    private size = 3;

    setSector(s: Sector) {
        if (this.mesh) {
            this.group.remove(this.mesh);
            this.mesh.geometry.dispose();
            (this.mesh.material as THREE.Material).dispose();
            this.mesh.dispose();
        }
        this.cubes = deathStarVoxels(s);
        const r = rng(99);
        this.rnd = this.cubes.map(() => r());
        this.mesh = cubesMesh(this.cubes, this.size);
        this.group.add(this.mesh);
        this.exploded = false;
    }

    /** Put every cube back (after an explosion). */
    reset() {
        if (!this.mesh || !this.exploded) return;
        this.explode(0);
        this.exploded = false;
    }

    /** e: 0 (whole) .. 1+ (gone). Each cube flies outward from the centre, tumbling and shrinking. */
    explode(e: number) {
        if (!this.mesh) return;
        const d = this.dummy;
        const v = new THREE.Vector3();
        this.cubes.forEach((c, i) => {
            const rn = this.rnd[i];
            v.set(c.x, c.y, c.z);
            const dist = e * e * (18 + 70 * rn);
            v.addScaledVector(v.clone().normalize(), dist).multiplyScalar(this.size);
            d.position.copy(v);
            d.rotation.set(e * rn * 9, e * (1 - rn) * 7, e * rn * 5);
            d.scale.setScalar(Math.max(0.001, 1 - e * (0.55 + 0.45 * rn)));
            d.updateMatrix();
            this.mesh!.setMatrixAt(i, d.matrix);
        });
        this.mesh.instanceMatrix.needsUpdate = true;
        this.exploded = e > 0;
    }

    dispose() {
        if (!this.mesh) return;
        this.mesh.geometry.dispose();
        (this.mesh.material as THREE.Material).dispose();
        this.mesh.dispose();
    }
}

// ---- Voxel text -------------------------------------------------------------------------------------

/** A 5 x 7 pixel font: seven rows of five columns, '#' lit. Uppercase letters and a space. */
const FONT: Record<string, string[]> = {
    A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
    C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
    D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
    E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
    F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
    G: [".####", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
    H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
    J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
    K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
    L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
    M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
    N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
    O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
    Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
    R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
    S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
    T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
    U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
    W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
    X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
    Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
    Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
    " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

/** Lit pixel positions for the lines, centred on the origin (x right, y up, in pixels). */
export function textVoxels(lines: string[]): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    const W = 6; // 5 columns + 1 spacing
    const rowH = 10; // 7 rows + 3 spacing
    lines.forEach((line, li) => {
        const w = line.length * W - 1;
        for (let ci = 0; ci < line.length; ci++) {
            const g = FONT[line[ci].toUpperCase()] ?? FONT[" "];
            for (let ry = 0; ry < 7; ry++)
                for (let rx = 0; rx < 5; rx++)
                    if (g[ry][rx] === "#")
                        out.push({
                            x: ci * W + rx - w / 2,
                            y: ((lines.length - 1) / 2 - li) * rowH + (6 - ry) - 3,
                        });
        }
    });
    return out;
}

export class VoxelText {
    readonly group = new THREE.Group();
    private mesh?: THREE.InstancedMesh;
    private key = "";

    set(lines: string[], glow: number, size = 1.1) {
        const key = lines.join("|") + glow;
        if (key === this.key) return;
        this.key = key;
        if (this.mesh) {
            this.group.remove(this.mesh);
            this.mesh.geometry.dispose();
            (this.mesh.material as THREE.Material).dispose();
            this.mesh.dispose();
        }
        const col = hdr(glow, 2.2);
        const cubes: Cube[] = textVoxels(lines).map((p) => ({ x: p.x, y: p.y, z: 0, c: col }));
        this.mesh = cubesMesh(cubes, size, true);
        (this.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
        this.group.add(this.mesh);
    }

    setOpacity(o: number) {
        if (this.mesh) (this.mesh.material as THREE.MeshBasicMaterial).opacity = o;
    }

    dispose() {
        if (!this.mesh) return;
        this.mesh.geometry.dispose();
        (this.mesh.material as THREE.Material).dispose();
        this.mesh.dispose();
    }
}

// ---- Dust -------------------------------------------------------------------------------------------

/** Streaks that rush toward the camera: longer and brighter the faster the ship flies. */
export class DustField {
    readonly lines: THREE.LineSegments;
    private pos: Float32Array;
    private base: Float32Array;
    private count: number;
    private r = rng(5);

    constructor(count = 220, color: number = COLORS.dust) {
        this.count = count;
        this.pos = new Float32Array(count * 6);
        this.base = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) this.seed(i, true);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
        this.lines = new THREE.LineSegments(
            g,
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7, toneMapped: false })
        );
        this.lines.frustumCulled = false;
    }

    private seed(i: number, anywhere: boolean) {
        const r = this.r;
        const side = r() < 0.5 ? -1 : 1;
        this.base[i * 3] = side * (4 + r() * 26);
        this.base[i * 3 + 1] = -4 + r() * 30;
        this.base[i * 3 + 2] = anywhere ? -230 + r() * 250 : -230;
    }

    /** speed: world units per second; dt: seconds. */
    update(speed: number, dt: number) {
        const len = Math.min(24, 0.4 + speed * 0.12);
        for (let i = 0; i < this.count; i++) {
            let z = this.base[i * 3 + 2] + speed * dt;
            if (z > 18) {
                this.seed(i, false);
                z = this.base[i * 3 + 2];
            } else this.base[i * 3 + 2] = z;
            const x = this.base[i * 3],
                y = this.base[i * 3 + 1];
            this.pos.set([x, y, z, x, y, z - len], i * 6);
        }
        (this.lines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    setColor(c: number) {
        (this.lines.material as THREE.LineBasicMaterial).color.setHex(c);
    }

    dispose() {
        this.lines.geometry.dispose();
        (this.lines.material as THREE.Material).dispose();
    }
}
