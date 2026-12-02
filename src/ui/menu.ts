/**
 * Menu — the main menu, dialog sheets (wave select, how to play, options) and the wave intro card.
 *
 * Purpose
 *   Screen-level UI that isn't the HUD or pause dialog, as small DOM builders over the hosts in
 *   index.html: .ls-menu (the splash doubles as the main menu), #sheet (a modal dialog styled
 *   like #pause) and #intro. main.ts owns the flow; this module only renders and reports choices.
 *   Follows Mayhem Miner's menu module (itself after the sibling thrust-force project's).
 *
 * Operations
 *   - renderMainMenu(items): buttons into .ls-menu; the first enabled one takes focus.
 *   - showSheet({ title, body, actions, onBack }): opens #sheet; Esc / gamepad B = onBack.
 *   - renderButtons(host, actions): the shared button row builder (sheets and pause).
 *   - menuNav(dx, dy) / menuSelect() / menuBack(): arrows and gamepad d-pad / stick / A / B
 *     move focus spatially through the top-most menu and press the focused control.
 *   - waveSelectBody(reached, onPick): a grid of waves 1 .. reached + 1 with names and worlds.
 *   - howToBody(controls) / wireHowTo(): How to play as six pages with a pager: the mission (the
 *     three stages of a wave and the shield rules), the controls, then a carousel per stage: your
 *     squadron, the dogfight, the surface and the trench. Each carousel shows one animated preview
 *     (render/preview.ts) at a time.
 *   - showIntro(n, name, planet, facts): the 2.6 s wave title card.
 *
 * Highlights
 *   - Everything is plain buttons, so mouse, touch, keyboard and gamepads all work, and focus
 *     moves into each dialog.
 *   - Names and labels go in through textContent or an escaper; nothing is injected raw.
 *
 * See also: main.ts (flow), index.html, styles.css; CONTRIBUTING.md "17. UI, menus and progress".
 */
import { bandName } from "../core/difficulty";
import { sectorFor } from "../core/palette";
import { waveName } from "../core/names";
import { DOGFIGHT, SQUADRON, SURFACE, TRENCH, type CastEntry } from "../render/models";

export interface MenuItem {
    label: string;
    hint?: string;
    disabled?: boolean;
    action: () => void;
}

export interface Action {
    label: string;
    kbd?: string;
    primary?: boolean;
    action: () => void;
}

let onSheetBack: (() => void) | null = null;
let introTimer = 0;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
export const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderMainMenu(items: MenuItem[]) {
    const nav = $(".ls-menu");
    nav.replaceChildren(
        ...items.map((it) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "menu-btn";
            b.disabled = !!it.disabled;
            b.innerHTML = `<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}`;
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                it.action();
            });
            return b;
        })
    );
    nav.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
}

export function renderButtons(host: HTMLElement, actions: Action[]) {
    host.replaceChildren(
        ...actions.map((a) => {
            const b = document.createElement("button");
            b.type = "button";
            if (a.primary) b.className = "primary";
            b.innerHTML = `<span>${esc(a.label)}</span>${a.kbd ? `<kbd>${esc(a.kbd)}</kbd>` : ""}`;
            b.addEventListener("click", a.action);
            return b;
        })
    );
}

export const sheetOpen = () => $("#sheet").classList.contains("open");

export function showSheet(o: { title: string; body: string | Node; actions: Action[]; onBack?: () => void }) {
    const sheet = $("#sheet");
    $("#sheet-title").textContent = o.title;
    const body = $("#sheet .sheet-body");
    if (typeof o.body === "string") body.innerHTML = o.body;
    else body.replaceChildren(o.body);
    renderButtons($("#sheet .sheet-actions"), o.actions);
    onSheetBack = o.onBack ?? null;
    sheet.classList.add("open");
    (
        sheet.querySelector<HTMLElement>(".sheet-actions .primary") ??
        sheet.querySelector<HTMLElement>(".sheet-body button, .sheet-actions button")
    )?.focus({ preventScroll: true });
}

