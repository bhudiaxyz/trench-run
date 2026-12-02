/**
 * Preview — an animated turntable of a ship, turret or obstacle, for How to play.
 *
 * Purpose
 *   Shows each craft moving, so players recognise it in the middle of a dogfight.
 *
 * Operations
 *   - animatePreviews(root): animates every canvas[data-preview] under root (an id from a How to play set)
 *     with ONE small WebGL renderer. Each frame it reads the canvas's current data-preview (so a
 *     carousel just changes the attribute), poses that model, sways it, renders and copies the image
 *     into the canvas. Models are built on first view and cached. Returns stop(), which ends the loop
 *     and frees the renderer, models and GPU context.
 *
 * Usage
 *   main.ts: const stop = animatePreviews(sheetBody); ... stop() when the sheet closes.
 *
 * Highlights
 *   - Only exists while the sheet is open: no cost during play.
 *   - No spare WebGL context: the canvas stays blank and the text still describes the craft.
 *
 * See also: render/models.ts (SQUADRON, DOGFIGHT, SURFACE, TRENCH, previewModel), ui/menu.ts.
 */
import * as THREE from "three";
import { DOGFIGHT, SQUADRON, SURFACE, TRENCH, previewModel, type CastEntry, type PreviewId } from "./models";
import { idlePose, type Character } from "./voxel";

const SIZE = 192;
const ENTRIES = new Map<string, CastEntry>([...SQUADRON, ...DOGFIGHT, ...SURFACE, ...TRENCH].map((e) => [e.id, e]));

export function animatePreviews(root: HTMLElement): () => void {
    const canvases = [...root.querySelectorAll<HTMLCanvasElement>("canvas[data-preview]")];
    if (!canvases.length) return () => {};
    let renderer: THREE.WebGLRenderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
        return () => {};
    }
    renderer.setPixelRatio(1);
    renderer.setSize(SIZE, SIZE, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xe0e8ff, 0x302838, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(3, 5, 4);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    camera.position.set(0, 0.5, 6.4);
    camera.lookAt(0, 0, 0);

    const models = new Map<string, Character>();
    const modelFor = (id: string) => {
        let m = models.get(id);
        if (!m) {
            m = previewModel(id as PreviewId);
            m.group.visible = false;
            scene.add(m.group);
            models.set(id, m);
        }
        return m;
    };

    // Reduced motion: still render (so a changed card shows), but hold the pose and turn.
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0,
        last = performance.now(),
        t = 0;
    const frame = (now: number) => {
        const dt = still ? 0 : Math.max(0, Math.min(0.05, (now - last) / 1000));
        last = now;
        t += dt;
        for (const cv of canvases) {
            if (!cv.offsetParent) continue; // on a hidden Help page: don't spend a render on it
            const id = cv.dataset.preview ?? "xwing";
            const e = ENTRIES.get(id);
            const m = modelFor(id);
            m.group.visible = true;
            m.group.scale.setScalar(e?.scale ?? 1);
            m.group.position.y = e?.y ?? 0;
            m.group.rotation.set(0, (e?.turn ? Math.PI : 0) + (e?.yaw ?? 0) + Math.sin(t * 0.7) * 0.6, 0);
            const p = idlePose(t);
            p.dt = dt;
            p.roll = Math.sin(t * 1.1) * 0.18;
            p.aux = Math.sin(t * 0.9) * 0.5;
            m.pose(p);
            renderer.render(scene, camera);
            const ctx = cv.getContext("2d")!;
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.drawImage(renderer.domElement, 0, 0, cv.width, cv.height);
            m.group.visible = false;
        }
        raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
        cancelAnimationFrame(raf);
        scene.traverse((o) => {
            const mesh = o as THREE.Mesh;
            mesh.geometry?.dispose();
            const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
            if (mat) for (const mm of Array.isArray(mat) ? mat : [mat]) mm.dispose();
        });
        renderer.dispose();
        renderer.forceContextLoss();
    };
}
