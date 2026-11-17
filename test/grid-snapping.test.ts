// Draw-gesture snapping helpers (src/ui/snapping.ts): grid quantization
// round(v / spacing) * spacing, and how it composes with the Shift-modifier
// helpers. Pure math only — the grid renderer is covered by the typecheck.

import { describe, expect, it } from "vitest";
import {
	clampTriangleApex,
	snapAngle15,
	snapPointToGrid,
	snapToGrid,
	snapTriangleApex,
	squareDrag,
} from "../src/ui/snapping";

describe("snapToGrid", () => {
	it("rounds to the nearest multiple of the default spacing (2)", () => {
		expect(snapToGrid(0, 2)).toBe(0);
		expect(snapToGrid(0.9, 2)).toBe(0);
		expect(snapToGrid(1.0, 2)).toBe(2); // Math.round halfway rounds up
		expect(snapToGrid(2.9, 2)).toBe(2);
		expect(snapToGrid(3.1, 2)).toBe(4);
		expect(snapToGrid(-0.9, 2)).toBe(-0);
		expect(snapToGrid(-1.1, 2)).toBe(-2);
		expect(snapToGrid(-2.9, 2)).toBe(-2);
	});

	it("quantizes at several spacings", () => {
		expect(snapToGrid(0.74, 0.5)).toBeCloseTo(0.5, 10);
		expect(snapToGrid(0.76, 0.5)).toBeCloseTo(1.0, 10);
		expect(snapToGrid(3.49, 1)).toBe(3);
		expect(snapToGrid(3.51, 1)).toBe(4);
		expect(snapToGrid(9.9, 4)).toBe(8);
		expect(snapToGrid(10.1, 4)).toBe(12);
		expect(snapToGrid(11.9, 8)).toBe(8);
		expect(snapToGrid(12.1, 8)).toBe(16);
	});

	it("returns points already on the grid unchanged", () => {
		for (const spacing of [0.5, 1, 2, 4]) {
			for (let k = -5; k <= 5; k++) {
				expect(snapToGrid(k * spacing, spacing)).toBeCloseTo(k * spacing, 10);
			}
		}
	});

	it("is idempotent (snapping a snapped value is a no-op)", () => {
		for (const spacing of [0.5, 1, 2, 4, 8]) {
			for (const v of [-7.3, -0.1, 0.4, 1.9, 123.456]) {
				const once = snapToGrid(v, spacing);
				expect(snapToGrid(once, spacing)).toBeCloseTo(once, 10);
			}
		}
	});

	it("is a pass-through for non-positive or non-finite spacing (snap disabled)", () => {
		expect(snapToGrid(3.7, 0)).toBe(3.7);
		expect(snapToGrid(3.7, -2)).toBe(3.7);
		expect(snapToGrid(3.7, NaN)).toBe(3.7);
	});

	it("world-space snapping is zoom-independent (same world result at any camera scale)", () => {
		// Snapping happens in WORLD units before dispatch; the camera scale (zoom,
		// 12..75 in GameCore) only affects rendering. Simulate the funnel: a screen
		// point converted at several zooms must snap to the same world grid node.
		const worldX = 5.3;
		for (const scale of [12, 30, 75]) {
			const screen = worldX * scale; // trivial camera at origin
			const world = screen / scale;
			expect(snapToGrid(world, 2)).toBe(6);
		}
	});
});

describe("snapPointToGrid", () => {
	it("snaps each axis independently", () => {
		expect(snapPointToGrid(2.9, -1.2, 2)).toEqual([2, -2]);
		expect(snapPointToGrid(0.3, 0.3, 0.5)).toEqual([0.5, 0.5]);
	});
});

