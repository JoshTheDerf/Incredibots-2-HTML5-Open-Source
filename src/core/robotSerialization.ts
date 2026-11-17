// Node-clean robot (de)serialization.
//
// Derived from the pure part-array <-> ByteArray encoding of the original
// IncrediBots 2 source (src/General/Database.ts: PutPartsIntoByteArray /
// ExtractPartsFromByteArray / PutRobotIntoByteArray / ExtractRobotFromByteArray),
// extracted so the headless GameCore can (de)serialize robots WITHOUT importing
// Database.ts, which pulls in ControllerGame / Gui / pixi.
//
// ROBOT CODE FORMAT (base64 of a zlib-compressed big-endian stream):
//
//   [UTF VERSION_PREFIX, UTF version+" ibro"]   optional header (see
//                                               serializationVersion.ts); absent
//                                               on original IB2 codes
//   UTF    name
//   UTF    description
//   int32  shared        (always 1 when written)
//   int32  exposure + 2  (see exposure.ts)
//   int32  prop          (always 0 when written)
//   AMF3   parts         array of part objects: every public field of each part,
//                        tagged by `type`; shapes/text precede joints/thrusters,
//                        which reference shapes by array index
//                        (part1Index/part2Index, shapeIndex)
//   AMF3   settings      SandboxSettings (all public fields)
//   float32 cameraX, cameraY, zoomLevel   (MAX_VALUE = "not set")
//
// Fields added after the original IB2 format (materials, collision layers,
// triggers, water, bombs, polygons, ...) are OPTIONAL on read: when absent the
// documented default is used, so every older code still loads.
//
// IncrediBots 3 saves use a different layout and are routed to ib3Import.ts.
//
// Only ByteArray, the Part classes, Util, SandboxSettings and Base64Decoder are
// referenced — all node-clean (verified by scripts/check-core-node.ts).

import { b2Vec2 } from "../Box2D";
import { ByteArray } from "../General/ByteArray";
import { Util } from "../General/Util";
import { SandboxSettings } from "../Game/SandboxSettings";
import { Base64Decoder } from "../mx/utils/Base64Decoder";
import { DEFAULT_FRICTION, DEFAULT_RESTITUTION, TRIGGER_NONE } from "../Parts/partDefaults";
import { decodeExposureInt, EXPO_PUBLIC_EDITABLE, type ExposureFlags } from "./exposure";
import { bakePartCosmetics, loadedPartCosmetics } from "./partCosmetics";
import { decodeIB3FromByteArray, looksLikeIB3, type IB3Meta } from "./ib3Import";
import { sniffFileBytes, TYPE_TAG_ROBOT, VERSION_PREFIX, VERSION_STRING } from "./serializationVersion";
import { Bomb } from "../Parts/Bomb";
import { Cannon } from "../Parts/Cannon";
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

/** A decoded robot: its parts plus the sandbox/camera settings from the string. */
export interface DecodedRobot {
	parts: Part[];
	settings: SandboxSettings;
	cameraX: number;
	cameraY: number;
	zoomLevel: number;
	/** Header metadata (Wave 3a). Blob decodes (headerless .dat assets) carry defaults. */
	name: string;
	desc: string;
	/** The embedded "2.34.0.0 ibro"-style version string; null on headerless codes. */
	version: string | null;
	/** Decoded exposure (SaveWindow enum) — legacy codes map to public+editable. */
	exposure: ExposureFlags;
	/**
	 * Present ONLY when the code was an IncrediBots 3 import (see ib3Import.ts):
	 * its header (name/creator/version/type) for a UI notice.
	 */
	ib3?: IB3Meta;
	/**
	 * Lossy-conversion notes from an IncrediBots 3 import (fields we can't represent,
	 * approximated geometry, clamped materials). Empty/undefined for native codes.
	 */
	warnings?: string[];
}

/** Default header metadata for headerless blob decodes / legacy fallbacks. */
function defaultHeaderMeta(): Pick<DecodedRobot, "name" | "desc" | "version" | "exposure"> {
	return { name: "", desc: "", version: null, exposure: decodeExposureInt(0) };
}

// --- Part array <-> ByteArray (AMF3 object graph) -------------------------
//
// The parts are re-ordered so all shapes/text precede all joints/thrusters, and
// joints/thrusters record the ARRAY INDEX of the shape(s) they reference (AMF
// can't store live object references across the boundary reliably), then the
// whole array is written as a single AMF3 object (as the original IB2 encoder
// did, src/General/Database.ts).

