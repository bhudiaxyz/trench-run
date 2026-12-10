/**
 * Terrain — the Death Star's surface, and the trench cut into it.
 *
 * Purpose
 *   The ground the ship flies over (surface stage) and between (trench stage), built from instanced
 *   voxel panels that scroll toward the camera. Both repeat with a fixed period, so a group offset of
 *   (scroll mod period) scrolls forever without rebuilding anything.
 *
 * Operations
 *   - SurfaceField: a grid of greeble panels (heights from a hash of column and row) with lit windows
 *     and the glowing yellow grid lines of the 1983 vector game. Clipped by two planes: an edge that
 *     slides in from the distance during the approach (only terrain farther than the edge exists yet),
 *     and the trench's entrance (only terrain nearer than the entrance is still surface).
 *   - TrenchField: two stepped walls and a floor with glow strips, clipped to the far side of the
 *     entrance (entryZ), so the walls close in around the ship as it dives into the trench.
 *   - Greebles: both fields carry a second instanced layer of small hull detail (surface: vents,
 *     pipes, stacks, fins and sensor blocks on top of the panels, with tall superstructures, masts and
 *     dishes only outside the flight box; trench: conduits, vent boxes and rib frames on the wall
 *     faces), and their panels are tinted in procedural plating patterns (2x2 plates, seam rows).
 *   - setSector(sector): recolours panels and glow from the wave's sector.
 *   - update(scroll, ...): positions the scrolling groups and pulses the glow strips (the trench's turn
 *     red by `alarm` as the exhaust port nears; its floor-edge lights stretch into speed streaks by `streak`).
 *   - SurfaceField(gap): with a gap, the rim, the plating either side of the slot the trench is cut
 *     into (TRENCH_SLOT, its edges outlined in glow); the trench floor is TRENCH_DEPTH below it.
 *   - SurfaceField.heightAt(x, z, scroll): the panel top there (contact shadow, bolt scorches).
 *   - SurfaceField.setCurve(k): bends the plating down with distance (y -= k * d^2, in view space),
 *     so on the approach the station's limb curves away and flattens as you dive (render/view.ts).
 *     setFade(k): the plating's brightness 0..1 (the approach fades it up over the station's close-up).
 *
 * Highlights
 *   - Material clipping planes are in world space, so the entry plane works inside a scrolling group.
 *   - The curve is a vertex bend injected after three's project_vertex chunk, before the clipping and
 *     fog chunks read mvPosition, so clipping and fog follow the bent plating.
 *   - Each field is a few instanced draws: the cost does not grow with the length of the run.
 *
 * See also: world/waves.ts (TRENCH_HALF), core/game.ts (entryZ, scroll), render/view.ts; CONTRIBUTING.md "14. Terrain".
 */
import * as THREE from "three";
import { COLORS, type Sector } from "../core/palette";
import { TRENCH_HALF } from "../world/waves";
import { hash, hdr, instanced } from "./voxel";

const CELL = 2;

/** Bend a material's vertices down with view-space distance by curve.value (see setCurve). */
function bendable(m: THREE.Material, curve: { value: number }) {
    m.onBeforeCompile = (s) => {
        s.uniforms.uCurve = curve;
        s.vertexShader = "uniform float uCurve;\n" + s.vertexShader.replace(
            "#include <project_vertex>",
            "#include <project_vertex>\nmvPosition.y -= uCurve * dot(mvPosition.xz, mvPosition.xz);\ngl_Position = projectionMatrix * mvPosition;"
        );
    };
    m.customProgramCacheKey = () => "bend";
}
/** The trench walls' height (four 2.4 tiers): the surface plating sits this far above the trench floor. */
export const TRENCH_DEPTH = 9.6;
/** The rim: surface cells this close to the centre line are the slot the trench is cut into (the walls
 *  run 6..9 from the centre). */
export const TRENCH_SLOT = TRENCH_HALF + 3.5;
/** The furthest a wall panel juts in; WALL_FACE is the innermost face (ribs, edge lights, chunk bounces). */
const WALL_JUT = 0.9;
export const WALL_FACE = TRENCH_HALF - WALL_JUT;

// ---- Surface ----------------------------------------------------------------------------------------

