/**
 * Models — the voxel roster: Rebel ships and crew, Imperial craft, turrets, hazards, trench obstacles.
 *
 * Purpose
 *   Every craft and structure in Trench Run, built from voxel boxes (render/voxel.ts) and rigged:
 *   each moving piece hangs from a joint, and pose(state) only rotates or scales joints.
 *
 * The roster
 *   Rebels     xwing (S-foils open and close, engine flames, a pilot in the canopy, an astromech on the
 *              back), pilot (Pip, the night-shift miner of Mayhem Miner in a flight suit), astromech
 *              (Blip, with a spinning dome), ywing (a wingmate).
 *   Imperials  tie (hex wing panels, glowing lens), interceptor (swept-forward blades), bomber (twin pods,
 *              wide plates), vader (the Dark Lord's bent-wing advanced fighter).
 *   Hazards    probe (a spiked seeker mine), bunker (a dome with a recoiling gun), tower (a laser tower
 *              that rises and whose twin-barrel head yaws), node (a power pylon with a riding ring),
 *              wallgun (a trench-wall cannon).
 *   Trench     catwalk, gate, pillar and port (the exhaust port's bulkhead): built per obstacle, because
 *              their size comes from the wave.
 *
 * Operations
 *   - MODELS[id](): a Character for each id, ready to add to a scene. Craft face -z, as authored.
 *   - catwalkModel / gateModel / pillarModel / portModel: trench obstacles in trench voxels.
 *   - fireballGeometry / torpedoGeometry: single geometries for the instanced projectiles.
 *   - SQUADRON, DOGFIGHT, SURFACE, TRENCH: How to play's carousels (id, name, blurb, scale, yaw),
 *     one per stage of a wave, shown as live previews.
 *   - glowMaterials(group): the glow materials, so view.ts can tint them (collision warnings).
 *
 * Pose channels (render/voxel.ts PoseState)
 *   roll banks the craft, pitch tilts it, open is "S-foils open" for the X-wing and "risen" for towers
 *   and bunkers, thrust drives engine flames, aux is yaw (turret heads) or recoil, flash lights a hit.
 *
 * See also: render/view.ts, render/preview.ts; CONTRIBUTING.md "12. Voxel models".
 */
import * as THREE from "three";
import { clamp } from "../core/math";
import { COLORS } from "../core/palette";
import {
    blend,
    hexPanel,
    mirrorX,
    part,
    shade,
    sphereBoxes,
    to,
    voxelGeometry,
    VOX,
    type Box,
    type Character,
    type PoseState,
} from "./voxel";

export type ModelId =
    | "xwing"
    | "pilot"
    | "astromech"
    | "ywing"
    | "tie"
    | "interceptor"
    | "bomber"
    | "vader"
    | "probe"
    | "bunker"
    | "tower"
    | "node"
    | "pickup"
    | "wallgun"
    | "fireball";

const BLUE = 0x3a6ad0;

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
function flashMats(g: THREE.Object3D, k: number) {
    if ((flashLast.get(g) ?? 0) === k) return;
    flashLast.set(g, k);
    g.traverse((n) => {
        const m = (n as THREE.Mesh).material;
        if (m instanceof THREE.MeshStandardMaterial) m.emissive.setRGB(k, k * 0.8, k * 0.6);
    });
}

// ---- Rebels -----------------------------------------------------------------------------------------

function pilotHead(): THREE.Group {
    const { helmet, visor } = COLORS;
    return part(
        [
            [0, 0, 0, 2, 2, 2, helmet],
            [0, 1, 0, 2, 1, 1, visor, 1.4],
        ],
        [-1, -1, -1],
        [0, 0, 0]
    );
}