/** Only parts flagged drawAnyway are stored (terrain etc. is not). */
function isPartOfRobot(p: Part): boolean {
	return p.drawAnyway;
}

/** hasOwnProperty probe for optional AMF part fields. */
function has(od: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(od, key);
}

/**
 * Parse a Polygon's optional bézier fields from a decoded AMF part object. The
 * curved-polygon addition serializes `pointTypes` (number[]), `handlesIn` and
 * `handlesOut` (b2Vec2-shaped {x,y}[] offsets, like `vertices`) as public fields.
 * Absent on pre-bézier codes → all-undefined, which the
 * Polygon ctor treats as an all-VERTEX straight polygon (backward compatible).
 * Exported so challengeSerialization reuses the exact same round-trip.
 */
export function readBezierFields(od: any): {
	pointTypes?: number[];
	handlesIn?: { x: number; y: number }[];
	handlesOut?: { x: number; y: number }[];
} {
	let pointTypes: number[] | undefined;
	let handlesIn: { x: number; y: number }[] | undefined;
	let handlesOut: { x: number; y: number }[] | undefined;
	if (has(od, "pointTypes") && od.pointTypes) {
		const rt = od.pointTypes as ArrayLike<number>;
		pointTypes = [];
		for (let vi = 0; vi < rt.length; vi++) pointTypes.push(Math.trunc(Number(rt[vi])));
	}
	if (has(od, "handlesIn") && od.handlesIn) {
		const rh = od.handlesIn as ArrayLike<{ x: number; y: number }>;
		handlesIn = [];
		for (let vi = 0; vi < rh.length; vi++) handlesIn.push({ x: Number(rh[vi].x), y: Number(rh[vi].y) });
	}
	if (has(od, "handlesOut") && od.handlesOut) {
		const rh = od.handlesOut as ArrayLike<{ x: number; y: number }>;
		handlesOut = [];
		for (let vi = 0; vi < rh.length; vi++) handlesOut.push({ x: Number(rh[vi].x), y: Number(rh[vi].y) });
	}
	return { pointTypes, handlesIn, handlesOut };
}

/**
 * The exporting player's equipped cosmetics { slot: sku }. When given, parts
 * built in the editor get them baked in on export (see partCosmetics.ts
 * bakePartCosmetics) so the saved bot looks the same to everyone.
 */
export type CosmeticDefaults = Record<string, string>;

/** Exported so challengeSerialization reuses the exact same part codec (byte-identical by design). */
export function putPartsIntoByteArray(parts: Part[], b: ByteArray, cosmeticDefaults?: CosmeticDefaults): ByteArray {
	parts = parts.filter(isPartOfRobot);

	// All Shape/Text definitions must come earlier in the array than all joints.
	const partsToStore: Part[] = [];
	for (let i = 0; i < parts.length; i++) {
		if (parts[i] instanceof ShapePart || parts[i] instanceof TextPart) {
			partsToStore.push(parts[i]);
		}
	}
	let numShapes = 0;
	for (let i = 0; i < parts.length; i++) {
		if (parts[i] instanceof JointPart || parts[i] instanceof Thrusters) {
			partsToStore.push(parts[i]);
			if (parts[i] instanceof PrismaticJoint) {
				(parts[i] as PrismaticJoint).arrayIndex = numShapes;
				numShapes++;
			}
		} else {
			numShapes++;
		}
	}

	// Since we can't store references to parts, store array indices for joints'
	// references to their ShapeParts (indices into `parts`, as in the original).
	for (let i = 0; i < partsToStore.length; i++) {
		const part = partsToStore[i];
		if (part instanceof JointPart) {
			for (let j = 0; j < partsToStore.length; j++) {
				if (partsToStore[j] === part.part1) (part as JointPart & { part1Index: number }).part1Index = j;
				if (partsToStore[j] === part.part2) (part as JointPart & { part2Index: number }).part2Index = j;
			}
		} else if (part instanceof Thrusters) {
			for (let j = 0; j < partsToStore.length; j++) {
				if (partsToStore[j] === part.shape) (part as Thrusters & { shapeIndex: number }).shapeIndex = j;
			}
		}
	}

	// Bake the exporter's equipped looks into the WRITTEN copy only: the live
	// parts keep following the equipped items while the editor stays open.
	const live = cosmeticDefaults ? partsToStore.map((p) => p.cosmetics) : null;
	if (cosmeticDefaults) for (const p of partsToStore) p.cosmetics = bakePartCosmetics(p.cosmetics, cosmeticDefaults);
	try {
		b.writeObject(partsToStore);
	} finally {
		if (live) partsToStore.forEach((p, i) => (p.cosmetics = live[i]));
	}
	return b;
}

