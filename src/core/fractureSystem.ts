// fractureSystem — impact-focused runtime shatter (superset / prototype).
//
// A node-clean per-step post-processor: during simulation it watches every
// FRAGILE, dynamic shape for a hard collision and, when one lands, replaces the
// shape with a spray of convex polygon FRAGMENTS clustered around the point of
// impact. It talks to the engine ONLY through the PhysicsBackend seam and the
// Part API — no pixi/DOM — so it lives in src/core and rides all three engines.
//
// HOW IMPACTS ARE DETECTED (real contact impulses): the PhysicsBackend contact
// hooks (ContactHooks.onImpact) surface each solved contact's normal impulse and
// its world point. We convert that impulse to an engine-agnostic severity "speed"
// and attribute it to the fragile part by SHAPE identity (recordImpact/consider),
// keeping the strongest hit per part each step. The contact point is where we
// focus the shatter. (This replaced an earlier velocity-proxy design that
// inferred severity from the per-frame change in a body's linear velocity.)
//
// LIFECYCLE: fragments are TRANSIENT sim-only bodies (the cannonball pattern) —
// they live in GameCore.simFragments, NOT state.parts, so a reset simply drops
// the list and rebuilds the original shape. The fractured parent stays in
// state.parts but has its body destroyed + shape nulled (the exploded-Bomb
// pattern), so it vanishes for this run and returns on reset.

import { b2Vec2 } from "../Box2D";
import { Circle } from "../Parts/Circle";
import { Polygon } from "../Parts/Polygon";
import { ShapePart } from "../Parts/ShapePart";
import { polygonDifference } from "./polygonBoolean";
import type { ContactImpact, PhysicsBackend } from "./physics/PhysicsBackend";

// --- tuning ----------------------------------------------------------------
/**
 * Impact speed (world units/sec of |Δv|) a fragility-1 shape needs to shatter.
 * The live threshold is BASE / fragility, so fragility 2 halves it, 10 → 1/10th.
 * ~40 means a fragility-1 shape survives all but a violent slam, while a
 * fragility-8 shape (threshold 5) breaks on a modest drop.
 */
export const FRACTURE_BASE_SPEED = 40;
/** Never emit a fragment smaller than this (world² area) — avoids sliver bodies. */
export const FRACTURE_MIN_FRAGMENT_AREA = 0.02;
/** A shape below this area doesn't fracture at all (too small to bother). */
export const FRACTURE_MIN_PARENT_AREA = 0.15;
/** Fragment count floor / ceiling per shatter. */
export const FRACTURE_MIN_FRAGMENTS = 3;
export const FRACTURE_MAX_FRAGMENTS = 12;
/** SHARDS inherit this fraction of the parent's fragility (so shard cascades decay). */
export const FRACTURE_FRAGILITY_FALLOFF = 0.5;
/** Below this fragility a shard is inert (won't re-shatter) — stops runaway shard cascades. */
export const FRACTURE_MIN_CASCADE_FRAGILITY = 1;
/**
 * Frames a freshly-spawned piece is immune from re-fracturing. The surviving
 * BULK keeps its FULL fragility (a large wall stays chippable indefinitely), but
 * a just-carved piece is still overlapping/moving fast, so without this it would
 * re-fracture every frame and pulverize itself. The cooldown spaces chips to a
 * natural cadence: chip, coast, and chip again only on a genuine later hard hit.
 */
export const FRACTURE_COOLDOWN_FRAMES = 24;
/** Extra outward scatter speed applied to fragments, scaled by nearness to impact. */
export const FRACTURE_SCATTER_SPEED = 4;
/** Circle shapes are sampled as this many segments before shattering. */
export const FRACTURE_CIRCLE_SEGMENTS = 20;
/**
 * LOCALIZED shatter: the shattered region is a disc around the impact whose
 * radius (world units) scales with how hard the hit was — `over` = speed /
 * threshold. A just-over-threshold hit chips ~this many units; a much harder hit
 * shears a bigger chunk. So a large object hit by a small/fast object at a
 * glancing angle (low NORMAL impact speed -> low `over`) only sheds a small area
 * near the impact while the bulk survives; only an overwhelming hit (radius
 * covering most of the object) shatters it whole.
 */
export const FRACTURE_SHATTER_RADIUS_BASE = 1.3;
/** Cap the shatter radius at this multiple of the base (an over-the-top hit). */
export const FRACTURE_SHATTER_RADIUS_MAX_MULT = 6;
/** When the shatter blob would cover >= this fraction of the object, shatter it whole. */
export const FRACTURE_FULL_SHATTER_FRAC = 0.85;
/**
 * The shattered region is NOT a clean disc: it is elongated ALONG the object's
 * surface (perpendicular to the impact-in direction) to read as a shear scar,
 * and its rim is jittered so the break edge looks like a natural crack, not a
 * circle. ELONGATION = tangential/radial semi-axis ratio; JITTER = per-rim-vertex
 * radius wobble (fraction).
 */
export const FRACTURE_SHATTER_ELONGATION = 1.7;
export const FRACTURE_SHATTER_JITTER = 0.28;
/** Blob rim vertex count used to carve the shattered region out of the object. */
const FRACTURE_BLOB_SEGMENTS = 18;

