// Node-clean challenge (de)serialization.
//
// Derived from the pure Challenge <-> ByteArray encoding of the original
// IncrediBots 2 source (src/General/Database.ts), extracted — as
// robotSerialization.ts extracts the robot path — so the headless GameCore can
// (de)serialize challenges WITHOUT importing the heavy Database.ts.
//
// The built-in Race / Spaceship challenges are raw zlib-compressed challenge
// bodies (race.dat / spaceship.dat): decodeChallengeBlob only uncompresses and
// reads the body; it does not skip a header.
//
// CHALLENGE CODE FORMAT (base64 of a zlib-compressed big-endian stream):
//
//   [UTF VERSION_PREFIX, UTF version+" ibch"]   optional header
//   UTF name, UTF desc, int32 shared (1), int32 exposure+2     (no "prop" int)
//   body:
//     AMF3   parts (same codec as robots)
//     AMF3   settings
//     bool x10  circles, rectangles, triangles, fixed joints, rotating joints,
//               sliding joints, thrusters, fixate, mouse drag, bot control
//     double    minDensity, maxDensity
//     [double x4  minFriction, maxFriction, minRestitution, maxRestitution]
//                 (ONLY in the "inline material limits" layout, see below)
//     double x5 maxRJStrength, maxRJSpeed, maxSJStrength, maxSJSpeed,
//               maxThrusterStrength
//     AMF3   buildAreas, winConditions, lossConditions
//     bool   winConditionsAnded
//     -- each of the following groups is optional (stops at end of stream):
//     float32 x3  cameraX, cameraY, zoomLevel
//     bool x2     nonCollidingAllowed, showConditions
//     bool        cannonsAllowed
//     bool        triggersAllowed, collisionGroupsAllowed     (current layout)
//     double x4   min/maxFriction, min/maxRestitution
//     bool        subCollisionsAllowed
//
// Three body layouts exist in the wild. The body is position-dependent (raw
// booleans/doubles), so the reader picks the layout by trying them in turn:
//   current               — as above, material limits at the end;
//   inlineMaterialLimits  — the four material doubles sit after maxDensity,
//                           followed by a single trailing triggersAllowed;
//   classic               — the original IB2 body with no trailing fields.
// Headerless codes are always classic.
//
// Only ByteArray, the Part classes, Util, SandboxSettings, WinCondition,
// LossCondition, Challenge and b2AABB are referenced — all node-clean.

import { b2AABB } from "../Box2D";
import { ByteArray } from "../General/ByteArray";
import { Base64Decoder } from "../mx/utils/Base64Decoder";
import { Util } from "../General/Util";
import { Challenge } from "../Game/Challenge";
import { decodeExposureInt, EXPO_PUBLIC_EDITABLE, type ExposureFlags } from "./exposure";
import {
	applyWaterSettings,
	extractPartsFromByteArray,
	INIT_PHYS_SCALE,
	putPartsIntoByteArray,
	readVersionedNameHeader,
	type CosmeticDefaults,
} from "./robotSerialization";
import { sniffFileBytes, TYPE_TAG_CHALLENGE, VERSION_PREFIX, VERSION_STRING } from "./serializationVersion";
import { SandboxSettings } from "../Game/SandboxSettings";
import { WinCondition } from "../Game/WinCondition";
import { LossCondition } from "../Game/LossCondition";
import type { Part } from "../Parts/Part";
import { ShapePart } from "../Parts/ShapePart";

// --- Part array <-> ByteArray (AMF3 object graph) --------------------------
//
// Challenges share the EXACT part encoding with robots, so the codec — extractPartsFromByteArray, putPartsIntoByteArray,
// applyWaterSettings, INIT_PHYS_SCALE — is imported from robotSerialization.ts,
// the single canonical copy (byte-identical by design).
//
// The challenge blob is a sequence of independent top-level writeObject() sections
// (parts, settings, buildAreas, each condition list). ByteArray.readObject now
// resets its AMF reference tables per top-level read (matching AS3's per-message
// reset + the writer's fresh-table-per-writeObject), so each readObject() below
// starts with a clean reference context automatically — no manual reset needed.

/** Only ShapeParts count as "shapes" for condition shape1/shape2 index resolution. */
function isShape(p: Part): boolean {
	return p instanceof ShapePart;
}

// --- Challenge <- ByteArray -----------------------------------------------

