// Renderer-only sky / background — a faithful port of src/Game/Graphics/Sky.ts.
//
// Sky.ts is coupled to the legacy Controller (it calls cont.addChild /
// World2ScreenX / GetPhysScale / IsPaused / GetMinX etc.). Rather than construct a fake
// Controller adapter, this module replicates Sky.ts's EXACT constants and
// cloud/star math against the GameCore sandbox state + camera, painting into a
// Pixi Container that GameCanvas mounts BEHIND the world (Draw) sprite.
//
// It is deliberately renderer-local: the cosmetic cloud/star randomness
// (Math.random at build time — Sky.ts:62-102) never enters the deterministic
// sim / replay (spec §7.5). The core knows nothing about this.

import { Container, Graphics, GraphicsContext, Sprite } from "pixi.js";
import { Gradient } from "../../Game/Graphics/Gradient";
import { Util } from "../../General/Util";
import type { CameraState, SandboxState } from "../../core";
import { worldToScreenX as w2sX, worldToScreenY as w2sY } from "./sceneRenderer";

// Ten procedural cloud shapes, drawn with Pixi Graphics (Botsmith ships no
// cloud bitmaps). Each variant has a nominal pixel size at the reference zoom
// (scale 90), so on-screen sizes keep the same ballpark as the classic sky.
const CLOUD_SIZES: readonly [number, number][] = [
	[320, 116], [240, 112], [180, 92], [240, 120], [186, 72],
	[340, 128], [222, 76], [494, 140], [398, 132], [754, 224],
];

/** Tiny deterministic PRNG so each variant always has the same silhouette. */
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

/**
 * A flat-bottomed cumulus: a row of overlapping puffs (bigger in the middle)
 * over a rounded base, with a soft blue under-shadow. Drawn in local space
 * (0..w, 0..h).
 */
function buildCloudContext(variant: number): GraphicsContext {
	const [w, h] = CLOUD_SIZES[variant];
	const rnd = mulberry32(0x5eed + variant * 977);
	const base = h * 0.3; // height of the flat base band
	const puffs: { x: number; y: number; r: number }[] = [];
	const n = 3 + Math.round((w / h) * 1.2 + rnd() * 2);
	for (let i = 0; i < n; i++) {
		const u = (i + 0.5) / n; // 0..1 across the cloud
		const bulge = Math.sin(u * Math.PI); // tallest in the middle
		const r = h * (0.22 + 0.26 * bulge + rnd() * 0.08);
		const x = w * (0.1 + 0.8 * u) + (rnd() - 0.5) * w * 0.05;
		const y = h - base - r * 0.55 + (rnd() - 0.5) * h * 0.06;
		puffs.push({ x, y, r });
	}
	const ctx = new GraphicsContext();
	const draw = (dy: number) => {
		ctx.roundRect(w * 0.05, h - base + dy - base * 0.5, w * 0.9, base, base / 2);
		for (const p of puffs) ctx.circle(p.x, p.y + dy, p.r);
	};
	draw(h * 0.06);
	ctx.fill({ color: 0xc8dcf2, alpha: 0.9 });
	draw(0);
	ctx.fill({ color: 0xffffff, alpha: 0.97 });
	return ctx;
}

let cloudContexts: GraphicsContext[] | null = null;
/** Shared (lazily built, never destroyed) cloud geometry, one per variant. */
function getCloudContexts(): GraphicsContext[] {
	if (!cloudContexts) cloudContexts = CLOUD_SIZES.map((_, i) => buildCloudContext(i));
	return cloudContexts;
}

// Gradient stops indexed by background type 0-5 (Sky.ts:10-25).
const TOP_COLOURS = ["#43B0F7", "#171717", "#292935", "#22243C", "#BE4A3C", "#4790EC"];
const BOTTOM_COLOURS = ["#8ACEF7", "#353738", "#48475F", "#40457E", "#EB7A76", "#EC8D66"];

const BACKGROUND_SOLID_COLOUR = 6;

export class SkyRenderer {
	/** The container GameCanvas mounts behind the Draw sprite. */
	public readonly view: Container = new Container();

	private skyType = -1;
	private numClouds = 0;
	private gradient: Sprite | null = null;
	// type 0 (SKY): per-cloud graphics + parallel position/velocity arrays (Sky.ts).
	private clouds: Graphics[] = [];
	private cloudSizes: [number, number][] = [];
	private cloudPositions: { x: number; y: number }[] = [];
	private cloudVelocities: number[] = [];
	// type 1 (SPACE): a single Graphics of stars.
	private starsGfx: Graphics | null = null;

	// Cache the sandbox key we built for so rebuilds only happen on change.
	private builtKey = "";

	/** Kept for API compatibility: clouds are procedural, nothing to load. */
	async preload(): Promise<void> {}