/** A plain 2D point used throughout the geometry routines. */
interface Pt {
	x: number;
	y: number;
}

/** One shatter that occurred this step (returned to GameCore for id/bookkeeping). */
export interface FractureResult {
	/** The shape whose body was destroyed + shape nulled (stays in state.parts). */
	parent: ShapePart;
	/** Fresh transient fragment parts (bodies already Init'd into the world). */
	fragments: ShapePart[];
}

// --- small deterministic PRNG (mulberry32) ---------------------------------
// Seeded per-shatter from the impact point so a given fracture is reproducible
// (useful for tests) without reaching for the banned Math.random determinism.
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// --- polygon geometry (self-contained; no external deps) -------------------

/** Shoelace signed area (positive == CCW). */
function signedArea(poly: Pt[]): number {
	let a = 0;
	for (let i = 0, n = poly.length; i < n; i++) {
		const j = (i + 1) % n;
		a += poly[i].x * poly[j].y - poly[j].x * poly[i].y;
	}
	return a / 2;
}

function polygonArea(poly: Pt[]): number {
	return Math.abs(signedArea(poly));
}

/** Area-weighted centroid of a simple polygon. */
function polygonCentroid(poly: Pt[]): Pt {
	let cx = 0;
	let cy = 0;
	let a = 0;
	for (let i = 0, n = poly.length; i < n; i++) {
		const j = (i + 1) % n;
		const cross = poly[i].x * poly[j].y - poly[j].x * poly[i].y;
		a += cross;
		cx += (poly[i].x + poly[j].x) * cross;
		cy += (poly[i].y + poly[j].y) * cross;
	}
	if (Math.abs(a) < 1e-12) {
		// Degenerate — fall back to the vertex average.
		let mx = 0;
		let my = 0;
		for (const p of poly) {
			mx += p.x;
			my += p.y;
		}
		return { x: mx / poly.length, y: my / poly.length };
	}
	a *= 3;
	return { x: cx / a, y: cy / a };
}

/** Even-odd point-in-polygon (works for concave rings). */
function pointInPolygon(px: number, py: number, poly: Pt[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const xi = poly[i].x;
		const yi = poly[i].y;
		const xj = poly[j].x;
		const yj = poly[j].y;
		if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/**
 * A point guaranteed to lie INSIDE `ring`, as near `p` as we can manage. For a
 * CONCAVE ring the naive "midpoint toward the area centroid" clamp can still land
 * outside (the centroid itself can sit in a notch), so we instead walk the
 * boundary: for each edge, take the closest point on it to `p`, step a hair along
 * that edge's INWARD normal, and keep the interior candidate nearest `p`. Falls
 * back to the centroid (then the vertex average) if nothing lands inside — which
 * only happens for a degenerate ring.
 */
function interiorPointNear(p: Pt, ring: Pt[]): Pt {
	const n = ring.length;
	// Inward normal direction depends on winding; CCW (signedArea > 0) has interior
	// to the LEFT of each directed edge.
	const ccw = signedArea(ring) > 0;
	// Step scale: a small fraction of the ring's extent (enough to clear the edge,
	// small enough not to overshoot a thin region).
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const v of ring) {
		if (v.x < minX) minX = v.x;
		if (v.y < minY) minY = v.y;
		if (v.x > maxX) maxX = v.x;
		if (v.y > maxY) maxY = v.y;
	}
	const step = Math.max(maxX - minX, maxY - minY) * 1e-3 + 1e-9;
	let best: Pt | null = null;
	let bestD = Infinity;
	// Nudge a boundary point (qx,qy) inward along (nx,ny) and keep it if it lands
	// inside the ring and is the nearest such candidate to the impact so far.
	const consider = (qx: number, qy: number, nx: number, ny: number, d: number): void => {
		if (d >= bestD) return;
		const cx = qx + nx * step;
		const cy = qy + ny * step;
		if (pointInPolygon(cx, cy, ring)) {
			best = { x: cx, y: cy };
			bestD = d;
		}
	};
	for (let i = 0; i < n; i++) {
		const a = ring[i];
		const b = ring[(i + 1) % n];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const len2 = dx * dx + dy * dy || 1e-12;
		// Inward normal for this edge, unit length.
		let nx = ccw ? -dy : dy;
		let ny = ccw ? dx : -dx;
		const nl = Math.hypot(nx, ny) || 1;
		nx /= nl;
		ny /= nl;
		// Closest point on segment a→b to p — precise, but at a CORNER its inward
		// nudge can stay on the adjacent edge (ambiguously outside)...
		let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
		t = Math.max(0, Math.min(1, t));
		const qx = a.x + t * dx;
		const qy = a.y + t * dy;
		consider(qx, qy, nx, ny, Math.hypot(qx - p.x, qy - p.y));
		// ...so also try the edge MIDPOINT, which is strictly interior to the edge and
		// whose inward nudge is unambiguously inside — a robust fallback the corner
		// case can't defeat.
		const mx2 = a.x + 0.5 * dx;
		const my2 = a.y + 0.5 * dy;
		consider(mx2, my2, nx, ny, Math.hypot(mx2 - p.x, my2 - p.y));
	}
	if (best) return best;
	const c = polygonCentroid(ring);
	if (pointInPolygon(c.x, c.y, ring)) return c;
	let mx = 0;
	let my = 0;
	for (const v of ring) {
		mx += v.x;
		my += v.y;
	}
	return { x: mx / n, y: my / n };
}

/** Andrew's monotone-chain convex hull (CCW, no collinear points). */
function convexHull(pts: Pt[]): Pt[] {
	const p = pts.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
	if (p.length < 3) return p;
	const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
	const lower: Pt[] = [];
	for (const pt of p) {
		while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop();
		lower.push(pt);
	}
	const upper: Pt[] = [];
	for (let i = p.length - 1; i >= 0; i--) {
		const pt = p[i];
		while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) upper.pop();
		upper.push(pt);
	}
	lower.pop();
	upper.pop();
	return lower.concat(upper);
}