export function closeSheet() {
    $("#sheet").classList.remove("open");
    onSheetBack = null;
}

function focusables(): HTMLElement[] {
    const root = sheetOpen() ? $("#sheet") : $("#pause").classList.contains("open") ? $("#pause") : $(".ls-menu");
    return [...root.querySelectorAll<HTMLElement>("button:not([disabled])")].filter((e) => e.offsetParent !== null);
}

/**
 * Spatial focus move: the nearest control in direction (dx, dy), so grids and the two-column
 * short-screen menu work with all four arrows. Nothing that way: step through document order.
 */
export function menuNav(dx: number, dy: number) {
    const els = focusables();
    if (!els.length) return;
    const cur = document.activeElement as HTMLElement;
    const i = els.indexOf(cur);
    if (i < 0) return els[0].focus({ preventScroll: true });
    const a = cur.getBoundingClientRect();
    let best: HTMLElement | undefined,
        bestD = Infinity;
    for (const e of els) {
        const b = e.getBoundingClientRect();
        const ex = b.left + b.width / 2 - (a.left + a.width / 2),
            ey = b.top + b.height / 2 - (a.top + a.height / 2);
        const along = ex * dx + ey * dy;
        const d = along + 2 * Math.abs(dx ? ey : ex);
        if (along > 1 && d < bestD) ((bestD = d), (best = e));
    }
    (best ?? els[(i + dx + dy + els.length) % els.length]).focus({ preventScroll: true });
}

export function menuSelect() {
    const el = document.activeElement as HTMLElement | null;
    if (el && focusables().includes(el)) el.click();
}

/** Esc / B on a sheet: run its back action. Returns whether a sheet handled it. */
export function menuBack() {
    if (!sheetOpen()) return false;
    (onSheetBack ?? closeSheet)();
    return true;
}


export function waveSelectBody(reached: number, onPick: (n: number) => void) {
    const grid = document.createElement("div");
    grid.className = "wave-grid";
    for (let n = 0; n <= reached; n++) {
        const b = document.createElement("button");
        b.type = "button";
        b.innerHTML = `<b>${n + 1}</b><span>${esc(waveName(n))}</span><small>${esc(sectorFor(n).planet)}</small>`;
        b.addEventListener("click", () => onPick(n));
        grid.append(b);
    }
    return grid;
}

export const HOWTO = `
<ol class="howto">
  <li><b>1 · Dogfight.</b> TIE fighters and the Dark Lord swarm you near the Death Star. Survive the clock by dodging or shooting. Their fireballs can be shot down.</li>
  <li><b>2 · Surface.</b> Skim the Death Star's surface. From wave 2 bunkers shoot at you; from wave 3 laser towers rise to meet you. Destroy every turret for a bonus. Wave 1 skips this.</li>
  <li><b>3 · Trench.</b> Fly the trench. When the brackets turn green, fire a proton torpedo into the exhaust port. A hit destroys the Death Star and earns a bonus shield. A miss costs a shield and you fly it again.</li>
  <li><b>Six shields.</b> Every collision or fireball costs one. With none left, the next hit ends the run.</li>
  <li><b>Use the Force.</b> Fly the trench without firing a single laser, and a hit on the port pays a bonus.</li>
  <li><b>Then it all repeats</b> from the dogfight, a little harder: faster fire, more turrets, more obstacles.</li>
</ol>`;

/** One carousel: an animated preview (render/preview.ts) with ◀ ▶ to step through a set. */
const SETS: Record<string, CastEntry[]> = { squadron: SQUADRON, dogfight: DOGFIGHT, surface: SURFACE, trench: TRENCH };

function carousel(set: string, title: string, label: string, note: string) {
    return `<h3 class="cr-title">${title}</h3>
<div class="cr-card" data-set="${set}">
  <button class="cr-nav" data-step="-1" aria-label="Previous ${label}">◀</button>
  <canvas data-preview="${SETS[set][0].id}" width="192" height="192" aria-hidden="true"></canvas>
  <button class="cr-nav" data-step="1" aria-label="Next ${label}">▶</button>
  <div class="cr-text" aria-live="polite"><b></b><span class="cr-meta"></span><p></p><span class="cr-count"></span></div>
</div>
<p class="cr-note">${note}</p>`;
}

