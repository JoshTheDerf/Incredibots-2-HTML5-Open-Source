// IncrediBots 3 save-code / file import — node-clean (no pixi; check:core gates).
//
// Reads designs saved by IncrediBots 3 and maps them onto this game's parts and
// sandbox settings (a DecodedRobot), reporting anything that could not be
// carried over as human-readable warnings.
//
// ---------------------------------------------------------------------------
// FORMAT (IncrediBots 3 save stream)
//
// A save CODE is base64 text of a zlib-compressed stream; a save FILE holds the
// compressed bytes directly. Inflated, the stream is big-endian, with Flash
// "UTF" strings (u16 length + UTF-8 bytes) and AMF3 objects:
//
//   UTF     version             e.g. "0.00.33b" (major.minor.patch + a|b|r stage)
//   int32   kind                0 robot, 1 replay, 2 challenge
//   AMF3    parts               array of part records (see below)
//   AMF3    settings            sandbox-settings record
//   UTF     creatorName, creatorId, id, name, description
//   int32   exposure, editable
//   -- kind 1 (replay) only:
//   uint32  frameCount
//   AMF3    syncPoints          [{ keyFrame, positions[{x,y}], angles[] }]
//   AMF3    keyPresses          [{ keyFrame, key, up }]
//   AMF3    triggerPresses      (ignored)
//   AMF3    cameraMovements     [{ keyFrame, x, y, scale, brokeFocus }]
//   ...     (optional trailing fields; ignored)
//
// Part records are plain objects whose `name` selects the type: "Circle",
// "Bomb", "Rectangle", "Triangle", "Polygon", "TextPart", "Fixed joint",
// "Rotating joint", "Sliding joint", "Thrusters". Shapes carry world-space
// `vertices` (rectangles/triangles/polygons) or x/y/radius (circles/bombs);
// joints reference shapes by `part1Index`/`part2Index`, thrusters by
// `partIndex` (indices into the parts array). Robots and challenges import as
// designs; a replay imports its embedded design plus the recorded trajectories.
//
// Older saves need value fix-ups, gated on the saved version (inclusive):
//   <= 0.00.10a  bomb delay is in 30 fps frames (convert to ms); missing
//                waterHeightOscSpeed means 4000
//   <= 0.00.18a  restitution is on a 0..54.8 scale (rescale to 0..40)
//   <= 0.00.22a  bomb sensitivity used an older curve (remapped)
//
// UNIT MAPPING (IncrediBots 3 field -> our field)
//   density            unchanged (both use (d + 5) / 10)
//   friction  f        f - 5          (theirs f/40, ours (f+5)/40)
//   restitution r      r * 1.25 - 8   (theirs r/40, ours (r+8)/50)
//   gravityY / gravityX  g / 1.63098878695 (UI value -> m/s²)
//   rotating joint strength s   s / 3 (theirs drive torque s*10, ours s*30)
//   rotating joint limits       positive degrees; our lower limit is signed
//   sliding joint speed s       s * 2.5 (we drive pistons at speed * 0.4)
//   thruster strength s         sqrt(max(0, (s*452/3 - 10) / 10)) (their force
//                               is linear s*452/3, ours 10 + s²*10)
//   thruster angle a            a - PI/2
//   colours (uint)              split into red/green/blue
//   key codes                   unchanged
// ---------------------------------------------------------------------------

import { loadedPartCosmetics } from "./partCosmetics";
import { b2Vec2 } from "../Box2D";
import { ByteArray } from "../General/ByteArray";
import { SandboxSettings } from "../Game/SandboxSettings";
import { Base64Decoder } from "../mx/utils/Base64Decoder";
import { Bomb } from "../Parts/Bomb";
import { Circle } from "../Parts/Circle";
import { FixedJoint } from "../Parts/FixedJoint";
import { JointPart } from "../Parts/JointPart";
import type { Part } from "../Parts/Part";
import { Polygon } from "../Parts/Polygon";
import { PrismaticJoint } from "../Parts/PrismaticJoint";
import { Rectangle } from "../Parts/Rectangle";
import { RevoluteJoint } from "../Parts/RevoluteJoint";
import { ShapePart } from "../Parts/ShapePart";
import { TextPart } from "../Parts/TextPart";
import { Thrusters } from "../Parts/Thrusters";
import { Triangle } from "../Parts/Triangle";
import {
	MAX_FRICTION,
	MAX_RESTITUTION,
	MIN_FRICTION,
	MIN_RESTITUTION,
	TRIGGER_DESTROY,
	TRIGGER_FIRE,
} from "../Parts/partDefaults";
import { EXPO_PUBLIC_EDITABLE, EXPO_PUBLIC_UNEDITABLE, type ExposureFlags } from "./exposure";
import type { DecodedRobot } from "./robotSerialization";
import { sniffFileBytes, VERSION_PREFIX } from "./serializationVersion";

