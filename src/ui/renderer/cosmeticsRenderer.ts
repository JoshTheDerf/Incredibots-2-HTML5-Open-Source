// Cosmetics layer — draws cosmetic looks (see ../cosmetics.ts) over the world:
// part finishes, motion trails, thruster flames and blast effects. Each part
// wears its own saved choices, falling back to the viewer's equipped defaults.
//
// Renderer-only and read-only: it never touches physics, parts or core state.
// Part geometry comes from the same code path the world renderer uses — a
// capture-only Draw subclass records the world-space polygons/circles that
// Draw would paint for a shape (live body transform during the sim, edit
// geometry otherwise), so cosmetics line up with every part type and every
// physics engine without re-deriving shape math here.

import { Container, Graphics } from "pixi.js";
import { Draw } from "../../Game/Draw";
import { b2Color } from "../../Box2D";
import { ShapePart } from "../../Parts/ShapePart";
import { Circle } from "../../Parts/Circle";
import { Polygon } from "../../Parts/Polygon";
import { Cannon } from "../../Parts/Cannon";
import { Thrusters } from "../../Parts/Thrusters";
import { Bomb } from "../../Parts/Bomb";
import type { Part } from "../../Parts/Part";
import { looksForPart, type Looks } from "../cosmetics";

/** World-space geometry of one drawn shape. */
type Geo =
	| { kind: "poly"; pts: { x: number; y: number }[] }
	| { kind: "circle"; x: number; y: number; r: number; angle: number };

interface Particle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	life: number;
	maxLife: number;
	size: number;
	color: number;
	kind: "spark" | "smoke" | "confetti";
	spin: number;
	rot: number;
}

/** Draw subclass that records shape geometry instead of painting it. */
class GeometryCapture extends Draw {
	out: Geo[] = [];

	override DrawSolidPolygon(vertices: Array<any>, vertexCount: number): void {
		const pts: { x: number; y: number }[] = [];
		for (let i = 0; i < vertexCount; i++) {
			const v = vertices[i];
			if (v) pts.push({ x: v.x, y: v.y });
		}
		if (pts.length >= 3) this.out.push({ kind: "poly", pts });
	}

	override DrawSolidCircle(center: any, radius: number, axis: any): void {
		this.out.push({ kind: "circle", x: center.x, y: center.y, r: radius, angle: Math.atan2(axis?.y ?? 0, axis?.x ?? 1) });
	}

	/** World transform for a body, honouring the main renderer's interpolation hook. */
	xform(body: unknown): unknown {
		return (this as unknown as { RenderXForm(b: unknown): unknown }).RenderXForm(body);
	}
}

const MAX_PARTICLES = 300;
// Captured draws never paint, but Draw's helpers still read a colour.
const CAPTURE_COLOR = new b2Color(0.5, 0.5, 0.5);
const TRAIL_LEN = 18;
const RAINBOW = [0xff4d4d, 0xff9a3c, 0xffe14d, 0x5be36b, 0x4dc3ff, 0x7a6bff, 0xd16bff];
const CONFETTI = [0xff5470, 0xffc93c, 0x4dd4ff, 0x7cf27c, 0xb57bff, 0xffffff];

function hash(n: number): number {
	const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
	return s - Math.floor(s);
}

/** Segments of the line p + t*d (t in [-L, L]) that lie inside a polygon (even-odd). */
function clipLineToPoly(px: number, py: number, dx: number, dy: number, pts: { x: number; y: number }[]): [number, number][] {
	const ts: number[] = [];
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i];
		const b = pts[(i + 1) % pts.length];
		const ex = b.x - a.x;
		const ey = b.y - a.y;
		const den = dx * ey - dy * ex;
		if (Math.abs(den) < 1e-9) continue;
		const t = ((a.x - px) * ey - (a.y - py) * ex) / den;
		const u = ((a.x - px) * dy - (a.y - py) * dx) / den;
		if (u >= 0 && u < 1) ts.push(t);
	}
	ts.sort((a, b) => a - b);
	const segs: [number, number][] = [];
	for (let i = 0; i + 1 < ts.length; i += 2) segs.push([ts[i], ts[i + 1]]);
	return segs;
}

