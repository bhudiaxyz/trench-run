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
 *   - setSector(sector): recolours panels and glow from the wave's sector.
 *   - update(scroll, ...): positions the scrolling groups, pulses the glow strips.
 *
 * Highlights
 *   - Material clipping planes are in world space, so the entry plane works inside a scrolling group.
 *   - Each field is a few instanced draws: the cost does not grow with the length of the run.
 *
 * See also: world/waves.ts (TRENCH_HALF), core/game.ts (entryZ, scroll), render/view.ts; DESIGN.md "14. Terrain".
 */
import * as THREE from "three";
import type { Sector } from "../core/palette";
import { TRENCH_HALF } from "../world/waves";
import { hash, hdr } from "./voxel";

const CELL = 2;

function instanced(geom: THREE.BufferGeometry, mat: THREE.Material, n: number) {
    const m = new THREE.InstancedMesh(geom, mat, n);
    m.frustumCulled = false;
    return m;
}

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
    private cols = 25;
    private P = 32;
    private rows = this.P * 6;
    private period = this.P * CELL;
    private base: THREE.Color[] = [];

    constructor() {
        const clip = [this.planeEdge, this.planeEntry];
        const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.1, clippingPlanes: clip });
        const n = this.cols * this.rows;
        this.panels = instanced(new THREE.BoxGeometry(1, 1, 1), mat, n);
        const wmat = new THREE.MeshBasicMaterial({ toneMapped: false, clippingPlanes: clip });
        this.windows = instanced(new THREE.BoxGeometry(0.34, 0.12, 0.34), wmat, n);
        this.lineMat = new THREE.MeshBasicMaterial({ toneMapped: false, clippingPlanes: clip });
        // Cross lines every fourth row, and long lines every fourth column.
        const crossRows = Math.ceil(this.rows / 4);
        const longCols = Math.ceil(this.cols / 4);
        this.lines = instanced(new THREE.BoxGeometry(1, 1, 1), this.lineMat, crossRows + longCols);
        const d = new THREE.Object3D();
        let wi = 0;
        for (let r = 0; r < this.rows; r++)
            for (let c = 0; c < this.cols; c++) {
                const h = 0.2 + hash(c, r % this.P, 3) * hash(c + 9, r % this.P, 5) * 1.1;
                const i = r * this.cols + c;
                d.position.set((c - (this.cols - 1) / 2) * CELL, h / 2, 20 - r * CELL);
                d.scale.set(CELL * 0.94, h, CELL * 0.94);
                d.updateMatrix();
                this.panels.setMatrixAt(i, d.matrix);
                this.base.push(new THREE.Color().setScalar(0.7 + 0.5 * hash(c, r % this.P, 11)));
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
            d.position.set(0, 0.06, 20 - r * CELL - CELL / 2);
            d.scale.set(width, 0.12, 0.16);
            d.updateMatrix();
            this.lines.setMatrixAt(li++, d.matrix);
        }
        for (let c = 0; c < this.cols; c += 4) {
            d.position.set((c - (this.cols - 1) / 2) * CELL - CELL / 2, 0.06, 20 - (this.rows * CELL) / 2);
            d.scale.set(0.16, 0.12, this.rows * CELL);
            d.updateMatrix();
            this.lines.setMatrixAt(li++, d.matrix);
        }
        this.lines.count = li;
        for (const m of [this.panels, this.windows, this.lines]) {
            m.instanceMatrix.needsUpdate = true;
            this.group.add(m);
        }
    }

    setSector(s: Sector) {
        const hull = new THREE.Color(s.hull),
            light = new THREE.Color(s.hullLight);
        const c = new THREE.Color();
        for (let i = 0; i < this.base.length; i++) {
            c.copy(hull).lerp(light, 0.15 + 0.5 * (this.base[i].r - 0.7)).multiplyScalar(this.base[i].r);
            this.panels.setColorAt(i, c);
        }
        if (this.panels.instanceColor) this.panels.instanceColor.needsUpdate = true;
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
        this.lineMat.color.copy(this.lineBase).multiplyScalar(pulse);
    }

    private lineBase = new THREE.Color(1, 1, 1);

    dispose() {
        for (const m of [this.panels, this.windows, this.lines]) {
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
    private P = 24;
    private rows = this.P * 4;
    private period = this.P * CELL;
    private tiers = 4;
    private wallBase: number[] = [];
    private floorBase: number[] = [];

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
        const d = new THREE.Object3D();
        let wi = 0,
            si = 0;
        const th = 2.4;
        for (let r = 0; r < this.rows; r++) {
            const z = 20 - r * CELL;
            for (const side of [-1, 1])
                for (let t = 0; t < this.tiers; t++) {
                    const k = hash(r % this.P, t, side + 5);
                    const pro = k > 0.7 ? 0.9 : k > 0.35 ? 0.45 : 0; // how far this panel juts in
                    const depth = 3;
                    d.position.set(side * (TRENCH_HALF - pro + depth / 2), t * th + th / 2, z);
                    d.scale.set(depth, th - 0.08, CELL * 0.96);
                    d.updateMatrix();
                    this.walls.setMatrixAt(wi, d.matrix);
                    this.wallBase.push(0.75 + 0.5 * k);
                    wi++;
                    // A glow strip along the base of every other tier, on the panel's face.
                    if (t % 2 === 1 && hash(r % this.P, t, 29) > 0.25) {
                        d.position.set(side * (TRENCH_HALF - pro - 0.02), t * th + 0.25, z);
                        d.scale.set(0.06, 0.14, CELL * 0.8);
                        d.updateMatrix();
                        this.strips.setMatrixAt(si++, d.matrix);
                    }
                }
            // Floor tiles across the trench, and lights along its two edges.
            for (let c = 0; c < fcols; c++) {
                const h = 0.06 + hash(c, r % this.P, 41) * 0.16;
                d.position.set((c - (fcols - 1) / 2) * (TRENCH_HALF * 2 / fcols), h / 2 - 0.02, z);
                d.scale.set((TRENCH_HALF * 2) / fcols - 0.06, h, CELL * 0.94);
                d.updateMatrix();
                this.floor.setMatrixAt(r * fcols + c, d.matrix);
                this.floorBase.push(0.7 + 0.5 * hash(c, r % this.P, 43));
            }
            if (r % 2 === 0)
                for (const side of [-1, 1]) {
                    d.position.set(side * (TRENCH_HALF - 0.9), 0.12, z);
                    d.scale.set(0.16, 0.12, CELL * 0.7);
                    d.updateMatrix();
                    this.strips.setMatrixAt(si++, d.matrix);
                }
        }
        this.walls.count = wi;
        this.strips.count = si;
        for (const m of [this.walls, this.floor, this.strips]) {
            m.instanceMatrix.needsUpdate = true;
            this.group.add(m);
        }
    }

    setSector(s: Sector) {
        const hull = new THREE.Color(s.hull),
            light = new THREE.Color(s.hullLight);
        const c = new THREE.Color();
        this.wallBase.forEach((k, i) => {
            c.copy(hull).lerp(light, (k - 0.75) * 0.9).multiplyScalar(k);
            this.walls.setColorAt(i, c);
        });
        this.floorBase.forEach((k, i) => {
            c.copy(hull).lerp(light, 0.1).multiplyScalar(k * 0.8);
            this.floor.setColorAt(i, c);
        });
        for (const m of [this.walls, this.floor]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
        this.stripBase.copy(hdr(s.glow, 1.7));
    }

    private stripBase = new THREE.Color(1, 1, 1);

    update(scroll: number, entryZ: number, pulse: number) {
        this.group.position.z = scroll % this.period;
        this.plane.constant = entryZ;
        this.stripMat.color.copy(this.stripBase).multiplyScalar(pulse);
    }

    dispose() {
        for (const m of [this.walls, this.floor, this.strips]) {
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
            m.dispose();
        }
    }
}