/**
 * Read the optional display fields that live on Part (graphicType/
 * borderOpacity/locked/visualInSim/scaleToZoom/cosmetics). Absent on older codes -> the
 * Part defaults (0/255/false/true/false = classic behaviour). The encoder
 * writes them automatically (public fields).
 */
function readSupersetPartFields(p: Part, od: any): void {
	if (has(od, "graphicType")) p.graphicType = Math.trunc(od.graphicType);
	if (has(od, "borderOpacity")) p.borderOpacity = Math.trunc(od.borderOpacity);
	if (has(od, "locked")) p.locked = Boolean(od.locked);
	if (has(od, "visualInSim")) p.visualInSim = Boolean(od.visualInSim);
	if (has(od, "scaleToZoom")) p.scaleToZoom = Boolean(od.scaleToZoom);
	// Per-part cosmetics (Botsmith). A loaded part is always "fixed": it shows
	// only its author's choices (absent on older codes -> plain).
	p.cosmetics = loadedPartCosmetics(has(od, "cosmetics") ? od.cosmetics : "");
}

/** Exported so challengeSerialization reuses the exact same part codec (byte-identical by design). */
export function extractPartsFromByteArray(b: ByteArray): Part[] {
	const objectData = b.readObject() as any[];
	const partData: Part[] = [];

	for (let i = 0; i < objectData.length; i++) {
		const od = objectData[i];
		if (
			od.type === "Circle" ||
			od.type === "Rectangle" ||
			od.type === "Triangle" ||
			od.type === "Polygon" ||
			od.type === "Cannon" ||
			od.type === "Bomb"
		) {
			let shape: ShapePart;
			if (od.type === "Circle") {
				// checkLimits=true on load (clamps out-of-range radii).
				shape = new Circle(od.centerX, od.centerY, od.radius, true);
			} else if (od.type === "Bomb") {
				// Every bomb field is optional so a code missing them still loads with
				// the Bomb defaults. Older IncrediBots 2 clients don't know the "Bomb"
				// type tag and silently drop bombs from codes exported here.
				const bomb = new Bomb(od.centerX, od.centerY, od.radius, has(od, "blastRadius") ? Number(od.blastRadius) : 4, true);
				if (has(od, "strength")) bomb.strength = Number(od.strength);
				if (has(od, "delay")) bomb.delay = Math.trunc(od.delay);
				if (has(od, "delayAfterTrigger")) bomb.delayAfterTrigger = Boolean(od.delayAfterTrigger);
				if (has(od, "explodeOnImpact")) bomb.explodeOnImpact = Boolean(od.explodeOnImpact);
				if (has(od, "delayAfterImpact")) bomb.delayAfterImpact = Boolean(od.delayAfterImpact);
				if (has(od, "repeat")) bomb.repeat = Math.trunc(od.repeat);
				if (has(od, "repeatable")) bomb.repeatable = Boolean(od.repeatable);
				if (has(od, "sensitive")) bomb.sensitive = Boolean(od.sensitive);
				if (has(od, "sensitivity")) bomb.sensitivity = Number(od.sensitivity);
				if (has(od, "deflect")) bomb.deflect = Boolean(od.deflect);
				bomb.triggerList = has(od, "triggerList") ? od.triggerList : "";
				shape = bomb;
			} else if (od.type === "Rectangle") {
				shape = new Rectangle(od.x, od.y, od.w, od.h, true);
			} else if (od.type === "Triangle") {
				shape = new Triangle(od.x1, od.y1, od.x2, od.y2, od.x3, od.y3);
			} else if (od.type === "Polygon") {
				// Polygon part. AMF serializes the
				// public `vertices` array as [{x,y}, ...] (b2Vec2 like PrismaticJoint.axis);
				// rebuild b2Vec2s. The common `shape.angle = od.angle` below restores rotation.
				const raw = (od.vertices ?? []) as ArrayLike<{ x: number; y: number }>;
				const verts: b2Vec2[] = [];
				for (let vi = 0; vi < raw.length; vi++) verts.push(new b2Vec2(Number(raw[vi].x), Number(raw[vi].y)));
				// Bézier point types + handle offsets (curved-polygon addition). Absent on
				// pre-bézier codes → undefined → all-VERTEX straight polygon.
				const bez = readBezierFields(od);
				shape = new Polygon(verts, 0, bez.pointTypes, bez.handlesIn, bez.handlesOut);
			} else {
				shape = new Cannon(od.x, od.y, od.w);
				(shape as Cannon).fireKey = od.fireKey;
				(shape as Cannon).strength = od.strength;
				(shape as Cannon).triggerList = has(od, "triggerList") ? od.triggerList : "";
			}
			shape.angle = od.angle;
			shape.density = od.density;
			// Optional material / collision-layer / trigger fields. Defaults when
			// absent: friction 11 / restitution 7 (== the original fixed 0.4 / 0.3
			// after conversion), collA-D follow the legacy `collide` flag, and
			// triggerAction is TRIGGER_NONE = 6 (NOT 0 — 0 is a real action).
			shape.friction = has(od, "friction") ? Number(od.friction) : DEFAULT_FRICTION;
			shape.restitution = has(od, "restitution") ? Number(od.restitution) : DEFAULT_RESTITUTION;
			// Fragility (absent on older codes -> 0 = indestructible).
			shape.fragility = has(od, "fragility") ? Number(od.fragility) : 0;
			shape.collide = od.collide;
			shape.collA = has(od, "collA") ? Boolean(od.collA) : Boolean(od.collide);
			shape.collB = has(od, "collB") ? Boolean(od.collB) : Boolean(od.collide);
			shape.collC = has(od, "collC") ? Boolean(od.collC) : Boolean(od.collide);
			shape.collD = has(od, "collD") ? Boolean(od.collD) : Boolean(od.collide);
			shape.subColl = has(od, "subColl") ? Boolean(od.subColl) : false;
			shape.isStatic = od.isStatic;
			shape.isCameraFocus = od.isCameraFocus;
			shape.red = od.red;
			shape.green = od.green;
			shape.blue = od.blue;
			shape.opacity = od.opacity;
			shape.outline = od.outline;
			shape.triggerName = has(od, "triggerName") ? od.triggerName : "";
			shape.triggerName_2 = has(od, "triggerName_2") ? od.triggerName_2 : "";
			shape.triggerAction = has(od, "triggerAction") ? Math.trunc(od.triggerAction) : TRIGGER_NONE;
			shape.triggerAction_2 = has(od, "triggerAction_2") ? Math.trunc(od.triggerAction_2) : TRIGGER_NONE;
			shape.onGroundHit = has(od, "onGroundHit") ? Boolean(od.onGroundHit) : false;
			shape.onGroundHit_2 = has(od, "onGroundHit_2") ? Boolean(od.onGroundHit_2) : false;
			shape.onSameName = has(od, "onSameName") ? Boolean(od.onSameName) : false;
			shape.onSameName_2 = has(od, "onSameName_2") ? Boolean(od.onSameName_2) : false;
			if (has(od, "terrain")) shape.terrain = od.terrain;
			if (has(od, "undragable")) shape.undragable = od.undragable;
			// Water participation flag; absent on older codes -> true.
			shape.buoyant = has(od, "buoyant") ? Boolean(od.buoyant) : true;
			// Fixed rotation; absent on older codes -> false.
			shape.fixedRotation = has(od, "fixedRotation") ? Boolean(od.fixedRotation) : false;
			readSupersetPartFields(shape, od);
			partData.push(shape);
		} else if (od.type === "TextPart") {
			// Legacy passes Main.m_curController; the headless core has no controller
			// (TextPart never touches `cont` outside rendering), so pass null.
			// Flash writes the content as `text`; pre-Wave-3a builds of this port
			// emitted the `_text` backing field. Accept both (spec §9).
			const textContent = od.text ?? od._text;
			const text = new TextPart(null, od.x, od.y, od.w, od.h, textContent, od.inFront);
			text.inFront = od.inFront;
			text.scaleWithZoom = od.scaleWithZoom;
			text.alwaysVisible = od.alwaysVisible;
			text.displayKey = od.displayKey;
			text.red = od.red;
			text.green = od.green;
			text.blue = od.blue;
			text.size = od.size;
			// Text rotation + visible-on-start; absent -> 0 / false.
			text.angle = has(od, "angle") ? Number(od.angle) : 0;
			text.visibleOnStart = has(od, "visibleOnStart") ? Boolean(od.visibleOnStart) : false;
			text.triggerList = has(od, "triggerList") ? od.triggerList : "";
			readSupersetPartFields(text, od);
			partData.push(text);
		} else if (od.type === "Thrusters") {
			if (od.shapeIndex >= 0 && od.shapeIndex < partData.length && partData[od.shapeIndex]) {
				const t = new Thrusters(partData[od.shapeIndex] as ShapePart, od.centerX, od.centerY);
				t.strength = od.strength;
				t.angle = od.angle;
				t.thrustKey = od.thrustKey;
				t.autoOn = od.autoOn;
				// Thruster key enable; absent -> true.
				t.enableKey = has(od, "enableKey") ? Boolean(od.enableKey) : true;
				t.triggerList = has(od, "triggerList") ? od.triggerList : "";
				readSupersetPartFields(t, od);
				partData.push(t);
			}
		} else if (od.type === "FixedJoint" || od.type === "RevoluteJoint" || od.type === "PrismaticJoint") {
			if (
				od.part1Index >= 0 &&
				od.part1Index < partData.length &&
				partData[od.part1Index] &&
				od.part2Index >= 0 &&
				od.part2Index < partData.length &&
				partData[od.part2Index]
			) {
				let joint: JointPart;
				if (od.type === "FixedJoint") {
					joint = new FixedJoint(
						partData[od.part1Index] as ShapePart,
						partData[od.part2Index] as ShapePart,
						od.anchorX,
						od.anchorY,
					);
				} else if (od.type === "RevoluteJoint") {
					const rj = new RevoluteJoint(
						partData[od.part1Index] as ShapePart,
						partData[od.part2Index] as ShapePart,
						od.anchorX,
						od.anchorY,
					);
					rj.enableMotor = od.enableMotor;
					rj.motorCWKey = od.motorCWKey;
					rj.motorCCWKey = od.motorCCWKey;
					rj.motorStrength = od.motorStrength;
					rj.motorSpeed = od.motorSpeed;
					rj.motorLowerLimit = od.motorLowerLimit;
					rj.motorUpperLimit = od.motorUpperLimit;
					rj.isStiff = od.isStiff;
					rj.autoCW = od.autoCW;
					rj.autoCCW = od.autoCCW;
					// Per-direction key enable; absent -> true.
					rj.enableKeyCW = has(od, "enableKeyCW") ? Boolean(od.enableKeyCW) : true;
					rj.enableKeyCCW = has(od, "enableKeyCCW") ? Boolean(od.enableKeyCCW) : true;
					joint = rj;
				} else {
					const pj = new PrismaticJoint(
						partData[od.part1Index] as ShapePart,
						partData[od.part2Index] as ShapePart,
						0,
						0,
						1,
						1,
					);
					pj.anchorX = od.anchorX;
					pj.anchorY = od.anchorY;
					pj.axis = new b2Vec2(od.axis.x, od.axis.y);
					pj.enablePiston = od.enablePiston;
					pj.pistonUpKey = od.pistonUpKey;
					pj.pistonDownKey = od.pistonDownKey;
					pj.pistonStrength = od.pistonStrength;
					pj.pistonSpeed = od.pistonSpeed;
					pj.isStiff = od.isStiff;
					pj.autoOscillate = od.autoOscillate;
					// Independent auto directions. Absent on older codes -> derive from
					// the legacy both-directions flag so old oscillating pistons keep
					// oscillating.
					pj.autoExpand = has(od, "autoExpand") ? Boolean(od.autoExpand) : Boolean(od.autoOscillate);
					pj.autoRetract = has(od, "autoRetract") ? Boolean(od.autoRetract) : Boolean(od.autoOscillate);
					// Begin expanded; absent -> false.
					pj.beginExpanded = has(od, "beginExpanded") ? Boolean(od.beginExpanded) : false;
					// Per-direction key enable; absent -> true.
					pj.enableKeyExpand = has(od, "enableKeyExpand") ? Boolean(od.enableKeyExpand) : true;
					pj.enableKeyRetract = has(od, "enableKeyRetract") ? Boolean(od.enableKeyRetract) : true;
					pj.initLength = od.initLength;
					pj.red = od.red;
					pj.green = od.green;
					pj.blue = od.blue;
					pj.opacity = od.opacity;
					pj.outline = od.outline;
					pj.collide = od.collide;
					// Piston collision layers, same collide-derived defaults as ShapePart.
					pj.collA = has(od, "collA") ? Boolean(od.collA) : Boolean(od.collide);
					pj.collB = has(od, "collB") ? Boolean(od.collB) : Boolean(od.collide);
					pj.collC = has(od, "collC") ? Boolean(od.collC) : Boolean(od.collide);
					pj.collD = has(od, "collD") ? Boolean(od.collD) : Boolean(od.collide);
					pj.subColl = has(od, "subColl") ? Boolean(od.subColl) : false;
					// Water participation flag; absent -> true.
					pj.buoyant = has(od, "buoyant") ? Boolean(od.buoyant) : true;
					if (has(od, "arrayIndex")) pj.arrayIndex = od.arrayIndex;
					joint = pj;
				}
				// triggerList lives on JointPart for all three joint types.
				joint.triggerList = has(od, "triggerList") ? od.triggerList : "";
				readSupersetPartFields(joint, od);
				partData.push(joint);
			}
		}
	}

	// Re-seat any prismatic joint at its stored array index.
	for (let i = 0; i < partData.length; i++) {
		if (partData[i] instanceof PrismaticJoint && (partData[i] as PrismaticJoint).arrayIndex !== -1) {
			const piston = partData[i] as PrismaticJoint;
			let arr: any[] = Util.RemoveFromArray(piston, partData);
			arr = Util.InsertIntoArray(piston, arr, piston.arrayIndex);
			// RemoveFromArray/InsertIntoArray return new arrays; splice-copy back so
			// the local `partData` reference stays the one we return.
			partData.length = 0;
			partData.push(...arr);
		}
	}

	return partData;
}