export class CosmeticsRenderer {
	readonly view = new Container();
	private readonly finishG = new Graphics();
	private readonly trailG = new Graphics();
	private readonly fxG = new Graphics();
	private readonly capture = new GeometryCapture();

	private particles: Particle[] = [];
	private trails = new Map<number, { x: number; y: number }[]>();
	private lastCentres = new Map<number, { x: number; y: number }>();
	private liveBombs = new Map<number, { x: number; y: number }>();
	private lastPhase = "editing";
	private lastTime = 0;
	private clock = 0;

	// Screen transform for the current frame (world -> screen: w*scale - off).
	private scale = 1;
	private xOff = 0;
	private yOff = 0;

	constructor() {
		this.view.addChild(this.trailG, this.finishG, this.fxG);
		this.view.eventMode = "none";
	}

	private sx(x: number): number {
		return x * this.scale - this.xOff;
	}
	private sy(y: number): number {
		return y * this.scale - this.yOff;
	}

	/** Spawn a confetti burst at the top of the view (challenge / tutorial won). */
	celebrate(w: number, h: number, looks: Looks): void {
		if (looks.blast_effect?.style !== "confetti") return;
		for (let i = 0; i < 3; i++) {
			const sxp = w * (0.25 + i * 0.25);
			this.burst((sxp + this.xOff) / this.scale, (h * 0.15 + this.yOff) / this.scale, 60, 9);
		}
	}

	/**
	 * Draw one frame. `draw` is the main world renderer (for its transform and
	 * interpolation hook); `phase` is the sim phase; `defaults` is the viewer's
	 * equipped looks, used for any slot a part hasn't chosen itself.
	 */
	render(parts: readonly Part[], draw: Draw, phase: string, defaults: Looks, w: number, h: number): void {
		const now = performance.now();
		const dt = this.lastTime ? Math.min(0.05, (now - this.lastTime) / 1000) : 1 / 60;
		this.lastTime = now;
		this.clock += dt;

		this.scale = draw.m_drawScale;
		this.xOff = draw.m_drawXOff;
		this.yOff = draw.m_drawYOff;
		this.capture.getRenderXForm = draw.getRenderXForm;

		const running = phase === "running";
		const simulating = phase !== "editing";
		if (phase === "editing" && this.lastPhase !== "editing") this.reset();
		this.lastPhase = phase;

		this.finishG.clear();
		this.trailG.clear();
		this.fxG.clear();

		for (const part of parts) {
			if (part instanceof ShapePart) {
				if (part.terrain || part.isSandbox || (part.isStatic && !part.isEditable)) continue;
				const looks = looksForPart(part.cosmetics, defaults);
				const trailing = !!looks.motion_trail && running && !part.isStatic;
				if (!trailing) this.trails.delete(part.id);
				const blasts = part instanceof Bomb && looks.blast_effect?.style === "confetti";
				if (!looks.part_finish && !trailing && !blasts) continue;
				const geos = this.geometryOf(part, simulating);
				if (geos.length === 0) {
					// A bomb that had a body last frame and lost it just exploded.
					const last = this.liveBombs.get(part.id);
					if (last && blasts && running) this.burst(last.x, last.y, 50, 7);
					this.liveBombs.delete(part.id);
					continue;
				}
				const c = this.centreOf(geos);
				if (part instanceof Bomb && simulating) this.liveBombs.set(part.id, c);
				if (looks.part_finish) for (const g of geos) this.drawFinish(g, looks.part_finish.style, part, w, h);
				if (trailing) this.trackTrail(part.id, c, looks.motion_trail!.style, dt);
			} else if (part instanceof Thrusters && running && looksForPart(part.cosmetics, defaults).thruster_flame) {
				this.drawFlame(part);
			}
		}

		if (this.trails.size > 0) this.drawRainbowTrails();
		this.stepParticles(dt);
		this.drawParticles();
	}

	private reset(): void {
		this.particles = [];
		this.trails.clear();
		this.lastCentres.clear();
		this.liveBombs.clear();
	}

	// --- geometry -------------------------------------------------------------

