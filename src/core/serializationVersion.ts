// Export-code header constants + small code/file helpers (node-clean, no deps).
//
// HEADER FORMAT. Every export (robot / replay / challenge) we write starts with
// two Flash UTF strings (u16 length + UTF-8):
//   1. VERSION_PREFIX — a fixed sentinel;
//   2. VERSION_STRING + a type tag (TYPE_TAG_*), e.g. "2.34.0.0 ibro".
// The original IncrediBots 2 format had no header and started with the
// user-typed design name instead. Since no name equals the sentinel, the
// presence of the prefix identifies a headered code. The version/type string is
// informational: loading never depends on it. The same header is used by the
// IncrediBots 2 community editions, whose codes therefore load directly.

import { ByteArray } from "../General/ByteArray";
import { Base64Decoder } from "../mx/utils/Base64Decoder";
import { Base64Encoder } from "../mx/utils/Base64Encoder";

/** Sentinel written as the first UTF of every headered export. */
export const VERSION_PREFIX = "kezcuvwistoup";

/**
 * Version embedded after the prefix: four dot-separated numbers so other
 * readers of the format can parse it. Nothing gates loading on this value.
 */
export const VERSION_STRING = "2.34.0.0";

/** Type tags appended to the version string (write-only; never parsed back). */
export const TYPE_TAG_ROBOT = " ibro";
export const TYPE_TAG_REPLAY = " ibre";
export const TYPE_TAG_CHALLENGE = " ibch";

// --- version comparison (update checks only; codes are never version-gated) --

export const SAME_VERSION = 0;
export const NEWER_VERSION = 1;
export const OLDER_VERSION = -1;

/** Four numeric components of a dotted version (missing or non-numeric -> 0). */
function versionNumbers(v: string): number[] {
	const parts = v.split(".");
	return [0, 1, 2, 3].map((i) => parseInt(parts[i] ?? "", 10) || 0);
}

/**
 * Is `theirs` newer or older than `ours`? Identical strings are the same
 * version. A prerelease build of ours (an "a" or "b" after the numbers) counts
 * as older than the release with the same numbers.
 */
export function checkVersionNumber(theirs: string, ours: string = VERSION_STRING): number {
	if (theirs === ours) return SAME_VERSION;
	const stageAt = ours.search(/[ab]/);
	const prerelease = stageAt >= 0;
	const mine = versionNumbers(prerelease ? ours.slice(0, stageAt) : ours);
	const other = versionNumbers(theirs);
	for (let i = 0; i < 4; i++) {
		if (other[i] !== mine[i]) return other[i] > mine[i] ? NEWER_VERSION : OLDER_VERSION;
	}
	return prerelease ? NEWER_VERSION : SAME_VERSION;
}

// --- files vs codes ----------------------------------------------------------

/**
 * An exported FILE (.ibro / .ibre / .ibch) holds exactly the bytes the text
 * CODE base64-encodes — there is no extra framing.
 */
export function codeToFileBytes(code: string): Uint8Array {
	const decoder = new Base64Decoder();
	decoder.decode(code);
	const b = decoder.toByteArray();
	return new Uint8Array(b.buffer.subarray(0, b.length));
}

/** The inverse: a file's bytes base64-encoded ARE the text code. */
export function fileBytesToCode(bytes: ArrayBuffer | Uint8Array): string {
	const encoder = new Base64Encoder();
	encoder.insertNewLines = false;
	encoder.encodeBytes(new ByteArray(bytes as ArrayBuffer));
	return encoder.toString();
}

/**
 * Does this text look like an export code? Codes are base64 of zlib data, and
 * zlib streams at maximum compression begin 0x78 0xDA, which base64-encodes to
 * "eN".
 */
export function isEncryptedText(s: string): boolean {
	return s.startsWith("eN");
}

/**
 * Sniff loaded file bytes: ASCII starting with "eN" is a code pasted into a
 * file (returned as a string); anything else is the compressed blob itself.
 */
export function sniffFileBytes(bytes: ArrayBuffer | Uint8Array): { kind: "code"; code: string } | { kind: "binary" } {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (u8.length >= 2 && u8[0] === 0x65 /* e */ && u8[1] === 0x4e /* N */) {
		// Base64 is pure ASCII, so a byte-wise char decode is exact.
		let code = "";
		for (let i = 0; i < u8.length; i++) code += String.fromCharCode(u8[i]);
		return { kind: "code", code: code.trim() };
	}
	return { kind: "binary" };
}

/** Characters not allowed in a download filename (replaced with "_"). */
const UNSAFE_FILENAME_CHARS = /[\s/\\:*?"<>|%.,[\]'=;^]/g;

/**
 * Turn a design name into a download filename stem: unsafe characters become
 * "_", the result is capped at 150 characters, and an empty name becomes
 * "new" + type. The caller appends the extension.
 */
export function sanitizeFileName(name: string, type: "robot" | "replay" | "challenge"): string {
	const stem = name.replace(UNSAFE_FILENAME_CHARS, "_").slice(0, 150);
	return stem.length > 0 ? stem : "new" + type;
}