/**
 * Clip a convex polygon by the half-plane { p : (p - a)·n <= 0 } (Sutherland–
 * Hodgman against one edge). `n` points OUT of the kept side. Returns the
 * (possibly empty) clipped polygon.
 */
function clipHalfPlane(poly: Pt[], ax: number, ay: number, nx: number, ny: number): Pt[] {
	const out: Pt[] = [];
	const n = poly.length;
	if (n === 0) return out;
	const dist = (p: Pt): number => (p.x - ax) * nx + (p.y - ay) * ny;
	for (let i = 0; i < n; i++) {
		const cur = poly[i];
		const nxt = poly[(i + 1) % n];
		const dc = dist(cur);
		const dn = dist(nxt);
		if (dc <= 0) out.push(cur);
		if (dc <= 0 !== dn <= 0) {
			const t = dc / (dc - dn);
			out.push({ x: cur.x + t * (nxt.x - cur.x), y: cur.y + t * (nxt.y - cur.y) });
		}
	}
	return out;
}

/**
 * Clip a subject polygon (which MAY be concave) to a CONVEX clip polygon via
 * Sutherland–Hodgman — one half-plane clip per convex-clip edge — returning
 * subject ∩ clip as a single ring (possibly empty / degenerate). S–H requires
 * only that the CLIP polygon be convex (the subject may be concave), which is
 * exactly our case: the clip is a convex Voronoi cell and the subject is the
 * (possibly concave) shape ring. Because the Voronoi cells tile the plane, the
 * union of (ring ∩ cell) over all cells reconstitutes the whole ring — so
 * clipping (rather than rejecting) straddling cells conserves the shape's area.
 * `clip` must be wound CCW (convexHull / voronoiCell output is).
 */
function clipToConvex(subject: Pt[], clip: Pt[]): Pt[] {
	let out = subject;
	const n = clip.length;
	for (let i = 0; i < n && out.length >= 3; i++) {
		const a = clip[i];
		const b = clip[(i + 1) % n];
		// CCW clip edge a→b: interior is to its LEFT, so the OUTWARD normal is the
		// edge vector rotated −90° = (dy, −dx). clipHalfPlane keeps (p−a)·n ≤ 0.
		out = clipHalfPlane(out, a.x, a.y, b.y - a.y, -(b.x - a.x));
	}
	return out;
}

/**
 * The Voronoi cell of `seeds[k]` = intersection of the domain with every
 * perpendicular-bisector half-plane keeping the side nearer to seeds[k].
 */
function voronoiCell(domain: Pt[], seeds: Pt[], k: number): Pt[] {
	let cell = domain;
	const s = seeds[k];
	for (let t = 0; t < seeds.length && cell.length >= 3; t++) {
		if (t === k) continue;
		const o = seeds[t];
		const mx = (s.x + o.x) / 2;
		const my = (s.y + o.y) / 2;
		// Normal points toward the OTHER seed (the clipped-away side).
		cell = clipHalfPlane(cell, mx, my, o.x - s.x, o.y - s.y);
	}
	return cell;
}

/**
 * Shatter a (convex-hull-approximated) shape ring into convex fragment rings,
 * with fragment density concentrated at `impact`. Returns each fragment as an
 * ordered vertex ring. Fragments whose centroid falls outside the TRUE ring
 * (matters only for a concave parent) or that are too small are dropped.
 */
