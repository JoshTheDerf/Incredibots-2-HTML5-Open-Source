// Renderer-only editor grid: lines at every multiple of the grid spacing across
// the viewport, with coordinate labels along the bottom (x) and left (y)
// edges. Shown only while editing — the caller gates `update(..., visible)` on
// the editing phase + the gridEnabled pref.
//
// Follows skyRenderer/groundRenderer conventions: a public `view` Container the
// stage adds ONCE (under the world Draw sprite, so parts render over the grid),
// and an update(...) called each frame from drawFrame.
//
// Snapping (src/ui/snapping.ts) always uses the raw spacing pref; only the DRAWN
// line density adapts: when cells would be smaller than MIN_CELL_PX the drawn
// spacing doubles until they are not.

import { Container, Graphics, Text, TextStyle } from "pixi.js";
import type { CameraState } from "../../core";

const LINE_COLOR = 0x777777;
const LINE_ALPHA = 0.7;
/** Labels per axis, at most. */
const LABELS_PER_AXIS = 10;
/** Distance of the x labels from the bottom edge. */
const BOTTOM_LABEL_INSET = 18;
/** Smallest on-screen cell size before the drawn spacing is coarsened. */
const MIN_CELL_PX = 10;

/** Number of decimals needed to print multiples of `step` exactly. */
function decimalsFor(step: number): number {
	const text = String(step);
	const dot = text.indexOf(".");
	return dot < 0 ? 0 : text.length - dot - 1;
}

/** Grid line positions along one axis: world values + screen coordinates. */
function axisLines(originPx: number, scale: number, step: number, lengthPx: number): { world: number; px: number }[] {
	// Screen x = originPx + world * scale  =>  world range on screen:
	const first = Math.ceil(-originPx / scale / step);
	const last = Math.floor((lengthPx - originPx) / scale / step);
	const out: { world: number; px: number }[] = [];
	for (let k = first; k <= last; k++) out.push({ world: k * step, px: originPx + k * step * scale });
	return out;
}

export class GridRenderer {
	readonly view: Container;
	private readonly graphics: Graphics;
	private readonly xLabels: Text[] = [];
	private readonly yLabels: Text[] = [];
	/** Inputs of the last draw; the grid is redrawn only when they change. */
	private lastKey = "";

	constructor() {
		this.view = new Container();
		this.graphics = new Graphics();
		this.view.addChild(this.graphics);
		const style = new TextStyle({ fontFamily: "Arial", fontSize: 12, fill: LINE_COLOR });
		for (const pool of [this.xLabels, this.yLabels]) {
			for (let i = 0; i < LABELS_PER_AXIS; i++) {
				const t = new Text({ text: "", style });
				t.visible = false;
				t.alpha = LINE_ALPHA;
				this.view.addChild(t);
				pool.push(t);
			}
		}
	}

	/** Redraw the grid for the current camera/viewport. */
	update(camera: CameraState, canvasW: number, canvasH: number, visible: boolean, spacing: number): void {
		this.view.visible = visible;
		if (!visible) return;
		const key = `${camera.scale},${camera.offsetX},${camera.offsetY},${canvasW},${canvasH},${spacing}`;
		if (key === this.lastKey) return;
		this.lastKey = key;

		const scale = camera.scale;
		// Screen position of the world origin (sceneRenderer.worldToScreen).
		const originX = canvasW / 2 - camera.offsetX;
		const originY = canvasH / 2 - camera.offsetY;

		let step = spacing > 0 ? spacing : 2;
		while (step * scale < MIN_CELL_PX) step *= 2;
		const decimals = decimalsFor(step);

		const columns = axisLines(originX, scale, step, canvasW);
		const rows = axisLines(originY, scale, step, canvasH);

		const g = this.graphics;
		g.clear();
		for (const c of columns) {
			g.moveTo(c.px, 0);
			g.lineTo(c.px, canvasH);
		}
		for (const r of rows) {
			g.moveTo(0, r.px);
			g.lineTo(canvasW, r.px);
		}
		g.stroke({ width: 1, color: LINE_COLOR, alpha: LINE_ALPHA });

		this.placeLabels(this.xLabels, columns, step, decimals, (t, px) => {
			t.x = px;
			t.y = Math.round(canvasH - BOTTOM_LABEL_INSET);
		});
		this.placeLabels(this.yLabels, rows, step, decimals, (t, px) => {
			t.x = 0;
			t.y = px;
		});
	}

	/**
	 * Label every n-th line, choosing n so at most LABELS_PER_AXIS labels show
	 * and labelled lines sit on multiples of n*step (so labels don't jump around
	 * while panning).
	 */
	private placeLabels(
		pool: Text[],
		lines: { world: number; px: number }[],
		step: number,
		decimals: number,
		position: (t: Text, px: number) => void,
	): void {
		const every = Math.max(1, Math.ceil(lines.length / LABELS_PER_AXIS));
		let used = 0;
		for (const line of lines) {
			if (used >= pool.length) break;
			if (Math.round(line.world / step) % every !== 0) continue;
			const t = pool[used++];
			t.text = line.world.toFixed(decimals);
			t.visible = true;
			position(t, line.px);
		}
		for (let i = used; i < pool.length; i++) pool[i].visible = false;
	}

	destroy(): void {
		this.view.destroy({ children: true });
	}
}