// --- Robot <-> ByteArray (parts + settings + camera) ----------------------
// (Original IB2 layout: parts, settings, then three float camera fields.)

function putRobotIntoByteArray(parts: Part[], settings: SandboxSettings, cosmeticDefaults?: CosmeticDefaults): ByteArray {
	const robotData = putPartsIntoByteArray(parts, new ByteArray(), cosmeticDefaults);
	robotData.writeObject(settings);
	robotData.writeFloat(Number.MAX_VALUE); // cameraX (headless has no camera export)
	robotData.writeFloat(Number.MAX_VALUE); // cameraY
	robotData.writeFloat(Number.MAX_VALUE); // zoomLevel
	return robotData;
}

/**
 * INIT_PHYS_SCALE (ControllerGameGlobals) — the default zoom the camera clamp
 * falls back to. Duplicated as a literal so the serializer stays free of
 * controller imports. Exported for challengeSerialization's camera clamp.
 */
export const INIT_PHYS_SCALE = 30;

/**
 * Apply the optional settings fields (water, engine, ground style, horizontal
 * gravity, restitution mode) from a raw decoded AMF settings object onto a fresh
 * SandboxSettings. Absent fields (older codes) keep the constructor defaults
 * (see SandboxSettings.ts). The WRITE side needs no counterpart:
 * writeObject(settings) serializes all public fields automatically, and other
 * readers ignore unknown AMF props. Exported so challengeSerialization reuses
 * the exact same settings decode.
 */
