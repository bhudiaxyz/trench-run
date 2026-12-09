/**
 * Backdrop — everything far away: the pixel-art nebula sky, a voxel planet, the approach message in
 * voxel letters, and the dust streaks that sell the speed. The Death Star is render/deathstar.ts.
 *
 * Purpose
 *   The scenery behind the flat play plane. Each wave flies past a different world (core/palette.ts
 *   Sector), so the nebula, planet bands, Death Star hull and glow lines are all recoloured per wave.
 *
 * Operations
 *   - SpaceSky: a camera-following sphere with a fragment shader: fBm nebula and a Milky Way band
 *     (the GLSL of the sibling voxel-planet project's sky), posterised and sampled on a coarse
 *     direction grid so every nebula patch and star is a chunky pixel. Slow drift keeps it alive.
 *     The nebula is drawn at NEBULA_K brightness, and the stars are sparse (STAR_RATE) and dimmed
 *     (STAR_K), so neither competes with play. A voxel spiral galaxy (GAL_*) lights the clouds near it
 *     and is shadowed by the ones in front. It draws after the opaque scene at the far plane, so its
 *     noise runs only on pixels the plating, trench and ships leave open; `octaves` (TierSettings
 *     skyOctaves) trims it on weak GPUs.
 *   - VoxelPlanet: a half-shell of cubes shaded by latitude bands and Noise3, with storm spots and
 *     optional rings. Built meshes are kept per sector (BUILT_KEEP), so the menu's reel and a wave
 *     after prepare(sector, seed) only swap meshes in.
 *   - Built / free: the per-sector cache of built meshes (oldest freed first) shared with the Death
 *     Star; SUN, the light baked into the planet's and the station's cubes.
 *   - VoxelText: lines of glowing 5x7-pixel letters made of cubes (the grid that "spells out" the
 *     message on the approach, as in the 1983 game).
 *   - DustField: line-segment streaks that rush toward the camera, longer the faster you fly, at
 *     DUST_OPACITY. The planet and its ring (PLANET_LUM, normalised per sector) and the Death Star
 *     (deathstar.ts DEATH_STAR_K) are dimmed the same way: every backdrop item stays dull behind play, brightest
 *     first the Death Star, then the planet and ring, then the nebula and galaxy.
 *   - planetVoxels / textVoxels: the pure generators behind the instanced meshes.
 *
 * Highlights
 *   - All instanced cubes are unlit (colour baked with a sun term), so a few thousand cubes cost one
 *     draw each and no lights; glow colours are HDR (bloom picks them up).
 *   - setSector(sector) recolours without rebuilding geometry where it can.
 *
 * See also: core/palette.ts, render/deathstar.ts, render/view.ts; CONTRIBUTING.md "13. Backdrop".
 */
import * as THREE from "three";
import { rng } from "../core/math";
import { Noise3 } from "../core/noise3";
import { COLORS, type Sector } from "../core/palette";
import { cubesMesh, hdr, instanced, type Cube } from "./voxel";

/** Nebula and Milky Way brightness, in linear light (stars are not dimmed). ACES's toe darkens low
 *  values steeply, so 0.083 shows at about 33% of the on-screen brightness 0.35 gave. */
const NEBULA_K = 0.083;
/** Stars: the share of sky cells that hold one, and their brightness. Kept sparse and dim so TIE
 *  fighters don't hide among them; 0.254 shows at about 70% of full on screen (ACES compresses
 *  highlights, so the linear cut is larger). */
const STAR_RATE = 0.00475;
const STAR_K = 0.254;
/** The faintest, most distant stars are cut further: 0.401 shows them at half their on-screen brightness. */
const FAR_STAR_K = 0.401;
/** The voxel planet and its ring: the mean linear luminance they are drawn at, whatever the sector's
 *  colours, so every wave's planet (and ring) is equally dim, below the Death Star. Each sector's
 *  multiplier is this over its own mean (a pale Saturn is cut more than a dark Neptune), and the ring
 *  matches its body. Backdrop order, brightest first: Death Star, planet and ring, nebula and galaxy. */
