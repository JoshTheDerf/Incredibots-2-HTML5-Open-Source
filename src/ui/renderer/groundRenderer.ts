// Renderer-only sandbox terrain, drawn in Botsmith's toy style: flat colour
// bodies with a soft top-to-bottom shade, a scalloped "turf" band on the
// walkable surface, a gloss highlight and darker lip (like the UI buttons), a
// few theme details (pebbles, strata, grass blades, sand ripples, craters) and
// an ink outline that stays the same thickness on screen at every zoom.
//
// The core owns only the invisible collision bodies (src/core/sandboxEnvironment.ts,
// drawAnyway=false); this module is the purely cosmetic visual on top of them.
// Geometry is built in a LOCAL pixel space with the same layout the original
// IncrediBots 2 ground used (ControllerSandbox.BuildGround), so it lines up with
// those bodies: each frame the view is scaled by
// targetWidthPx / localWidth and anchored at World2Screen(leftX, topY). The
// scale comes from the fixed `localWidth`, never from the drawn bounds, so
// decorations can't shift the alignment.
//
// Follows skyRenderer.ts's conventions: a public `view` Container, build(sandbox)
// that only rebuilds when the keyed settings change, and update(camera, w, h).
// Decoration randomness is a fixed-seed PRNG: renderer-local, stable across
// redraws, and never part of the deterministic sim.

import { Container, FillGradient, Graphics } from "pixi.js";
import type { CameraState, SandboxState } from "../../core";
import { worldToScreenX as w2sX, worldToScreenY as w2sY } from "./sceneRenderer";

// SandboxSettings.* enum values (mirrored from src/core/sandboxEnvironment.ts so
// this module doesn't reach into the Game controller graph).
const SIZE_SMALL = 0;
const SIZE_MEDIUM = 1;
const SIZE_LARGE = 2;
const SIZE_XLARGE = 3;
const TERRAIN_LAND = 0;
const TERRAIN_BOX = 1;
// TERRAIN_EMPTY = 2 draws nothing.
const TERRAIN_ISLAND = 3; // drawn like LAND (centred platform).

/** Botsmith ink (--bs-ink): the outline colour shared with the UI. */
const INK = 0x231a3a;
/** Terrain outline width in screen pixels (matches part outlines). */
const OUTLINE_PX = 3;

interface Theme {
	/** Walkable surface band. */
	turf: number;
	turfShade: number;
	/** Body gradient. */
	top: number;
	bottom: number;
	/** Pebbles / craters / strata. */
	detail: number;
	detailLight: number;
	extra: "blades" | "strata" | "ripples" | "frost" | "craters";
}

// Indexed by terrainTheme: 0 grass, 1 dirt, 2 sand, 3 rock, 4 snow, 5 moon, 6 mars.
const THEMES: Theme[] = [
	{ turf: 0x6fd45a, turfShade: 0x3f9e3a, top: 0xb98053, bottom: 0x8a5a36, detail: 0x7a4e2e, detailLight: 0xd49c6c, extra: "blades" },
	{ turf: 0xcf9866, turfShade: 0x96633b, top: 0xa86d43, bottom: 0x7b4a28, detail: 0x6a3f22, detailLight: 0xc78b5c, extra: "strata" },
	{ turf: 0xf6dc94, turfShade: 0xc9a65a, top: 0xe6c374, bottom: 0xc79c4f, detail: 0xb38b45, detailLight: 0xf7e2a8, extra: "ripples" },
	{ turf: 0xc9d2d8, turfShade: 0x8b989f, top: 0x9eabb2, bottom: 0x75838b, detail: 0x66737b, detailLight: 0xc4ced4, extra: "strata" },
	{ turf: 0xffffff, turfShade: 0xb4cdea, top: 0xcfe0f4, bottom: 0xa7c3e6, detail: 0x93b2d9, detailLight: 0xeef5ff, extra: "frost" },
	{ turf: 0xdad8e2, turfShade: 0x9a98a8, top: 0xb7b5c3, bottom: 0x8f8d9d, detail: 0x7d7b8c, detailLight: 0xd6d4de, extra: "craters" },
	{ turf: 0xf6a565, turfShade: 0xb8592f, top: 0xe0703f, bottom: 0xb0462a, detail: 0x973a22, detailLight: 0xf19463, extra: "craters" },
];