export function applyWaterSettings(settings: SandboxSettings, s: any): SandboxSettings {
	if (has(s, "waterEnabled")) settings.waterEnabled = Boolean(s.waterEnabled);
	if (has(s, "waterType")) settings.waterType = Math.trunc(s.waterType);
	if (has(s, "waterDensity")) settings.waterDensity = Number(s.waterDensity);
	if (has(s, "waterHeight")) settings.waterHeight = Number(s.waterHeight);
	if (has(s, "waterColor")) settings.waterColor = Number(s.waterColor);
	if (has(s, "waterOpacity")) settings.waterOpacity = Math.trunc(s.waterOpacity);
	if (has(s, "waterLinearDrag")) settings.waterLinearDrag = Number(s.waterLinearDrag);
	if (has(s, "waterAngularDrag")) settings.waterAngularDrag = Number(s.waterAngularDrag);
	if (has(s, "waterHeightOsc")) settings.waterHeightOsc = Number(s.waterHeightOsc);
	if (has(s, "waterHeightOscSpeed")) settings.waterHeightOscSpeed = Math.trunc(s.waterHeightOscSpeed);
	if (has(s, "waterTiltOsc")) settings.waterTiltOsc = Number(s.waterTiltOsc);
	if (has(s, "waterTiltOscSpeed")) settings.waterTiltOscSpeed = Number(s.waterTiltOscSpeed);
	// Physics-engine selection; absent on older codes -> keep the default 0.
	if (has(s, "physicsEngine")) settings.physicsEngine = Math.trunc(s.physicsEngine);
	// Sandbox ground style (classic platform vs shore/island). Absent on codes
	// predating the field -> keep 0, EXCEPT an old engine-1 save almost certainly
	// came from an IncrediBots 3 import and wants style-1 ground.
	if (has(s, "groundStyle")) settings.groundStyle = Math.trunc(s.groundStyle);
	else if (settings.physicsEngine === SandboxSettings.ENGINE_IB3) settings.groundStyle = SandboxSettings.GROUND_STYLE_IB3;
	// Horizontal gravity + restitution mode; absent on old codes -> defaults (0 / 0).
	if (has(s, "gravityX")) settings.gravityX = Number(s.gravityX);
	if (has(s, "restitutionType")) settings.restitutionType = Math.trunc(s.restitutionType);
	return settings;
}