	private geometryOf(part: ShapePart, simulating: boolean): Geo[] {
		const shape = part.GetShape?.();
		const body = shape ? part.GetBody?.() : null;
		const cap = this.capture;
		cap.out = [];
		const col = CAPTURE_COLOR;
		if (simulating && shape && body) {
			try {
				const xf = cap.xform(body);
				if (part instanceof Polygon) cap.DrawPolygonBody(part, xf, col, 1, false);
				else if (part instanceof Cannon) cap.DrawCannon(shape, xf, col, 1, false);
				else cap.DrawShape(shape, xf, col, 1, false);
			} catch {
				cap.out = [];
			}
			return cap.out;
		}
		if (simulating && !shape && part instanceof Bomb) return [];
		if (part instanceof Circle) {
			return [{ kind: "circle", x: part.centerX, y: part.centerY, r: part.radius, angle: part.angle }];
		}
		const verts = (part as unknown as { GetVertices?: () => { x: number; y: number }[] }).GetVertices?.();
		return verts && verts.length >= 3 ? [{ kind: "poly", pts: verts.map((v) => ({ x: v.x, y: v.y })) }] : [];
	}

	private centreOf(geos: Geo[]): { x: number; y: number } {
		let x = 0;
		let y = 0;
		let n = 0;
		for (const g of geos) {
			if (g.kind === "circle") {
				x += g.x;
				y += g.y;
				n++;
			} else {
				for (const p of g.pts) {
					x += p.x;
					y += p.y;
					n++;
				}
			}
		}
		return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
	}

	private isOnScreen(g: Geo, w: number, h: number): boolean {
		const m = 40;
		if (g.kind === "circle") {
			const x = this.sx(g.x);
			const y = this.sy(g.y);
			const r = g.r * this.scale;
			return x + r > -m && x - r < w + m && y + r > -m && y - r < h + m;
		}
		return g.pts.some((p) => {
			const x = this.sx(p.x);
			const y = this.sy(p.y);
			return x > -m && x < w + m && y > -m && y < h + m;
		});
	}

	// --- part finishes -----------------------------------------------------------

