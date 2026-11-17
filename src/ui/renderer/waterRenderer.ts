// Renderer-only water layer. The physics lives in src/core/waterSystem.ts and
// src/core/physics/fluid.ts; this module only reads GameState (the sandbox
// water settings + the live surface read-model) and paints a translucent fill
// from the surface down to the bottom of the canvas.
//
// LAYERING: the water is drawn IN FRONT of the parts so submerged parts show
// through the fill tinted by the water colour. GameCanvas adds this view
// directly after the world Draw sprite (above parts, below the marquee overlay).
//
// Surface geometry (y-down world coords):
// - tide / still water: the plane dot((normalX, -1), p) = offset is the line
//   worldY(x) = normalX * x - offset. With screenX = worldX*scale - drawXOff and
//   screenY = worldY*scale - drawYOff that is
//     screenY(sx) = normalX * (sx + drawXOff) - offset*scale - drawYOff.
// - wave train: the level surface raised by fluid.waveHeightAt (the same
//   function the physics uses), sampled every WAVE_SAMPLE_PX across the canvas.
// While editing (no live read-model) a level surface at water.height is drawn.

import { Container, Graphics } from "pixi.js";
import type { CameraState, WaterState, WaterSurfaceState } from "../../core";
import { waveHeightAt } from "../../core/physics/fluid";

/** Sample spacing (px) for the wave-profile polyline. */
const WAVE_SAMPLE_PX = 8;

export class WaterRenderer {
	readonly view: Container;
	private readonly graphics: Graphics;

	constructor() {
		this.view = new Container();
		this.graphics = new Graphics();
		this.view.addChild(this.graphics);
	}

	/**
	 * Redraw for the current frame.
	 * @param camera  the same camera drawFrame feeds Draw.
	 * @param canvasW/canvasH  CSS-pixel canvas size.
	 * @param water  the sandbox water settings (GameState.sandbox.water).
	 * @param live   the live surface read-model (GameState.water); null while
	 *               editing — a static surface at water.height is drawn then.
	 */
	update(camera: CameraState, canvasW: number, canvasH: number, water: WaterState, live: WaterSurfaceState | null): void {
		const g = this.graphics;
		g.clear();
		if (!water.enabled || water.opacity <= 0) return;

		const scale = camera.scale;
		const drawXOff = camera.offsetX - canvasW / 2;
		const drawYOff = camera.offsetY - canvasH / 2;
		const offset = live ? live.offset : -water.height;
		const normalX = live ? live.normalX : 0;
		const alpha = Math.min(255, water.opacity) / 255;

		if (live && live.waves.length > 0) {
			const surfaceY = (sx: number): number => {
				const worldX = (sx + drawXOff) / scale;
				const worldY = -(offset + waveHeightAt(live.waves, worldX));
				return worldY * scale - drawYOff;
			};
			g.moveTo(0, surfaceY(0));
			for (let sx = WAVE_SAMPLE_PX; sx <= canvasW + WAVE_SAMPLE_PX; sx += WAVE_SAMPLE_PX) {
				const x = Math.min(sx, canvasW);
				g.lineTo(x, surfaceY(x));
			}
		} else {
			let yLeft = normalX * drawXOff - offset * scale - drawYOff;
			let yRight = normalX * (canvasW + drawXOff) - offset * scale - drawYOff;
			// Surface entirely below the view: nothing to draw.
			if (yLeft > canvasH && yRight > canvasH) return;
			// Surface entirely above the view: the whole view is underwater.
			if (yLeft < 0 && yRight < 0) yLeft = yRight = 0;
			g.moveTo(0, yLeft);
			g.lineTo(canvasW, yRight);
		}
		g.lineTo(canvasW, canvasH);
		g.lineTo(0, canvasH);
		g.closePath();
		g.fill({ color: water.color, alpha });
	}

	destroy(): void {
		this.view.destroy({ children: true });
	}
}