type ChallengeLayout = "current" | "inlineMaterialLimits" | "classic";

function readChallengeBodyAfterParts(data: ByteArray, partData: Part[], inlineFriction: boolean): Challenge {
	const settings = data.readObject() as any;
	const c = new Challenge(
		applyWaterSettings(
			new SandboxSettings(
				settings.gravity,
				settings.size,
				settings.terrainType,
				settings.terrainTheme,
				settings.background,
				settings.backgroundR,
				settings.backgroundG,
				settings.backgroundB,
			),
			settings,
		),
	);
	c.allParts = partData;
	c.circlesAllowed = data.readBoolean();
	c.rectanglesAllowed = data.readBoolean();
	c.trianglesAllowed = data.readBoolean();
	c.fixedJointsAllowed = data.readBoolean();
	c.rotatingJointsAllowed = data.readBoolean();
	c.slidingJointsAllowed = data.readBoolean();
	c.thrustersAllowed = data.readBoolean();
	c.fixateAllowed = data.readBoolean();
	c.mouseDragAllowed = data.readBoolean();
	c.botControlAllowed = data.readBoolean();
	c.minDensity = data.readDouble();
	c.maxDensity = data.readDouble();
	if (inlineFriction) {
		// inlineMaterialLimits layout only.
		c.minFriction = data.readDouble();
		c.maxFriction = data.readDouble();
		c.minRestitution = data.readDouble();
		c.maxRestitution = data.readDouble();
	}
	c.maxRJStrength = data.readDouble();
	c.maxRJSpeed = data.readDouble();
	c.maxSJStrength = data.readDouble();
	c.maxSJSpeed = data.readDouble();
	c.maxThrusterStrength = data.readDouble();

	const buildAreas = data.readObject() as any[];
	c.buildAreas = [];
	for (let i = 0; i < buildAreas.length; i++) {
		const area = new b2AABB();
		area.lowerBound = Util.Vector(buildAreas[i].lowerBound.x, buildAreas[i].lowerBound.y);
		area.upperBound = Util.Vector(buildAreas[i].upperBound.x, buildAreas[i].upperBound.y);
		c.buildAreas.push(area);
	}

	const allShapes = partData.filter(isShape);

	let conditions = data.readObject() as any[];
	for (let i = 0; i < conditions.length; i++) {
		const cond = new WinCondition(conditions[i].name, conditions[i].subject, conditions[i].object);
		cond.minX = conditions[i].minX;
		cond.maxX = conditions[i].maxX;
		cond.minY = conditions[i].minY;
		cond.maxY = conditions[i].maxY;
		if (
			conditions[i].shape1Index !== -1 &&
			conditions[i].shape1Index < allShapes.length &&
			allShapes[conditions[i].shape1Index]
		)
			cond.shape1 = allShapes[conditions[i].shape1Index] as ShapePart;
		if (
			conditions[i].shape2Index !== -1 &&
			conditions[i].shape2Index < allShapes.length &&
			allShapes[conditions[i].shape2Index]
		)
			cond.shape2 = allShapes[conditions[i].shape2Index] as ShapePart;
		c.winConditions.push(cond);
	}

	conditions = data.readObject() as any[];
	for (let i = 0; i < conditions.length; i++) {
		const con = new LossCondition(
			conditions[i].name,
			conditions[i].subject,
			conditions[i].object,
			conditions[i].immediate,
		);
		con.minX = conditions[i].minX;
		con.maxX = conditions[i].maxX;
		con.minY = conditions[i].minY;
		con.maxY = conditions[i].maxY;
		if (
			conditions[i].shape1Index !== -1 &&
			conditions[i].shape1Index < allShapes.length &&
			allShapes[conditions[i].shape1Index]
		)
			con.shape1 = allShapes[conditions[i].shape1Index] as ShapePart;
		if (
			conditions[i].shape2Index !== -1 &&
			conditions[i].shape2Index < allShapes.length &&
			allShapes[conditions[i].shape2Index]
		)
			con.shape2 = allShapes[conditions[i].shape2Index] as ShapePart;
		c.lossConditions.push(con);
	}

	c.winConditionsAnded = data.readBoolean();
	if (data.position !== data.length) {
		c.cameraX = data.readFloat();
		c.cameraY = data.readFloat();
		c.zoomLevel = data.readFloat();
		// MAX_VALUE written as float32 reads back as +Infinity ("not set"):
		// map it to origin + default zoom.
		if (c.cameraX === Number.POSITIVE_INFINITY || c.cameraX === Number.MAX_VALUE) c.cameraX = 0;
		if (c.cameraY === Number.POSITIVE_INFINITY || c.cameraY === Number.MAX_VALUE) c.cameraY = 0;
		if (c.zoomLevel === Number.POSITIVE_INFINITY || c.zoomLevel === Number.MAX_VALUE) c.zoomLevel = INIT_PHYS_SCALE;
	}
	if (data.position !== data.length) {
		c.nonCollidingAllowed = data.readBoolean();
		c.showConditions = data.readBoolean();
	}
	if (data.position !== data.length) {
		c.cannonsAllowed = data.readBoolean();
	} else {
		c.cannonsAllowed =
			c.rectanglesAllowed &&
			c.slidingJointsAllowed &&
			c.rotatingJointsAllowed &&
			c.slidingJointsAllowed &&
			c.thrustersAllowed;
	}
	return c;
}