export function xwingModel(): Character {
    const { rebelHull: W, rebelShade: S, rebelRed: R, rebelCanopy, engine, laser } = COLORS;
    const dark = shade(S, 0.45);
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);

    tilt.add(
        part(
            [
                [-2, -1, -8, 4, 3, 18, W],
                [-1, -1, -14, 2, 2, 6, W],
                [-1, 0, -17, 2, 1, 3, S],
                [-1, 0, -18, 2, 1, 1, R],
                [-2, 1, -5, 4, 1, 1, R],
                [-2, 1, -2, 4, 1, 1, R],
                [-2, -1, 2, 4, 1, 8, S],
                [-1, 2, 2, 2, 1, 6, S],
                [-1, -2, -6, 2, 1, 8, dark],
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    // Glass canopy, with the pilot's helmet inside it.
    tilt.add(
        part([[-1, 2, -7, 2, 2, 5, rebelCanopy]], [0, 0, 0], [0, 0, 0], {
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
        })
    );
    const head = pilotHead();
    head.position.set(0, 3 * VOX, -4 * VOX);
    tilt.add(head);

    // The astromech on the spine.
    const droid = part(
        [
            [0, 0, 0, 2, 2, 2, W],
            [0, 1, 0, 2, 1, 2, BLUE],
        ],
        [-1, 0, -1],
        [0, 3, 6]
    );
    const dome = part(
        [
            [0, 0, 0, 2, 1, 2, W],
            [1, 0, 1, 1, 1, 1, BLUE],
            [0, 0, 0, 1, 1, 1, 0xff3030, 2.5],
        ],
        [-1, 0, -1],
        [0, 2, 0]
    );
    droid.add(dome);
    tilt.add(droid);

    const wingBoxes: Box[] = [
        [0, 0, -2, 11, 1, 11, W],
        [0, 0, -2, 11, 1, 1, S],
        [6, 0, 2, 3, 1, 4, R],
        [2, 0, 3, 1, 1, 5, S],
        [0, -1, -3, 3, 3, 13, S],
        [0, -1, -3, 3, 3, 1, dark],
        [0, -1, 10, 3, 3, 1, dark],
        [11, 0, -16, 1, 1, 14, S],
        [11, 0, -17, 1, 1, 1, laser, 2.8],
    ];
    // Flame glow kept a notch under the ship's other lights so the bloom halo doesn't swamp it.
    const flameBoxes: Box[] = [
        [0, -1, 0, 3, 3, 2, engine, 2.15],
        [1, 0, 2, 1, 1, 3, 0xffe0a0, 2.5],
    ];
    const wings: { j: THREE.Group; sign: number }[] = [];
    const flames: THREE.Group[] = [];
    for (const sx of [-1, 1])
        for (const sy of [-1, 1]) {
            const j = part(mirrorX(wingBoxes, sx), [0, 0, 0], [sx * 1.5, sy * 1, 3]);
            const f = part(mirrorX(flameBoxes, sx), [0, 0, 0], [0, 0, 10]);
            j.add(f);
            flames.push(f);
            tilt.add(j);
            wings.push({ j, sign: sx * sy });
        }

    return {
        group: root,
        pose(s: PoseState) {
            const k = blend(s.dt, 7);
            tilt.rotation.z = -s.roll;
            tilt.rotation.x = s.pitch;
            const theta = 0.04 + 0.36 * s.open;
            for (const w of wings) to(w.j.rotation, "z", w.sign * theta, s.dt > 0 ? k : 1);
            flames.forEach((f, i) => (f.scale.z = 0.5 + s.thrust * 0.9 + 0.25 * Math.sin(s.t * 38 + i * 1.7)));
            head.rotation.y = -s.roll * 0.7;
            dome.rotation.y = Math.sin(s.t * 1.3) * 1.2;
            flashMats(root, s.flash);
        },
    };
}

export function pilotModel(): Character {
    const { suit, suitDark, helmet, visor, skin, boots } = COLORS;
    const root = new THREE.Group();
    const legBoxes: Box[] = [
        [0, 0, 0, 2, 2, 2, boots],
        [0, 2, 0, 2, 4, 2, suit],
        [0, 2, 0, 2, 1, 2, suitDark],
    ];
    const legs = [-1, 1].map((sx) => {
        const l = part(legBoxes, [-1, -6, -1], [sx * 1.3, 6, 0]);
        root.add(l);
        return l;
    });
    const torso = part(
        [
            [0, 0, 0, 5, 6, 3, suit],
            [0, 2, 0, 5, 1, 3, suitDark],
            [1, 3, 0, 3, 2, 1, helmet],
            [2, 4, 0, 1, 1, 1, 0xff4a3a, 1.4],
            [0, 0, 0, 5, 1, 3, 0x5a3a22],
        ],
        [-2.5, 0, -1.5],
        [0, 6, 0]
    );
    root.add(torso);
    const arms = [-1, 1].map((sx) => {
        const a = part(
            [
                [0, 1, 0, 2, 4, 2, suit],
                [0, 0, 0, 2, 1, 2, skin],
            ],
            [-1, -5, -1],
            [sx * 3.5, 11, 0]
        );
        root.add(a);
        return a;
    });
    const head = part(
        [
            [0, 0, 0, 5, 5, 5, helmet],
            [0.5, 1, 0, 4, 2, 1, visor, 1.3],
            [2, 5, 0, 1, 1, 5, COLORS.rebelRed],
        ],
        [-2.5, 0, -2.5],
        [0, 11.5, 0]
    );
    root.add(head);
    return {
        group: root,
        pose(s) {
            const swing = Math.sin(s.t * 2.2) * 0.12;
            legs.forEach((l, i) => (l.rotation.x = swing * (i ? 1 : -1)));
            arms.forEach((a, i) => (a.rotation.x = swing * (i ? -1 : 1) * 1.4));
            head.rotation.y = Math.sin(s.t * 0.8) * 0.35 + s.aux;
            torso.position.y = (6 + Math.sin(s.t * 3) * 0.06) * VOX;
        },
    };
}

export function astromechModel(): Character {
    const root = new THREE.Group();
    const W = COLORS.rebelHull;
    const legs = [-1, 1].map((sx) => {
        const l = part(
            [
                [0, 0, 0, 2, 5, 2, W],
                [0, 0, 0, 2, 1, 3, COLORS.rebelShade],
                [0, 3, 0, 2, 1, 2, BLUE],
            ],
            [-1, 0, -1],
            [sx * 3.5, 0, 0]
        );
        root.add(l);
        return l;
    });
    const body = part(
        [
            [0, 0, 0, 5, 6, 5, W],
            [0, 3, 0, 5, 1, 5, BLUE],
            [1, 1, 0, 3, 1, 1, COLORS.rebelShade],
            [1, 4, 0, 1, 1, 1, 0xffd25a, 1.2],
            [3, 4, 0, 1, 1, 1, 0xff4a3a, 1.2],
        ],
        [-2.5, 0, -2.5],
        [0, 3, 0]
    );
    root.add(body);
    const dome = part(
        sphereBoxes(0, 0, 0, 2.7, W).filter((b) => b[1] >= 0).concat([
            [-1, 1, -3, 3, 1, 1, BLUE],
            [0, 1, -3, 1, 1, 1, 0xff3030, 2.6],
            [1, 2, 2, 1, 2, 1, 0x30343c],
        ]),
        [0, 0, 0],
        [0, 9, 0]
    );
    root.add(dome);
    return {
        group: root,
        pose(s) {
            dome.rotation.y = Math.sin(s.t * 1.1) * 1.3 + s.aux;
            legs.forEach((l, i) => (l.rotation.x = Math.sin(s.t * 4 + i * 3) * 0.06));
            body.position.y = (3 + Math.abs(Math.sin(s.t * 2)) * 0.12) * VOX;
        },
    };
}

export function ywingModel(): Character {
    const { rebelHull: W, rebelShade: S, gold, engine, laser } = COLORS;
    const dark = shade(S, 0.45);
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);
    tilt.add(
        part(
            [
                [-2, -1, -8, 4, 3, 12, W],
                [-1, -1, -13, 2, 2, 5, S],
                [-1, 0, -14, 2, 1, 1, gold],
                [-2, 1, -4, 4, 1, 2, gold],
                [-1, 2, -9, 2, 1, 4, 0x2a5a9a],
                [-5, 0, 3, 10, 2, 2, dark],
                [-1, 0, 4, 2, 3, 2, S],
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    const flames: THREE.Group[] = [];
    for (const sx of [-1, 1]) {
        const boxes: Box[] = [
            [4, -2, -4, 4, 4, 22, S],
            [4, -2, -4, 4, 4, 1, dark],
            [4, -2, 18, 4, 4, 1, dark],
            [4, 2, -2, 4, 1, 3, gold],
            [5, -1, -6, 2, 2, 2, S],
            [5, 0, -7, 2, 1, 1, laser, 2.8],
            [0, 0, 1, 4, 1, 3, W],
        ];
        tilt.add(part(mirrorX(boxes, sx), [0, 0, 0], [0, 0, 0]));
        const f = part(mirrorX([[4, -2, 0, 4, 4, 2, engine, 3], [5, -1, 2, 2, 2, 3, 0xffe0a0, 3.5]], sx), [0, 0, 0], [0, 0, 19]);
        tilt.add(f);
        flames.push(f);
    }
    return {
        group: root,
        pose(s) {
            tilt.rotation.z = -s.roll;
            tilt.rotation.x = s.pitch;
            flames.forEach((f, i) => (f.scale.z = 0.5 + s.thrust * 0.9 + 0.25 * Math.sin(s.t * 36 + i * 2)));
            flashMats(root, s.flash);
        },
    };
}

// ---- Imperials --------------------------------------------------------------------------------------

function tieBody(hull: number, lens: number, r = 4): Box[] {
    const dark = COLORS.impDark;
    return [
        ...sphereBoxes(0, 0, 0, r, hull),
        [-2, -2, -r, 5, 5, 1, dark],
        [-1, -1, -r - 1, 3, 3, 1, lens, 2.6],
        [0, 0, -r - 1, 1, 1, 1, 0xffffff, 3.5],
    ];
}

export function tieModel(): Character {
    const { impHull, impDark, impLight, impLens, impGlow } = COLORS;
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);
    tilt.add(part(tieBody(impHull, impLens), [0, 0, 0], [0, 0, 0]));
    const wing: Box[] = [
        ...hexPanel(7, 1, 7, impDark, impLight, 0),
        [7, 0, -7, 1, 1, 15, impLight],
        [7, -7, 0, 1, 15, 1, impLight],
        [7, -1, -1, 1, 3, 3, impGlow, 1.3],
        [-7, -1, -1, 1, 3, 3, impGlow, 1.3],
    ];
    const panels = [
        part([...wing, [-7, -1, -1, 14, 3, 3, impDark]], [0, 0, 0], [0, 0, 0]),
        part(mirrorX(hexPanel(7, 1, 7, impDark, impLight, 0).concat([[7, 0, -7, 1, 1, 15, impLight], [7, -7, 0, 1, 15, 1, impLight]]), -1), [0, 0, 0], [0, 0, 0]),
    ];
    panels.forEach((p) => tilt.add(p));
    return {
        group: root,
        pose(s) {
            tilt.rotation.z = -s.roll;
            tilt.rotation.x = s.pitch;
            flashMats(root, s.flash);
        },
    };
}

export function interceptorModel(): Character {
    const { impHull, impDark, impLight, impLens } = COLORS;
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);
    tilt.add(part(tieBody(impHull, impLens, 3), [0, 0, 0], [0, 0, 0]));
    const blades: Box[] = [[-7, -1, -1, 14, 3, 3, impDark]];
    for (const sx of [-1, 1])
        for (const sy of [-1, 1])
            for (let i = 1; i <= 9; i++) {
                const x = sx > 0 ? 6 : -7;
                // Each blade sweeps forward as it climbs, like a pair of daggers.
                const z0 = Math.round(-2 - i * 0.7);
                const len = Math.max(3, 9 - Math.round(i * 0.5));
                blades.push([x, sy * i - (sy < 0 ? 0 : 0), z0, 1, 1, len, i > 7 ? impLight : impDark]);
            }
    for (const sx of [6, -7]) for (const sy of [-9, 9]) blades.push([sx, sy, -8, 1, 1, 2, impLens, 2.4]);
    tilt.add(part(blades, [0, 0, 0], [0, 0, 0]));
    return {
        group: root,
        pose(s) {
            tilt.rotation.z = -s.roll;
            tilt.rotation.x = s.pitch;
            flashMats(root, s.flash);
        },
    };
}

export function bomberModel(): Character {
    const { impHull, impDark, impLight, impLens } = COLORS;
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);
    const boxes: Box[] = [
        ...sphereBoxes(-4, 0, 0, 4, impHull),
        ...sphereBoxes(4, 0, 0, 4, impHull),
        [-4, -2, -3, 8, 4, 6, impDark],
        [-12, 5, -5, 24, 1, 11, impHull],
        [-12, 5, -1, 24, 1, 1, impDark],
        [-12, 5, -5, 24, 1, 1, impLight],
        [-9, -6, -4, 18, 1, 9, impDark],
        [-1, -5, -2, 3, 1, 4, COLORS.warn, 1.6],
        [-5, -1, -5, 2, 2, 1, impLens, 2.4],
        [3, -1, -5, 2, 2, 1, impLens, 2.4],
        [-12, 4, -5, 1, 1, 11, impLight],
        [11, 4, -5, 1, 1, 11, impLight],
    ];
    tilt.add(part(boxes, [0, 0, 0], [0, 0, 0]));
    return {
        group: root,
        pose(s) {
            tilt.rotation.z = -s.roll * 0.6;
            tilt.rotation.x = s.pitch;
            flashMats(root, s.flash);
        },
    };
}

export function vaderModel(): Character {
    const { vaderHull, impDark, impLens } = COLORS;
    const rim = 0xff2a2a;
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);
    tilt.add(
        part(
            [
                ...tieBody(vaderHull, impLens, 4),
                [0, 4, 1, 1, 6, 1, impDark],
                [-1, 9, 1, 3, 1, 1, rim, 1.6],
            ],
            [0, 0, 0],
            [0, 0, 0]
        )
    );
    const wingBoxes: Box[] = [[-7, -1, -1, 14, 3, 3, impDark]];
    for (const sx of [1, -1]) {
        const x0 = sx > 0 ? 7 : -8;
        wingBoxes.push(...hexPanel(x0, 1, 6, vaderHull, rim, 1.5));
        // The bent outer fins sweep up and back from each panel.
        for (let i = 1; i <= 6; i++) {
            const x = sx > 0 ? 7 + i : -8 - i;
            wingBoxes.push([x, 6 + i, -3 + i, 1, 1, 7, vaderHull]);
            wingBoxes.push([x, -6 - i, -3 + i, 1, 1, 7, vaderHull]);
        }
        const tipX = sx > 0 ? 13 : -14;
        wingBoxes.push([tipX, 12, 3, 1, 1, 7, rim, 1.8], [tipX, -12, 3, 1, 1, 7, rim, 1.8]);
    }
    tilt.add(part(wingBoxes, [0, 0, 0], [0, 0, 0]));
    return {
        group: root,
        pose(s) {
            tilt.rotation.z = -s.roll;
            tilt.rotation.x = s.pitch;
            flashMats(root, s.flash);
        },
    };
}