export function shatter(ring: Pt[], impact: Pt, fragmentCount: number, rand: () => number): Pt[][] {
	const hull = convexHull(ring);
	if (hull.length < 3) return [];

	// Bounding box + a characteristic radius, for seed scatter.
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of hull) {
		if (p.x < minX) minX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.x > maxX) maxX = p.x;
		if (p.y > maxY) maxY = p.y;
	}
	const extent = Math.max(maxX - minX, maxY - minY);
	if (extent <= 1e-6) return [];

	// Seed placement: most seeds tightly CLUSTERED around the impact (fine shards
	// there) and a few scattered across the shape (bigger chunks away) — this is
	// what focuses the break on the point of impact.
	const seeds: Pt[] = [];
	const nClustered = Math.max(2, Math.round(fragmentCount * 0.65));
	const nBackground = Math.max(1, fragmentCount - nClustered);
	const clusterR = extent * 0.28;
	for (let i = 0; i < nClustered; i++) {
		// Radius biased toward 0 (rand²) so density peaks at the impact.
		const r = clusterR * rand() * rand();
		const a = rand() * Math.PI * 2;
		seeds.push({ x: impact.x + r * Math.cos(a), y: impact.y + r * Math.sin(a) });
	}
	let guard = nBackground * 12;
	while (seeds.length < fragmentCount && guard-- > 0) {
		const p = { x: minX + rand() * (maxX - minX), y: minY + rand() * (maxY - minY) };
		if (pointInPolygon(p.x, p.y, hull)) seeds.push(p);
	}
	if (seeds.length < 2) return [];

	// A CONCAVE parent's ring is strictly smaller than its convex hull, so a cell
	// tiled over the hull can straddle a notch and protrude into empty space. Only
	// then do we pay for the extra containment test; a convex parent (the common
	// case) keeps the original, unchanged fast path.
	const concave = polygonArea(hull) > polygonArea(ring) + 1e-9;

	const fragments: Pt[][] = [];
	for (let k = 0; k < seeds.length; k++) {
		const cell = voronoiCell(hull, seeds, k);
		if (cell.length < 3) continue;
		if (polygonArea(cell) < FRACTURE_MIN_FRAGMENT_AREA) continue;
		if (!concave) {
			// Convex parent: the cell already lies within the ring (ring == hull), so
			// keep it verbatim — identical to the pre-fix behaviour.
			fragments.push(cell);
			continue;
		}
		// Concave parent: a cell built over the convex HULL can straddle a notch and
		// protrude into empty space. Rather than DROP such a cell (the old behaviour,
		// which discarded most of a concave shape's area — its cells nearly all touch
		// a notch), CLIP it to the true ring (cell ∩ ring). Because the Voronoi cells
		// tile the hull ⊇ ring, the clipped fragments tile the whole ring, conserving
		// the shape's area. The clip can be concave or (rarely, for a cell spanning a
		// notch) yield a self-touching ring — buildFragment's isSimple gate drops the
		// rare degenerate one; the vast majority are clean.
		const clipped = clipToConvex(ring, cell);
		if (clipped.length >= 3 && polygonArea(clipped) >= FRACTURE_MIN_FRAGMENT_AREA) fragments.push(clipped);
	}
	return fragments;
}

/**
 * The shattered-region "scar" ring around `impact`: an ellipse ELONGATED along
 * the object surface (perpendicular to the impact→centroid axis) with a jittered
 * rim, so a carved-out bite reads as a natural shear crack rather than a clean
 * circle. `radius` is the radial (into-object) semi-axis; the tangential
 * semi-axis is radius·ELONGATION. Returned CCW; `maxR` is its farthest rim reach.
 */
function impactBlob(
	impact: Pt,
	cx: number,
	cy: number,
	radius: number,
	rand: () => number,
): { ring: Pt[]; maxR: number } {
	// Outward axis (centroid -> impact); tangent is perpendicular (along surface).
	let ax = impact.x - cx;
	let ay = impact.y - cy;
	const alen = Math.hypot(ax, ay);
	if (alen < 1e-6) {
		ax = 1;
		ay = 0;
	} else {
		ax /= alen;
		ay /= alen;
	}
	const tx = -ay;
	const ty = ax;
	const a = radius; // radial semi-axis (into the object)
	const b = radius * FRACTURE_SHATTER_ELONGATION; // tangential semi-axis (along surface)
	const ring: Pt[] = [];
	let maxR = 0;
	for (let i = 0; i < FRACTURE_BLOB_SEGMENTS; i++) {
		const t = (i / FRACTURE_BLOB_SEGMENTS) * Math.PI * 2;
		const jit = 1 + FRACTURE_SHATTER_JITTER * (rand() * 2 - 1);
		const u = b * Math.cos(t) * jit; // along tangent
		const v = a * Math.sin(t) * jit; // along axis
		const wx = impact.x + u * tx + v * ax;
		const wy = impact.y + u * ty + v * ay;
		ring.push({ x: wx, y: wy });
		maxR = Math.max(maxR, Math.hypot(wx - impact.x, wy - impact.y));
	}
	if (signedArea(ring) < 0) ring.reverse(); // CCW for the boolean carve
	return { ring, maxR };
}

/**
 * LOCALIZED shatter: carve an elongated/jittered scar (impactBlob) out of the
 * object and shatter only THAT region into shards, leaving the rest as one (or
 * more) large surviving piece(s). Returns the small shard rings and the large
 * remaining ring(s). Used when the scar doesn't engulf the whole object.
 */