/** Thrown for unreadable input. */
export const IB3_READ_ERROR = "This IncrediBots 3 code could not be read: it is incomplete, corrupted, or not an IncrediBots 3 save.";

/** UI gravity -> m/s². */
const GRAVITY_DIVISOR = 1.63098878695;

/** Save kinds. */
export const IB3_TYPE_ROBOT = 0;
export const IB3_TYPE_REPLAY = 1;
export const IB3_TYPE_CHALLENGE = 2;

/** Header fields of an IncrediBots 3 save. */
export interface IB3Meta {
	version: string;
	type: number;
	creatorName: string;
	creatorId: string;
	id: string;
	name: string;
	description: string;
	exposure: number;
	editable: number;
}

/**
 * The recorded run of a replay save. Each sync point stores one pose per index
 * of the saved parts array, so pose i belongs to the shape built from part
 * record i; trajectories are keyed by that ShapePart OBJECT (the same instance
 * that ends up in robot.parts), so playback never depends on part ordering.
 * Poses for indices past the saved parts (terrain) are ignored.
 */
export interface IB3ReplayData {
	/** keyFrame of each sync point (playback frame timeline). */
	syncFrames: number[];
	/** Per-shape trajectory across the sync frames. */
	trajectories: Map<ShapePart, { positions: { x: number; y: number }[]; angles: number[] }>;
	/** Recorded camera pans/zooms + focus-break markers. */
	cameraMovements: { frame: number; x: number; y: number; scale: number; brokeFocus: boolean }[];
	/** Recorded key-DOWN presses (text display / cannon fire react in playback). */
	keyPresses: { frame: number; key: number }[];
	/** Total recorded frame count. */
	numFrames: number;
}

export interface IB3ImportResult {
	robot: DecodedRobot;
	ib3: IB3Meta;
	warnings: string[];
	/** The recorded run, for replay saves whose recording decoded. */
	replay?: IB3ReplayData;
}

type Rec = Record<string, unknown>;
type Vec = { x: number; y: number };

// --- value helpers ---------------------------------------------------------

const has = (o: unknown, k: string): boolean => o != null && Object.prototype.hasOwnProperty.call(o, k);
const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : d);
const int = (v: unknown, d = 0): number => Math.trunc(num(v, d));
const clamp = (lo: number, hi: number, v: number): number => Math.min(hi, Math.max(lo, v));
const rgb = (c: number): [number, number, number] => [(c >>> 16) & 0xff, (c >>> 8) & 0xff, c & 0xff];

/** Set `target[key]` from `rec[field]` when present, via `read`. */
function copyIf<T>(rec: Rec, field: string, read: (v: unknown) => T, apply: (v: T) => void): void {
	if (has(rec, field)) apply(read(rec[field]));
}
const asBool = (v: unknown): boolean => Boolean(v);

// --- versions --------------------------------------------------------------

/** Release stage order: alpha < beta < release. */
const STAGE_RANK: Record<string, number> = { a: 0, b: 1, r: 2, "": 2 };

/** Parse "M.m.p[stage]" into a sortable tuple [M, m, p, stageRank]. */
function versionKey(v: string): [number, number, number, number] {
	const lower = v.toLowerCase();
	const stageAt = lower.search(/[abr]/);
	const stage = stageAt < 0 ? "" : lower[stageAt];
	const nums = (stageAt < 0 ? lower : lower.slice(0, stageAt)).split(".").map((s) => parseInt(s, 10) || 0);
	return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, STAGE_RANK[stage]];
}

/** 1 if `b` is newer than `a`, -1 if older, 0 if the same version. */
export function compareVersions(a: string, b: string): number {
	const ka = versionKey(a);
	const kb = versionKey(b);
	for (let i = 0; i < ka.length; i++) {
		if (kb[i] !== ka[i]) return kb[i] > ka[i] ? 1 : -1;
	}
	return 0;
}

/** True when `version` is `ref` or older (the fix-up gates). */
const savedAtOrBefore = (ref: string, version: string): boolean => compareVersions(ref, version) <= 0;

// --- detection -------------------------------------------------------------

const VERSION_RE = /^\d+\.\d+\.\d+[abr]?/;

/**
 * Heuristic: does this INFLATED stream look like an IncrediBots 3 save? Our own
 * codes start with VERSION_PREFIX (or, for older codes, a design name); an
 * IncrediBots 3 save starts with a version string followed by a kind in 0..2.
 * The read position is restored.
 */
export function looksLikeIB3(b: ByteArray): boolean {
	const saved = b.position;
	try {
		b.position = 0;
		const first = b.readUTF();
		if (first === VERSION_PREFIX || !VERSION_RE.test(first)) return false;
		const kind = b.readInt();
		return kind >= 0 && kind <= 2;
	} catch {
		return false;
	} finally {
		b.position = saved;
	}
}