const PLANET_LUM = 0.01;
/** The background galaxy: its direction (up and left of the Death Star, clear of the planet and the
 *  HUD), angular radius, brightness (kept dull), and how strongly it lights the nebula near it. */
const GAL_DIR = new THREE.Vector3(-0.44, 0.34, -0.83).normalize();
const GAL_SIZE = 0.21;
// Kept at about the nebula's level, the dimmest tier of the backdrop (below the planet and the Death Star).
const GAL_K = 0.04;
const GAL_LIGHT = 0.8;
/** The speed streaks' opacity: 0.186 shows them at about 52% of the on-screen brightness 0.7 gave. */
const DUST_OPACITY = 0.186;
/** Streaks spawn at DUST_FAR (beyond the fog) and recycle once past the camera at DUST_NEAR. */
const DUST_FAR = -230;
const DUST_NEAR = 18;

// ---- Sky --------------------------------------------------------------------------------------------

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
    vDir = position;
    // At the far plane (z = w): drawn after the opaque scene with the depth test on, the fragment
    // shader only runs where nothing nearer has been drawn.
    gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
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
uniform float uNebK;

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
    for (int i = 0; i < OCTAVES; i++) {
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
    // The galaxy, a light source: clouds near it are lit (brighter, and warmed by its light), falling
    // off with angular distance; elsewhere the nebula is unchanged.
    vec3 G = vec3(${GAL_DIR.x.toFixed(4)}, ${GAL_DIR.y.toFixed(4)}, ${GAL_DIR.z.toFixed(4)});
    float cg = dot(q, G);
    float ga = acos(clamp(cg, -1.0, 1.0));
    float shine = exp(-(ga * ga) / 0.30);
    vec3 galLight = mix(uStar, vec3(1.0, 0.84, 0.62), 0.6);
    col = col * (1.0 + ${GAL_LIGHT.toFixed(2)} * shine) + galLight * neb * shine * 0.35;
    // The galaxy itself: a tilted disc with two log-spiral arms, a warm core and clumpy clusters, on
    // the same coarse grid as the nebula (each patch a voxel). Clouds in front cut dust lanes across it.
    vec3 gu = normalize(cross(G, vec3(0.0, 1.0, 0.0)));
    vec3 gv = cross(gu, G);
    vec2 uv = vec2(dot(q, gu), dot(q, gv)) / ${GAL_SIZE.toFixed(3)};
    uv = mat2(0.866, -0.5, 0.5, 0.866) * uv;
    uv.y /= 0.42;
    float rr = length(uv);
    float th = atan(uv.y, uv.x);
    float arms = pow(0.5 + 0.5 * cos(2.0 * th - 7.0 * log(rr + 0.06)), 3.0);
    float core = exp(-rr * rr * 40.0);
    float gal = (exp(-rr * 3.0) * (0.25 + 0.75 * arms) + core * 1.6) * smoothstep(1.15, 0.7, rr) * step(0.0, cg);
    gal *= (0.7 + 0.6 * h3(floor(d * uPix) + 3.0)) * (1.0 - 0.65 * neb);
    gal = floor(gal * 5.0 + 0.5) / 5.0;
    vec3 galCol = mix(mix(uNebA, uStar, 0.55), vec3(1.0, 0.86, 0.66), min(1.0, core * 1.4));
    // The Milky Way: a soft band across the sky.
    float bd = dot(q, normalize(vec3(0.25, 0.92, 0.3))) * 3.2;
    float band = exp(-bd * bd);
    col += mix(uNebB, uStar, 0.35) * band * 0.22 * (0.5 + n1);
    // Posterise, then dim: the nebula stays a quiet backdrop so the play plane holds the eye.
    col = floor(col * 6.0 + 0.5) / 6.0 * uNebK;
    col += galCol * gal * ${GAL_K.toFixed(3)};
    // Stars: one cell, one pixel.
    vec3 sc = floor(d * uPix * 1.7);
    float r = h3(sc);
    float st = step(${(1 - STAR_RATE).toFixed(5)}, r);
    float tw = 0.65 + 0.35 * sin(uTime * 2.0 + r * 60.0);
    float mag = (r - ${(1 - STAR_RATE).toFixed(5)}) / ${STAR_RATE.toFixed(5)};
    // Depth: the faintest (farthest) stars drop to FAR_STAR_K, easing back to full for the brightest.
    float depth = mix(${FAR_STAR_K.toFixed(3)}, 1.0, mag);
    col += uStar * st * tw * (0.6 + 1.6 * mag) * depth * ${STAR_K.toFixed(3)};
    gl_FragColor = vec4(col, 1.0);
}`;

export class SpaceSky {
    readonly mesh: THREE.Mesh;
    private mat: THREE.ShaderMaterial;

    constructor(octaves = 5, pixels = 140) {
        this.mat = new THREE.ShaderMaterial({
            defines: { OCTAVES: octaves },
            vertexShader: SKY_VERT,
            fragmentShader: SKY_FRAG,
            uniforms: {
                uNebA: { value: new THREE.Color() },
                uNebB: { value: new THREE.Color() },
                uStar: { value: new THREE.Color() },
                uDrift: { value: new THREE.Vector3() },
                uTime: { value: 0 },
                uPix: { value: pixels },
                uNebK: { value: NEBULA_K },
            },
            side: THREE.BackSide,
            depthWrite: false,
            fog: false,
        });
        this.mesh = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 20), this.mat);
        // Last of the opaque objects (transparent ones always follow), so it shades only open sky.
        this.mesh.renderOrder = 1000;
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

export const SUN = new THREE.Vector3(-0.5, 0.55, 0.7).normalize();

// ---- Planet -----------------------------------------------------------------------------------------

export function planetVoxels(s: Sector, seed: number, R = 14): Cube[] {
    const noise = new Noise3(seed);
    const out: Cube[] = [];
    const bands = s.bands.map((h) => new THREE.Color(h));
    const n = new THREE.Vector3();
    for (let x = -R; x <= R; x++)
        for (let y = -R; y <= R; y++)
            for (let z = -2; z <= R; z++) {
                const r = Math.sqrt(x * x + y * y + z * z);
                if (r > R + 0.2 || r < R - 1.3) continue;
                n.set(x, y, z).normalize();
                const lat = y / R;
                const wob = noise.fbm(x * 0.12, y * 0.35, z * 0.12, 3, 2, 0.5);
                const t = (lat * 0.5 + 0.5) * bands.length * 1.6 + wob * 3.2;
                const band = bands[((Math.floor(t) % bands.length) + bands.length) % bands.length];
                // Depth, as on the Death Star: the sun term in six hard steps, a darker band along the
                // terminator, and limb darkening toward the rim (the camera looks along -z).
                const ndl = n.dot(SUN);
                const sun = Math.floor(Math.max(0, ndl) * 6 + 0.5) / 6;
                const dusk = ndl > -0.05 && ndl < 0.18 ? 0.6 : 1;
                const lit = (0.12 + 0.88 * sun) * dusk * (0.45 + 0.55 * Math.max(0, n.z));
                // Storm ovals and pale spots: thresholded noise in posterised voxel blotches.
                const spot = noise.get(x * 0.22 + 5, y * 0.5, z * 0.22);
                const k = spot > 0.42 ? 1.18 : spot < -0.42 ? 0.78 : 1;
                const c = band.clone().multiplyScalar(lit * k * (0.92 + 0.16 * noise.get(x * 0.5, y * 0.5, z * 0.5)));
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

/** Mean linear luminance of a cube set (Rec. 709 weights). */
function meanLum(cubes: Cube[]) {
    let s = 0;
    for (const { c } of cubes) s += 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return Math.max(1e-4, s / Math.max(1, cubes.length));
}

/** Built planets and stations kept, newest last: the menu reel's three sectors plus the next wave's.
 *  A set is a few hundred KB of instance data. */
const BUILT_KEEP = 4;

/** A small cache of built sector meshes, oldest evicted (and freed) first; `current` is never evicted. */
export class Built<K, V> {
    private map = new Map<K, V>();
    constructor(private free: (v: V) => void) {}
    get(k: K) {
        const v = this.map.get(k);
        if (v !== undefined) (this.map.delete(k), this.map.set(k, v));
        return v;
    }
    put(k: K, v: V, current?: V) {
        this.map.set(k, v);
        for (const [ok, ov] of this.map) {
            if (this.map.size <= BUILT_KEEP) break;
            if (ov === v || ov === current) continue;
            this.map.delete(ok);
            this.free(ov);
        }
    }
    clear() {
        this.map.forEach(this.free);
        this.map.clear();
    }
}

type PlanetMeshes = { body: THREE.InstancedMesh; ring?: THREE.InstancedMesh };

export class VoxelPlanet {
    readonly group = new THREE.Group();
    private shown?: PlanetMeshes;
    /** By seed: view.ts passes 1000 + the wave, which also fixes the sector. */
    private built = new Built<number, PlanetMeshes>((m) => free(m.body, m.ring));

    private build(s: Sector, seed: number): PlanetMeshes {
        const cubes = planetVoxels(s, seed);
        const body = cubesMesh(cubes, 1);
        (body.material as THREE.MeshBasicMaterial).color.setScalar(PLANET_LUM / meanLum(cubes));
        let ring: THREE.InstancedMesh | undefined;
        if (s.rings) {
            const rc = ringVoxels(s);
            ring = cubesMesh(rc, 1);
            (ring.material as THREE.MeshBasicMaterial).color.setScalar(PLANET_LUM / meanLum(rc));
        }
        return { body, ring };
    }

    private get(s: Sector, seed: number) {
        let m = this.built.get(seed);
        if (!m) this.built.put(seed, (m = this.build(s, seed)), this.shown);
        return m;
    }

    /** Build a wave's planet ahead of setSector. */
    prepare(s: Sector, seed: number) {
        this.get(s, seed);
    }

    setSector(s: Sector, seed: number) {
        const m = this.get(s, seed);
        if (m === this.shown) return;
        if (this.shown) this.group.remove(this.shown.body, ...(this.shown.ring ? [this.shown.ring] : []));
        this.shown = m;
        this.group.add(m.body);
        if (m.ring) this.group.add(m.ring);
    }

    update(t: number) {
        this.group.rotation.y = Math.sin(t * 0.05) * 0.08;
    }

    dispose() {
        this.built.clear();
        this.shown = undefined;
    }
}

/** Free instanced meshes' GPU memory (geometry, material, instance buffers). */
export function free(...meshes: (THREE.InstancedMesh | undefined)[]) {
    for (const m of meshes) {
        if (!m) continue;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        m.dispose();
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
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: DUST_OPACITY, toneMapped: false })
        );
        this.lines.frustumCulled = false;
    }

    private seed(i: number, anywhere: boolean) {
        const r = this.r;
        const side = r() < 0.5 ? -1 : 1;
        this.base[i * 3] = side * (4 + r() * 26);
        this.base[i * 3 + 1] = -4 + r() * 30;
        this.base[i * 3 + 2] = anywhere ? DUST_FAR + r() * (DUST_NEAR - DUST_FAR) : DUST_FAR;
    }

    /** speed: world units per second; dt: seconds. */
    update(speed: number, dt: number) {
        const len = Math.min(24, 0.4 + speed * 0.12);
        for (let i = 0; i < this.count; i++) {
            let z = this.base[i * 3 + 2] + speed * dt;
            if (z > DUST_NEAR) {
                this.seed(i, false);
                z = this.base[i * 3 + 2];
            } else this.base[i * 3 + 2] = z;
            const x = this.base[i * 3],
                y = this.base[i * 3 + 1];
            const p = this.pos,
                j = i * 6;
            p[j] = p[j + 3] = x;
            p[j + 1] = p[j + 4] = y;
            p[j + 2] = z;
            p[j + 5] = z - len;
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
