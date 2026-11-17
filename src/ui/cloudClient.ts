// Cloud saves — robots, replays and challenges stored in the signed-in player's
// private RingStack save space (rs.data, see ringstack.ts), plus the public
// Community gallery (rs.shared).
//
// Each save is one key, `<type>/<name>`, whose value is the same opaque export
// string ExportPanel produces, so the core's existing codecs load it unchanged.
// Saving again under the same name overwrites that save (a named slot), which
// matches how players think about "My Bots".
//
// Sharing publishes a SNAPSHOT of one save to the gallery (kind = the save
// type). Re-sharing the same save updates the public copy; changing the private
// save afterwards does not. Anyone can browse and load shared entries.
//
// Standalone UI module (NOT part of GameCore, which stays headless).

import { rsData, rsShared, isSignedIn, RingStackUnavailable, type RsSharedEntry, type RsSharedSort } from "./ringstack";

export type CloudItemType = "robots" | "replays" | "challenges";

export interface CloudItemSummary {
	/** The save's key suffix (the name it was saved under, sanitized). */
	id: string;
	name: string;
	description: string;
	/** Bytes used on RingStack. */
	size: number;
	updatedAt: number;
	version: number;
}

export interface CloudItem extends CloudItemSummary {
	data: string;
}

interface SaveMeta {
	name?: string;
	description?: string;
}

interface SaveValue {
	/** Export string (base64 code). */
	data: string;
	/** Save envelope version, for future migrations. */
	v: 1;
}

/** RingStack keys are up to 128 printable chars; keep names well inside that. */
const MAX_NAME = 96;

