// Per-part cosmetic choices (node-clean, no deps).
//
// A part's `cosmetics` field (Part.ts) is a compact string of "slot:sku" pairs,
// e.g. "part_finish:finish_neon,motion_trail:trail_sparks". A slot with an
// empty sku ("part_finish:") is an explicit "plain" choice: that part opts out
// of the viewer's equipped default for the slot. A slot that isn't listed falls
// back to the viewer's default.
//
// A leading "!" marks the part FIXED: it shows only its own choices, and any
// slot it doesn't list is plain. Every part LOADED from an export is fixed, so
// someone else's bot shows exactly what its author chose — never the viewer's
// equipped items. Parts built in the editor are not fixed (they follow the
// builder's equipped items) until they are exported: the export bakes the
// builder's equipped items into every unchosen slot and marks the part fixed
// (bakePartCosmetics), so a saved bot looks the same to everyone.
//
// The string travels with the part through every export (robot / replay /
// challenge codes are AMF dumps of public part fields), copy/paste, mirror and
// undo. Owning an item only matters when CHOOSING it in the editor (a UI rule;
// see ui/cosmetics.ts). The core never interprets skus: it only stores and
// edits the pairs.

/** Slot and sku ids share RingStack's item id alphabet. */
const ID = /^[a-z0-9_]{1,32}$/;

/** Upper bound on the stored string (a handful of slots fits easily). */
export const MAX_PART_COSMETICS_LEN = 256;

const FIXED = "!";

/** Whether a part shows only its own choices (see the header). */
export function isFixedPartCosmetics(s: string | null | undefined): boolean {
	return typeof s === "string" && s.startsWith(FIXED);
}

/** Parse a part's cosmetics string into { slot: sku } ("" = plain). Malformed pairs are dropped. */
export function parsePartCosmetics(s: string | null | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!s) return out;
	const body = isFixedPartCosmetics(s) ? s.slice(1) : String(s);
	for (const pair of body.split(",")) {
		const at = pair.indexOf(":");
		if (at < 0) continue;
		const slot = pair.slice(0, at).trim();
		const sku = pair.slice(at + 1).trim();
		if (ID.test(slot) && (sku === "" || ID.test(sku))) out[slot] = sku;
	}
	return out;
}

/** Inverse of parsePartCosmetics (slots sorted so equal choices give equal strings). */
export function formatPartCosmetics(choices: Record<string, string>, fixed = false): string {
	const s = (fixed ? FIXED : "") + Object.keys(choices)
		.filter((slot) => ID.test(slot) && (choices[slot] === "" || ID.test(choices[slot])))
		.sort()
		.map((slot) => `${slot}:${choices[slot]}`)
		.join(",");
	return s.length <= MAX_PART_COSMETICS_LEN ? s : fixed ? FIXED : "";
}

/**
 * Set one slot of a cosmetics string: a sku, "" for plain, or null to clear the
 * slot back to the viewer's default.
 */
export function withPartCosmetic(s: string | null | undefined, slot: string, sku: string | null): string {
	const choices = parsePartCosmetics(s);
	if (sku === null) delete choices[slot];
	else choices[slot] = sku;
	return formatPartCosmetics(choices, isFixedPartCosmetics(s));
}

/**
 * The cosmetics of a part LOADED from an export: malformed pairs dropped, and
 * always fixed (absent on older codes -> "!", i.e. plain).
 */
export function loadedPartCosmetics(raw: unknown): string {
	return formatPartCosmetics(parsePartCosmetics(typeof raw === "string" ? raw : ""), true);
}

/**
 * What an export writes for a part: a part that isn't fixed takes `defaults`
 * (the exporting player's equipped { slot: sku }) for every slot it hasn't
 * chosen, and becomes fixed. Fixed parts are written unchanged.
 */
export function bakePartCosmetics(s: string | null | undefined, defaults: Record<string, string>): string {
	if (isFixedPartCosmetics(s)) return s as string;
	return formatPartCosmetics({ ...defaults, ...parsePartCosmetics(s) }, true);
}