/** World anchor + width for the per-frame reposition (ControllerSandbox.Update). */
interface Anchor {
	leftX: number;
	topY: number;
	widthW: number;
}

interface LandLayout {
	kind: "land";
	/** Width of the straight middle section (the original "W_geo"). */
	wGeo: number;
	size: number;
}

interface BoxLayout {
	kind: "box";
	W: number;
	H: number;
	tx: number;
	ty: number;
	size: number;
}

/** Tiny deterministic PRNG (same as skyRenderer's) so decorations never jump between redraws. */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// Land pebbles [x, y, r] in local space (positions from the original rock list,
// trimmed to sit below the turf). Small uses the first 13, medium 30, larger all.
const LAND_PEBBLES: [number, number, number][] = [
	[169, 200, 40], [318, 44, 48], [795, 195, 28], [1110, 120, 40], [1440, 121, 60], [1762, 68, 57], [2082, 11, 60],
	[2395, 192, 51], [2727, 152, 39], [3032, 74, 61], [3196, 18, 46], [3527, 197, 28], [3842, 168, 18], [4003, 108, 23],
	[4325, 47, 60], [4641, 109, 50], [4806, 164, 27], [5110, 138, 16], [5287, 199, 45], [5447, 40, 60], [5605, 142, 22],
	[5769, 173, 54], [6075, 169, 15], [6401, 24, 41], [6569, 86, 59], [6885, 74, 29], [7200, 153, 15], [7354, 121, 32],
	[7722, 89, 60], [7946, 66, 19], [8325, 47, 60], [8641, 109, 50], [8806, 164, 27], [9110, 138, 16], [9287, 199, 45],
	[9447, 40, 60], [9605, 142, 22], [9769, 173, 54], [10075, 169, 15], [10401, 24, 41], [10569, 86, 59], [10885, 74, 29],
	[11200, 153, 15], [11354, 121, 32], [11722, 89, 60], [11946, 66, 19],
];

export class GroundRenderer {
	/** The container GameCanvas mounts (above the sky, below/around the world Draw sprite). */
	public readonly view: Container = new Container();

	private layout: LandLayout | BoxLayout | null = null;
	private anchor: Anchor | null = null;
	/** Local content width the anchor's world width maps onto. */
	private localWidth = 1;
	/** Local units per world unit: decorations are sized in world units so every size looks alike. */
	private u = 1;
	private theme: Theme = THEMES[0];
	private builtKey = "";
	/** Scale the current strokes were drawn for (0 = needs drawing). */
	private drawnScale = 0;
	private gradients: FillGradient[] = [];

	/**
	 * (Re)build for the given sandbox settings. Cheap no-op when the relevant
	 * settings (terrainType/size/terrainTheme/groundStyle) are unchanged.
	 */
	build(sandbox: SandboxState): void {
		const key = [sandbox.terrainType, sandbox.size, sandbox.terrainTheme, sandbox.groundStyle].join(",");
		if (key === this.builtKey) return;
		this.builtKey = key;
		this.clear();
		this.layout = null;
		this.anchor = null;

		// Shore/island ground (groundStyle 1) is drawn straight from its own
		// collision bodies (drawAnyway, see sandboxEnvironment.ts): nothing here.
		if (sandbox.groundStyle === 1 /* GROUND_STYLE_IB3 */) return;

		this.theme = THEMES[sandbox.terrainTheme] ?? THEMES[0];
		const size = sandbox.size;
		if (sandbox.terrainType === TERRAIN_LAND || sandbox.terrainType === TERRAIN_ISLAND) {
			const wGeo = size === SIZE_XLARGE ? 18000 : size === SIZE_LARGE ? 12000 : size === SIZE_MEDIUM ? 8000 : 4000;
			this.layout = { kind: "land", wGeo, size };
			// The original visual spanned -6 .. wGeo+306 (its outline ring), which
			// is what the world width below maps onto.
			this.localWidth = wGeo + 312;
			this.anchor =
				size === SIZE_XLARGE
					? { leftX: -377.85, topY: 12.06, widthW: 755.7 }
					: size === SIZE_LARGE
						? { leftX: -253.55, topY: 12.06, widthW: 507.7 }
						: size === SIZE_MEDIUM
							? { leftX: -123.45, topY: 12.06, widthW: 247.2 }
							: { leftX: -42.36, topY: 12.06, widthW: 85 };
		} else if (sandbox.terrainType === TERRAIN_BOX) {
			const box =
				size === SIZE_XLARGE
					? { W: 6000, H: 1896, tx: 750, ty: 300, anchor: { leftX: -519.75, topY: -261.75, widthW: 1039.5 } }
					: size === SIZE_LARGE
						? { W: 4000, H: 1264, tx: 500, ty: 200, anchor: { leftX: -346.5, topY: -174.5, widthW: 693 } }
						: size === SIZE_MEDIUM
							? { W: 2000, H: 615, tx: 400, ty: 100, anchor: { leftX: -216.25, topY: -101.45, widthW: 432.5 } }
							: { W: 1000, H: 339, tx: 200, ty: 39, anchor: { leftX: -66.42, topY: -30, widthW: 132.85 } };
			this.layout = { kind: "box", W: box.W, H: box.H, tx: box.tx, ty: box.ty, size };
			this.localWidth = box.W;
			this.anchor = box.anchor;
		}
		if (this.anchor) this.u = this.localWidth / this.anchor.widthW;
		this.drawnScale = 0;
	}