// ---- Hazards ----------------------------------------------------------------------------------------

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

// ---- Registry ---------------------------------------------------------------------------------------

/** Imperial fighters' hull brightness: 1.527 shows them 15% brighter on screen (through ACES), so
 *  they read against the dull backdrop. Materials are per model, so this never compounds. */
const IMPERIAL_K = 1.527;
function brightened(make: () => Character): () => Character {
    return () => {
        const c = make();
        c.group.traverse((n) => {
            const m = (n as THREE.Mesh).material;
            if (m instanceof THREE.MeshStandardMaterial) m.color.setScalar(IMPERIAL_K);
        });
        return c;
    };
}

export const MODELS: Record<ModelId, () => Character> = {
    xwing: xwingModel,
    pilot: pilotModel,
    astromech: astromechModel,
    ywing: ywingModel,
    tie: brightened(tieModel),
    interceptor: brightened(interceptorModel),
    bomber: brightened(bomberModel),
    vader: brightened(vaderModel),
    probe: probeModel,
    bunker: bunkerModel,
    tower: towerModel,
    node: nodeModel,
    pickup: pickupModel,
    wallgun: wallgunModel,
    fireball: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(fireballGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
        g.add(m);
        return {
            group: g,
            pose(s) {
                m.rotation.set(s.t * 2, s.t * 3, 0);
            },
        };
    },
};