// --- public decode ---------------------------------------------------------

/** Decode a save CODE (base64) or FILE bytes (compressed). Throws IB3_READ_ERROR on bad input. */
export async function decodeIB3(input: string | ArrayBuffer | Uint8Array): Promise<IB3ImportResult> {
	let b: ByteArray;
	if (typeof input === "string") {
		const decoder = new Base64Decoder();
		decoder.decode(input);
		b = decoder.toByteArray();
	} else {
		b = new ByteArray(input as ArrayBuffer);
	}
	await b.uncompress();
	b.position = 0;
	return decodeIB3FromByteArray(b);
}

/** Decode a FILE that may contain either compressed bytes or a pasted base64 code. */
export async function decodeIB3File(bytes: ArrayBuffer | Uint8Array): Promise<IB3ImportResult> {
	const sniffed = sniffFileBytes(bytes);
	return decodeIB3(sniffed.kind === "code" ? sniffed.code : bytes);
}

/** Decode an already-inflated stream (read from position 0). */
export function decodeIB3FromByteArray(b: ByteArray): IB3ImportResult {
	const warnings = new Set<string>();
	let meta: IB3Meta;
	let partRecords: unknown;
	let settingsRec: Rec | null;
	try {
		b.position = 0;
		const version = b.readUTF();
		const type = b.readInt();
		partRecords = b.readObject();
		settingsRec = b.readObject() as Rec | null;
		meta = {
			version,
			type,
			creatorName: b.readUTF(),
			creatorId: b.readUTF(),
			id: b.readUTF(),
			name: b.readUTF(),
			description: b.readUTF(),
			exposure: b.readInt(),
			editable: b.readInt(),
		};
	} catch {
		throw new Error(IB3_READ_ERROR);
	}
	const list = partRecords as { length?: number } | null;
	if (!list || typeof list.length !== "number") throw new Error(IB3_READ_ERROR);
	const settings = settingsRec ?? {};

	const { parts, shapeAt } = mapParts(list as unknown[], meta.version, warnings);
	const sandbox = mapSettings(settings, meta.version, warnings);

	let replay: IB3ReplayData | undefined;
	if (meta.type === IB3_TYPE_REPLAY) {
		try {
			replay = readRecording(b, shapeAt);
		} catch {
			warnings.add("IB3 replay: the recorded run could not be read; imported as a design.");
		}
	}

	const robot: DecodedRobot = {
		parts,
		settings: sandbox,
		cameraX: has(settings, "cameraX") ? num(settings.cameraX) : 0,
		cameraY: has(settings, "cameraY") ? num(settings.cameraY) : 0,
		zoomLevel: has(settings, "cameraZoom") ? num(settings.cameraZoom, 30) : 30,
		name: meta.name,
		desc: meta.description,
		version: meta.version,
		exposure: exposureOf(meta),
	};
	return { robot, ib3: meta, warnings: [...warnings], replay };
}

/** Only the `editable` flag has a counterpart in our exposure model. */
function exposureOf(meta: IB3Meta): ExposureFlags {
	const isEditable = meta.editable !== 0;
	return { expo: isEditable ? EXPO_PUBLIC_EDITABLE : EXPO_PUBLIC_UNEDITABLE, isPublic: true, isEditable };
}

/** Read the replay section that follows the header (see FORMAT). */
function readRecording(b: ByteArray, shapeAt: (ShapePart | null)[]): IB3ReplayData {
	const numFrames = b.readUnsignedInt();
	const syncPoints = b.readObject() as { keyFrame: number; positions: (Vec | undefined)[]; angles: unknown[] }[];
	const keyPresses = b.readObject() as { keyFrame: number; key: number; up: boolean }[];
	b.readObject(); // trigger presses: playback is sim-free, nothing to fire
	const camera = b.readObject() as { keyFrame: number; x: number; y: number; scale: number; brokeFocus: boolean }[];

	const trajectories: IB3ReplayData["trajectories"] = new Map();
	shapeAt.forEach((shape, i) => {
		if (!shape) return;
		trajectories.set(shape, {
			positions: syncPoints.map((s) => {
				const p = s.positions[i];
				return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
			}),
			angles: syncPoints.map((s) => (typeof s.angles[i] === "number" ? (s.angles[i] as number) : 0)),
		});
	});
	return {
		numFrames,
		syncFrames: syncPoints.map((s) => s.keyFrame),
		trajectories,
		cameraMovements: camera.map((c) => ({ frame: c.keyFrame, x: c.x, y: c.y, scale: c.scale, brokeFocus: Boolean(c.brokeFocus) })),
		// Key-up events don't matter for sim-free playback.
		keyPresses: keyPresses.filter((k) => !k.up).map((k) => ({ frame: k.keyFrame, key: k.key })),
	};
}

// --- parts -----------------------------------------------------------------