export class SurfaceField {
    readonly group = new THREE.Group();
    /** Keep z <= edge: the surface's leading edge, sliding in from the distance during the approach. */
    readonly planeEdge = new THREE.Plane(new THREE.Vector3(0, 0, -1), 500);
    /** Keep z >= entry: the nearer side of the trench's entrance is still surface. */
    readonly planeEntry = new THREE.Plane(new THREE.Vector3(0, 0, 1), 500);
    private panels: THREE.InstancedMesh;
    private windows: THREE.InstancedMesh;
    private lines: THREE.InstancedMesh;
    private lineMat: THREE.MeshBasicMaterial;
    private greebles: THREE.InstancedMesh;
    private greebleBase: number[] = [];
    private cols = 25;
    private P = 32;
    private rows = this.P * 6;
    private period = this.P * CELL;
    private base: THREE.Color[] = [];
    private curve = { value: 0 };

    /** gap: leave out the cells within this distance of the centre line (the trench's rim: the plating
     *  on either side of the slot the trench is cut into). */
    constructor(gap = 0) {
        const clip = [this.planeEdge, this.planeEntry];
        const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.1, clippingPlanes: clip });
        const n = this.cols * this.rows;
        const zero = new THREE.Matrix4().makeScale(0, 0, 0);
        this.panels = instanced(new THREE.BoxGeometry(1, 1, 1), mat, n);
        const wmat = new THREE.MeshBasicMaterial({ toneMapped: false, clippingPlanes: clip });
        this.windows = instanced(new THREE.BoxGeometry(0.34, 0.12, 0.34), wmat, n);
        this.lineMat = new THREE.MeshBasicMaterial({ toneMapped: false, clippingPlanes: clip });
        // Cross lines every fourth row, and long lines every fourth column.
        const crossRows = Math.ceil(this.rows / 4);
        const longCols = Math.ceil(this.cols / 4);
        this.lines = instanced(new THREE.BoxGeometry(1, 1, 1), this.lineMat, crossRows * 2 + longCols + 2);
        this.greebles = instanced(new THREE.BoxGeometry(1, 1, 1), mat.clone(), n * 2);
        (this.greebles.material as THREE.MeshStandardMaterial).clippingPlanes = clip;
        const d = new THREE.Object3D();
        let wi = 0,
            gi = 0;
        const greeble = (x: number, y: number, z: number, sx: number, sy: number, sz: number, k: number) => {
            d.position.set(x, y + sy / 2, z);
            d.scale.set(sx, sy, sz);
            d.updateMatrix();
            this.greebles.setMatrixAt(gi++, d.matrix);
            this.greebleBase.push(k);
        };
        const light = (x: number, y: number, z: number, sx: number, sz: number) => {
            d.position.set(x, y, z);
            d.scale.set(sx, 1, sz);
            d.updateMatrix();
            this.windows.setMatrixAt(wi++, d.matrix);
        };
        for (let r = 0; r < this.rows; r++)
            for (let c = 0; c < this.cols; c++) {
                const h = 0.2 + hash(c, r % this.P, 3) * hash(c + 9, r % this.P, 5) * 1.1;
                const i = r * this.cols + c;
                if (Math.abs((c - (this.cols - 1) / 2) * CELL) < gap) {
                    this.panels.setMatrixAt(i, zero); // the slot: no plating here
                    this.base.push(new THREE.Color());
                    continue;
                }
                d.position.set((c - (this.cols - 1) / 2) * CELL, h / 2, 20 - r * CELL);
                d.scale.set(CELL * 0.94, h, CELL * 0.94);
                d.updateMatrix();
                this.panels.setMatrixAt(i, d.matrix);
                // Plating: 2x2 plates of alternating tone, a dark seam row every eighth, then noise.
                const rr = r % this.P;
                const plate = ((c >> 1) + (rr >> 1)) & 1 ? 0.9 : 1.05;
                const seam = rr % 8 === 0 ? 0.75 : 1;
                this.base.push(new THREE.Color().setScalar((0.7 + 0.5 * hash(c, rr, 11)) * plate * seam));
                // Greebles on top: kept low (top under 1.5) so they never read as something to dodge.
                const g = hash(c, rr, 23),
                    x = (c - (this.cols - 1) / 2) * CELL,
                    z = 20 - r * CELL;
                const s = hash(c, rr, 37);
                // Outside the flight box (|x| <= 9) structures may stand tall: they only frame the lane.
                if (Math.abs(x) >= 12 && s > 0.86) {
                    if (s > 0.94) {
                        // Superstructure: stepped tiers with a lit band on top.
                        const t1 = 1 + 1.4 * hash(c, rr, 41),
                            t2 = 0.6 + 0.9 * hash(c, rr, 43);
                        greeble(x, h, z, CELL * 0.9, t1, CELL * 0.85, 0.9);
                        greeble(x, h + t1, z, CELL * 0.6, t2, CELL * 0.55, 1.05);
                        greeble(x, h + t1 + t2, z, CELL * 0.35, 0.3, CELL * 0.3, 0.75);
                        light(x, h + t1 + t2 + 0.3, z, 1.6, 0.5);
                    } else if (s > 0.9) {
                        // Mast: a thin spar with a crossbar and a lit tip.
                        const mh = 2.2 + 1.6 * hash(c, rr, 47);
                        greeble(x, h, z, 0.6, 0.4, 0.6, 0.7);
                        greeble(x, h + 0.4, z, 0.16, mh, 0.16, 0.95);
                        greeble(x, h + 0.4 + mh * 0.7, z, 1.2, 0.1, 0.1, 0.85);
                        light(x, h + 0.4 + mh, z, 0.5, 1);
                    } else {
                        // Dish: a pillar, a wide flat dish and a centre spike.
                        greeble(x, h, z, 0.5, 0.8, 0.5, 0.8);
                        greeble(x, h + 0.8, z, CELL * 0.8, 0.14, CELL * 0.8, 1.1);
                        greeble(x, h + 0.94, z, 0.12, 0.6, 0.12, 0.9);
                    }
                } else if (g > 0.84)
                    greeble(x, h, z, CELL * 0.6, 0.16, CELL * 0.4, 0.55); // vent
                else if (g > 0.74)
                    greeble(x + (hash(c, rr, 29) - 0.5) * 0.8, h, z, 0.22, 0.2, CELL, 0.85); // pipe
                else if (g > 0.68 && h < 0.9) {
                    const sh = 0.25 + 0.3 * hash(c, rr, 31); // stack, with a smaller cap
                    greeble(x, h, z, 0.55, sh, 0.55, 1.15);
                    greeble(x, h + sh, z, 0.3, 0.12, 0.3, 0.7);
                } else if (g > 0.62 && h < 0.9) {
                    for (let f = -1; f <= 1; f++) greeble(x + f * 0.45, h, z, 0.12, 0.35, CELL * 0.7, 0.8); // cooling fins
                } else if (g > 0.57 && h < 0.9) {
                    greeble(x, h, z, CELL * 0.7, 0.3, CELL * 0.45, 1); // sensor block with a lit slit
                    light(x, h + 0.3, z, 1.4, 0.4);
                } else if (g < 0.05) greeble(x, h, z, CELL * 0.8, 0.08, CELL * 0.8, 0.6); // hatch
                if (hash(c, r % this.P, 17) > 0.9) {
                    d.position.set((c - (this.cols - 1) / 2) * CELL, h + 0.06, 20 - r * CELL);
                    d.scale.set(1, 1, 1);
                    d.updateMatrix();
                    this.windows.setMatrixAt(wi++, d.matrix);
                }
            }
        this.windows.count = wi;
        let li = 0;
        const width = this.cols * CELL;
        for (let r = 0; r < this.rows; r += 4) {
            const z = 20 - r * CELL - CELL / 2;
            if (!gap) {
                d.position.set(0, 0.06, z);
                d.scale.set(width, 0.12, 0.16);
                d.updateMatrix();
                this.lines.setMatrixAt(li++, d.matrix);
                continue;
            }
            // Either side of the slot.
            const half = (width / 2 - gap) / 2;
            for (const side of [-1, 1]) {
                d.position.set(side * (gap + half), 0.06, z);
                d.scale.set(half * 2, 0.12, 0.16);
                d.updateMatrix();
                this.lines.setMatrixAt(li++, d.matrix);
            }
        }
        for (let c = 0; c < this.cols; c += 4) {
            if (Math.abs((c - (this.cols - 1) / 2) * CELL - CELL / 2) < gap) continue;
            d.position.set((c - (this.cols - 1) / 2) * CELL - CELL / 2, 0.06, 20 - (this.rows * CELL) / 2);
            d.scale.set(0.16, 0.12, this.rows * CELL);
            d.updateMatrix();
            this.lines.setMatrixAt(li++, d.matrix);
        }
        // The slot's two edges, outlined in glow, so the cut reads from afar across the surface.
        if (gap)
            for (const side of [-1, 1]) {
                d.position.set(side * (gap - 0.4), 0.1, 20 - (this.rows * CELL) / 2);
                d.scale.set(0.26, 0.2, this.rows * CELL);
                d.updateMatrix();
                this.lines.setMatrixAt(li++, d.matrix);
            }
        this.lines.count = li;
        this.greebles.count = gi;
        for (const m of [this.panels, this.windows, this.lines, this.greebles]) {
            m.instanceMatrix.needsUpdate = true;
            bendable(m.material as THREE.Material, this.curve);
            this.group.add(m);
        }
    }

    /** Bend the plating down with distance: y -= k * d^2 (0: flat). */
    setCurve(k: number) {
        this.curve.value = k;
    }

    setSector(s: Sector) {
        const hull = new THREE.Color(s.hull),
            light = new THREE.Color(s.hullLight);
        const c = new THREE.Color();
        for (let i = 0; i < this.base.length; i++) {
            c.copy(hull)
                .lerp(light, 0.15 + 0.5 * (this.base[i].r - 0.7))
                .multiplyScalar(this.base[i].r);
            this.panels.setColorAt(i, c);
        }
        if (this.panels.instanceColor) this.panels.instanceColor.needsUpdate = true;
        this.greebleBase.forEach((k, i) =>
            this.greebles.setColorAt(i, c.copy(hull).lerp(light, 0.3).multiplyScalar(k))
        );
        if (this.greebles.instanceColor) this.greebles.instanceColor.needsUpdate = true;
        const w = hdr(s.glow, 1.6);
        for (let i = 0; i < this.windows.count; i++) this.windows.setColorAt(i, w);
        if (this.windows.instanceColor) this.windows.instanceColor.needsUpdate = true;
        this.lineBase.copy(hdr(s.glow, 1.8));
        this.lineMat.color.copy(this.lineBase);
    }

    /**
     * scroll: distance flown. edge: the leading edge's z (terrain farther than it exists; 500 = all).
     * entry: the trench entrance's z (terrain nearer than it is surface; -500 = all).
     */
    update(scroll: number, edge: number, entry: number, pulse: number) {
        this.group.position.z = scroll % this.period;
        this.planeEdge.constant = edge;
        this.planeEntry.constant = -entry;
        this.lineMat.color.copy(this.lineBase).multiplyScalar(pulse * this.fade);
    }

    private lineBase = new THREE.Color(1, 1, 1);
    private fade = 1;

    /** Brightness 0..1 over the sector's colours (the approach fades the plating in over the station). */
    setFade(k: number) {
        if (k === this.fade) return;
        this.fade = k;
        for (const m of [this.panels, this.windows, this.greebles]) (m.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial).color.setScalar(k);
    }

    /** The panel top under world (x, z) at this scroll, matching the panel heights built above. */
    heightAt(x: number, z: number, scroll: number) {
        const c = Math.round(x / CELL + (this.cols - 1) / 2);
        if (c < 0 || c >= this.cols) return 0;
        const r = Math.round((20 + (scroll % this.period) - z) / CELL);
        const rr = ((r % this.P) + this.P) % this.P;
        return 0.2 + hash(c, rr, 3) * hash(c + 9, rr, 5) * 1.1;
    }

    dispose() {
        for (const m of [this.panels, this.windows, this.lines, this.greebles]) {
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
            m.dispose();
        }
    }
}