	/** Per-frame reposition/rescale; redraws strokes when the zoom changed a lot. */
	update(cam: CameraState, canvasW: number, canvasH: number): void {
		if (!this.layout || !this.anchor) return;
		const a = this.anchor;
		const targetWidthPx = w2sX(a.widthW, cam, canvasW) - w2sX(0, cam, canvasW);
		const scale = targetWidthPx / this.localWidth;
		if (!(scale > 0) || !Number.isFinite(scale)) return;
		this.view.scale.set(scale);
		this.view.x = w2sX(a.leftX, cam, canvasW);
		this.view.y = w2sY(a.topY, cam, canvasH);
		const ratio = this.drawnScale ? scale / this.drawnScale : 0;
		if (!this.drawnScale || ratio > 1.3 || ratio < 1 / 1.3) this.draw(scale);
	}

	// --- drawing -------------------------------------------------------------------

	private draw(scale: number): void {
		this.clear();
		this.drawnScale = scale;
		/** Local units per screen pixel. */
		const px = 1 / scale;
		if (this.layout?.kind === "land") this.drawLand(this.layout, px);
		else if (this.layout?.kind === "box") this.drawBox(this.layout, px);
	}

	private gradient(top: number, bottom: number): FillGradient {
		const g = new FillGradient({
			type: "linear",
			start: { x: 0, y: 0 },
			end: { x: 0, y: 1 },
			colorStops: [
				{ offset: 0, color: top },
				{ offset: 1, color: bottom },
			],
			textureSpace: "local",
		});
		this.gradients.push(g);
		return g;
	}

	/** A band along y=top..top+depth whose lower edge is scalloped. */
	private turfBand(g: Graphics, x0: number, x1: number, top: number, depth: number, step: number): void {
		const pts: number[] = [x0, top, x1, top, x1, top + depth];
		const n = Math.max(2, Math.round((x1 - x0) / step));
		for (let i = n; i >= 0; i--) {
			const x = x0 + ((x1 - x0) * i) / n;
			const wave = i % 2 === 0 ? depth : depth * 0.72;
			pts.push(x, top + wave);
		}
		g.poly(pts).fill(this.theme.turf);
		// Path along the scalloped edge; the caller strokes it as the shade line.
		g.moveTo(x0, top + depth);
		for (let i = 0; i <= n; i++) {
			const x = x0 + ((x1 - x0) * i) / n;
			g.lineTo(x, top + (i % 2 === 0 ? depth : depth * 0.72));
		}
	}

	private pebble(g: Graphics, cx: number, cy: number, r: number, px: number): void {
		const t = this.theme;
		if (t.extra === "craters") {
			g.ellipse(cx, cy, r * 1.15, r * 0.7).fill({ color: t.detail, alpha: 0.75 });
			g.ellipse(cx, cy + r * 0.12, r * 0.95, r * 0.5).fill({ color: t.bottom, alpha: 0.9 });
			g.ellipse(cx, cy, r * 1.15, r * 0.7).stroke({ width: 1.5 * px, color: INK, alpha: 0.35 });
			return;
		}
		g.ellipse(cx, cy, r * 1.2, r * 0.82).fill(t.detail);
		g.ellipse(cx - r * 0.35, cy - r * 0.3, r * 0.42, r * 0.24).fill({ color: t.detailLight, alpha: 0.85 });
		g.ellipse(cx, cy, r * 1.2, r * 0.82).stroke({ width: 1.5 * px, color: INK, alpha: 0.55 });
	}