export type PreviewId = ModelId | "catwalk" | "gate" | "pillar" | "port";

export interface CastEntry {
    id: PreviewId;
    name: string;
    side: "Rebel" | "Imperial" | "Hazard";
    blurb: string;
    /** Preview scale (fits the card, about 2.2 units across) and yaw (a three-quarter view). */
    scale: number;
    yaw: number;
    /** Add half a turn: ships are authored facing away from the camera, so the card shows their front. */
    turn?: boolean;
    /** Vertical offset that centres the model in the card. */
    y?: number;
}

/** How to play's carousels, one per stage of a wave, each in the order things first appear. */
export const SQUADRON: CastEntry[] = [
    { id: "pilot", name: "Pip", side: "Rebel", blurb: "Night-shift miner turned Red Five. Steady hands, six shields.", scale: 1.0, yaw: -0.5, turn: true, y: -1.05 },
    { id: "astromech", name: "Blip", side: "Rebel", blurb: "Astromech with opinions. Rides the X-wing's spine and keeps the lights on.", scale: 1.15, yaw: -0.4, turn: true, y: -0.85 },
    { id: "xwing", name: "X-wing", side: "Rebel", blurb: "Your ship. The S-foils lock open for attack: four wing cannons and a proton torpedo.", scale: 0.56, yaw: 0.5, turn: true },
    { id: "ywing", name: "Y-wing", side: "Rebel", blurb: "A wingmate: slow, tough, and always first into the trench.", scale: 0.5, yaw: 0.5, turn: true },
    { id: "pickup", name: "Shield cell", side: "Rebel", blurb: "Drifts through some dogfights from wave 2. Fly through it for a shield back, or points if your shields are full. Lasers pass through it.", scale: 1.6, yaw: 0.3 },
];