const more = (data: ByteArray): boolean => data.position !== data.length;

/** Read a challenge body (parts onward) in one specific layout. Throws on a layout mismatch. */
function readChallenge(data: ByteArray, layout: ChallengeLayout): Challenge {
	const partData = extractPartsFromByteArray(data);
	const c = readChallengeBodyAfterParts(data, partData, layout === "inlineMaterialLimits");
	if (layout === "classic") return c;
	// Fields absent from older data default to "not allowed" / "no limit" —
	// note triggersAllowed is FALSE here even though a new Challenge defaults
	// it to true.
	c.triggersAllowed = more(data) ? data.readBoolean() : false;
	if (layout === "inlineMaterialLimits") return c;
	c.collisionGroupsAllowed = more(data) ? data.readBoolean() : false;
	c.minFriction = more(data) ? data.readDouble() : Number.MAX_VALUE;
	c.maxFriction = more(data) ? data.readDouble() : Number.MAX_VALUE;
	c.minRestitution = more(data) ? data.readDouble() : Number.MAX_VALUE;
	c.maxRestitution = more(data) ? data.readDouble() : Number.MAX_VALUE;
	c.subCollisionsAllowed = more(data) ? data.readBoolean() : true;
	return c;
}

/** Try the layouts newest-first, rewinding between attempts; classic is the last resort. */
function readChallengeAnyLayout(data: ByteArray): Challenge {
	const start = data.position;
	for (const layout of ["current", "inlineMaterialLimits"] as const) {
		try {
			return readChallenge(data, layout);
		} catch {
			data.position = start;
		}
	}
	return readChallenge(data, "classic");
}

// --- Challenge -> ByteArray -----------------------------------------------
//
// Writes the CURRENT layout (the inverse of readChallenge):  parts (AMF3) -> settings
// -> 10 permission booleans -> 7 numeric limit doubles -> buildAreas -> win/loss
// conditions (with resolved shape indices) -> winConditionsAnded -> camera floats
// -> nonColliding/showConditions/cannons booleans. Conditions whose required
// shape reference could not be resolved are dropped exactly as the legacy does.

