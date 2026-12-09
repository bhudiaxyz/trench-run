/**
 * Hazards — the voxel models of everything that isn't a craft: ground turrets, the shield cell, the
 * instanced projectiles and the trench obstacles.
 *
 * Purpose
 *   The surface run's and the trench's structures, built from voxel boxes (render/voxel.ts) and rigged
 *   like the craft in render/models.ts, which registers them in MODELS and the How to play carousels.
 *
 * Operations
 *   - probeModel (a spiked seeker mine), bunkerModel (a dome with a recoiling gun), towerModel (a laser
 *     tower that rises and whose twin-barrel head yaws), nodeModel (a power pylon with a riding ring),
 *     pickupModel (the shield cell), wallgunModel (a trench-wall cannon): Characters.
 *   - fireballGeometry / torpedoGeometry: single geometries for the instanced projectiles.
 *   - catwalkModel / gateModel / pillarModel / portModel: trench obstacles in trench voxels (HALF per
 *     side), built per obstacle because their size comes from the wave.
 *
 * Highlights
 *   - Pose channels as render/models.ts: open is "risen", aux is yaw or recoil, flash lights a hit.
 *
 * See also: render/models.ts (MODELS, previews), render/view.ts; CONTRIBUTING.md "12. Voxel models".
 */
import * as THREE from "three";
import { clamp } from "../core/math";
import { COLORS } from "../core/palette";
import { flashMats, part, shade, sphereBoxes, voxelGeometry, VOX, type Box, type Character } from "./voxel";

export function probeModel(): Character {
    const { impDark, impLight, impLens } = COLORS;
    const root = new THREE.Group();
    const spin = new THREE.Group();
    root.add(spin);
    const spikes: Box[] = [
        ...sphereBoxes(0, 0, 0, 3, impDark),
        [3, 0, 0, 3, 1, 1, impLight],
        [-6, 0, 0, 3, 1, 1, impLight],
        [0, 3, 0, 1, 3, 1, impLight],
        [0, -6, 0, 1, 3, 1, impLight],
        [0, 0, 3, 1, 1, 3, impLight],
        [0, 0, -6, 1, 1, 3, impLight],
        [6, 0, 0, 1, 1, 1, impLens, 2.6],
        [-7, 0, 0, 1, 1, 1, impLens, 2.6],
        [0, 6, 0, 1, 1, 1, impLens, 2.6],
        [0, -7, 0, 1, 1, 1, impLens, 2.6],
        [0, 0, 6, 1, 1, 1, impLens, 2.6],
        [0, 0, -7, 1, 1, 1, impLens, 2.6],
        [-1, -1, -3, 3, 3, 1, impLens, 1.8],
    ];
    spin.add(part(spikes, [0, 0, 0], [0, 0, 0]));
    return {
        group: root,
        pose(s) {
            spin.rotation.y = s.t * 1.6;
            spin.rotation.x = s.t * 0.9;
            flashMats(root, s.flash);
        },
    };
}