const SHAPE_NAMES = new Set(["Rectangle", "Triangle", "Polygon", "Circle", "Bomb"]);
const JOINT_NAMES = new Set(["Fixed joint", "Rotating joint", "Sliding joint"]);

/** A shape record may expand into several parts (fallback triangulation). */
interface BuiltShape {
	primary: ShapePart;
	extra: Part[];
}

/**
 * Build parts in three passes — shapes/text first (so references resolve),
 * then joints, then thrusters — and finally infer trigger actions.
 * `shapeAt[i]` is the shape built from record i (null for non-shapes).
 */
function mapParts(records: unknown[], version: string, warnings: Set<string>): { parts: Part[]; shapeAt: (ShapePart | null)[] } {
	const parts: Part[] = [];
	const shapeAt: (ShapePart | null)[] = new Array(records.length).fill(null);
	const joints: Rec[] = [];
	const thrusters: Rec[] = [];
	const shapeRef = (index: unknown): ShapePart | null => {
		const i = int(index, -1);
		return i >= 0 && i < shapeAt.length ? shapeAt[i] : null;
	};

	records.forEach((raw, i) => {
		const rec = raw as Rec | null;
		if (!rec) return;
		const kind = String(rec.name);
		if (SHAPE_NAMES.has(kind)) {
			const built = buildShape(kind, rec, version, warnings);
			if (!built) return;
			for (const p of [built.primary, ...built.extra]) {
				if (p instanceof ShapePart) applyShapeFields(p, rec, version, warnings);
				applyAppearance(p, rec, warnings);
			}
			shapeAt[i] = built.primary;
			parts.push(built.primary, ...built.extra);
		} else if (kind === "TextPart") {
			const t = buildText(rec);
			applyAppearance(t, rec, warnings);
			parts.push(t);
		} else if (JOINT_NAMES.has(kind)) {
			joints.push(rec);
		} else if (kind === "Thrusters") {
			thrusters.push(rec);
		} else {
			warnings.add(`An unknown IB3 part type ("${kind}") was skipped.`);
		}
	});

	for (const rec of joints) {
		const a = shapeRef(rec.part1Index);
		const b = shapeRef(rec.part2Index);
		if (!a || !b) {
			warnings.add("A joint referenced a missing/unmapped part and was skipped.");
			continue;
		}
		const joint = buildJoint(String(rec.name), rec, a, b);
		if (joint) parts.push(joint);
	}

	for (const rec of thrusters) {
		const target = shapeRef(rec.partIndex);
		if (!target) {
			warnings.add("A thruster referenced a missing/unmapped part and was skipped.");
			continue;
		}
		const t = buildThruster(rec, target);
		applyAppearance(t, rec, warnings);
		parts.push(t);
	}

	inferTriggerActions(parts, warnings);
	// Loaded parts show only their author's looks (none, for IB3): see partCosmetics.ts.
	for (const p of parts) p.cosmetics = loadedPartCosmetics("");
	return { parts, shapeAt };
}

function readVertices(rec: Rec): Vec[] {
	const raw = rec.vertices as ArrayLike<{ x: unknown; y: unknown }> | undefined;
	if (!raw || typeof raw.length !== "number") return [];
	return Array.from(raw, (v) => ({ x: num(v.x), y: num(v.y) }));
}

function buildShape(kind: string, rec: Rec, version: string, warnings: Set<string>): BuiltShape | null {
	const x = num(rec.x);
	const y = num(rec.y);
	switch (kind) {
		case "Circle": {
			const c = new Circle(x, y, num(rec.radius, 0.5), true);
			c.angle = num(rec.angle);
			return { primary: c, extra: [] };
		}
		case "Bomb":
			return { primary: buildBomb(rec, version), extra: [] };
		case "Triangle": {
			const v = readVertices(rec);
			if (v.length < 3) {
				warnings.add("An IB3 triangle with fewer than 3 vertices was skipped.");
				return null;
			}
			// World-space vertices (rotation baked in), so the angle stays 0.
			return { primary: new Triangle(v[0].x, v[0].y, v[1].x, v[1].y, v[2].x, v[2].y), extra: [] };
		}
		case "Rectangle": {
			const v = readVertices(rec);
			const box = v.length === 4 ? rectangleFrom(v) : null;
			if (box) {
				const r = new Rectangle(box.cx - box.w / 2, box.cy - box.h / 2, box.w, box.h, false);
				r.angle = box.angle;
				return { primary: r, extra: [] };
			}
			// Not actually rectangular: a general convex quad.
			return buildPolygon(v, x, y, warnings);
		}
		case "Polygon":
			return buildPolygon(readVertices(rec), x, y, warnings);
	}
	return null;
}

