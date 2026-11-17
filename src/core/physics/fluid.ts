// Engine-agnostic fluid model shared by every physics backend.
//
// Two independent pieces:
//
//  1. FluidSurface — the animated water surface. A sandbox's water is either
//     TIDAL (one flat plane whose height and tilt follow caller-supplied
//     functions of elapsed sim time) or a WAVE TRAIN (a level plane disturbed by
//     crests that are emitted at x = 0 and travel towards +x). Each physics step
//     the backend calls advance(dt), then asks planeAt(x) for the plane a body
//     centred at x should be tested against. For waves that plane is the tangent
//     of the disturbed surface at x, so a body riding a crest is lifted and
//     tipped by it.
//
//  2. applyFluidLoads — the force law. Given the total area of a body that lies
//     below the plane and the centroid of that area, it applies
//       buoyancy      = -gravity * density * area        at the centroid
//       linear drag   = -linearDrag * area * v(centroid) at the centroid
//       angular drag  = -(I / m) * area * omega * angularDrag  (a torque)
//
// How a backend measures "area below the plane" is engine-specific: the two
// Box2DFlash engines use their shapes' ComputeSubmergedArea, while engines that
// only expose raw geometry use circleSubmersion / polygonSubmersion below.
//
// Conventions: world +y points DOWN. A plane is {nx, ny, offset} with a unit
// normal pointing OUT of the fluid; a point p is wet when
// nx*p.x + ny*p.y < offset. The level surface at height h is therefore
// {0, -1, -h}: water occupies y > h.
//
// Node-clean and dependency-free (no engine imports).

import {
	WATER_TYPE_WAVE,
	type WaterControllerDef,
	type WaterSurfaceReadback,
} from "./PhysicsBackend";

/** A wet/dry dividing plane: unit normal (nx, ny) out of the fluid, and offset. */
export interface SurfacePlane {
	nx: number;
	ny: number;
	offset: number;
}

/** Submerged area and the world centroid of that area. */
export interface Submersion {
	area: number;
	cx: number;
	cy: number;
}

// --- wave train -------------------------------------------------------------

/** Shape of a single crest's height profile across its width. */
export type WaveProfile = "sin" | "cos";

/** One travelling crest. */
export interface TravellingWave {
	/** Centre x (world units). */
	x: number;
	/** Peak height (world units). */
	amplitude: number;
	/** Full width of the disturbance (world units). */
	width: number;
	/** Travel speed (world units per second; positive = towards +x). */
	speed: number;
	/** Amplitude lost per second. */
	decay: number;
	profile: WaveProfile;
}

/**
 * The wave train every wave-type sandbox uses: a crest one world unit high and
 * five wide, emitted at x = 0 once per wavelength and travelling right at six
 * world units per second without decaying.
 */
const WAVE_TEMPLATE: TravellingWave = {
	x: 0,
	amplitude: 1,
	width: 5,
	speed: 6,
	decay: 0,
	profile: "sin",
};

/** Crests further than this from the emitter are dropped (they never decay). */
const MAX_WAVE_TRAVEL = 2000;

/** Steepest surface slope a crest may impose on a body's plane. */
const MAX_WAVE_SLOPE = 1;

/** Height of one crest at horizontal distance `d` from its centre. */
function crestHeight(w: TravellingWave, d: number): number {
	const half = w.width / 2;
	if (d <= -half || d >= half) return 0;
	const phase = (2 * Math.PI * d) / w.width;
	return w.profile === "cos" ? w.amplitude * (1 + Math.cos(phase)) : w.amplitude * Math.sin(phase);
}

/** d(height)/dx of one crest at distance `d` from its centre. */
function crestSlope(w: TravellingWave, d: number): number {
	const half = w.width / 2;
	if (d <= -half || d >= half) return 0;
	const k = (2 * Math.PI) / w.width;
	const phase = k * d;
	return w.profile === "cos" ? -w.amplitude * k * Math.sin(phase) : w.amplitude * k * Math.cos(phase);
}

/**
 * Summed crest height at world x for a set of waves (positive = surface raised).
 * Exported so the renderer draws exactly the surface the physics uses.
 */
export function waveHeightAt(
	waves: ReadonlyArray<{ x: number; amplitude: number; width: number; fn: WaveProfile }>,
	x: number,
): number {
	let h = 0;
	for (const w of waves) {
		h += crestHeight({ x: w.x, amplitude: w.amplitude, width: w.width, speed: 0, decay: 0, profile: w.fn }, x - w.x);
	}
	return h;
}