	private drawLand(l: LandLayout, px: number): void {
		const t = this.theme;
		// Capsule = straight middle (150..wGeo+150) + half-circle ends of radius 150.
		const W = l.wGeo + 300;
		const H = 300;
		const R = 150;
		const u = this.u;
		const turf = Math.min(H * 0.3, 1.2 * u);

		const body = new Graphics().roundRect(0, 0, W, H, R).fill(this.gradient(t.top, t.bottom));
		const mask = new Graphics().roundRect(0, 0, W, H, R).fill(0xffffff);
		const detail = new Graphics();
		detail.mask = mask;

		// Darker lip along the bottom, like the buttons' 3px lip.
		const lip = Math.min(H * 0.18, 0.85 * u);
		detail.rect(0, H - lip, W, lip).fill({ color: t.bottom, alpha: 0.55 });
		detail.rect(0, H - lip, W, 6 * px).fill({ color: INK, alpha: 0.12 });

		this.landExtras(detail, W, H, turf, px);

		const count = l.size === SIZE_SMALL ? 13 : l.size === SIZE_MEDIUM ? 30 : LAND_PEBBLES.length;
		for (let i = 0; i < count; i++) {
			const [x, y, r0] = LAND_PEBBLES[i];
			const r = Math.min(r0, 42) * 0.8 * (u / 50.7);
			const cx = 150 + x + r;
			const cy = Math.min(H - lip - r, Math.max(turf + r * 1.4, ((y + r) / 300) * H));
			if (cx > R * 0.7 && cx < W - R * 0.7) this.pebble(detail, cx, cy, r, px);
		}

		this.turfBand(detail, 0, W, 0, turf, 1.3 * u);
		detail.stroke({ width: 2.5 * px, color: t.turfShade, alpha: 0.9 });
		if (t.extra === "blades") this.blades(detail, 0, W, 0, turf, px);
		// Gloss line just under the surface (the buttons' inset highlight).
		detail.rect(0, 3 * px, W, 2.5 * px).fill({ color: 0xffffff, alpha: 0.45 });

		const outline = new Graphics().roundRect(0, 0, W, H, R).stroke({ width: OUTLINE_PX * px, color: INK });

		this.view.addChild(body, mask, detail, outline);
	}

	private landExtras(g: Graphics, W: number, H: number, turf: number, px: number): void {
		const t = this.theme;
		if (t.extra === "strata") {
			for (const [frac, alpha] of [
				[0.5, 0.45],
				[0.74, 0.35],
			] as const) {
				const y0 = turf + (H - turf) * frac;
				g.moveTo(0, y0);
				const u = this.u;
				for (let x = 0; x <= W; x += 0.8 * u) g.lineTo(x, y0 + Math.sin(x / (5 * u)) * 0.2 * u + Math.sin(x / (1.9 * u)) * 0.08 * u);
				g.stroke({ width: 4 * px + 0.06 * u, color: t.detail, alpha });
			}
		} else if (t.extra === "ripples") {
			const rnd = mulberry32(0x5a1d);
			const u = this.u;
			for (let x = 140; x < W - 140; x += (2 + rnd() * 2.5) * u) {
				const y = turf + 0.4 * u + rnd() * Math.max(0, H - turf - 1.8 * u);
				const w = (0.8 + rnd() * 1.2) * u;
				g.moveTo(x, y).quadraticCurveTo(x + w / 2, y - 0.25 * u, x + w, y);
				g.stroke({ width: 2.5 * px, color: t.detail, alpha: 0.6 });
			}
		} else if (t.extra === "frost") {
			const rnd = mulberry32(0xf2057);
			const u = this.u;
			for (let x = 160; x < W - 160; x += (1.2 + rnd() * 2.5) * u) {
				const y = turf + 0.4 * u + rnd() * Math.max(0, H - turf - 1.4 * u);
				const r = (0.1 + rnd() * 0.14) * u;
				g.circle(x, y, r).fill({ color: 0xffffff, alpha: 0.75 });
			}
		}
	}