function putChallengeIntoByteArray(challenge: Challenge, cosmeticDefaults?: CosmeticDefaults): ByteArray {
	const b = putPartsIntoByteArray(challenge.allParts, new ByteArray(), cosmeticDefaults);
	// The legacy re-decodes the just-written parts to get the SAME re-ordered
	// shape array the reader will see, so condition shape indices line up.
	b.position = 0;
	const partData = extractPartsFromByteArray(b);
	b.position = b.length;

	b.writeObject(challenge.settings);
	b.writeBoolean(challenge.circlesAllowed);
	b.writeBoolean(challenge.rectanglesAllowed);
	b.writeBoolean(challenge.trianglesAllowed);
	b.writeBoolean(challenge.fixedJointsAllowed);
	b.writeBoolean(challenge.rotatingJointsAllowed);
	b.writeBoolean(challenge.slidingJointsAllowed);
	b.writeBoolean(challenge.thrustersAllowed);
	b.writeBoolean(challenge.fixateAllowed);
	b.writeBoolean(challenge.mouseDragAllowed);
	b.writeBoolean(challenge.botControlAllowed);
	b.writeDouble(challenge.minDensity);
	b.writeDouble(challenge.maxDensity);
	b.writeDouble(challenge.maxRJStrength);
	b.writeDouble(challenge.maxRJSpeed);
	b.writeDouble(challenge.maxSJStrength);
	b.writeDouble(challenge.maxSJSpeed);
	b.writeDouble(challenge.maxThrusterStrength);
	b.writeObject(challenge.buildAreas);

	const allShapes = partData.filter(isShape) as ShapePart[];
	for (let i = challenge.winConditions.length - 1; i >= 0; i--) {
		const wc = challenge.winConditions[i];
		if (wc.shape1) {
			for (let j = 0; j < allShapes.length; j++) {
				if (wc.shape1.equals(allShapes[j])) {
					wc.shape1Index = j;
					break;
				}
			}
		}
		if (wc.shape2) {
			for (let j = 0; j < allShapes.length; j++) {
				if (wc.shape2.equals(allShapes[j])) {
					wc.shape2Index = j;
					break;
				}
			}
		}
		if ((wc.subject === 0 && wc.shape1Index === -1) || (wc.object > 4 && wc.shape2Index === -1)) {
			challenge.winConditions = Util.RemoveFromArray(wc, challenge.winConditions);
		}
	}
	for (let i = challenge.lossConditions.length - 1; i >= 0; i--) {
		const lc = challenge.lossConditions[i];
		if (lc.shape1) {
			for (let j = 0; j < allShapes.length; j++) {
				if (lc.shape1.equals(allShapes[j])) {
					lc.shape1Index = j;
					break;
				}
			}
		}
		if (lc.shape2) {
			for (let j = 0; j < allShapes.length; j++) {
				if (lc.shape2.equals(allShapes[j])) {
					lc.shape2Index = j;
					break;
				}
			}
		}
		if ((lc.subject === 0 && lc.shape1Index === -1) || (lc.object > 4 && lc.shape2Index === -1)) {
			challenge.lossConditions = Util.RemoveFromArray(lc, challenge.lossConditions);
		}
	}
	b.writeObject(challenge.winConditions);
	b.writeObject(challenge.lossConditions);
	// Reset the transient indices exactly as the legacy does (they are only valid
	// for the duration of the write).
	for (let i = 0; i < challenge.winConditions.length; i++) {
		challenge.winConditions[i].shape1Index = -1;
		challenge.winConditions[i].shape2Index = -1;
	}
	for (let i = 0; i < challenge.lossConditions.length; i++) {
		challenge.lossConditions[i].shape1Index = -1;
		challenge.lossConditions[i].shape2Index = -1;
	}
	b.writeBoolean(challenge.winConditionsAnded);
	b.writeFloat(challenge.cameraX);
	b.writeFloat(challenge.cameraY);
	b.writeFloat(challenge.zoomLevel);
	b.writeBoolean(challenge.nonCollidingAllowed);
	b.writeBoolean(challenge.showConditions);
	b.writeBoolean(challenge.cannonsAllowed);
	// Trailing fields of the current layout.
	b.writeBoolean(challenge.triggersAllowed);
	b.writeBoolean(challenge.collisionGroupsAllowed);
	b.writeDouble(challenge.minFriction);
	b.writeDouble(challenge.maxFriction);
	b.writeDouble(challenge.minRestitution);
	b.writeDouble(challenge.maxRestitution);
	b.writeBoolean(challenge.subCollisionsAllowed);
	return b;
}

/** A decoded challenge export: the Challenge plus its header metadata. */
export interface DecodedChallenge {
	challenge: Challenge;
	name: string;
	desc: string;
	/** The embedded "2.34.0.0 ibch"-style version string; null on headerless codes. */
	version: string | null;
	/** Decoded exposure (SaveWindow enum) — legacy codes map to public+editable. */
	exposure: ExposureFlags;
}

/**
 * Decode a challenge EXPORT STRING into a Challenge + header metadata:
 * base64-decode -> uncompress -> optional version header -> name/desc ->
 * shared/exposure ints (no "prop" int, unlike robots) -> body (layout chosen as
 * described at the top of this file).
 */
export async function decodeChallengeWithMeta(challengeStr: string): Promise<DecodedChallenge> {
	const decoder = new Base64Decoder();
	decoder.decode(challengeStr);
	const b = decoder.toByteArray();
	await b.uncompress();
	return decodeChallengeFromHeaderedBytes(b);
}

