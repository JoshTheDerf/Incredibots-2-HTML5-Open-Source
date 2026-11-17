// Pure draw-gesture snapping helpers. They resolve the FINAL geometry of a draw
// gesture in the UI before it enters GameCore.dispatch, so the core stays
// modifier-agnostic (only final coordinates are sent).
//
//   snapToGrid / snapPointToGrid   grid quantization
//   squareDrag                     Shift + rectangle drag -> square
//   snapAngle15                    Shift + line drag -> 15 degree steps
//   clampTriangleApex              keep a triangle legal while placing its apex
//   snapTriangleApex               Shift + apex -> right / isosceles / equilateral

type Point = [x: number, y: number];

/** Snap a value to the nearest multiple of `spacing`; a non-positive spacing disables snapping. */
export function snapToGrid(v: number, spacing: number): number {
	if (!(spacing > 0)) return v;
	return Math.round(v / spacing) * spacing;
}

/** Snap a point to the nearest grid intersection. */
export function snapPointToGrid(x: number, y: number, spacing: number): Point {
	return [snapToGrid(x, spacing), snapToGrid(y, spacing)];
}

/**
 * Turn a rectangle drag (dx, dy) into a square: both extents take the smaller
 * magnitude, each keeping its own sign.
 */
export function squareDrag(dx: number, dy: number): Point {
	const side = Math.min(Math.abs(dx), Math.abs(dy));
	return [Math.sign(dx) * side || 0, Math.sign(dy) * side || 0];
}

/** Rotate (x, y) about (cx, cy) to the nearest multiple of 15 degrees, keeping its distance. */
export function snapAngle15(x: number, y: number, cx: number, cy: number): Point {
	const step = Math.PI / 12;
	const r = Math.hypot(x - cx, y - cy);
	const a = Math.round(Math.atan2(y - cy, x - cx) / step) * step;
	return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

/** Side-length / angle limits a triangle must satisfy. */
export interface TriangleLimits {
	maxSide: number;
	minSide: number;
	/** Smallest allowed interior angle (radians); <= 0 disables the check. */
	minAngle: number;
}

/** Interior angle at vertex `a` of triangle (a, b, c). */
function angleAt(a: Point, b: Point, c: Point): number {
	const ux = b[0] - a[0];
	const uy = b[1] - a[1];
	const vx = c[0] - a[0];
	const vy = c[1] - a[1];
	const denom = Math.hypot(ux, uy) * Math.hypot(vx, vy);
	if (denom === 0) return 0;
	return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / denom)));
}

function triangleFits(apex: Point, v1: Point, v2: Point, lim: TriangleLimits, checkMinimums: boolean): boolean {
	const d1 = Math.hypot(apex[0] - v1[0], apex[1] - v1[1]);
	const d2 = Math.hypot(apex[0] - v2[0], apex[1] - v2[1]);
	if (d1 > lim.maxSide || d2 > lim.maxSide) return false;
	if (lim.minAngle > 0 && angleAt(apex, v1, v2) < lim.minAngle) return false;
	if (!checkMinimums) return true;
	if (d1 < lim.minSide || d2 < lim.minSide) return false;
	return lim.minAngle <= 0 || (angleAt(v1, v2, apex) >= lim.minAngle && angleAt(v2, v1, apex) >= lim.minAngle);
}

/**
 * Clamp a triangle apex so the triangle with base (v1, v2) is legal, moving the
 * apex towards the base midpoint as little as possible. Gives the LARGEST legal
 * triangle in the cursor's direction. If no point on that line satisfies every
 * limit, the apex is only pulled in far enough to respect the maximum side and
 * the apex angle (GameCore still validates the final shape).
 */
export function clampTriangleApex(apex: Point, v1: Point, v2: Point, lim: TriangleLimits): Point {
	const mx = (v1[0] + v2[0]) / 2;
	const my = (v1[1] + v2[1]) / 2;
	const at = (t: number): Point => [mx + (apex[0] - mx) * t, my + (apex[1] - my) * t];
	if (triangleFits(apex, v1, v2, lim, true)) return apex;

	const STEPS = 400;
	for (let i = STEPS - 1; i > 0; i--) {
		const p = at(i / STEPS);
		if (triangleFits(p, v1, v2, lim, true)) return p;
	}
	// Fallback: largest t meeting only the upper limits (monotone towards t=0).
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 40; i++) {
		const mid = (lo + hi) / 2;
		if (triangleFits(at(mid), v1, v2, lim, false)) lo = mid;
		else hi = mid;
	}
	return at(lo);
}

