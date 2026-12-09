/**
 * Voxel — the shared voxel toolkit: turn boxes of cubes into meshes, hang them from joints.
 *
 * Purpose
 *   Every ship, turret and obstacle in Trench Run is a small hierarchy of voxel parts, each hung
 *   from a joint so a pose only has to rotate or move joints. This is the same toolkit as Mayhem
 *   Miner's characters.ts, with shape helpers added for round hulls, domes and hexagonal wing panels.
 *
 * Operations
 *   - voxelFaces(boxes): fills a dense voxel grid over the boxes' bounds (later boxes paint over
 *     earlier ones) and returns only the faces exposed to air, split into lit and glowing sets. Each
 *     voxel gets a small brightness jitter so the cubes read individually. Pure, no DOM.
 *   - part(boxes, offset, at, extra): one voxel part hung from a joint (at most two meshes: lit + glow).
 *   - voxelGeometry(boxes): all faces as one BufferGeometry (colours baked in, glow stays HDR), for
 *     instanced things such as fireballs and torpedoes.
 *   - sphereBoxes / hexPanel / mirrorX: build boxes for round hulls, TIE wing panels and left-right pairs.
 *   - to, blend, shade, hdr: easing and colour helpers; disposeObject frees a model's GPU memory.
 *   - glowMaterials(model): its unlit glow materials (view.ts tints them); flashMats(model, k): a hit
 *     flash on its lit materials, touched only when k changes.
 *   - instanced(geom, mat, n): an InstancedMesh that is never frustum-culled (instances spread
 *     far beyond the base geometry's bounds), for every pooled effect and cube field.
 *   - cubesMesh(cubes, size, transparent): a fixed set of coloured cubes (Cube) as one InstancedMesh,
 *     for the planet, its ring, the Death Star and the voxel text; dotTexture(): a soft round sprite
 *     for point particles.
 *
 * Highlights
 *   - One voxel is 1/8 unit. Ships face -z (the way the world rushes from), up is +y, +x is the right
 *     wing. view.ts turns the Imperial ships round (rotation.y = PI) so they face the player.
 *   - Glow voxels use MeshBasicMaterial with toneMapped off and an HDR colour, so bloom picks them up.
 *
 * See also: render/models.ts (the roster), render/hazards.ts, render/view.ts; CONTRIBUTING.md "12. Voxel models".
 */
import * as THREE from "three";

export const VOX = 1 / 8;

/** [x, y, z, w, h, d, colour, glow?] in voxels. glow > 0 makes the voxels emit at that HDR strength. */
export type Box = [number, number, number, number, number, number, number, number?];

/** What a model needs to know each frame. Not every model uses every channel. */
export interface PoseState {
    /** Seconds since the last frame (0 while paused). */
    dt: number;
    /** Seconds, for idle motion. */
    t: number;
    /** Bank, radians: positive banks right. */
    roll: number;
    /** Pitch, radians: positive noses up. */
    pitch: number;
    /** Wings open (S-foils attack position), 0..1. */
    open: number;
    /** Thrust / engine glow, 0..1. */
    thrust: number;
    /** Model-specific: turret yaw, rise, dome spin, recoil… */
    aux: number;
    /** Hit flash, 0..1. */
    flash: number;
}
export interface Character {
    group: THREE.Group;
    pose(s: PoseState): void;
}

export const idlePose = (t = 0): PoseState => ({ dt: 0, t, roll: 0, pitch: 0, open: 1, thrust: 0.6, aux: 0, flash: 0 });

export interface FaceSet {
    pos: number[];
    nrm: number[];
    col: number[];
}

/** Unit-cube faces as [normal, 4 corners], wound counter-clockwise seen from outside. */
const FACES = [0, 1, 2].flatMap((ax) =>
    [1, -1].map((s) => {
        const u = (ax + 1) % 3,
            v = (ax + 2) % 3;
        const corner = (a: number, b: number) => {
            const p = [0, 0, 0];
            p[ax] = s > 0 ? 1 : 0;
            p[u] = a;
            p[v] = b;
            return p;
        };
        const quad = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
        const n = [0, 0, 0];
        n[ax] = s;
        return { n, quad: s > 0 ? quad : quad.reverse() };
    })
);


export function hash(x: number, y: number, z: number) {
    const h = Math.imul(x + 101, 73856093) ^ Math.imul(y + 211, 19349663) ^ Math.imul(z + 307, 83492791);
    return ((h >>> 0) % 997) / 997;
}

const QUAD_TRIS = [0, 1, 2, 0, 2, 3];