export const DOGFIGHT: CastEntry[] = [
    { id: "tie", name: "TIE fighter", side: "Imperial", blurb: "Fast and fragile. One laser hit and it is gone. Its fireballs can be shot down too.", scale: 1.1, yaw: 0.4, turn: true },
    { id: "vader", name: "The Dark Lord", side: "Imperial", blurb: "Bent wings, red rims. Shadows your every move and takes four hits.", scale: 0.62, yaw: 0.4, turn: true },
    { id: "interceptor", name: "Interceptor", side: "Imperial", blurb: "Swept blades and sharp turns. Lead your shots. From wave 4.", scale: 0.9, yaw: 0.4, turn: true },
    { id: "bomber", name: "Bomber", side: "Imperial", blurb: "Twin pods and thick plating: two hits to bring it down. From wave 6.", scale: 0.7, yaw: 0.4, turn: true },
    { id: "fireball", name: "Fireball", side: "Hazard", blurb: "Every enemy shot. Hit it with a laser and it pops for points.", scale: 2.0, yaw: 0 },
];

export const SURFACE: CastEntry[] = [
    { id: "bunker", name: "Artillery bunker", side: "Hazard", blurb: "Lobs fireballs from the surface. Skim low and shoot it. From wave 2.", scale: 1.0, yaw: 0.5, turn: true, y: -0.55 },
    { id: "tower", name: "Laser tower", side: "Hazard", blurb: "Rises to meet you on the surface. Destroy every turret for a bonus. From wave 3.", scale: 0.36, yaw: 0.5, turn: true, y: -1.1 },
    { id: "node", name: "Power node", side: "Hazard", blurb: "A reactor pylon on the surface. Four hits bring it down, and the trench runs slower for the rest of the wave. From wave 5.", scale: 0.6, yaw: 0.5, y: -0.95 },
];