function extractRobotFromByteArray(data: ByteArray): DecodedRobot {
	const parts = extractPartsFromByteArray(data);
	if (data.position === data.length) {
		return {
			parts,
			settings: new SandboxSettings(15.0, 1, 0, 0, 0),
			cameraX: Number.MAX_VALUE,
			cameraY: Number.MAX_VALUE,
			zoomLevel: Number.MAX_VALUE,
			...defaultHeaderMeta(),
		};
	}
	const s = data.readObject() as any;
	let cameraX = Number.MAX_VALUE;
	let cameraY = Number.MAX_VALUE;
	let zoomLevel = Number.MAX_VALUE;
	if (data.position !== data.length) {
		cameraX = data.readFloat();
		cameraY = data.readFloat();
		zoomLevel = data.readFloat();
		// writeFloat(MAX_VALUE) overflows float32 to +Infinity, so the "no camera"
		// sentinel round-trips as Infinity (taken literally it means a blank screen
		// / absurd zoom). Map it to origin + default zoom on LOAD only.
		if (cameraX === Number.POSITIVE_INFINITY || cameraX === Number.MAX_VALUE) cameraX = 0;
		if (cameraY === Number.POSITIVE_INFINITY || cameraY === Number.MAX_VALUE) cameraY = 0;
		if (zoomLevel === Number.POSITIVE_INFINITY || zoomLevel === Number.MAX_VALUE) zoomLevel = INIT_PHYS_SCALE;
	}
	return {
		...defaultHeaderMeta(),
		parts,
		settings: applyWaterSettings(
			new SandboxSettings(
				s.gravity,
				s.size,
				s.terrainType,
				s.terrainTheme,
				s.background,
				s.backgroundR,
				s.backgroundG,
				s.backgroundB,
			),
			s,
		),
		cameraX,
		cameraY,
		zoomLevel,
	};
}