function buildBomb(rec: Rec, version: string): Bomb {
	const bomb = new Bomb(num(rec.x), num(rec.y), num(rec.radius, 0.5), has(rec, "blastRadius") ? num(rec.blastRadius, 4) : 4, true);
	bomb.angle = num(rec.angle);
	// Older saves name the strength field `blastStrength`.
	copyIf(rec, "blastStrength", (v) => num(v, bomb.strength), (v) => (bomb.strength = v));
	copyIf(rec, "strength", (v) => num(v, bomb.strength), (v) => (bomb.strength = v));
	copyIf(rec, "delay", num, (d) => {
		const ms = savedAtOrBefore("0.00.10a", version) ? (d / 30) * 1000 : d;
		bomb.delay = Math.trunc(ms);
	});
	copyIf(rec, "sensitivity", num, (s) => {
		bomb.sensitivity = savedAtOrBefore("0.00.22a", version) ? (200 - (Math.sqrt(100 - (200 - s * 2)) + 10) * 10) / 2 : s;
	});
	copyIf(rec, "delayAfterTrigger", asBool, (v) => (bomb.delayAfterTrigger = v));
	copyIf(rec, "explodeOnImpact", asBool, (v) => (bomb.explodeOnImpact = v));
	copyIf(rec, "delayAfterImpact", asBool, (v) => (bomb.delayAfterImpact = v));
	copyIf(rec, "repeat", int, (v) => (bomb.repeat = v));
	copyIf(rec, "repeatable", asBool, (v) => (bomb.repeatable = v));
	copyIf(rec, "sensitive", asBool, (v) => (bomb.sensitive = v));
	copyIf(rec, "deflect", asBool, (v) => (bomb.deflect = v));
	return bomb;
}

/**
 * Import a polygon as ONE Polygon part (concave or many-vertex rings are split
 * into convex fixtures by Polygon.Init). Only degenerate or self-intersecting
 * rings fall back to welded fan triangles.
 */
function buildPolygon(v: Vec[], cx: number, cy: number, warnings: Set<string>): BuiltShape | null {
	if (v.length >= 3 && Polygon.isSimple(v)) {
		return { primary: new Polygon(v.map((p) => new b2Vec2(p.x, p.y))), extra: [] };
	}
	if (v.length >= 3) warnings.add("An IB3 polygon was self-intersecting and was approximated with welded triangles.");
	return weldedFan(v, cx, cy);
}

/** If 4 world-space corners form a (possibly rotated) rectangle, return its box. */
function rectangleFrom(v: Vec[]): { cx: number; cy: number; w: number; h: number; angle: number } | null {
	const edge = (i: number) => ({ x: v[(i + 1) % 4].x - v[i].x, y: v[(i + 1) % 4].y - v[i].y });
	const e = [edge(0), edge(1), edge(2), edge(3)];
	const len = e.map((d) => Math.hypot(d.x, d.y));
	const tol = 1e-3 * Math.max(1, len[0], len[1]);
	if (Math.abs(len[0] - len[2]) > tol || Math.abs(len[1] - len[3]) > tol) return null;
	const cos = (e[0].x * e[1].x + e[0].y * e[1].y) / (len[0] * len[1] || 1);
	if (Math.abs(cos) >= 1e-2) return null;
	return {
		cx: (v[0].x + v[1].x + v[2].x + v[3].x) / 4,
		cy: (v[0].y + v[1].y + v[2].y + v[3].y) / 4,
		w: len[0],
		h: len[1],
		angle: Math.atan2(e[0].y, e[0].x),
	};
}

/** Fan-triangulate from v0 and weld every triangle to the first at (cx, cy). */
function weldedFan(v: Vec[], cx: number, cy: number): BuiltShape | null {
	if (v.length < 3) return null;
	const tris: Triangle[] = [];
	for (let i = 1; i + 1 < v.length; i++) tris.push(new Triangle(v[0].x, v[0].y, v[i].x, v[i].y, v[i + 1].x, v[i + 1].y));
	const extra: Part[] = [];
	for (const t of tris.slice(1)) extra.push(t, new FixedJoint(tris[0], t, cx, cy));
	return { primary: tris[0], extra };
}

function buildText(rec: Rec): TextPart {
	const t = new TextPart(null, num(rec.x), num(rec.y), num(rec.width, 5), num(rec.height, 2), has(rec, "text") ? String(rec.text) : "", true);
	copyIf(rec, "size", (v) => num(v, t.size), (v) => (t.size = v));
	copyIf(rec, "scaleWithZoom", asBool, (v) => (t.scaleWithZoom = v));
	copyIf(rec, "keyShow", (v) => int(v, t.displayKey), (v) => (t.displayKey = v));
	// A key-toggled text is not always visible; visibleOnStart is its initial state.
	t.alwaysVisible = !(has(rec, "enableKey") && Boolean(rec.enableKey));
	copyIf(rec, "visibleOnStart", asBool, (v) => (t.visibleOnStart = v));
	copyIf(rec, "angle", num, (v) => (t.angle = v));
	return t;
}