// --- surface ----------------------------------------------------------------

/**
 * The animated water surface for one sandbox. Owned by a backend's water
 * controller; advance() once per physics step, before applying any forces.
 */
export class FluidSurface {
	readonly def: WaterControllerDef;
	readonly isWaveTrain: boolean;
	/** Elapsed sim time (seconds) as of the most recent advance(). */
	private elapsed = 0;
	private started = false;
	/** Current tidal plane, in the un-normalized (normalX, -1) form. */
	private tideOffset: number;
	private tideNormalX = 0;
	/** Live crests (wave train only). */
	readonly waves: TravellingWave[] = [];
	/** Distance travelled since the last crest was emitted. */
	private travelSinceEmit: number;

	constructor(def: WaterControllerDef) {
		this.def = def;
		this.isWaveTrain = def.type === WATER_TYPE_WAVE;
		this.tideOffset = def.surfaceOffset;
		// Start "due" so the first crest appears on the first step.
		this.travelSinceEmit = WAVE_TEMPLATE.width;
	}

	/** Advance the animation by one physics step of `dt` seconds. */
	advance(dt: number): void {
		// The surface used for a step is evaluated at the time the step BEGINS,
		// so the very first step sees the un-animated surface (t = 0).
		if (this.started) this.elapsed += dt;
		this.started = true;
		if (this.isWaveTrain) this.advanceWaves(dt);
		else this.updateTide();
	}

	private updateTide(): void {
		const t = this.elapsed;
		const { tideFunc, normalXFunc, surfaceOffset } = this.def;
		this.tideOffset = surfaceOffset + (tideFunc ? tideFunc(t) : 0);
		this.tideNormalX = normalXFunc ? normalXFunc(t) : 0;
	}

	private advanceWaves(dt: number): void {
		for (let i = this.waves.length - 1; i >= 0; i--) {
			const w = this.waves[i];
			w.x += w.speed * dt;
			w.amplitude = Math.max(0, w.amplitude - w.decay * dt);
			if (w.amplitude <= 0 || Math.abs(w.x) > MAX_WAVE_TRAVEL) this.waves.splice(i, 1);
		}
		this.travelSinceEmit += Math.abs(WAVE_TEMPLATE.speed) * dt;
		if (this.travelSinceEmit >= WAVE_TEMPLATE.width) {
			this.travelSinceEmit -= WAVE_TEMPLATE.width;
			this.waves.push({ ...WAVE_TEMPLATE });
		}
	}

	/** True while any crest overlaps world x (bodies there must not sleep). */
	isDisturbedAt(x: number): boolean {
		for (const w of this.waves) {
			if (Math.abs(x - w.x) < w.width / 2) return true;
		}
		return false;
	}

	/** The wet/dry plane for a body whose position is at world x. */
	planeAt(x: number): SurfacePlane {
		if (!this.isWaveTrain) return normalizedPlane(this.tideNormalX, this.tideOffset);
		// Tangent of the disturbed surface at x. The level surface is the line
		// y = -surfaceOffset; a crest of height h raises it to y = -surfaceOffset - h.
		let h = 0;
		let dh = 0;
		for (const w of this.waves) {
			const d = x - w.x;
			h += crestHeight(w, d);
			dh += crestSlope(w, d);
		}
		dh = Math.max(-MAX_WAVE_SLOPE, Math.min(MAX_WAVE_SLOPE, dh));
		// Surface line through (x, ys) with dy/dx = -dh (raising h lowers y):
		//   y = ys - dh * (X - x)   =>   (-dh) * X - y = (-dh) * x - ys
		const ys = -this.def.surfaceOffset - h;
		return normalizedPlane(-dh, -dh * x - ys);
	}

	/** Snapshot for the renderer (GameState.water). */
	readback(): WaterSurfaceReadback {
		if (this.isWaveTrain) {
			return {
				offset: this.def.surfaceOffset,
				normalX: 0,
				waves: this.waves.map((w) => ({ x: w.x, amplitude: w.amplitude, width: w.width, fn: w.profile })),
			};
		}
		return { offset: this.tideOffset, normalX: this.tideNormalX, waves: [] };
	}
}