	private drawFinish(g: Geo, style: string, part: ShapePart, w: number, h: number): void {
		if (!this.isOnScreen(g, w, h)) return;
		const G = this.finishG;
		const s = this.scale;
		if (style === "chrome") {
			if (g.kind === "circle") {
				const x = this.sx(g.x);
				const y = this.sy(g.y);
				const r = g.r * s;
				G.circle(x, y, r).stroke({ width: Math.max(1, r * 0.08), color: 0x22262e, alpha: 0.35 });
				G.ellipse(x - r * 0.28, y - r * 0.32, r * 0.5, r * 0.3).fill({ color: 0xffffff, alpha: 0.32 });
				G.circle(x - r * 0.38, y - r * 0.42, Math.max(1, r * 0.1)).fill({ color: 0xffffff, alpha: 0.75 });
			} else {
				const c = this.polyCentre(g.pts);
				const pts = g.pts.map((p) => ({ x: this.sx(p.x), y: this.sy(p.y) }));
				const cx = this.sx(c.x);
				const cy = this.sy(c.y);
				const band = pts.map((p) => ({ x: cx + (p.x - cx) * 0.62 - 2, y: cy + (p.y - cy) * 0.62 - 3 }));
				G.poly(band.flatMap((p) => [p.x, p.y])).fill({ color: 0xffffff, alpha: 0.2 });
				// Light on the edges that face up, shade on the ones that face down.
				for (let i = 0; i < pts.length; i++) {
					const a = pts[i];
					const b = pts[(i + 1) % pts.length];
					const nx = b.y - a.y;
					const ny = -(b.x - a.x);
					const up = (cy - (a.y + b.y) / 2) * ny + (cx - (a.x + b.x) / 2) * nx < 0 ? ny : -ny;
					G.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: Math.max(1, s * 0.06), color: up < 0 ? 0xffffff : 0x1c2028, alpha: up < 0 ? 0.6 : 0.35 });
				}
			}
		} else if (style === "neon") {
			const hue = (this.clock * 0.25 + hash(part.id) * 0.6) % 1;
			const color = this.hueColor(hue);
			const pulse = 0.75 + 0.25 * Math.sin(this.clock * 4 + part.id);
			const widths = [s * 0.42, s * 0.22, s * 0.08];
			const alphas = [0.12 * pulse, 0.28 * pulse, 0.95];
			for (let k = 0; k < 3; k++) {
				const stroke = { width: Math.max(1, widths[k]), color: k === 2 ? 0xffffff : color, alpha: alphas[k] };
				if (g.kind === "circle") G.circle(this.sx(g.x), this.sy(g.y), g.r * s).stroke(stroke);
				else G.poly(g.pts.flatMap((p) => [this.sx(p.x), this.sy(p.y)])).stroke(stroke);
			}
			if (g.kind === "circle") G.circle(this.sx(g.x), this.sy(g.y), g.r * s).fill({ color, alpha: 0.12 });
			else G.poly(g.pts.flatMap((p) => [this.sx(p.x), this.sy(p.y)])).fill({ color, alpha: 0.12 });
		} else if (style === "wood") {
			this.fillGeo(g, 0x9c6a3a, 0.28);
			this.hatch(g, g.kind === "circle" ? g.angle : this.longAxis(g.pts), 0.22, 0x5a3418, 0.45, part.id, true);
			this.strokeGeo(g, 0x4a2a12, 0.6, Math.max(1, s * 0.05));
		} else if (style === "blueprint") {
			this.fillGeo(g, 0x1d5fa8, 0.45);
			this.hatch(g, Math.PI / 4 + (g.kind === "circle" ? g.angle : this.longAxis(g.pts)), 0.3, 0xffffff, 0.3, part.id, false);
			this.strokeGeo(g, 0xffffff, 0.9, Math.max(1, s * 0.05));
		}
	}

	private polyCentre(pts: { x: number; y: number }[]): { x: number; y: number } {
		let x = 0;
		let y = 0;
		for (const p of pts) {
			x += p.x;
			y += p.y;
		}
		return { x: x / pts.length, y: y / pts.length };
	}

	/** Angle of the polygon's longest edge (grain/hatch run along it). */
	private longAxis(pts: { x: number; y: number }[]): number {
		let best = 0;
		let angle = 0;
		for (let i = 0; i < pts.length; i++) {
			const a = pts[i];
			const b = pts[(i + 1) % pts.length];
			const d = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
			if (d > best) {
				best = d;
				angle = Math.atan2(b.y - a.y, b.x - a.x);
			}
		}
		return angle;
	}

	private fillGeo(g: Geo, color: number, alpha: number): void {
		if (g.kind === "circle") this.finishG.circle(this.sx(g.x), this.sy(g.y), g.r * this.scale).fill({ color, alpha });
		else this.finishG.poly(g.pts.flatMap((p) => [this.sx(p.x), this.sy(p.y)])).fill({ color, alpha });
	}

	private strokeGeo(g: Geo, color: number, alpha: number, width: number): void {
		if (g.kind === "circle") this.finishG.circle(this.sx(g.x), this.sy(g.y), g.r * this.scale).stroke({ width, color, alpha });
		else this.finishG.poly(g.pts.flatMap((p) => [this.sx(p.x), this.sy(p.y)])).stroke({ width, color, alpha });
	}

	/** Parallel lines across the shape at `angle`, `spacing` world units apart. */
	private hatch(g: Geo, angle: number, spacing: number, color: number, alpha: number, seed: number, irregular: boolean): void {
		const dx = Math.cos(angle);
		const dy = Math.sin(angle);
		const nx = -dy;
		const ny = dx;
		const c = g.kind === "circle" ? { x: g.x, y: g.y } : this.polyCentre(g.pts);
		const radius = g.kind === "circle" ? g.r : Math.max(...g.pts.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
		if (radius * this.scale < 4) return;
		const step = Math.max(spacing, (radius * 2) / 40);
		const width = Math.max(1, this.scale * (irregular ? 0.035 : 0.025));
		let i = 0;
		for (let o = -radius; o <= radius; o += step, i++) {
			const off = irregular ? o + (hash(seed * 31 + i) - 0.5) * step * 0.6 : o;
			const px = c.x + nx * off;
			const py = c.y + ny * off;
			let segs: [number, number][];
			if (g.kind === "circle") {
				const half = Math.sqrt(Math.max(0, g.r * g.r - off * off));
				segs = half > 0 ? [[-half, half]] : [];
			} else {
				segs = clipLineToPoly(px, py, dx, dy, g.pts);
			}
			for (const [t0, t1] of segs) {
				this.finishG
					.moveTo(this.sx(px + dx * t0), this.sy(py + dy * t0))
					.lineTo(this.sx(px + dx * t1), this.sy(py + dy * t1))
					.stroke({ width, color, alpha });
			}
		}
	}

	private hueColor(h: number): number {
		const f = (n: number) => {
			const k = (n + h * 6) % 6;
			return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))));
		};
		return (f(5) << 16) | (f(3) << 8) | f(1);
	}

	// --- trails ------------------------------------------------------------------

	private trackTrail(id: number, c: { x: number; y: number }, style: string, dt: number): void {
		const last = this.lastCentres.get(id);
		this.lastCentres.set(id, c);
		if (!last) return;
		const speed = Math.hypot(c.x - last.x, c.y - last.y) / Math.max(dt, 1e-3);
		if (style === "rainbow") {
			const t = this.trails.get(id) ?? [];
			if (speed > 0.5) {
				t.push(c);
				if (t.length > TRAIL_LEN) t.shift();
			} else if (t.length) {
				t.shift();
			}
			this.trails.set(id, t);
			return;
		}
		this.trails.delete(id);
		if (speed < 1.5) return;
		const count = Math.min(2, Math.floor(speed / 8) + 1);
		for (let k = 0; k < count; k++) {
			if (style === "sparks") {
				this.spawn({
					x: c.x,
					y: c.y,
					vx: -(c.x - last.x) / dt * 0.15 + (Math.random() - 0.5) * 3,
					vy: -(c.y - last.y) / dt * 0.15 + (Math.random() - 0.5) * 3 - 1,
					life: 0,
					maxLife: 0.35 + Math.random() * 0.3,
					size: 0.06 + Math.random() * 0.05,
					color: Math.random() < 0.5 ? 0xffb03b : 0xff6a2b,
					kind: "spark",
					spin: 0,
					rot: 0,
				});
			} else if (Math.random() < 0.5) {
				this.spawn({
					x: c.x + (Math.random() - 0.5) * 0.2,
					y: c.y + (Math.random() - 0.5) * 0.2,
					vx: (Math.random() - 0.5) * 0.5,
					vy: -0.6 - Math.random() * 0.4,
					life: 0,
					maxLife: 0.9 + Math.random() * 0.5,
					size: 0.18 + Math.random() * 0.12,
					color: Math.random() < 0.5 ? 0x9a9a9a : 0x7a7a7a,
					kind: "smoke",
					spin: 0,
					rot: 0,
				});
			}
		}
	}

	private drawRainbowTrails(): void {
		const G = this.trailG;
		for (const t of this.trails.values()) {
			if (t.length < 2) continue;
			for (let i = 1; i < t.length; i++) {
				const k = i / t.length;
				for (let band = 0; band < 3; band++) {
					const off = (band - 1) * 0.13;
					const a = t[i - 1];
					const b = t[i];
					const ang = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
					const ox = Math.cos(ang) * off;
					const oy = Math.sin(ang) * off;
					G.moveTo(this.sx(a.x + ox), this.sy(a.y + oy))
						.lineTo(this.sx(b.x + ox), this.sy(b.y + oy))
						.stroke({ width: Math.max(2, this.scale * 0.14 * k), color: RAINBOW[(i + band * 2) % RAINBOW.length], alpha: 0.85 * k });
				}
			}
		}
	}

	// --- thruster flames ------------------------------------------------------------

	private drawFlame(t: Thrusters): void {
		const shape = (t as unknown as { shape?: ShapePart }).shape;
		const body = shape?.GetBody?.();
		const rel = (t as unknown as { relativeThrusterPos?: unknown }).relativeThrusterPos;
		const firing =
			t.isInitted &&
			((t as unknown as { isKeyDown?: boolean }).isKeyDown || (t as unknown as { triggerThruster?: boolean }).triggerThruster || t.autoOn);
		if (!body || !rel || !firing) return;
		let pos: { x: number; y: number };
		let bodyAngle: number;
		try {
			pos = (body as any).GetWorldPoint(rel);
			bodyAngle = (body as any).GetAngle();
		} catch {
			return;
		}
		const isBalloon = (t as unknown as { isBalloon?: boolean }).isBalloon;
		// Exhaust points opposite the thrust direction.
		const ang = (isBalloon ? -Math.PI / 2 : t.angle + bodyAngle) + Math.PI;
		const len = (0.7 + Math.min(30, t.strength) * 0.05) * (0.8 + Math.random() * 0.35);
		const x = this.sx(pos.x);
		const y = this.sy(pos.y);
		const L = len * this.scale;
		const W = 0.22 * this.scale;
		const dx = Math.cos(ang);
		const dy = Math.sin(ang);
		const nx = -dy;
		const ny = dx;
		const layers = [
			{ l: 1, w: 1, color: 0x2a6bff, alpha: 0.45 },
			{ l: 0.75, w: 0.6, color: 0x5fd2ff, alpha: 0.7 },
			{ l: 0.4, w: 0.3, color: 0xe8fbff, alpha: 0.95 },
		];
		for (const ly of layers) {
			this.fxG
				.poly([x + nx * W * ly.w, y + ny * W * ly.w, x + dx * L * ly.l, y + dy * L * ly.l, x - nx * W * ly.w, y - ny * W * ly.w])
				.fill({ color: ly.color, alpha: ly.alpha });
		}
		this.fxG.circle(x, y, W * 0.7).fill({ color: 0xbff3ff, alpha: 0.8 });
	}

	// --- particles ---------------------------------------------------------------

	private burst(x: number, y: number, count: number, speed: number): void {
		for (let i = 0; i < count; i++) {
			const a = Math.random() * Math.PI * 2;
			const v = speed * (0.3 + Math.random() * 0.7);
			this.spawn({
				x,
				y,
				vx: Math.cos(a) * v,
				vy: Math.sin(a) * v - speed * 0.4,
				life: 0,
				maxLife: 1.2 + Math.random() * 0.8,
				size: 0.12 + Math.random() * 0.1,
				color: CONFETTI[i % CONFETTI.length],
				kind: "confetti",
				spin: (Math.random() - 0.5) * 12,
				rot: Math.random() * Math.PI,
			});
		}
	}

	private spawn(p: Particle): void {
		if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
		this.particles.push(p);
	}

	private stepParticles(dt: number): void {
		const alive: Particle[] = [];
		for (const p of this.particles) {
			p.life += dt;
			if (p.life >= p.maxLife) continue;
			const gravity = p.kind === "smoke" ? -0.3 : p.kind === "confetti" ? 6 : 9;
			const drag = p.kind === "confetti" ? 0.985 : 0.97;
			p.vx *= drag;
			p.vy = p.vy * drag + gravity * dt;
			p.x += p.vx * dt;
			p.y += p.vy * dt;
			p.rot += p.spin * dt;
			alive.push(p);
		}
		this.particles = alive;
	}

	private drawParticles(): void {
		const G = this.fxG;
		for (const p of this.particles) {
			const k = 1 - p.life / p.maxLife;
			const x = this.sx(p.x);
			const y = this.sy(p.y);
			const s = Math.max(1, p.size * this.scale);
			if (p.kind === "smoke") {
				G.circle(x, y, s * (1.6 - k * 0.6)).fill({ color: p.color, alpha: 0.35 * k });
			} else if (p.kind === "spark") {
				G.circle(x, y, s * (0.5 + k * 0.5)).fill({ color: p.color, alpha: k });
			} else {
				const c = Math.cos(p.rot);
				const sn = Math.sin(p.rot);
				const hw = s;
				const hh = s * 0.45 * Math.abs(Math.cos(p.rot * 1.7));
				G.poly([
					x + (-hw * c - -hh * sn), y + (-hw * sn + -hh * c),
					x + (hw * c - -hh * sn), y + (hw * sn + -hh * c),
					x + (hw * c - hh * sn), y + (hw * sn + hh * c),
					x + (-hw * c - hh * sn), y + (-hw * sn + hh * c),
				]).fill({ color: p.color, alpha: Math.min(1, k * 1.5) });
			}
		}
	}

	destroy(): void {
		this.view.destroy({ children: true });
		this.particles = [];
		this.trails.clear();
	}
}