// --- Public string API -----------------------------------------------------

/** Default sandbox settings used when exporting (the headless editor has none). */
const DEFAULT_SETTINGS = () => new SandboxSettings(15.0, 1, 0, 0, 0);

/**
 * Build the compressed robot export blob — the bytes a .ibro FILE holds and
 * the base64 payload of the text code (they are the same bytes). Layout: see
 * ROBOT CODE FORMAT at the top of this file.
 */
async function buildRobotExportBytes(
	parts: Part[],
	settings: SandboxSettings,
	name: string,
	desc: string,
	expo: number,
	cosmeticDefaults?: CosmeticDefaults,
): Promise<ByteArray> {
	const partData = putRobotIntoByteArray(parts, settings, cosmeticDefaults);
	const exportData = new ByteArray();
	exportData.writeUTF(VERSION_PREFIX);
	exportData.writeUTF(VERSION_STRING + TYPE_TAG_ROBOT);
	exportData.writeUTF(name);
	exportData.writeUTF(desc);
	exportData.writeInt(1); // shared
	exportData.writeInt(expo + 2); // exposure, stored offset by 2
	exportData.writeInt(0); // prop
	partData.position = 0;
	exportData.writeBytes(partData);
	await exportData.compress();
	return exportData;
}

/**
 * Encode a parts array to the robot export string (base64 of a zlib-compressed
 * ByteArray) with the version header. Readers that predate the header cannot
 * load headered codes.
 */
export async function encodeRobot(
	parts: Part[],
	settings: SandboxSettings = DEFAULT_SETTINGS(),
	name = "",
	desc = "",
	expo: number = EXPO_PUBLIC_EDITABLE,
	cosmeticDefaults?: CosmeticDefaults,
): Promise<string> {
	const exportData = await buildRobotExportBytes(parts, settings, name, desc, expo, cosmeticDefaults);
	return exportData.buffer.toString("base64");
}

/**
 * Encode a parts array to .ibro FILE bytes — byte-identical to the
 * base64-decode of encodeRobot's string (files carry no extra framing).
 */
export async function exportRobotFile(
	parts: Part[],
	settings: SandboxSettings = DEFAULT_SETTINGS(),
	name = "",
	desc = "",
	expo: number = EXPO_PUBLIC_EDITABLE,
	cosmeticDefaults?: CosmeticDefaults,
): Promise<Uint8Array> {
	const exportData = await buildRobotExportBytes(parts, settings, name, desc, expo, cosmeticDefaults);
	return new Uint8Array(exportData.buffer);
}