export function bunkerModel(): Character {
    const { impHull, impDark, impLight } = COLORS;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    body.add(
        part(
            [
                [-8, 0, -8, 16, 2, 16, impDark],
                [-7, 2, -7, 14, 1, 14, impLight],
                ...sphereBoxes(0, 3, 0, 6, impHull).filter((b) => b[1] >= 3),
                [-3, 6, -6, 6, 1, 1, COLORS.fireball, 2.2],
                [-6, 3, -2, 1, 2, 4, impDark],
                [5, 3, -2, 1, 2, 4, impDark],
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    const barrel = part(
        [
            [0, 0, 0, 2, 2, 10, impDark],
            [0, 0, 0, 2, 2, 1, COLORS.fireball, 2.4],
        ],
        [-1, -1, -11],
        [0, 6, -4]
    );
    body.add(barrel);
    return {
        group: root,
        pose(s) {
            body.scale.y = 0.15 + 0.85 * s.open;
            barrel.position.z = (-4 + s.aux * 1.5) * VOX;
            flashMats(root, s.flash);
        },
    };
}

export function towerModel(): Character {
    const { impHull, impDark, impLight } = COLORS;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const glow = 0xff5a3a;
    const rings: Box[] = [12, 22, 32].map((y) => [-4, y, -4, 8, 1, 8, glow, 1.5] as Box);
    body.add(
        part(
            [
                [-5, 0, -5, 10, 4, 10, impDark],
                [-3, 4, -3, 6, 40, 6, impLight],
                [-4, 4, -4, 8, 2, 8, impHull],
                ...rings,
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    const head = part(
        [
            [-5, 0, -5, 10, 5, 10, impDark],
            [-5, 4, -5, 10, 1, 10, impHull],
            [-4, 1, -12, 2, 2, 8, impDark],
            [2, 1, -12, 2, 2, 8, impDark],
            [-4, 1, -13, 2, 2, 1, glow, 3],
            [2, 1, -13, 2, 2, 1, glow, 3],
            [-1, 5, -1, 2, 2, 2, COLORS.impLens, 2.2],
        ],
        [0, 0, 0],
        [0, 44, 0]
    );
    body.add(head);
    return {
        group: root,
        pose(s) {
            body.scale.y = 0.08 + 0.92 * s.open;
            head.rotation.y = s.aux;
            flashMats(root, s.flash);
        },
    };
}

/** The power node: a reactor pylon with a glowing core between four struts and a ring that rides up and down it. */
export function nodeModel(): Character {
    const { impHull, impDark, impLight } = COLORS;
    const glow = 0x5ad8ff;
    const root = new THREE.Group();
    const struts: Box[] = [
        [-3, 4, -3],
        [2, 4, -3],
        [-3, 4, 2],
        [2, 4, 2],
    ].map(([x, y, z]) => [x, y, z, 1, 18, 1, impLight] as Box);
    root.add(
        part(
            [
                [-7, 0, -7, 14, 2, 14, impDark],
                [-6, 2, -6, 12, 2, 12, impHull],
                [-2, 4, -2, 4, 18, 4, glow, 2.4],
                ...struts,
                [-4, 22, -4, 8, 2, 8, impDark],
                [-1, 24, -1, 2, 2, 2, COLORS.impLens, 2.2],
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    const ring = part(
        [
            [-5, 0, -5, 10, 1, 1, glow, 1.8],
            [-5, 0, 4, 10, 1, 1, glow, 1.8],
            [-5, 0, -4, 1, 1, 8, glow, 1.8],
            [4, 0, -4, 1, 1, 8, glow, 1.8],
        ],
        [0, 0, 0],
        [0, 12, 0]
    );
    root.add(ring);
    return {
        group: root,
        pose(s) {
            ring.position.y = (8 + 10 * (0.5 + 0.5 * Math.sin(s.t * 2))) * VOX;
            ring.rotation.y = s.t * 1.5;
            flashMats(root, s.flash);
        },
    };
}

/** A shield cell: a glowing core in the shield colour, inside a frame that turns. */
export function pickupModel(): Character {
    const glow = COLORS.torpedo;
    const root = new THREE.Group();
    // Glow is unlit and bloom flattens strength, so depth comes from per-voxel tone: pale ice at the
    // hot centre and the lit upper front, the shield colour between, deep blue on the lower back.
    const deep = new THREE.Color(0x14307a),
        mid = new THREE.Color(glow),
        ice = new THREE.Color(0xe8fdff),
        c = new THREE.Color();
    const tone = (t: number) =>
        (t < 0.5 ? c.lerpColors(deep, mid, t * 2) : c.lerpColors(mid, ice, t * 2 - 1)).getHex();
    const cells: Box[] = [];
    for (const [x0, y, z, w] of sphereBoxes(0, 0, 0, 2.6, glow))
        for (let x = x0; x < x0 + w; x++) {
            const r = Math.hypot(x, y, z) / 2.6;
            const key = (y * 0.6 + z * 0.8 - x * 0.2) / 2.6;
            const t = clamp(0.75 - 0.55 * r + 0.4 * key, 0, 1);
            cells.push([x, y, z, 1, 1, 1, tone(t), 0.9 + 0.9 * t]);
        }
    const core = part(cells, [0, 0, 0], [0, 0, 0]);
    // The frame: pale corner blocks, darker bars between them.
    const bar = (x: number, y: number, w: number, h: number, t: number): Box => [x, y, -0.5, w, h, 1, tone(t), 0.8 + 0.8 * t];
    const frame = part(
        [
            ...[-5, 4].flatMap((y) => [bar(-5, y, 1, 1, 0.85), bar(-4, y, 8, 1, 0.35), bar(4, y, 1, 1, 0.85)]),
            bar(-5, -4, 1, 8, 0.3),
            bar(4, -4, 1, 8, 0.3),
        ],
        [0, 0, 0],
        [0, 0, 0]
    );
    root.add(core, frame);
    return {
        group: root,
        pose(s) {
            frame.rotation.set(s.t * 1.3, s.t * 2.1, s.t * 0.7);
            core.scale.setScalar(1 + 0.12 * Math.sin(s.t * 6));
        },
    };
}

export function wallgunModel(): Character {
    const { impHull, impDark, impLight } = COLORS;
    const root = new THREE.Group();
    const barrel = part(
        [
            [0, 0, 0, 8, 2, 2, impDark],
            [7, 0, 0, 1, 2, 2, COLORS.fireball, 2.6],
        ],
        [0, -1, -1],
        [5, 0, 0]
    );
    root.add(
        part(
            [
                [0, -5, -5, 2, 10, 10, impDark],
                [2, -4, -4, 4, 8, 8, impHull],
                [3, 3, -2, 2, 1, 4, impLight],
                [5, -1, -2, 1, 2, 1, COLORS.impLens, 2],
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    root.add(barrel);
    return {
        group: root,
        pose(s) {
            barrel.rotation.y = s.aux;
            flashMats(root, s.flash);
        },
    };
}

export function fireballGeometry(): THREE.BufferGeometry {
    const f = COLORS.fireball,
        c = COLORS.fireballCore;
    const nub = (x: number, y: number, z: number): Box => [x, y, z, 1, 1, 1, f, 1.7];
    return voxelGeometry(
        [
            [0, 0, 0, 3, 3, 3, f, 2.4],
            [1, 1, 1, 1, 1, 1, c, 3.6],
            nub(-1, 1, 1),
            nub(3, 1, 1),
            nub(1, -1, 1),
            nub(1, 3, 1),
            nub(1, 1, -1),
            nub(1, 1, 3),
        ],
        0.2
    );
}

export function torpedoGeometry(): THREE.BufferGeometry {
    const c = COLORS.torpedo;
    return voxelGeometry(
        [
            [0, 0, 0, 2, 2, 7, 0xdfe6f2],
            [0, 0, 7, 2, 2, 2, c, 3],
            [-1, 0, 4, 4, 1, 2, c, 2],
            [0, -1, 4, 2, 4, 1, c, 2],
            [0, 0, -1, 2, 2, 1, 0xffffff, 3.5],
        ],
        0.14
    );
}

// ---- Trench obstacles (trench voxels: 8 per unit, x across ±48, y up 0..64) ---------------------------

const HALF = 48;
const HAZARD = [0xffc83a, 0x23252d];

export function catwalkModel(glow: number): Character {
    const { impHull, impDark, impLight } = COLORS;
    const boxes: Box[] = [
        [-HALF, 0, -4, HALF * 2, 7, 8, impHull],
        [-HALF, 0, -4, HALF * 2, 1, 8, impDark],
        [-HALF, 6, -4, HALF * 2, 1, 8, impLight],
    ];
    for (let i = 0; i < HALF * 2; i += 6) boxes.push([-HALF + i, 1, 4, 3, 5, 1, HAZARD[(i / 6) % 2 ? 1 : 0]]);
    boxes.push([-HALF + 2, 0, -3, HALF * 2 - 4, 1, 6, glow, 1.4]);
    const root = new THREE.Group();
    root.add(part(boxes, [0, 0, 0], [0, 0, 0]));
    return { group: root, pose() {} };
}

/** A wall across the trench with a window: (wx, wy) the window centre and (w, h) its size, in units. */
export function gateModel(wx: number, wy: number, w: number, h: number, glow: number): Character {
    const { impHull, impDark, impLight } = COLORS;
    const x0 = Math.round((wx - w / 2) * 8),
        x1 = Math.round((wx + w / 2) * 8),
        y0 = Math.round((wy - h / 2) * 8),
        y1 = Math.round((wy + h / 2) * 8);
    const T = 64 + 16;
    const boxes: Box[] = [
        [-HALF, 0, -3, x0 + HALF, T, 6, impHull],
        [x1, 0, -3, HALF - x1, T, 6, impHull],
        [x0, 0, -3, x1 - x0, y0, 6, impDark],
        [x0, y1, -3, x1 - x0, T - y1, 6, impDark],
        // Glowing frame around the window.
        [x0 - 1, y0 - 1, 2, x1 - x0 + 2, 1, 1, glow, 1.7],
        [x0 - 1, y1, 2, x1 - x0 + 2, 1, 1, glow, 1.7],
        [x0 - 1, y0, 2, 1, y1 - y0, 1, glow, 1.7],
        [x1, y0, 2, 1, y1 - y0, 1, glow, 1.7],
        [-HALF, T - 3, -3, HALF * 2, 1, 6, impLight],
    ];
    const root = new THREE.Group();
    root.add(part(boxes, [0, 0, 0], [0, 0, 0]));
    return { group: root, pose() {} };
}

export function pillarModel(w: number, glow: number): Character {
    const { impHull, impDark, impLight } = COLORS;
    const hw = Math.round((w * 8) / 2);
    const H = 72;
    const boxes: Box[] = [
        [-hw, 0, -4, hw * 2, H, 8, impHull],
        [-hw, 0, -4, 1, H, 8, impDark],
        [hw - 1, 0, -4, 1, H, 8, impDark],
        [-hw, H - 2, -4, hw * 2, 2, 8, impLight],
    ];
    for (let y = 8; y < H; y += 16) boxes.push([-hw + 1, y, 4, hw * 2 - 2, 1, 1, glow, 1.5]);
    const root = new THREE.Group();
    root.add(part(boxes, [0, 0, 0], [0, 0, 0]));
    return { group: root, pose() {} };
}

/** The exhaust port's bulkhead: a wall across the trench's end with concentric rings round the port. */
export function portModel(px: number, py: number): Character {
    const { impHull, impDark, impLight, port, portRing } = COLORS;
    const cx = Math.round(px * 8),
        cy = Math.round(py * 8);
    const T = 64 + 16;
    const boxes: Box[] = [
        [-HALF, 0, -3, HALF * 2, T, 6, impHull],
        [-HALF, T - 4, -3, HALF * 2, 2, 6, impLight],
    ];
    for (let y = 6; y < T - 6; y += 12) boxes.push([-HALF, y, 3, HALF * 2, 1, 1, impDark]);
    boxes.push(
        [cx - 9, cy - 9, -3, 18, 18, 6, impDark],
        [cx - 9, cy - 9, 2, 18, 1, 1, portRing, 1.8],
        [cx - 9, cy + 8, 2, 18, 1, 1, portRing, 1.8],
        [cx - 9, cy - 8, 2, 1, 16, 1, portRing, 1.8],
        [cx + 8, cy - 8, 2, 1, 16, 1, portRing, 1.8],
        [cx - 6, cy - 6, -3, 12, 12, 6, shade(impDark, 0.6)],
        [cx - 6, cy - 6, 2, 12, 1, 1, port, 2.2],
        [cx - 6, cy + 5, 2, 12, 1, 1, port, 2.2],
        [cx - 6, cy - 5, 2, 1, 10, 1, port, 2.2],
        [cx + 5, cy - 5, 2, 1, 10, 1, port, 2.2],
        [cx - 2, cy - 2, -3, 4, 4, 6, port, 3.2]
    );
    const root = new THREE.Group();
    root.add(part(boxes, [0, 0, 0], [0, 0, 0]));
    return { group: root, pose() {} };
}