/** Plane (slope, -1)·p = offset, scaled to a unit normal. */
function normalizedPlane(slope: number, offset: number): SurfacePlane {
	const len = Math.sqrt(slope * slope + 1);
	return { nx: slope / len, ny: -1 / len, offset: offset / len };
}

// --- force law --------------------------------------------------------------

/** The minimal body surface applyFluidLoads needs. */
export interface FluidBody {
	applyForce(fx: number, fy: number, px: number, py: number): void;
	applyTorque(torque: number): void;
	/** World velocity of the material point at (px, py). */
	pointVelocity(px: number, py: number): { x: number; y: number };
	mass(): number;
	inertia(): number;
	angularVelocity(): number;
}

/** Fold one shape's submersion into a running total (area-weighted centroid sums). */
export function addSubmersion(total: Submersion, area: number, cx: number, cy: number): void {
	total.area += area;
	total.cx += area * cx;
	total.cy += area * cy;
}

/**
 * Apply buoyancy and drag for a body whose shapes have been summed into
 * `total` with addSubmersion. No-op for a dry body.
 */
export function applyFluidLoads(body: FluidBody, total: Submersion, def: WaterControllerDef, gx: number, gy: number): void {
	const area = total.area;
	if (!(area > Number.MIN_VALUE)) return;
	const cx = total.cx / area;
	const cy = total.cy / area;

	const lift = def.density * area;
	body.applyForce(-gx * lift, -gy * lift, cx, cy);

	const v = body.pointVelocity(cx, cy);
	const drag = -def.linearDrag * area;
	body.applyForce(v.x * drag, v.y * drag, cx, cy);

	const m = body.mass();
	if (m > 0) body.applyTorque((-body.inertia() / m) * area * body.angularVelocity() * def.angularDrag);
}

// --- raw-geometry submersion (for engines without ComputeSubmergedArea) ------

/** Submerged part of a circle (world centre, radius) below `plane`, or null if dry. */
export function circleSubmersion(x: number, y: number, r: number, plane: SurfacePlane): Submersion | null {
	// Signed depth of the centre below the surface.
	const depth = plane.offset - (plane.nx * x + plane.ny * y);
	if (depth <= -r) return null;
	if (depth >= r) return { area: Math.PI * r * r, cx: x, cy: y };
	// Circular segment on the wet side of a chord at distance `depth` past the
	// centre: area = r²·acos(-depth/r) + depth·√(r² - depth²); its centroid lies
	// along -normal at 2(r² - depth²)^(3/2) / (3·area) from the centre.
	const chordHalfSq = r * r - depth * depth;
	const area = r * r * Math.acos(-depth / r) + depth * Math.sqrt(chordHalfSq);
	const dist = (2 * Math.pow(chordHalfSq, 1.5)) / (3 * area);
	return { area, cx: x - plane.nx * dist, cy: y - plane.ny * dist };
}

/**
 * Submerged part of a convex or simple polygon given in WORLD coordinates,
 * below `plane`: clip to the wet half-plane, then integrate area + centroid.
 */
export function polygonSubmersion(verts: ReadonlyArray<{ x: number; y: number }>, plane: SurfacePlane): Submersion | null {
	const n = verts.length;
	if (n < 3) return null;
	const depth = (p: { x: number; y: number }) => plane.offset - (plane.nx * p.x + plane.ny * p.y);
	const wet: { x: number; y: number }[] = [];
	for (let i = 0; i < n; i++) {
		const a = verts[i];
		const b = verts[(i + 1) % n];
		const da = depth(a);
		const db = depth(b);
		if (da > 0) wet.push(a);
		if (da > 0 !== db > 0) {
			const t = da / (da - db);
			wet.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
		}
	}
	if (wet.length < 3) return null;
	let twiceArea = 0;
	let sx = 0;
	let sy = 0;
	for (let i = 0; i < wet.length; i++) {
		const a = wet[i];
		const b = wet[(i + 1) % wet.length];
		const cross = a.x * b.y - b.x * a.y;
		twiceArea += cross;
		sx += (a.x + b.x) * cross;
		sy += (a.y + b.y) * cross;
	}
	if (Math.abs(twiceArea) <= Number.MIN_VALUE) return null;
	return { area: Math.abs(twiceArea) / 2, cx: sx / (3 * twiceArea), cy: sy / (3 * twiceArea) };
}