export function voxelFaces(boxes: Box[]): { solid: FaceSet; glow: FaceSet } {
    const solid: FaceSet = { pos: [], nrm: [], col: [] };
    const glow: FaceSet = { pos: [], nrm: [], col: [] };
    if (!boxes.length) return { solid, glow };
    // A dense grid over the boxes' bounds, one cell of padding round it so neighbour probes never
    // leave it: each cell holds 1 + the index of the last box that painted it (0 = air). A gate is
    // ~46k voxels; a Map keyed per voxel cost tens of ms to fill and probe.
    let lx = Infinity,
        ly = Infinity,
        lz = Infinity,
        hx = -Infinity,
        hy = -Infinity,
        hz = -Infinity;
    for (const [x0, y0, z0, w, h, d] of boxes) {
        lx = Math.min(lx, Math.floor(x0));
        ly = Math.min(ly, Math.floor(y0));
        lz = Math.min(lz, Math.floor(z0));
        hx = Math.max(hx, Math.floor(x0) + w);
        hy = Math.max(hy, Math.floor(y0) + h);
        hz = Math.max(hz, Math.floor(z0) + d);
    }
    const ox = lx - 1,
        oy = ly - 1,
        oz = lz - 1;
    const sy = hy - oy + 1,
        sz = hz - oz + 1;
    const grid = new Int32Array((hx - ox + 1) * sy * sz);
    const at = (x: number, y: number, z: number) => ((x - ox) * sy + (y - oy)) * sz + (z - oz);
    boxes.forEach(([x0, y0, z0, w, h, d], b) => {
        for (let x = Math.floor(x0); x < Math.floor(x0) + w; x++)
            for (let y = Math.floor(y0); y < Math.floor(y0) + h; y++)
                for (let z = Math.floor(z0); z < Math.floor(z0) + d; z++) grid[at(x, y, z)] = b + 1;
    });
    const rgb = new THREE.Color();
    for (let x = lx; x < hx; x++)
        for (let y = ly; y < hy; y++)
            for (let z = lz; z < hz; z++) {
                const b = grid[at(x, y, z)] - 1;
                if (b < 0) continue;
                const c = boxes[b][6],
                    g = boxes[b][7] ?? 0;
                const j = 0.9 + 0.16 * hash(x, y, z);
                rgb.setHex(c).multiplyScalar(g > 0 ? g : j);
                const set = g > 0 ? glow : solid;
                for (const { n, quad } of FACES) {
                    if (grid[at(x + n[0], y + n[1], z + n[2])]) continue;
                    for (const i of QUAD_TRIS) {
                        const q = quad[i];
                        set.pos.push(x + q[0], y + q[1], z + q[2]);
                        set.nrm.push(n[0], n[1], n[2]);
                        set.col.push(rgb.r, rgb.g, rgb.b);
                    }
                }
            }
    return { solid, glow };
}

function geometry(f: FaceSet, scale = VOX) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(f.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(f.nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(f.col, 3));
    g.scale(scale, scale, scale);
    return g;
}

function mesh(f: FaceSet, mat: THREE.Material) {
    return new THREE.Mesh(geometry(f), mat);
}

/** All faces (lit and glowing) as one geometry centred on the origin, for instancing. */
export function voxelGeometry(boxes: Box[], scale = VOX): THREE.BufferGeometry {
    const { solid, glow } = voxelFaces(boxes);
    const all: FaceSet = {
        pos: solid.pos.concat(glow.pos),
        nrm: solid.nrm.concat(glow.nrm),
        col: solid.col.concat(glow.col),
    };
    const g = geometry(all, scale);
    g.computeBoundingBox();
    const c = new THREE.Vector3();
    g.boundingBox!.getCenter(c);
    g.translate(-c.x, -c.y, -c.z);
    return g;
}

/**
 * A voxel part hung from a joint: the joint sits at `at` (voxels, parent space) and the boxes
 * are shifted by `offset` (voxels) so the joint lands where the part should pivot.
 */
export function part(
    boxes: Box[],
    offset: number[],
    at: number[],
    extra: THREE.MeshStandardMaterialParameters = {}
): THREE.Group {
    const joint = new THREE.Group();
    joint.position.set(at[0] * VOX, at[1] * VOX, at[2] * VOX);
    const { solid, glow } = voxelFaces(boxes);
    for (const [f, mat] of [
        [solid, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15, ...extra })],
        [glow, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })],
    ] as const) {
        if (!f.pos.length) continue;
        const m = mesh(f, mat);
        m.position.set(offset[0] * VOX, offset[1] * VOX, offset[2] * VOX);
        joint.add(m);
    }
    return joint;
}

/** Ease a rotation / position channel toward a target; k is the frame's blend (0 = frozen, 1 = snap). */
export const to = (v: THREE.Vector3 | THREE.Euler, axis: "x" | "y" | "z", target: number, k: number) =>
    (v[axis] += (target - v[axis]) * k);