/** Map a display name to a stable key suffix ("My Bot!" and "my bot!" share a slot). */
export function saveIdFor(name: string): string {
	const clean = name
		.normalize("NFKC")
		.replace(/[^\x20-\x7e]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase()
		.slice(0, MAX_NAME);
	return clean || "untitled";
}

function keyFor(type: CloudItemType, id: string): string {
	return `${type}/${id}`;
}

function readableError(err: unknown, action: string, gallery = false): Error {
	if (err instanceof RingStackUnavailable) return err;
	const code = (err as { code?: string })?.code;
	if (code === "too_large") return new Error("That's too big to save to RingStack (1 MB limit). Save it to a file instead.");
	if (code === "quota")
		return new Error(
			gallery
				? "You've shared as much as you can (100 creations / 16 MB). Unshare some first."
				: "Your RingStack save space is full (16 MB / 1000 saves). Delete some saves first.",
		);
	if (code === "rate_limited") return new Error("Saving too quickly. Wait a moment and try again.");
	if (code === "unauthorized") return new RingStackUnavailable("Sign in to RingStack first.");
	if (code === "not_found") return new Error(gallery ? "That creation is no longer shared." : "That save no longer exists.");
	if (code === "shared_disabled") return new Error("The Community gallery is switched off right now.");
	if (code === "age_required") return new Error("Add your date of birth to your RingStack account to share creations.");
	if (code === "no_links") return new Error("Titles and descriptions can't contain links.");
	if (code === "invalid_title") return new Error("Give it a name (up to 80 characters) to share it.");
	if (code === "invalid_reason") return new Error("Say what's wrong in a few words (3 to 500 characters).");
	if (code === "unknown_kind") return new Error("That kind of creation can't be shared.");
	if (code === "forbidden") return new Error("You can't do that with your own creation.");
	return new Error(`Could not ${action}: ${(err as Error)?.message || "RingStack error"}`);
}

export function isLoggedIn(): boolean {
	return isSignedIn();
}

/** The player's saves of one type, newest first. */
export async function listItems(type: CloudItemType): Promise<CloudItemSummary[]> {
	try {
		const data = await rsData();
		const res = await data.list(`${type}/`);
		return res.items
			.map((it) => {
				const meta = (it.meta ?? {}) as SaveMeta;
				const id = it.key.slice(type.length + 1);
				return {
					id,
					name: meta.name || id,
					description: meta.description || "",
					size: it.size,
					updatedAt: it.updatedAt,
					version: it.version,
				};
			})
			.sort((a, b) => b.updatedAt - a.updatedAt);
	} catch (err) {
		throw readableError(err, "list your saves");
	}
}

/** Load one save, including its export string. */
export async function getItem(type: CloudItemType, id: string): Promise<CloudItem> {
	try {
		const data = await rsData();
		const rec = await data.get(keyFor(type, id));
		if (!rec) throw Object.assign(new Error("missing"), { code: "not_found" });
		const value = rec.value as Partial<SaveValue> | string;
		const code = typeof value === "string" ? value : value?.data;
		if (typeof code !== "string" || !code) throw new Error("That save is empty or damaged.");
		const meta = (rec.meta ?? {}) as SaveMeta;
		return {
			id,
			name: meta.name || id,
			description: meta.description || "",
			size: code.length,
			updatedAt: rec.updatedAt,
			version: rec.version,
			data: code,
		};
	} catch (err) {
		throw readableError(err, "load that save");
	}
}

export interface SavePayload {
	name: string;
	description: string;
	data: string;
}

/**
 * Save (or overwrite, when the name is already used) an export string.
 * Resolves with the summary and whether an existing save was replaced.
 */
export async function saveItem(
	type: CloudItemType,
	payload: SavePayload,
): Promise<{ item: CloudItemSummary; replaced: boolean }> {
	const name = payload.name.trim().slice(0, MAX_NAME) || "Untitled";
	const id = saveIdFor(name);
	try {
		const data = await rsData();
		const value: SaveValue = { data: payload.data, v: 1 };
		const meta: SaveMeta = { name, description: payload.description.trim().slice(0, 280) };
		const res = await data.set(keyFor(type, id), value, { meta });
		return {
			item: {
				id,
				name,
				description: meta.description ?? "",
				size: payload.data.length,
				updatedAt: Date.now(),
				version: res.version,
			},
			replaced: res.version > 1,
		};
	} catch (err) {
		throw readableError(err, "save");
	}
}

export async function deleteItem(type: CloudItemType, id: string): Promise<void> {
	try {
		const data = await rsData();
		await data.remove(keyFor(type, id));
	} catch (err) {
		throw readableError(err, "delete that save");
	}
}

// --- Community gallery (rs.shared) ------------------------------------------------

export type SharedEntry = RsSharedEntry;
export type SharedSort = RsSharedSort;

/** Gallery titles are 1-80 characters. */
const MAX_TITLE = 80;

/** Share one of the player's saves (a snapshot of its current contents). */
export async function shareItem(type: CloudItemType, id: string, info: { title: string; description?: string }): Promise<SharedEntry> {
	try {
		const shared = await rsShared(true);
		return await shared.publish(keyFor(type, id), {
			title: info.title.trim().slice(0, MAX_TITLE) || "Untitled",
			description: (info.description ?? "").trim().slice(0, 1000),
			kind: type,
		});
	} catch (err) {
		// not_found here means the private save is gone, not a gallery entry.
		if ((err as { code?: string })?.code === "not_found") throw new Error("That save no longer exists.");
		throw readableError(err, "share that", true);
	}
}

/** Save, then share the saved copy (Save window "Share in Community"). */
export async function saveAndShare(type: CloudItemType, payload: SavePayload): Promise<{ item: CloudItemSummary; replaced: boolean; entry: SharedEntry }> {
	const saved = await saveItem(type, payload);
	const entry = await shareItem(type, saved.item.id, { title: saved.item.name, description: saved.item.description });
	return { ...saved, entry };
}

export async function unshareItem(type: CloudItemType, id: string): Promise<void> {
	try {
		const shared = await rsShared(true);
		await shared.unpublish(keyFor(type, id));
	} catch (err) {
		throw readableError(err, "unshare that", true);
	}
}

/** The player's shared saves of one type: save id -> entry. */
export async function mySharedItems(type: CloudItemType): Promise<Map<string, SharedEntry & { status: "live" | "hidden" }>> {
	try {
		const shared = await rsShared(true);
		const res = await shared.mine();
		const out = new Map<string, SharedEntry & { status: "live" | "hidden" }>();
		for (const e of res.entries) if (e.key.startsWith(`${type}/`)) out.set(e.key.slice(type.length + 1), e);
		return out;
	} catch (err) {
		throw readableError(err, "list your shared creations", true);
	}
}

/** Browse the gallery (works for guests). */
export async function listShared(opts: { kind: CloudItemType; sort?: SharedSort; q?: string; cursor?: string | null }): Promise<{ entries: SharedEntry[]; next: string | null }> {
	try {
		const shared = await rsShared(false);
		return await shared.list({ kind: opts.kind, sort: opts.sort ?? "new", q: opts.q?.trim() || undefined, cursor: opts.cursor ?? undefined, limit: 24 });
	} catch (err) {
		throw readableError(err, "load the gallery", true);
	}
}

/** Fetch a shared entry's export string. */
export async function loadShared(id: string): Promise<{ entry: SharedEntry; data: string }> {
	try {
		const shared = await rsShared(false);
		const entry = await shared.get(id);
		const value = entry.value as Partial<SaveValue> | string;
		const data = typeof value === "string" ? value : value?.data;
		if (typeof data !== "string" || !data) throw new Error("That creation is empty or damaged.");
		return { entry, data };
	} catch (err) {
		throw readableError(err, "load that shared creation", true);
	}
}

export async function setLiked(id: string, liked: boolean): Promise<{ likes: number; likedByMe: boolean }> {
	try {
		const shared = await rsShared(true);
		return await (liked ? shared.like(id) : shared.unlike(id));
	} catch (err) {
		throw readableError(err, "like that", true);
	}
}

export async function reportShared(id: string, reason: string): Promise<void> {
	try {
		const shared = await rsShared(true);
		await shared.report(id, reason.trim());
	} catch (err) {
		throw readableError(err, "report that", true);
	}
}

/** Unshare by gallery entry id (the gallery's own "Unshare" on the player's entries). */
export async function unshareEntry(entryId: string): Promise<void> {
	try {
		const shared = await rsShared(true);
		await shared.unpublish(entryId);
	} catch (err) {
		throw readableError(err, "unshare that", true);
	}
}