	/**
	 * (Re)build the sky for the given sandbox settings + bounds. Cheap no-op if
	 * the relevant settings are unchanged. Mirrors Sky's constructor (Sky.ts:38).
	 */
	build(sandbox: SandboxState): void {
		const key = [
			sandbox.background,
			sandbox.backgroundR,
			sandbox.backgroundG,
			sandbox.backgroundB,
			sandbox.bounds.minX,
			sandbox.bounds.maxX,
		].join(",");
		if (key === this.builtKey) return;
		this.builtKey = key;

		this.clear();

		const type = sandbox.background;
		this.skyType = type;

		// --- gradient (Sky.ts:44-54) — 800x600 sprite, top->bottom colours ---
		const stops =
			type === BACKGROUND_SOLID_COLOUR
				? [
						Util.HexColourString(sandbox.backgroundR, sandbox.backgroundG, sandbox.backgroundB),
						Util.HexColourString(sandbox.backgroundR, sandbox.backgroundG, sandbox.backgroundB),
				  ]
				: [TOP_COLOURS[type] ?? TOP_COLOURS[0], BOTTOM_COLOURS[type] ?? BOTTOM_COLOURS[0]];
		const grad = new Sprite(Gradient.getLinearGradientTexture(stops));
		grad.position.set(0, 0);
		grad.width = 800;
		grad.height = 600;
		this.gradient = grad;
		this.view.addChild(grad);

		const minX = sandbox.bounds.minX;
		const maxX = sandbox.bounds.maxX;

		this.numClouds = 0;
		if (type === 0) {
			// Clouds (Sky.ts:60-82): numClouds = min((maxX-minX)/10, 15).
			this.numClouds = Math.min((maxX - minX) / 10.0, 15);
			for (let i = 0; i < this.numClouds; i++) {
				const rand = Math.floor(Math.random() * 10);
				const variant = rand >= 9 ? 9 : rand;
				const cloud = new Graphics(getCloudContexts()[variant]);
				this.view.addChild(cloud);
				this.clouds.push(cloud);
				this.cloudSizes.push(CLOUD_SIZES[variant] as [number, number]);
				this.cloudPositions.push({
					x: Util.RangedRandom(minX - 5, maxX + 5),
					y: Util.RangedRandom(-15, 6),
				});
				// leftward per-frame velocity (Sky.ts:81).
				this.cloudVelocities.push((3 * Math.random()) / 120.0 + 1.0 / 120.0);
			}
		} else if (type === 1) {
			// Stars (Sky.ts:83-107). numClouds is reused as the STAR COUNT here.
			const worldSize = maxX - minX + 10;
			this.numClouds = (maxX - minX) * 10;
			const stars = new Graphics();
			for (let i = 0; i < this.numClouds; i++) {
				const px = Util.RangedRandom(0, worldSize * 90);
				const py = Util.RangedRandom(0, worldSize * 90);
				const r = Util.RangedRandom(2, 6);
				this.cloudPositions.push({ x: px, y: py });
				this.cloudVelocities.push(0);
				stars.circle(px, py, r);
			}
			stars.fill(0xaec9da);
			this.starsGfx = stars;
			this.view.addChild(stars);
		}
	}

	/**
	 * Per-frame reposition/rescale + cloud drift, faithful to Sky.Update
	 * (Sky.ts:111-141). `paused` mirrors !IsPaused() gating of the drift.
	 */
	update(cam: CameraState, bounds: SandboxState["bounds"], canvasW: number, canvasH: number, paused: boolean): void {
		// The gradient is a full-screen background: it's built once (keyed by the
		// sandbox settings) at a nominal size, but the canvas is now full-bleed and
		// resizes, so stretch the gradient to the LIVE canvas size each frame.
		// Without this it stays at its build-time 800x600 and leaves a gray band on
		// the right/bottom of a larger canvas.
		if (this.gradient) {
			this.gradient.width = canvasW;
			this.gradient.height = canvasH;
		}
		if (this.skyType === 0) {
			for (let i = 0; i < this.clouds.length; i++) {
				const c = this.clouds[i];
				// Rescale with zoom (Sky.ts:115-116): nominal size * scale / 90.
				const k = cam.scale / 90;
				c.scale.set(k);
				const cw = this.cloudSizes[i][0] * k;
				const ch = this.cloudSizes[i][1] * k;
				if (!paused) {
					this.cloudPositions[i].x -= this.cloudVelocities[i];
					if (this.cloudPositions[i].x < bounds.minX - 5) this.cloudPositions[i].x = bounds.maxX + 5;
				}
				c.x = w2sX(this.cloudPositions[i].x, cam, canvasW) - cw / 2;
				c.y = w2sY(this.cloudPositions[i].y, cam, canvasH) - ch / 2;
			}
		} else if (this.skyType === 1 && this.starsGfx) {
			// Stars scale + anchor to (minX-5, minY-5) (Sky.ts:118-122, 137-138).
			const w = w2sX(bounds.maxX + 5, cam, canvasW) - w2sX(bounds.minX - 5, cam, canvasW);
			this.starsGfx.width = w;
			this.starsGfx.height = w;
			this.starsGfx.x = w2sX(bounds.minX - 5, cam, canvasW);
			this.starsGfx.y = w2sY(bounds.minY - 5, cam, canvasH);
		}
	}

	private clear(): void {
		// Destroy what this renderer OWNS, not just detach it. The gradient's
		// canvas-backed texture is created fresh per build() (Gradient.
		// getLinearGradientTexture), so it must die with the sprite or every
		// background change leaks a GPU texture. Cloud Graphics SHARE the module's
		// cloud contexts, so destroy them without their context; the stars
		// Graphics owns its geometry.
		this.gradient?.destroy({ texture: true, textureSource: true });
		for (const c of this.clouds) c.destroy({ context: false });
		this.starsGfx?.destroy();
		this.view.removeChildren();
		this.gradient = null;
		this.clouds = [];
		this.cloudSizes = [];
		this.cloudPositions = [];
		this.cloudVelocities = [];
		this.starsGfx = null;
		this.numClouds = 0;
	}

	destroy(): void {
		this.clear();
		this.view.destroy({ children: true });
	}
}