/** Shared tail of decodeChallengeWithMeta / decodeChallengeFile. */
function decodeChallengeFromHeaderedBytes(b: ByteArray): DecodedChallenge {
	const { name, version } = readVersionedNameHeader(b);
	const desc = b.readUTF();
	b.readInt(); // shared
	const exposure = decodeExposureInt(b.readInt());
	const challenge = version !== null ? readChallengeAnyLayout(b) : readChallenge(b, "classic");
	return { challenge, name, desc, version, exposure };
}

/**
 * Decode a challenge EXPORT STRING into a live Challenge (metadata discarded —
 * see decodeChallengeWithMeta for the header-aware variant).
 */
export async function decodeChallenge(challengeStr: string): Promise<Challenge> {
	return (await decodeChallengeWithMeta(challengeStr)).challenge;
}

/**
 * Decode a user .ibch FILE (or a text code pasted into a file): bytes starting
 * with "eN" are a base64 text code; anything else is the raw compressed blob
 * WITH the name/desc/exposure header (unlike the headerless built-in .dat
 * blobs — keep decodeChallengeBlob for those).
 */
export async function decodeChallengeFile(bytes: ArrayBuffer | Uint8Array): Promise<DecodedChallenge> {
	const sniffed = sniffFileBytes(bytes);
	if (sniffed.kind === "code") return decodeChallengeWithMeta(sniffed.code);
	const b = new ByteArray(bytes as ArrayBuffer);
	await b.uncompress();
	b.position = 0;
	return decodeChallengeFromHeaderedBytes(b);
}

/**
 * Build the compressed challenge export blob (= .ibch file bytes = the base64
 * payload of the text code). Layout: see CHALLENGE CODE FORMAT above.
 */
async function buildChallengeExportBytes(
	challenge: Challenge,
	name: string,
	desc: string,
	expo: number,
	cosmeticDefaults?: CosmeticDefaults,
): Promise<ByteArray> {
	const challengeData = putChallengeIntoByteArray(challenge, cosmeticDefaults);
	const exportData = new ByteArray();
	exportData.writeUTF(VERSION_PREFIX);
	exportData.writeUTF(VERSION_STRING + TYPE_TAG_CHALLENGE);
	exportData.writeUTF(name);
	exportData.writeUTF(desc);
	exportData.writeInt(1); // shared
	exportData.writeInt(expo + 2); // exposure, stored offset by 2
	challengeData.position = 0;
	exportData.writeBytes(challengeData);
	await exportData.compress();
	return exportData;
}

/**
 * Encode a Challenge to the export STRING (base64 of the zlib-compressed blob).
 * Round-trips with decodeChallenge.
 */
export async function encodeChallenge(
	challenge: Challenge,
	name = "",
	desc = "",
	expo: number = EXPO_PUBLIC_EDITABLE,
	cosmeticDefaults?: CosmeticDefaults,
): Promise<string> {
	const exportData = await buildChallengeExportBytes(challenge, name, desc, expo, cosmeticDefaults);
	return exportData.buffer.toString("base64");
}

/**
 * Encode a Challenge to .ibch FILE bytes — byte-identical to the base64-decode
 * of encodeChallenge's string (files carry no extra framing).
 */
export async function exportChallengeFile(
	challenge: Challenge,
	name = "",
	desc = "",
	expo: number = EXPO_PUBLIC_EDITABLE,
	cosmeticDefaults?: CosmeticDefaults,
): Promise<Uint8Array> {
	const exportData = await buildChallengeExportBytes(challenge, name, desc, expo, cosmeticDefaults);
	return new Uint8Array(exportData.buffer);
}

/**
 * Decode a built-in challenge blob (race.dat / spaceship.dat bytes) into a live
 * Challenge: uncompress, then read the body trying every layout, so the old
 * blobs pick up the current layout's absent-trailer defaults
 * (triggersAllowed=false etc.). `blob` is the raw asset
 * bytes (from `fetch(resource).arrayBuffer()` in the browser, or `readFileSync`
 * in tests). async because ByteArray.uncompress() is async.
 */
export async function decodeChallengeBlob(blob: ArrayBuffer | Uint8Array): Promise<Challenge> {
	const b = new ByteArray(blob as ArrayBuffer);
	await b.uncompress();
	b.position = 0;
	return readChallengeAnyLayout(b);
}