export const TRENCH: CastEntry[] = [
    { id: "catwalk", name: "Catwalk", side: "Hazard", blurb: "A bar across the trench. Fly under it or over it. It glows red when you are on a collision course. From wave 2.", scale: 0.17, yaw: 0.45, y: -0.1 },
    { id: "wallgun", name: "Wall gun", side: "Hazard", blurb: "A cannon set into the trench wall. Shoot it before it finds you. From wave 3.", scale: 1.2, yaw: -0.6 },
    { id: "gate", name: "Gate", side: "Hazard", blurb: "A wall with a window. Line up and fly through the gap. From wave 4.", scale: 0.2, yaw: 0.45, y: -1.0 },
    { id: "pillar", name: "Pillar", side: "Hazard", blurb: "A column from floor to rim. Slip past on either side. From wave 6.", scale: 0.24, yaw: 0.45, y: -1.1 },
    { id: "probe", name: "Seeker mine", side: "Hazard", blurb: "Floats in the trench and drifts toward your line. Shoot it or slip past. From wave 8.", scale: 2.0, yaw: 0.4 },
    { id: "port", name: "Exhaust port", side: "Hazard", blurb: "The target, at the trench's end. Line up until the brackets turn green, then fire a proton torpedo. Miss and you lose a shield.", scale: 0.2, yaw: 0.35, y: -0.9 },
];

/** A model for a preview card: any roster model or trench obstacle. */
export function previewModel(id: PreviewId): Character {
    if (id === "catwalk") return catwalkModel(COLORS.gold);
    if (id === "gate") return gateModel(0.5, 3.6, 4.4, 3.2, COLORS.gold);
    if (id === "pillar") return pillarModel(2, COLORS.gold);
    if (id === "port") return portModel(0.6, 2.4);
    return MODELS[id]();
}

export const VOXELS_PER_UNIT = 1 / VOX;