/** Their limits use Number.MAX_VALUE for "unlimited"; anything this large counts. */
const UNLIMITED = 1e30;

function buildJoint(kind: string, rec: Rec, a: ShapePart, b: ShapePart): JointPart | null {
	// A joint's triggerList (CSV of source names it listens to) has the same
	// meaning and format as ours. Its ACTION is inferred later.
	const triggerList = has(rec, "triggerList") ? String(rec.triggerList) : "";
	if (kind === "Fixed joint") {
		const fj = new FixedJoint(a, b, num(rec.x), num(rec.y));
		fj.triggerList = triggerList;
		return fj;
	}
	if (kind === "Rotating joint") {
		const rj = new RevoluteJoint(a, b, num(rec.x), num(rec.y));
		rj.triggerList = triggerList;
		copyIf(rec, "enableMotor", asBool, (v) => (rj.enableMotor = v));
		copyIf(rec, "autoCW", asBool, (v) => (rj.autoCW = v));
		copyIf(rec, "autoCCW", asBool, (v) => (rj.autoCCW = v));
		copyIf(rec, "keyCW", (v) => int(v, rj.motorCWKey), (v) => (rj.motorCWKey = v));
		copyIf(rec, "keyCCW", (v) => int(v, rj.motorCCWKey), (v) => (rj.motorCCWKey = v));
		copyIf(rec, "strength", num, (v) => (rj.motorStrength = v / 3));
		copyIf(rec, "speed", num, (v) => (rj.motorSpeed = v));
		copyIf(rec, "floppy", asBool, (v) => (rj.isStiff = !v));
		const upper = has(rec, "upperLimit") ? num(rec.upperLimit, Number.MAX_VALUE) : Number.MAX_VALUE;
		const lower = has(rec, "lowerLimit") ? num(rec.lowerLimit, Number.MAX_VALUE) : Number.MAX_VALUE;
		rj.motorUpperLimit = upper >= UNLIMITED ? Number.MAX_VALUE : upper;
		rj.motorLowerLimit = lower >= UNLIMITED ? -Number.MAX_VALUE : -lower;
		copyIf(rec, "enableKeyCW", asBool, (v) => (rj.enableKeyCW = v));
		copyIf(rec, "enableKeyCCW", asBool, (v) => (rj.enableKeyCCW = v));
		return rj;
	}
	if (kind === "Sliding joint") {
		const pj = new PrismaticJoint(a, b, num(rec.anchor1x), num(rec.anchor1y), num(rec.anchor2x), num(rec.anchor2y));
		pj.triggerList = triggerList;
		copyIf(rec, "enableMotor", asBool, (v) => (pj.enablePiston = v));
		copyIf(rec, "strength", num, (v) => (pj.pistonStrength = v));
		copyIf(rec, "speed", num, (v) => (pj.pistonSpeed = v * 2.5));
		copyIf(rec, "floppy", asBool, (v) => (pj.isStiff = !v));
		copyIf(rec, "autoExpand", asBool, (v) => (pj.autoExpand = v));
		copyIf(rec, "autoRetract", asBool, (v) => (pj.autoRetract = v));
		pj.autoOscillate = pj.autoExpand && pj.autoRetract;
		copyIf(rec, "keyExpand", (v) => int(v, pj.pistonUpKey), (v) => (pj.pistonUpKey = v));
		copyIf(rec, "keyRetract", (v) => int(v, pj.pistonDownKey), (v) => (pj.pistonDownKey = v));
		applyCollisionLayers(pj, rec);
		copyIf(rec, "selfColl", asBool, (v) => (pj.subColl = v));
		copyIf(rec, "buoyant", asBool, (v) => (pj.buoyant = v));
		copyIf(rec, "beginExpanded", asBool, (v) => (pj.beginExpanded = v));
		copyIf(rec, "enableKeyExpand", asBool, (v) => (pj.enableKeyExpand = v));
		copyIf(rec, "enableKeyRetract", asBool, (v) => (pj.enableKeyRetract = v));
		return pj;
	}
	return null;
}

function buildThruster(rec: Rec, target: ShapePart): Thrusters {
	const t = new Thrusters(target, num(rec.x), num(rec.y));
	copyIf(rec, "angle", num, (v) => (t.angle = v - Math.PI / 2));
	copyIf(rec, "strength", num, (v) => {
		const force = clamp(0, 40, v) * (452 / 3);
		t.strength = Math.sqrt(Math.max(0, (force - 10) / 10));
	});
	copyIf(rec, "thrustKey", int, (v) => (t.thrustKey = v));
	copyIf(rec, "autoOn", asBool, (v) => (t.autoOn = v));
	copyIf(rec, "enableKey", asBool, (v) => (t.enableKey = v));
	copyIf(rec, "triggerList", String, (v) => (t.triggerList = v));
	return t;
}