/** Options for snapTriangleApex. */
export interface ApexSnapOptions extends TriangleLimits {
	/** Force an equilateral triangle. */
	equilateral: boolean;
	/** Snap right triangles to the common heights base*sqrt(3), base, base/sqrt(3). */
	snapCommonHeights: boolean;
}

/** Snap distance (world units) for the common right-triangle heights. */
const COMMON_HEIGHT_WINDOW = 0.5;

/**
 * Constrain the apex onto a perpendicular of the base: erected at v1 or v2
 * (a right triangle) or at the midpoint (isosceles), whichever direction is
 * closest to the cursor. The height is the cursor's distance from the base
 * line, clamped to the limits.
 */
export function snapTriangleApex(cursor: Point, v1: Point, v2: Point, opt: ApexSnapOptions): Point {
	const bx = v2[0] - v1[0];
	const by = v2[1] - v1[1];
	const base = Math.hypot(bx, by);
	if (base === 0) return cursor;
	// Unit normal pointing to the cursor's side of the base.
	let nx = -by / base;
	let ny = bx / base;
	if ((cursor[0] - v1[0]) * nx + (cursor[1] - v1[1]) * ny < 0) {
		nx = -nx;
		ny = -ny;
	}
	const mid: Point = [(v1[0] + v2[0]) / 2, (v1[1] + v2[1]) / 2];
	const along = (from: Point, h: number): Point => [from[0] + nx * h, from[1] + ny * h];

	if (opt.equilateral) return along(mid, base * Math.sin(Math.PI / 3));

	// Anchor whose perpendicular points most directly at the cursor.
	const anchors: Point[] = [v1, v2, mid];
	let anchor = mid;
	let bestCos = -Infinity;
	for (const a of anchors) {
		const dx = cursor[0] - a[0];
		const dy = cursor[1] - a[1];
		const len = Math.hypot(dx, dy);
		const cos = len === 0 ? 1 : (dx * nx + dy * ny) / len;
		if (cos > bestCos) {
			bestCos = cos;
			anchor = a;
		}
	}
	let h = Math.abs((cursor[0] - v1[0]) * nx + (cursor[1] - v1[1]) * ny);

	if (anchor !== mid) {
		// Right triangle: legs `base` and `h`, hypotenuse sqrt(base² + h²).
		const hyp = (height: number) => Math.hypot(base, height);
		if (opt.snapCommonHeights) {
			for (const common of [base * Math.sqrt(3), base, base / Math.sqrt(3)]) {
				const c = hyp(common);
				if (Math.abs(h - common) < COMMON_HEIGHT_WINDOW && c <= opt.maxSide && c >= opt.minSide) {
					return along(anchor, common);
				}
			}
		}
		if (hyp(h) > opt.maxSide) h = Math.sqrt(Math.max(0, opt.maxSide * opt.maxSide - base * base));
		if (h < opt.minSide) h = opt.minSide;
		if (opt.minAngle > 0 && h < base && Math.atan2(h, base) < opt.minAngle) h = base * Math.tan(opt.minAngle);
		return along(anchor, h);
	}

	// Isosceles: equal sides sqrt(h² + (base/2)²).
	const half = base / 2;
	const side = Math.hypot(h, half);
	if (side > opt.maxSide) h = Math.sqrt(Math.max(0, opt.maxSide * opt.maxSide - half * half));
	else if (side < opt.minSide) h = Math.sqrt(Math.max(0, opt.minSide * opt.minSide - half * half));
	if (opt.minAngle > 0) {
		// Base angles atan(h / half) and apex angle 2·atan(half / h) must both reach minAngle.
		h = Math.max(h, half * Math.tan(opt.minAngle));
		h = Math.min(h, half / Math.tan(opt.minAngle / 2));
	}
	return along(mid, h);
}