// ---- Trench -----------------------------------------------------------------------------------------

export class TrenchField {
    readonly group = new THREE.Group();
    /** Keep z <= entry: the trench is the far side of its entrance. */
    readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 200);
    private walls: THREE.InstancedMesh;
    private floor: THREE.InstancedMesh;
    private strips: THREE.InstancedMesh;
    private stripMat: THREE.MeshBasicMaterial;
    private greebles: THREE.InstancedMesh;
    private greebleBase: number[] = [];
    private P = 24;
    private rows = this.P * 4;
    private period = this.P * CELL;
    private tiers = TRENCH_DEPTH / 2.4;
    private wallBase: number[] = [];
    private floorBase: number[] = [];
    /** The floor-edge lights: their strip indices and positions, stretched into speed streaks by update(). */
    private edges: { i: number; x: number; z: number }[] = [];
    private streak = 0;

    constructor() {
        const clip = [this.plane];
        const wmat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.15, clippingPlanes: clip });
        this.stripMat = new THREE.MeshBasicMaterial({ toneMapped: false, clippingPlanes: clip });
        const nWall = this.rows * this.tiers * 2;
        this.walls = instanced(new THREE.BoxGeometry(1, 1, 1), wmat, nWall);
        const fcols = 12;
        const nFloor = this.rows * fcols;
        this.floor = instanced(new THREE.BoxGeometry(1, 1, 1), wmat.clone(), nFloor);
        (this.floor.material as THREE.MeshStandardMaterial).clippingPlanes = clip;
        this.strips = instanced(new THREE.BoxGeometry(1, 1, 1), this.stripMat, nWall + this.rows * 2);
        this.greebles = instanced(new THREE.BoxGeometry(1, 1, 1), wmat.clone(), nWall * 2 + this.rows * 2);
        (this.greebles.material as THREE.MeshStandardMaterial).clippingPlanes = clip;
        const d = new THREE.Object3D();
        let wi = 0,
            si = 0,
            gi = 0;
        // A box standing proud of a wall face (face at |x| = f) by `out`; protrusion stays under 0.3
        // so detail never reaches into the flight box.
        const onFace = (
            side: number,
            f: number,
            out: number,
            y: number,
            z: number,
            h: number,
            l: number,
            k: number
        ) => {
            d.position.set(side * (f - out / 2 + 0.01), y, z);
            d.scale.set(out, h, l);
            d.updateMatrix();
            this.greebles.setMatrixAt(gi++, d.matrix);
            this.greebleBase.push(k);
        };
        const th = 2.4;
        for (let r = 0; r < this.rows; r++) {
            const z = 20 - r * CELL;
            for (const side of [-1, 1])
                for (let t = 0; t < this.tiers; t++) {
                    const k = hash(r % this.P, t, side + 5);
                    const pro = k > 0.7 ? WALL_JUT : k > 0.35 ? 0.45 : 0; // how far this panel juts in
                    const depth = 3;
                    d.position.set(side * (TRENCH_HALF - pro + depth / 2), t * th + th / 2, z);
                    d.scale.set(depth, th - 0.08, CELL * 0.96);
                    d.updateMatrix();
                    this.walls.setMatrixAt(wi, d.matrix);
                    this.wallBase.push((0.75 + 0.5 * k) * ((r >> 1) & 1 ? 0.94 : 1.04));
                    wi++;
                    const face = TRENCH_HALF - pro;
                    const rr = r % this.P;
                    // A conduit run along the tier's top, broken here and there.
                    if (t % 2 === 0 && hash(rr, t, side + 51) > 0.2)
                        onFace(side, face, 0.2, (t + 1) * th - 0.35, z, 0.18, CELL, 0.6);
                    // Vent boxes and service hatches.
                    const g = hash(rr, t, side + 61);
                    if (g > 0.72)
                        onFace(side, face, 0.22, t * th + 0.6 + hash(rr, t, 67) * 1.0, z, 0.55, CELL * 0.6, 0.5);
                    else if (g < 0.12) onFace(side, face, 0.08, t * th + th / 2, z, th * 0.6, CELL * 0.7, 1.2);
                    // A glow strip along the base of every other tier, on the panel's face.
                    if (t % 2 === 1 && hash(r % this.P, t, 29) > 0.25) {
                        d.position.set(side * (TRENCH_HALF - pro - 0.02), t * th + 0.25, z);
                        d.scale.set(0.06, 0.14, CELL * 0.8);
                        d.updateMatrix();
                        this.strips.setMatrixAt(si++, d.matrix);
                    }
                }
            // Rib frames: a vertical beam up each wall every sixth row.
            if (r % 6 === 0)
                for (const side of [-1, 1])
                    onFace(side, WALL_FACE, 0.28, (this.tiers * th) / 2, z, this.tiers * th, 0.45, 0.45);
            // Floor tiles across the trench, and lights along its two edges.
            for (let c = 0; c < fcols; c++) {
                const h = 0.06 + hash(c, r % this.P, 41) * 0.16;
                d.position.set((c - (fcols - 1) / 2) * ((TRENCH_HALF * 2) / fcols), h / 2 - 0.02, z);
                d.scale.set((TRENCH_HALF * 2) / fcols - 0.06, h, CELL * 0.94);
                d.updateMatrix();
                this.floor.setMatrixAt(r * fcols + c, d.matrix);
                const seam = r % 4 === 0 ? 0.7 : (c + (r >> 1)) & 1 ? 0.92 : 1.04;
                this.floorBase.push((0.7 + 0.5 * hash(c, r % this.P, 43)) * seam);
            }
            if (r % 2 === 0)
                for (const side of [-1, 1]) {
                    d.position.set(side * WALL_FACE, 0.12, z);
                    d.scale.set(0.16, 0.12, CELL * 0.7);
                    d.updateMatrix();
                    this.edges.push({ i: si, x: d.position.x, z });
                    this.strips.setMatrixAt(si++, d.matrix);
                }
        }
        this.walls.count = wi;
        this.strips.count = si;
        this.greebles.count = gi;
        for (const m of [this.walls, this.floor, this.strips, this.greebles]) {
            m.instanceMatrix.needsUpdate = true;
            this.group.add(m);
        }
    }

    setSector(s: Sector) {
        const hull = new THREE.Color(s.hull),
            light = new THREE.Color(s.hullLight);
        const c = new THREE.Color();
        this.wallBase.forEach((k, i) => {
            c.copy(hull)
                .lerp(light, (k - 0.75) * 0.9)
                .multiplyScalar(k);
            this.walls.setColorAt(i, c);
        });
        this.floorBase.forEach((k, i) => {
            c.copy(hull)
                .lerp(light, 0.1)
                .multiplyScalar(k * 0.8);
            this.floor.setColorAt(i, c);
        });
        this.greebleBase.forEach((k, i) =>
            this.greebles.setColorAt(i, c.copy(hull).lerp(light, 0.25).multiplyScalar(k))
        );
        for (const m of [this.walls, this.floor, this.greebles])
            if (m.instanceColor) m.instanceColor.needsUpdate = true;
        this.stripBase.copy(hdr(s.glow, 1.7));
    }

    private stripBase = new THREE.Color(1, 1, 1);
    private dummy = new THREE.Object3D();
    private alarmColor = hdr(COLORS.warn, 2.6);

    /** alarm 0..1: the glow strips turn red (the view strobes it as the exhaust port nears). streak 0..1:
     *  the floor-edge lights stretch toward each other into speed lines (only ~100 instances rewritten). */
    update(scroll: number, entryZ: number, pulse: number, alarm = 0, streak = 0) {
        if (Math.abs(streak - this.streak) > 0.02) {
            this.streak = streak;
            const d = this.dummy;
            for (const e of this.edges) {
                d.position.set(e.x, 0.12, e.z);
                d.scale.set(0.16, 0.12, CELL * (0.7 + 1.5 * streak));
                d.updateMatrix();
                this.strips.setMatrixAt(e.i, d.matrix);
            }
            this.strips.instanceMatrix.needsUpdate = true;
        }
        this.group.position.z = scroll % this.period;
        this.plane.constant = entryZ;
        this.stripMat.color.copy(this.stripBase).lerp(this.alarmColor, alarm).multiplyScalar(pulse);
    }

    dispose() {
        for (const m of [this.walls, this.floor, this.strips, this.greebles]) {
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
            m.dispose();
        }
    }
}