describe("composition with existing gesture helpers", () => {
	it("squareDrag on grid-snapped deltas stays on the grid", () => {
		// In resolveCreateCurrent the grid snap runs FIRST, then the Shift square
		// restriction. Both anchor and cursor being grid-quantized means the
		// (dx,dy) are grid multiples, and squareDrag only ever copies one
		// extent's magnitude into the other — so the corrected corner is still a
		// grid intersection.
		const spacing = 2;
		const anchor = snapPointToGrid(4.1, -2.2, spacing); // [4, -2]
		const cursor = snapPointToGrid(9.8, 1.4, spacing); // [10, 2]
		const [dx, dy] = squareDrag(cursor[0] - anchor[0], cursor[1] - anchor[1]);
		const corner = [anchor[0] + dx, anchor[1] + dy];
		expect(snapToGrid(corner[0], spacing)).toBeCloseTo(corner[0], 10);
		expect(snapToGrid(corner[1], spacing)).toBeCloseTo(corner[1], 10);
	});

	it("incremental drag deltas between snapped cursor points are whole grid steps", () => {
		// The drag gesture quantizes the cursor each move and dispatches the delta
		// from the previous quantized point — every delta is a grid multiple, so a
		// part keeps its offset relative to the grid across the whole drag.
		const spacing = 0.5;
		const path = [
			{ x: 1.13, y: 2.02 },
			{ x: 1.38, y: 2.31 },
			{ x: 2.9, y: 4.75 },
			{ x: -0.2, y: 0.1 },
		];
		let last = snapPointToGrid(path[0].x, path[0].y, spacing);
		for (let i = 1; i < path.length; i++) {
			const cur = snapPointToGrid(path[i].x, path[i].y, spacing);
			const dx = cur[0] - last[0];
			const dy = cur[1] - last[1];
			expect(Math.abs((dx / spacing) % 1)).toBeCloseTo(0, 10);
			expect(Math.abs((dy / spacing) % 1)).toBeCloseTo(0, 10);
			last = cur;
		}
	});
});

describe("shape modifiers", () => {
	it("squareDrag keeps each sign and takes the smaller extent", () => {
		expect(squareDrag(2, 5)).toEqual([2, 2]);
		expect(squareDrag(-2, -5)).toEqual([-2, -2]);
		expect(squareDrag(6, -3)).toEqual([3, -3]);
		expect(squareDrag(0, 4)).toEqual([0, 0]);
	});

	it("snapAngle15 keeps the distance and lands on a 15 degree multiple", () => {
		const [x, y] = snapAngle15(10 * Math.cos(0.3), 10 * Math.sin(0.3), 0, 0);
		expect(Math.hypot(x, y)).toBeCloseTo(10, 10);
		expect(Math.atan2(y, x)).toBeCloseTo(Math.PI / 12, 10);
	});

	const limits = { maxSide: 10, minSide: 0.1, minAngle: (5 * Math.PI) / 180 };

	it("clampTriangleApex leaves a legal apex alone and pulls an oversized one in", () => {
		expect(clampTriangleApex([0, -3], [-1, 0], [1, 0], limits)).toEqual([0, -3]);
		const [x, y] = clampTriangleApex([0, -50], [-1, 0], [1, 0], limits);
		expect(x).toBeCloseTo(0, 10);
		expect(Math.hypot(x + 1, y)).toBeLessThanOrEqual(10 + 1e-9);
		expect(Math.hypot(x + 1, y)).toBeGreaterThan(9.9);
	});

	it("snapTriangleApex builds equilateral, right and isosceles triangles", () => {
		const opts = { ...limits, equilateral: false, snapCommonHeights: false };
		const [ex, ey] = snapTriangleApex([0.1, -1], [-1, 0], [1, 0], { ...opts, equilateral: true });
		expect(Math.hypot(ex + 1, ey)).toBeCloseTo(2, 10);
		expect(Math.hypot(ex - 1, ey)).toBeCloseTo(2, 10);
		// Cursor straight above v1 -> right angle at v1.
		expect(snapTriangleApex([-1, -3], [-1, 0], [1, 0], opts)).toEqual([-1, -3]);
		// Cursor near the middle -> isosceles apex on the perpendicular bisector.
		const [ix, iy] = snapTriangleApex([0.2, -4], [-1, 0], [1, 0], opts);
		expect(ix).toBeCloseTo(0, 10);
		expect(iy).toBeCloseTo(-4, 10);
		// Common-height snap: height within 0.5 of base*sqrt(3) snaps to it.
		const [, sy] = snapTriangleApex([-1, -3.3], [-1, 0], [1, 0], { ...opts, snapCommonHeights: true });
		expect(sy).toBeCloseTo(-2 * Math.sqrt(3), 10);
	});
});