function localizedShatter(
	worldRing: Pt[],
	impact: Pt,
	radius: number,
	shardCount: number,
	rand: () => number,
): { shards: Pt[][]; remaining: Pt[][]; maxR: number } {
	const centre = polygonCentroid(worldRing);
	const { ring: blob, maxR } = impactBlob(impact, centre.x, centre.y, radius, rand);
	// The bulk that survives = object minus the scar (concave / multi-piece OK).
	const remaining = polygonDifference(worldRing, blob) ?? [];
	// Shards tile the scar∩object: seeds clustered in the blob, Voronoi over the
	// object hull, kept when their centre lies in BOTH the blob and the object.
	const hull = convexHull(worldRing);
	const seeds: Pt[] = [];
	let guard = shardCount * 40;
	while (seeds.length < shardCount && guard-- > 0) {
		const rr = maxR * rand() * rand();
		const aa = rand() * Math.PI * 2;
		const p = { x: impact.x + rr * Math.cos(aa), y: impact.y + rr * Math.sin(aa) };
		if (pointInPolygon(p.x, p.y, blob) && pointInPolygon(p.x, p.y, worldRing)) seeds.push(p);
	}
	if (seeds.length < 2) return { shards: [], remaining, maxR };
	// Same concave protrusion guard as shatter(): only a concave object needs its
	// shards clipped back to the true ring; a convex one keeps the fast path.
	const concave = polygonArea(hull) > polygonArea(worldRing) + 1e-9;
	const shards: Pt[][] = [];
	for (let k = 0; k < seeds.length; k++) {
		const cell = voronoiCell(hull, seeds, k);
		if (cell.length < 3 || polygonArea(cell) < FRACTURE_MIN_FRAGMENT_AREA) continue;
		if (!concave) {
			const c = polygonCentroid(cell);
			if (pointInPolygon(c.x, c.y, worldRing) && pointInPolygon(c.x, c.y, blob)) shards.push(cell);
			continue;
		}
		// Concave object: CLIP the shard to the true ring (cell ∩ ring) so it can't
		// reach across a notch, keeping it when its centre still lies in the scar
		// (blob). Clipping (vs the old reject-if-not-contained) preserves the scar's
		// in-ring area instead of dropping straddling cells wholesale.
		const clipped = clipToConvex(worldRing, cell);
		if (clipped.length < 3 || polygonArea(clipped) < FRACTURE_MIN_FRAGMENT_AREA) continue;
		const c = polygonCentroid(clipped);
		if (pointInPolygon(c.x, c.y, blob)) shards.push(clipped);
	}
	return { shards, remaining, maxR };
}

/**
 * The angle-applied WORLD outline of a shape in its EDIT (rest) pose — used once
 * per part to capture its body-local outline (see captureRest). Polygon uses its
 * tessellated (curve-aware) ring; Circle an N-gon; Rectangle/Triangle their
 * GetVertices(). Returns null for shapes we can't fracture (no vertices).
 */
function editWorldOutline(part: ShapePart): Pt[] | null {
	if (part instanceof Polygon) {
		const v = part.GetTessellatedVertices();
		return v && v.length >= 3 ? v.map((p) => ({ x: p.x, y: p.y })) : null;
	}
	if (part instanceof Circle) {
		const r = part.radius;
		const ring: Pt[] = [];
		for (let i = 0; i < FRACTURE_CIRCLE_SEGMENTS; i++) {
			const a = (i / FRACTURE_CIRCLE_SEGMENTS) * Math.PI * 2;
			ring.push({ x: part.centerX + r * Math.cos(a), y: part.centerY + r * Math.sin(a) });
		}
		return ring;
	}
	// Rectangle / Triangle expose angle-applied WORLD vertices via GetVertices().
	const gv = (part as unknown as { GetVertices?: () => b2Vec2[] }).GetVertices?.();
	return gv && gv.length >= 3 ? gv.map((v) => ({ x: v.x, y: v.y })) : null;
}

/**
 * A recorded impact on a fragile part this step: the strongest contact speed and
 * its world point (kept for shatter focus).
 */
interface Impact {
	speed: number;
	x: number;
	y: number;
}

/**
 * The runtime shatter watcher (one per GameCore, reset each play/reset). Driven
 * by REAL contact impulses surfaced through the PhysicsBackend seam
 * (ContactHooks.onImpact) rather than a velocity proxy:
 *   - beginFrame(parts): before each step, capture rest outlines + build the
 *     fragile-shape lookup and clear the per-step impact accumulator.
 *   - recordImpact(impact): called DURING step() by the contact hook; keeps the
 *     strongest impact speed + point per fragile part (by shape identity).
 *   - applyFractures(...): after step(), shatter every part whose impact exceeds
 *     FRACTURE_BASE_SPEED / fragility, at the exact contact point.
 */
export class FractureSystem {
	// Body-local outline per part (position-subtracted AND un-rotated by the capture
	// pose), so a moved/rotated/welded body's live outline = xform · local.
	private bodyLocal = new Map<ShapePart, Pt[]>();
	// This frame's fragile shape handles -> part (shape identity == part.GetShape()).
	private shapeToPart = new Map<unknown, ShapePart>();
	// Strongest impact this step per fragile part.
	private impacts = new Map<ShapePart, Impact>();
	// Frames remaining before a freshly-spawned piece may re-fracture (see
	// FRACTURE_COOLDOWN_FRAMES). Keeps full-fragility bulk chippable indefinitely
	// without pulverizing itself the instant it's carved.
	private cooldown = new Map<ShapePart, number>();

	/** Clear all per-run state (call on play + reset). */
	public reset(): void {
		this.bodyLocal.clear();
		this.shapeToPart.clear();
		this.impacts.clear();
		this.cooldown.clear();
	}

	/** Basic fracture eligibility (independent of a captured outline). */
	private fracturable(part: ShapePart): boolean {
		if (!part.isEnabled || part.isInitted !== true) return false;
		if (part.fragility <= 0) return false;
		// Sandbox ground / terrain never shatter, but a FIXATED user shape
		// (isStatic, set via "Fixate") IS chippable — a dynamic impactor still
		// delivers a contact impulse to a static body (impulseToSpeed uses the
		// dynamic body's mass), so it's detected; its chips spawn dynamic (below).
		if (part.isSandbox || part.terrain) return false;
		return !!part.GetBody() && part.GetShape() != null;
	}