/**
 * Decode a RAW robot ByteArray blob (the resource/robot.dat asset bytes) into
 * parts + settings. Mirrors the legacy ControllerMainMenu.LoadReplay path
 * (ControllerMainMenu.ts:449-453): construct a ByteArray from the compressed
 * asset bytes, uncompress, then ExtractRobotFromByteArray DIRECTLY — with NO
 * name/desc/shared/allowEdits/prop header skip (unlike ImportRobot / the export
 * string). `blob` is the raw asset bytes (fetch.arrayBuffer in the browser,
 * readFileSync in tests). Node-clean (no pixi).
 */
export async function decodeRobotBlob(blob: ArrayBuffer | Uint8Array): Promise<DecodedRobot> {
	const b = new ByteArray(blob as ArrayBuffer);
	await b.uncompress();
	b.position = 0;
	return extractRobotFromByteArray(b);
}

/**
 * Read a robot/challenge/replay-trailer export header from an uncompressed
 * ByteArray positioned at its start. The first UTF is either VERSION_PREFIX
 * (then the version string, then the name) or, on headerless codes, the name
 * itself. Leaves `b` positioned after the name.
 */
export function readVersionedNameHeader(b: ByteArray): { name: string; version: string | null } {
	const first = b.readUTF();
	if (first === VERSION_PREFIX) {
		const version = b.readUTF(); // e.g. "2.34.0.0 ibro"
		const name = b.readUTF();
		return { name, version };
	}
	return { name: first, version: null };
}

/**
 * Decode a robot export string back into parts + settings + header metadata:
 * base64-decode, zlib-uncompress, the optional version header, the
 * shared/exposure/prop ints, then the robot body.
 */
export async function decodeRobot(robotStr: string): Promise<DecodedRobot> {
	const decoder = new Base64Decoder();
	decoder.decode(robotStr);
	const b = decoder.toByteArray();
	await b.uncompress();
	b.position = 0;
	// Route to the IncrediBots 3 importer or our own format.
	return decodeMaybeIB3(b);
}

/** Adapt an IncrediBots 3 decode into the DecodedRobot contract (attaches header + warnings). */
function fromIB3(b: ByteArray): DecodedRobot {
	const res = decodeIB3FromByteArray(b);
	return { ...res.robot, ib3: res.ib3, warnings: res.warnings };
}

/**
 * Shared decodeRobot/decodeRobotFile routing. looksLikeIB3 is a HEURISTIC (an
 * IncrediBots 3 save has no sentinel — it just starts with a version-string
 * UTF), so a headerless code whose robot NAME starts with a version-like string
 * ("2.0.1 Mech") can match it too. When that decode throws, retry our own
 * format; if BOTH fail, surface the IncrediBots 3 error.
 */
async function decodeMaybeIB3(b: ByteArray): Promise<DecodedRobot> {
	if (looksLikeIB3(b)) {
		try {
			return fromIB3(b);
		} catch (ib3Error) {
			try {
				b.position = 0;
				return await decodeRobotFromHeaderedBytes(b);
			} catch {
				throw ib3Error;
			}
		}
	}
	return decodeRobotFromHeaderedBytes(b);
}

/** Shared tail of decodeRobot / decodeRobotFile: header dance + extraction. */
async function decodeRobotFromHeaderedBytes(b: ByteArray): Promise<DecodedRobot> {
	const { name, version } = readVersionedNameHeader(b);
	const desc = b.readUTF();
	b.readInt(); // shared
	const exposure = decodeExposureInt(b.readInt());
	b.readInt(); // prop
	const robot = extractRobotFromByteArray(b);
	return { ...robot, name, desc, version, exposure };
}

/**
 * Decode a user .ibro FILE (or a text code pasted into a file): bytes starting
 * with "eN" are a base64 text code (zlib output base64-encodes to "eN…");
 * anything else is the raw compressed blob. Unlike
 * decodeRobotBlob (headerless built-in robot.dat), a user file DOES carry the
 * name/desc/exposure header.
 */
export async function decodeRobotFile(bytes: ArrayBuffer | Uint8Array): Promise<DecodedRobot> {
	const sniffed = sniffFileBytes(bytes);
	if (sniffed.kind === "code") return decodeRobot(sniffed.code);
	const b = new ByteArray(bytes as ArrayBuffer);
	await b.uncompress();
	b.position = 0;
	return decodeMaybeIB3(b);
}