/** How to play's pages, in order: the mission, the controls, then one carousel per stage of a wave. */
const PAGES = ["Mission", "Controls", "Your squadron", "The dogfight", "The surface", "The trench"];

/**
 * How to play as six pages, one shown at a time, with a ◀ n / 6 · title ▶ pager under each.
 * `controls` is the device's bindings list (main.ts). wireHowTo() hooks up the pager and carousels.
 */
export function howToBody(controls: string) {
    const pages = [
        HOWTO,
        controls,
        carousel("squadron", "Your squadron", "craft", "Six shields between you and the dark. A shield cell, or a hit on the exhaust port, wins one back."),
        carousel(
            "dogfight",
            "The dogfight",
            "craft",
            "Touching a TIE or a fireball costs a shield. Hit a fireball with a laser and it pops for points."
        ),
        carousel(
            "surface",
            "The surface",
            "target",
            "Skim low over the plating. Destroy every turret before the trench for a bonus."
        ),
        carousel(
            "trench",
            "The trench",
            "obstacle",
            "Anything on your line glows red and ticks as it closes in. Lasers stop on bars and walls, so there is no shooting your way through."
        ),
    ];
    return (
        pages
            .map((html, i) => `<section class="ht-page" data-page="${i}"${i ? " hidden" : ""}>${html}</section>`)
            .join("") +
        `<div class="ht-pager"><button class="cr-nav ht-prev" aria-label="Previous page">◀</button>` +
        `<span class="ht-step" aria-live="polite"></span>` +
        `<button class="cr-nav ht-next" aria-label="Next page">▶</button></div>`
    );
}

export function wireHowTo(root: HTMLElement) {
    wireCarousels(root);
    const pages = [...root.querySelectorAll<HTMLElement>(".ht-page")];
    const step = root.querySelector<HTMLElement>(".ht-step")!;
    let i = 0;
    const show = () => {
        pages.forEach((p, k) => (p.hidden = k !== i));
        step.textContent = `${i + 1} / ${pages.length} · ${PAGES[i]}`;
    };
    root.querySelector(".ht-prev")!.addEventListener("click", () => ((i = (i + pages.length - 1) % pages.length), show()));
    root.querySelector(".ht-next")!.addEventListener("click", () => ((i = (i + 1) % pages.length), show()));
    show();
}

function wireCarousels(root: HTMLElement) {
    for (const card of root.querySelectorAll<HTMLElement>(".cr-card")) {
        const slides = SETS[card.dataset.set!];
        let i = 0;
        const show = () => {
            const c = slides[i];
            card.querySelector("canvas")!.dataset.preview = c.id;
            card.querySelector(".cr-text b")!.textContent = c.name;
            card.querySelector(".cr-meta")!.textContent = c.side;
            card.querySelector(".cr-text p")!.textContent = c.blurb;
            card.querySelector(".cr-count")!.textContent = `${i + 1} / ${slides.length}`;
        };
        card.querySelectorAll<HTMLButtonElement>(".cr-nav").forEach((b) =>
            b.addEventListener("click", () => {
                i = (i + Number(b.dataset.step) + slides.length) % slides.length;
                show();
            })
        );
        show();
    }
}

export function showIntro(n: number, name: string, planet: string, facts: string) {
    $("#intro-num").textContent = `Wave ${n + 1} · ${bandName(n)}`;
    $("#intro-name").textContent = name;
    $("#intro-facts").textContent = `${planet} sector · ${facts}`;
    const el = $("#intro");
    el.classList.add("show");
    clearTimeout(introTimer);
    introTimer = window.setTimeout(() => el.classList.remove("show"), 2600);
}

export function hideIntro() {
    clearTimeout(introTimer);
    $("#intro").classList.remove("show");
}