	/**
	 * Before each step: (re)build the fragile-shape lookup, lazily capturing each
	 * fragile part's rest body-local outline (the first beginFrame runs BEFORE the
	 * first step, and a fragment's first beginFrame runs before it has stepped, so
	 * both capture a true rest pose — angle 0, body at its Init origin), and clear
	 * the per-step impact accumulator.
	 */
	public beginFrame(parts: ShapePart[], backend: PhysicsBackend): void {
		this.shapeToPart.clear();
		this.impacts.clear();
		for (const part of parts) {
			// A freshly-carved piece is immune (and ticking down) for a few frames so
			// it doesn't re-fracture every frame while still overlapping/moving fast.
			const cd = this.cooldown.get(part);
			if (cd && cd > 0) {
				this.cooldown.set(part, cd - 1);
				continue;
			}
			if (!this.fracturable(part)) continue;
			this.captureRest(part, backend);
			if (!this.bodyLocal.has(part)) continue;
			// Register EVERY collision fixture (a concave Polygon has several) so a
			// contact on any of them attributes the impact to this part.
			for (const shape of part.GetCollisionShapes()) this.shapeToPart.set(shape, part);
		}
	}

	/**
	 * Capture a part's rest body-local outline (once); no-op if already captured.
	 *
	 * Called at the part's REST pose: for a state.parts part, the first beginFrame
	 * runs BEFORE the first step, so the body still sits at its Init origin and the
	 * editWorldOutline (which is drawn in EDIT space — it reflects part.angle, NOT
	 * the live simulated body angle, which the ShapePart.angle field never tracks)
	 * agrees with the live transform. We subtract the body position and un-rotate by
	 * its angle so this composes to identity with fracturePart's
	 * world = xf.position + R(xf.angle)·local reconstruction.
	 *
	 * FRAGMENTS do NOT use this path — they are seeded eagerly at creation via
	 * seedRestOutline (their capture would otherwise be DEFERRED past a cooldown, by
	 * which point the body has moved/rotated in the sim while editWorldOutline still
	 * returns the frozen edit-pose outline — the two frames disagree and re-fracture
	 * shatters a phantom shape far from where the fragment is drawn).
	 */
	private captureRest(part: ShapePart, backend: PhysicsBackend): void {
		if (this.bodyLocal.has(part)) return;
		const body = part.GetBody();
		if (!body) return;
		const world = editWorldOutline(part);
		if (!world) return;
		const xf = backend.bodyTransform(body);
		const cos = Math.cos(xf.angle);
		const sin = Math.sin(xf.angle);
		this.bodyLocal.set(
			part,
			world.map((p) => {
				const dx = p.x - xf.x;
				const dy = p.y - xf.y;
				return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
			}),
		);
	}

	/**
	 * Seed a freshly-built fragment's rest body-local outline DIRECTLY from its
	 * just-Init'd body-local geometry (Polygon.GetLocalVertices — the verts relative
	 * to the fragment body's origin, angle already 0). This is exactly what
	 * captureRest would produce at the fragment's true rest pose, but captured NOW,
	 * before any step moves/rotates the body — so a later re-fracture reconstructs
	 * the fragment's world outline from its LIVE transform correctly (fixes the
	 * sub-fracture-shatters-a-phantom-shape bug). No-op if already captured.
	 */
	private seedRestOutline(frag: Polygon): void {
		if (this.bodyLocal.has(frag)) return;
		const local = frag.GetLocalVertices();
		if (local && local.length >= 3) this.bodyLocal.set(frag, local.map((v) => ({ x: v.x, y: v.y })));
	}

	/**
	 * Record a solved-contact impact (called DURING step by the contact hook). We
	 * key by SHAPE identity — the same handle the part stored via GetShape() — so
	 * a hit on one welded part of a shared body is attributed to THAT part.
	 */
	public recordImpact(impact: ContactImpact): void {
		this.consider(impact.shape1, impact);
		this.consider(impact.shape2, impact);
	}

	private consider(shape: unknown, impact: ContactImpact): void {
		const part = this.shapeToPart.get(shape);
		if (!part) return;
		const prev = this.impacts.get(part);
		if (!prev || impact.speed > prev.speed) this.impacts.set(part, { speed: impact.speed, x: impact.x, y: impact.y });
	}

	/**
	 * After each step: shatter every fragile part whose strongest impact this step
	 * exceeded its threshold (FRACTURE_BASE_SPEED / fragility), at the exact
	 * contact point. Returns the consumed parents + their fresh fragments.
	 */
	public applyFractures(world: unknown, backend: PhysicsBackend, allocId: () => number): FractureResult[] {
		if (this.impacts.size === 0) return [];
		const results: FractureResult[] = [];
		for (const [part, imp] of this.impacts) {
			if (!this.fracturable(part) || !this.bodyLocal.has(part)) continue;
			const threshold = FRACTURE_BASE_SPEED / Math.max(1e-3, part.fragility);
			if (imp.speed <= threshold) continue;
			const result = this.fracturePart(part, backend, world, imp, threshold, allocId);
			if (result) results.push(result);
		}
		this.impacts.clear();
		return results;
	}