	/** Light grass strokes inside a turf band (x0..x1, top..top+turf). */
	private blades(g: Graphics, x0: number, x1: number, top: number, turf: number, px: number): void {
		const rnd = mulberry32(0x9a55);
		const u = this.u;
		for (let x = x0 + 0.3 * u; x < x1 - 0.3 * u; x += (0.45 + rnd() * 0.55) * u) {
			const h = turf * (0.22 + rnd() * 0.18);
			const y = top + turf * 0.3 + rnd() * turf * 0.18;
			g.moveTo(x, y + h).lineTo(x + (rnd() - 0.5) * 0.2 * u, y);
		}
		g.stroke({ width: 2.5 * px, color: 0xa4ec8d, alpha: 0.8, cap: "round" });
	}

	private drawBox(b: BoxLayout, px: number): void {
		const t = this.theme;
		const { W, H, tx, ty } = b;
		const inner = { x: tx, y: ty, w: W - 2 * tx, h: H - 2 * ty };
		// The wall ring: fill the outer rect, then cut the room out of it.
		const ring = (g: Graphics, fill: FillGradient | number) =>
			g.rect(0, 0, W, H).fill(fill).rect(inner.x, inner.y, inner.w, inner.h).cut();

		const body = ring(new Graphics(), this.gradient(t.top, t.bottom));
		const mask = ring(new Graphics(), 0xffffff);
		const detail = new Graphics();
		detail.mask = mask;

		const u = this.u;
		// Shadow under the ceiling and along the inner walls.
		const shade = Math.min(ty * 0.5, 0.9 * u);
		detail.rect(inner.x, inner.y - shade, inner.w, shade).fill({ color: t.bottom, alpha: 0.5 });
		detail.rect(inner.x - shade * 0.6, inner.y, shade * 0.6, inner.h).fill({ color: t.bottom, alpha: 0.35 });
		detail.rect(inner.x + inner.w, inner.y, shade * 0.6, inner.h).fill({ color: t.bottom, alpha: 0.35 });

		// Pebbles in the walls (fixed seed: same layout every redraw).
		const floorTurf = Math.min(ty * 0.45, 1.2 * u);
		const rnd = mulberry32(0xb0c5 + b.size);
		// About one pebble per 10 square world units of wall.
		const wallArea = (W * H - inner.w * inner.h) / (u * u);
		const target = Math.min(800, Math.round(wallArea / 10));
		const minGap = 1.1 * u;
		const placed: { x: number; y: number }[] = [];
		for (let tries = 0; placed.length < target && tries < target * 30; tries++) {
			const r = (0.18 + rnd() * 0.22) * u;
			const x = r * 1.3 + rnd() * (W - r * 2.6);
			const y = r + rnd() * (H - r * 2);
			const inHole = x > inner.x - r * 1.3 && x < inner.x + inner.w + r * 1.3 && y > inner.y - r && y < inner.y + inner.h + floorTurf + r;
			if (inHole) continue;
			if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < minGap)) continue;
			placed.push({ x, y });
			this.pebble(detail, x, y, r, px);
		}

		// Turf on the floor's walkable top, gloss on it.
		this.turfBand(detail, inner.x, inner.x + inner.w, inner.y + inner.h, floorTurf, 1.3 * u);
		detail.stroke({ width: 2.5 * px, color: t.turfShade, alpha: 0.9 });
		if (t.extra === "blades") this.blades(detail, inner.x, inner.x + inner.w, inner.y + inner.h, floorTurf, px);
		detail.rect(inner.x, inner.y + inner.h + 3 * px, inner.w, 2.5 * px).fill({ color: 0xffffff, alpha: 0.45 });

		const outline = new Graphics()
			.rect(0, 0, W, H)
			.stroke({ width: OUTLINE_PX * px, color: INK })
			.rect(inner.x, inner.y, inner.w, inner.h)
			.stroke({ width: OUTLINE_PX * px, color: INK });

		this.view.addChild(body, mask, detail, outline);
	}

	private clear(): void {
		for (const child of this.view.removeChildren()) child.destroy();
		for (const g of this.gradients) g.destroy();
		this.gradients = [];
		this.drawnScale = 0;
	}

	destroy(): void {
		this.clear();
		this.view.destroy({ children: true });
	}
}
