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
 *     The nebula is drawn at NEBULA_K brightness, and the stars are sparse (STAR_RATE) and dimmed
 *     (STAR_K), so neither competes with play. A voxel spiral galaxy (GAL_*) lights the clouds near it
 *     and is shadowed by the ones in front. It draws after the opaque scene at the far plane, so its
 *     noise runs only on pixels the plating, trench and ships leave open; `octaves` (TierSettings
 *     skyOctaves) trims it on weak GPUs.
 *   - VoxelPlanet: a half-shell of cubes shaded by latitude bands and Noise3, with storm spots and
 *     optional rings. Built meshes are kept per sector (BUILT_KEEP), so the menu's reel and a wave
 *     after prepare(sector, seed) only swap meshes in.
 *   - DeathStar: a front-hemisphere shell of cubes with an equatorial trench, city-block plating,
 *     panel lines, lit windows and a superlaser dish glowing green, drawn at DEATH_STAR_K while whole.
 *     explode(e) is the finale (after thrust-force's explosions): a faceted white-hot core, hull
 *     cubes that ignite, fly out and cool through an ember ramp, additive spark particles (a sphere
 *     and an equatorial disc) and three additive shockwave rings. Kept per sector and built ahead by
 *     prepare(sector), as VoxelPlanet's (a station is put back together before it is set aside).
 *   - VoxelText: lines of glowing 5x7-pixel letters made of cubes (the grid that "spells out" the
 *     message on the approach, as in the 1983 game).
 *   - DustField: line-segment streaks that rush toward the camera, longer the faster you fly, at
 *     DUST_OPACITY. The planet and its ring (PLANET_LUM, normalised per sector) and the Death Star
 *     (DEATH_STAR_K) are dimmed the same way: every backdrop item stays dull behind play, brightest
 *     first the Death Star, then the planet and ring, then the nebula and galaxy.
 *   - planetVoxels / deathStarVoxels / textVoxels: the pure generators behind the instanced meshes.
 *
 * Highlights
 *   - All instanced cubes are unlit (colour baked with a sun term), so a few thousand cubes cost one
 *     draw each and no lights; glow colours are HDR (bloom picks them up).
 *   - setSector(sector) recolours without rebuilding geometry where it can.
 *
 * See also: core/palette.ts, render/view.ts; CONTRIBUTING.md "13. Backdrop".
 */
import * as THREE from "three";
import { rng, smooth } from "../core/math";
import { Noise3 } from "../core/noise3";
import { COLORS, type Sector } from "../core/palette";
import { cubesMesh, dotTexture, hash, hdr, instanced, type Cube } from "./voxel";

/** Nebula and Milky Way brightness, in linear light (stars are not dimmed). ACES's toe darkens low
 *  values steeply, so 0.083 shows at about 33% of the on-screen brightness 0.35 gave. */
const NEBULA_K = 0.083;
/** The Death Star's hull brightness while whole, so TIE fighters read against it: 0.223 shows at
 *  half the on-screen brightness 0.75 gave (through ACES and sRGB). */
const DEATH_STAR_K = 0.223;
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

const SUN = new THREE.Vector3(-0.5, 0.55, 0.7).normalize();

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
class Built<K, V> {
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
function free(...meshes: (THREE.InstancedMesh | undefined)[]) {
    for (const m of meshes) {
        if (!m) continue;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        m.dispose();
    }
}

// ---- Death Star -------------------------------------------------------------------------------------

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