/** Frame blend toward a target at `rate` per second; a negative dt must not overshoot. */
export const blend = (dt: number, rate: number) => 1 - Math.exp(-Math.max(0, dt) * rate);
export const shade = (c: number, k: number) => new THREE.Color(c).multiplyScalar(k).getHex();
/** A colour times k: neon materials cross the bloom threshold. */
export function hdr(hex: number, k: number) {
    return new THREE.Color(hex).multiplyScalar(k);
}

/** Every unlit (glow) material in a model, for recolouring and fades. */
export function glowMaterials(g: THREE.Object3D): THREE.MeshBasicMaterial[] {
    const out: THREE.MeshBasicMaterial[] = [];
    g.traverse((n) => {
        const m = (n as THREE.Mesh).material;
        if (m instanceof THREE.MeshBasicMaterial) out.push(m);
    });
    return out;
}

/** A hit flash: briefly lift every lit material's emissive toward white (only touches materials on change). */
const flashLast = new WeakMap<THREE.Object3D, number>();
export function flashMats(g: THREE.Object3D, k: number) {
    if ((flashLast.get(g) ?? 0) === k) return;
    flashLast.set(g, k);
    g.traverse((n) => {
        const m = (n as THREE.Mesh).material;
        if (m instanceof THREE.MeshStandardMaterial) m.emissive.setRGB(k, k * 0.8, k * 0.6);
    });
}

/** Free a model's geometries and materials (models built per entity, e.g. gates). */
export function disposeObject(o: THREE.Object3D) {
    o.traverse((n) => {
        const m = n as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
    });
}

// ---- Shape helpers ----------------------------------------------------------------------------------

/** A voxel sphere as scan-line boxes: radius r (voxels) centred on (cx, cy, cz). */
export function sphereBoxes(cx: number, cy: number, cz: number, r: number, c: number, g = 0): Box[] {
    const out: Box[] = [];
    for (let y = -Math.floor(r); y <= Math.floor(r); y++)
        for (let z = -Math.floor(r); z <= Math.floor(r); z++) {
            const rem = r * r - y * y - z * z;
            if (rem < 0) continue;
            const h = Math.floor(Math.sqrt(rem));
            out.push([cx - h, cy + y, cz + z, h * 2 + 1, 1, 1, c, g]);
        }
    return out;
}

/** A hexagonal panel in the YZ plane (a TIE wing): thickness along x at x0, half-height H. */
export function hexPanel(x0: number, thick: number, H: number, c: number, edge: number, edgeGlow = 0): Box[] {
    const out: Box[] = [];
    for (let y = -H; y <= H; y++) {
        const hw = Math.round(H - Math.max(0, Math.abs(y) - H / 2));
        out.push([x0, y, -hw, thick, 1, hw * 2 + 1, c]);
        // Bright rim at the panel's outer ends.
        out.push([x0, y, -hw, thick, 1, 1, edge, edgeGlow]);
        out.push([x0, y, hw, thick, 1, 1, edge, edgeGlow]);
    }
    for (const y of [-H, H]) out.push([x0, y, -Math.round(H / 2), thick, 1, Math.round(H) + 1, edge, edgeGlow]);
    return out;
}

/** Mirror boxes across x = 0 (sx = -1), or leave them (sx = 1). */
export function mirrorX(boxes: Box[], sx: number): Box[] {
    if (sx > 0) return boxes;
    return boxes.map(([x, y, z, w, h, d, c, g]) => [-(x + w), y, z, w, h, d, c, g]);
}

// ---- Instanced cubes and sprites ----------------------------------------------------------------

/** An InstancedMesh that is never frustum-culled: its instances spread far past the base geometry's bounds. */
export function instanced(geom: THREE.BufferGeometry, mat: THREE.Material, n: number) {
    const m = new THREE.InstancedMesh(geom, mat, n);
    m.frustumCulled = false;
    return m;
}

/** One cube of a fixed set: grid position (multiplied by the set's size) and colour. */
export interface Cube {
    x: number;
    y: number;
    z: number;
    c: THREE.Color;
}

/** A fixed set of coloured cubes as one InstancedMesh (unlit, unfogged: backdrop pieces sit beyond the fog). */
export function cubesMesh(cubes: Cube[], size: number, transparent = false): THREE.InstancedMesh {
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent, fog: false });
    const m = instanced(new THREE.BoxGeometry(size, size, size), mat, Math.max(1, cubes.length));
    // Translation only (no Object3D compose): the Death Star's 4k cubes are set every wave.
    const t = new THREE.Matrix4();
    cubes.forEach((c, i) => {
        m.setMatrixAt(i, t.makeTranslation(c.x * size, c.y * size, c.z * size));
        m.setColorAt(i, c.c);
    });
    m.count = cubes.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
}

/** A soft round sprite for point particles (an alpha mask; colour comes from the vertices). */
export function dotTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.4, "rgba(255,255,255,0.6)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(c);
}