/** Layer flags A-D; there is no aggregate flag in the source, so derive `collide`. */
function applyCollisionLayers(p: { collA: boolean; collB: boolean; collC: boolean; collD: boolean; collide: boolean }, rec: Rec): void {
	copyIf(rec, "collA", asBool, (v) => (p.collA = v));
	copyIf(rec, "collB", asBool, (v) => (p.collB = v));
	copyIf(rec, "collC", asBool, (v) => (p.collC = v));
	copyIf(rec, "collD", asBool, (v) => (p.collD = v));
	p.collide = p.collA || p.collB || p.collC || p.collD;
}

/** Material, collision and behaviour flags shared by every shape record. */
function applyShapeFields(shape: ShapePart, rec: Rec, version: string, warnings: Set<string>): void {
	copyIf(rec, "density", (v) => num(v, shape.density), (v) => (shape.density = v));
	copyIf(rec, "friction", num, (f) => {
		const ours = f - 5;
		shape.friction = clamp(MIN_FRICTION, MAX_FRICTION, ours);
		if (ours !== shape.friction) warnings.add("Some friction values were outside the supported range and were clamped.");
	});
	copyIf(rec, "restitution", num, (r) => {
		const scaled = savedAtOrBefore("0.00.18a", version) ? (r / 54.8) * 40 : r;
		const ours = scaled * 1.25 - 8;
		shape.restitution = clamp(MIN_RESTITUTION, MAX_RESTITUTION, ours);
		if (ours !== shape.restitution) warnings.add("Some restitution values were outside the supported range and were clamped.");
	});
	copyIf(rec, "selfColl", asBool, (v) => (shape.subColl = v));
	copyIf(rec, "buoyant", asBool, (v) => (shape.buoyant = v));
	copyIf(rec, "fixated", asBool, (v) => (shape.isStatic = v));
	copyIf(rec, "fixedRotation", asBool, (v) => (shape.fixedRotation = v));
	copyIf(rec, "cameraFocus", asBool, (v) => (shape.isCameraFocus = v));
	copyIf(rec, "draggable", asBool, (v) => (shape.undragable = !v));
	applyCollisionLayers(shape, rec);
	// triggerList on a bomb lists what it LISTENS to; on any other shape it is
	// the name the shape BROADCASTS (our triggerName). Actions are inferred later.
	if (has(rec, "triggerList") && String(rec.triggerList).replace(/[, ]/g, "") !== "") {
		if (shape instanceof Bomb) {
			shape.triggerList = String(rec.triggerList);
		} else {
			shape.triggerName = String(rec.triggerList);
			shape.onGroundHit = false;
			shape.onSameName = false;
		}
	}
}

/** Colour, opacity, outline and display flags shared by every part record. */
function applyAppearance(p: Part, rec: Rec, warnings: Set<string>): void {
	const target = p as unknown as Rec;
	if (has(rec, "terrain") && "terrain" in target) target.terrain = Boolean(rec.terrain);
	if (has(rec, "color") && "red" in target) [target.red, target.green, target.blue] = rgb(num(rec.color));
	if (has(rec, "opacity") && "opacity" in target) target.opacity = int(rec.opacity);
	if (has(rec, "outlines") && "outline" in target) target.outline = Boolean(rec.outlines);
	copyIf(rec, "graphicType", int, (v) => (p.graphicType = v));
	copyIf(rec, "borderOpacity", int, (v) => (p.borderOpacity = v));
	copyIf(rec, "locked", asBool, (v) => (p.locked = v));
	copyIf(rec, "visualInSim", asBool, (v) => (p.visualInSim = v));
	copyIf(rec, "scaleToZoom", asBool, (v) => (p.scaleToZoom = v));
	if (has(rec, "partOfChallenge") && rec.partOfChallenge) warnings.add("IB3 challenge-locked parts were imported as normal parts.");
}

// --- triggers --------------------------------------------------------------
//
// Our trigger model (src/core/triggers.ts): a SOURCE shape has a name
// (triggerName) and an ACTION (rotate CW/CCW, expand/contract, fire, destroy);
// a TARGET lists the source names it listens to (triggerList). IncrediBots 3
// saves keep only the names: targets' triggerList and the source shapes' own
// triggerList (imported as triggerName above). The ACTION is therefore inferred
// from what each target type can do: bombs only detonate and thrusters only
// thrust (FIRE), fixed joints only break (DESTROY). Rotating and sliding joints
// need a direction the save never recorded, so they stay inert (with a warning)
// until the user picks one.