	private fracturePart(
		part: ShapePart,
		backend: PhysicsBackend,
		world: unknown,
		imp: Impact,
		threshold: number,
		allocId: () => number,
	): FractureResult | null {
		const local = this.bodyLocal.get(part);
		const body = part.GetBody();
		if (!local || !body) return null;

		// Live pose → world-space outline (works for welded bodies too: `local` is
		// relative to the SHARED body origin captured at rest).
		const xf = backend.bodyTransform(body);
		const cos = Math.cos(xf.angle);
		const sin = Math.sin(xf.angle);
		const worldRing: Pt[] = local.map((v) => ({
			x: xf.x + v.x * cos - v.y * sin,
			y: xf.y + v.x * sin + v.y * cos,
		}));
		if (polygonArea(worldRing) < FRACTURE_MIN_PARENT_AREA) return null;

		// The exact contact point (recorded during the step) is the shatter focus.
		// Clamp it into the ring so a slightly-outside contact still focuses sanely.
		let impact: Pt = { x: imp.x, y: imp.y };
		if (!pointInPolygon(impact.x, impact.y, worldRing)) {
			// The cheap clamp (midpoint toward the area centroid) works for a convex
			// ring, but for a CONCAVE one the centroid — and thus the midpoint — can
			// itself fall in a notch OUTSIDE the ring, clustering seeds on empty space
			// so every Voronoi cell is rejected and a genuine hard hit fails to
			// shatter. So use the midpoint only when it actually lands inside; else
			// fall back to a guaranteed-interior point near the true contact.
			const c = polygonCentroid(worldRing);
			const mid = { x: (impact.x + c.x) / 2, y: (impact.y + c.y) / 2 };
			impact = pointInPolygon(mid.x, mid.y, worldRing) ? mid : interiorPointNear({ x: imp.x, y: imp.y }, worldRing);
		}

		// Severity: how far over threshold. Drives the scar SIZE (world units), so a
		// glancing / low-normal-speed hit (small `over`) chips only a small area.
		const over = imp.speed / threshold; // > 1
		const shatterRadius = Math.min(
			FRACTURE_SHATTER_RADIUS_BASE * over,
			FRACTURE_SHATTER_RADIUS_BASE * FRACTURE_SHATTER_RADIUS_MAX_MULT,
		);
		const centre = polygonCentroid(worldRing);
		let objExtent = 0;
		for (const p of worldRing) objExtent = Math.max(objExtent, Math.hypot(p.x - centre.x, p.y - centre.y));

		const seed = Math.abs(Math.round(impact.x * 73856093 + impact.y * 19349663 + over * 1009)) >>> 0;
		const rand = mulberry32(seed || 1);
		const childFragility =
			part.fragility * FRACTURE_FRAGILITY_FALLOFF >= FRACTURE_MIN_CASCADE_FRAGILITY
				? part.fragility * FRACTURE_FRAGILITY_FALLOFF
				: 0;

		// A "piece" to spawn: its ring, its fragility, whether it's a small shard
		// (outward kick, always dynamic) or the surviving bulk, and whether it's
		// static (a fixated parent keeps its bulk fixated; chips are never fixated).
		interface Piece {
			ring: Pt[];
			fragility: number;
			shard: boolean;
			isStatic: boolean;
		}
		const pieces: Piece[] = [];

		// Would the scar engulf (most of) the object? Then shatter it WHOLE; else
		// carve a localized scar and keep the bulk.
		if (shatterRadius * FRACTURE_SHATTER_ELONGATION >= objExtent * FRACTURE_FULL_SHATTER_FRAC) {
			let count = Math.round(FRACTURE_MIN_FRAGMENTS + (over - 1) * part.fragility * 1.5);
			count = Math.max(FRACTURE_MIN_FRAGMENTS, Math.min(FRACTURE_MAX_FRAGMENTS, count));
			const cells = shatter(worldRing, impact, count, rand);
			if (cells.length < 2) return null;
			// Whole object destroyed -> every piece is a free (dynamic) chip.
			for (const c of cells) pieces.push({ ring: c, fragility: childFragility, shard: true, isStatic: false });
		} else {
			let shardCount = Math.round(2 + (over - 1) * part.fragility);
			shardCount = Math.max(2, Math.min(FRACTURE_MAX_FRAGMENTS, shardCount));
			const { shards, remaining } = localizedShatter(worldRing, impact, shatterRadius, shardCount, rand);
			if (shards.length < 1) return null; // scar too small to yield a real chip -> no-op
			// Chips are always dynamic (they fly off), even from a fixated wall.
			for (const s of shards) pieces.push({ ring: s, fragility: childFragility, shard: true, isStatic: false });
			// The surviving bulk keeps the parent's FULL fragility (chippable
			// INDEFINITELY) AND its fixated/static state (a fixated wall stays anchored
			// while it sheds chips). The per-piece cooldown (below) keeps it from
			// re-fracturing every frame and pulverizing itself.
			for (const r of remaining) {
				if (polygonArea(r) < FRACTURE_MIN_FRAGMENT_AREA) continue;
				pieces.push({ ring: r, fragility: part.fragility, shard: false, isStatic: part.isStatic });
			}
		}
		if (pieces.length === 0) return null;

		// Parent linear velocity (for fragment inheritance) BEFORE we destroy it.
		const parentVel = backend.bodyVelocity(body);

		// Consume the parent: destroy its physics presence (exploded-Bomb pattern) +
		// split off its joints/thrusters; a welded neighbour keeps the shared body.
		part.ConsumeForFracture(world as never);
		// This part's shape handle is gone — drop it from the lookup so a stale
		// entry can't re-attribute a later impact to it.
		this.bodyLocal.delete(part);

		const impactRadius = Math.hypot(centre.x - impact.x, centre.y - impact.y) + 1e-6;

		const fragments: ShapePart[] = [];
		for (const piece of pieces) {
			const frag = this.buildFragment(piece.ring, part, piece.fragility, piece.isStatic, allocId);
			if (!frag) continue;
			frag.Init(world as never);
			const fbody = frag.GetBody();
			if (!fbody) continue;

			// A fragment behaves like any free-standing body: it collides with the
			// world, robots, AND its sibling fragments (groupIndex 0 -> the layer
			// category/mask bits decide, exactly like a separate object). Freshly-cut
			// Voronoi pieces merely TOUCH along shared seams (they tile, not overlap),
			// so they settle rather than explode. Small (always-dynamic) shards get an
			// outward kick (bigger near the impact); a dynamic bulk coasts with the
			// parent's velocity; a STATIC (fixated) bulk stays put (no impulse).
			//
			// Capture this fragment's rest outline NOW, from its just-Init'd body-local
			// geometry, so a later re-fracture reconstructs its world outline from the
			// LIVE body transform correctly. (Deferring capture to a post-cooldown
			// beginFrame would read the frozen edit-pose outline against a MOVED body
			// transform — the two frames disagree, shattering a phantom shape far from
			// where the fragment is drawn. Seeding here composes cleanly with
			// fracturePart's world = xf.position + R(xf.angle)·local reconstruction.)
			this.seedRestOutline(frag);
			if (!piece.isStatic) {
				const fc = polygonCentroid(piece.ring);
				let vx = parentVel.x;
				let vy = parentVel.y;
				if (piece.shard) {
					let ox = fc.x - impact.x;
					let oy = fc.y - impact.y;
					const olen = Math.hypot(ox, oy) || 1;
					ox /= olen;
					oy /= olen;
					const nearness = Math.max(0.2, 1 - olen / impactRadius);
					vx += ox * FRACTURE_SCATTER_SPEED * nearness;
					vy += oy * FRACTURE_SCATTER_SPEED * nearness;
				}
				const mass = (fbody as { GetMass?: () => number }).GetMass?.() ?? 1;
				backend.applyImpulse(fbody, { x: vx * mass, y: vy * mass }, { x: fc.x, y: fc.y });
			}
			// Immune from re-fracturing for a few frames (still overlapping/fast).
			this.cooldown.set(frag, FRACTURE_COOLDOWN_FRAMES);
			fragments.push(frag);
		}

		if (fragments.length === 0) return null;
		return { parent: part, fragments };
	}