function inferTriggerActions(parts: Part[], warnings: Set<string>): void {
	const names = (csv: string): string[] => csv.replace(/ /g, "").split(",").filter(Boolean);
	const fireNames = new Set<string>();
	const breakNames = new Set<string>();
	for (const p of parts) {
		if (p instanceof Bomb || p instanceof Thrusters) names(p.triggerList).forEach((n) => fireNames.add(n));
		else if (p instanceof FixedJoint) names(p.triggerList).forEach((n) => breakNames.add(n));
		else if ((p instanceof RevoluteJoint || p instanceof PrismaticJoint) && names(p.triggerList).length > 0) {
			warnings.add(
				"An IB3 rotating/sliding joint's trigger direction is not stored in the IB3 format; " +
					"the joint was wired to its trigger source but its rotate/expand direction defaults to " +
					"inactive and must be set in the editor.",
			);
		}
	}
	for (const p of parts) {
		if (!(p instanceof ShapePart) || p instanceof Bomb) continue;
		const own = names(p.triggerName);
		if (own.length === 0) continue;
		const fires = own.some((n) => fireNames.has(n));
		const breaks = own.some((n) => breakNames.has(n));
		p.triggerAction = breaks && !fires ? TRIGGER_DESTROY : TRIGGER_FIRE;
		if (breaks && fires) {
			warnings.add(
				"An IB3 trigger source drives both a break-on-trigger (fixed joint) and an " +
					"activate-on-trigger (bomb/thruster) target through the same name; the source was set " +
					"to activate, so the fixed joint will not break. Split the trigger name in the editor.",
			);
		}
	}
}

// --- sandbox settings ------------------------------------------------------

/** skyType -> our background (-1 custom colour, 0 sky, 1 space, 2 night). */
const SKY_TO_BACKGROUND: Record<number, number> = {
	[-1]: SandboxSettings.BACKGROUND_SOLID_COLOUR,
	0: SandboxSettings.BACKGROUND_SKY,
	1: SandboxSettings.BACKGROUND_SPACE,
	2: SandboxSettings.BACKGROUND_NIGHT,
};

/** Water fields share our names; [field, reader]. */
const WATER_FIELDS: [keyof SandboxSettings & string, (v: unknown, d: number) => number | boolean][] = [
	["waterEnabled", (v) => Boolean(v)],
	["waterType", (v) => int(v)],
	["waterDensity", (v, d) => num(v, d)],
	["waterHeight", (v) => num(v)],
	["waterColor", (v) => num(v)],
	["waterOpacity", (v) => int(v)],
	["waterLinearDrag", (v) => num(v)],
	["waterAngularDrag", (v) => num(v)],
	["waterHeightOsc", (v) => num(v)],
	["waterHeightOscSpeed", (v) => int(v)],
	["waterTiltOsc", (v) => num(v)],
	["waterTiltOscSpeed", (v) => num(v)],
];

function mapSettings(s: Rec, version: string, warnings: Set<string>): SandboxSettings {
	// Gravity is stored as a UI value; 16 when absent.
	const gravity = num(has(s, "gravityY") ? s.gravityY : 16, 16) / GRAVITY_DIVISOR;
	const size = has(s, "size") ? clamp(0, 3, int(s.size)) : 0;
	// groundType 0 = shore (our LAND on style-1 ground), 1 = island.
	const terrainType = has(s, "groundType") && int(s.groundType) === 1 ? SandboxSettings.TERRAIN_ISLAND : SandboxSettings.TERRAIN_LAND;
	// The saved `theme` has no visible effect on their ground, so it is not mapped.
	const terrainTheme = 0;

	const skyType = has(s, "skyType") ? int(s.skyType) : 0;
	let background = SKY_TO_BACKGROUND[skyType];
	if (background === undefined) {
		background = SandboxSettings.BACKGROUND_SKY;
		warnings.add("IB3 sky type has no IB2 equivalent; imported as blue sky.");
	}
	const [br, bg, bb] = background === SandboxSettings.BACKGROUND_SOLID_COLOUR && has(s, "skyColor") ? rgb(num(s.skyColor)) : [0, 0, 0];

	const settings = new SandboxSettings(gravity, size, terrainType, terrainTheme, background, br, bg, bb);
	const writable = settings as unknown as Record<string, number | boolean>;
	for (const [field, read] of WATER_FIELDS) {
		if (has(s, field)) writable[field] = read(s[field], writable[field] as number);
	}
	if (!has(s, "waterHeightOscSpeed") && savedAtOrBefore("0.00.10a", version)) settings.waterHeightOscSpeed = 4000;

	settings.gravityX = has(s, "gravityX") ? num(s.gravityX) / GRAVITY_DIVISOR : 0;
	settings.restitutionType = has(s, "restitutionType") ? int(s.restitutionType) : 0;
	// These bots were tuned on Box2DFlash 2.1a and positioned for the shore/island
	// ground layout, so default to that engine and ground style.
	settings.physicsEngine = SandboxSettings.ENGINE_IB3;
	settings.groundStyle = SandboxSettings.GROUND_STYLE_IB3;
	return settings;
}