	/** Build one fragment Polygon inheriting the parent's material + appearance. */
	private buildFragment(
		cell: Pt[],
		parent: ShapePart,
		fragility: number,
		isStatic: boolean,
		allocId: () => number,
	): Polygon | null {
		const verts = cell.map((p) => new b2Vec2(p.x, p.y));
		if (!Polygon.isSimple(verts) || polygonArea(cell) < FRACTURE_MIN_FRAGMENT_AREA) return null;
		const frag = new Polygon(verts);
		// A fixated parent's surviving bulk stays fixated (static); chips are dynamic.
		frag.isStatic = isStatic;
		// Material + appearance from the parent.
		frag.density = parent.density;
		frag.friction = parent.friction;
		frag.restitution = parent.restitution;
		frag.red = parent.red;
		frag.green = parent.green;
		frag.blue = parent.blue;
		frag.opacity = parent.opacity;
		frag.outline = parent.outline;
		frag.collide = parent.collide;
		frag.collA = parent.collA;
		frag.collB = parent.collB;
		frag.collC = parent.collC;
		frag.collD = parent.collD;
		frag.buoyant = parent.buoyant;
		// Superset Part fields.
		frag.graphicType = parent.graphicType;
		frag.borderOpacity = parent.borderOpacity;
		frag.scaleToZoom = parent.scaleToZoom;
		frag.cosmetics = parent.cosmetics;
		frag.fragility = fragility;
		// A fragment is a transient sim body, never user-edited — mark non-editable
		// so Polygon.Init does NOT flag it as a bullet. A spray of overlapping BULLET
		// bodies overwhelms engine 0's (Box2D 2.0.2) TOI solver and freezes the sim
		// (engine 2 handled it fine); non-bullet fragments fixed that.
		frag.isEditable = false;
		// groupIndex 0: a fragment is a free-standing body, so it collides with the
		// world, robots, AND its sibling fragments per the layer category/mask bits —
		// exactly like any separate object. (A shared NEGATIVE group would make same-
		// group fixtures NEVER collide — b2ContactFilter returns groupIndex>0 for equal
		// nonzero groups — which is why fragments used to pass through each other.)
		frag.m_collisionGroup = 0;
		frag.id = allocId();
		return frag;
	}
}

/** Exposed for tests. */
export const FRACTURE_TEST = { shatter, polygonArea, pointInPolygon, convexHull, mulberry32 };
