// RingStack portal connection (https://ringstack.co) — player identity,
// private per-player saves, achievements and cosmetics.
//
// The SDK is loaded by a plain <script> tag in index.html from the portal (never
// a bundled copy) and exposes `window.RingStack`. This module wraps it so the
// rest of the UI never touches the global directly and never blocks on it: if
// the script failed to load or the portal is unreachable, `mode` stays
// "offline" and every helper either resolves to an empty/neutral value or
// rejects with a readable error the caller can show. The game is fully playable
// without RingStack.
//
// UI-layer only (like sound.ts): the headless core never imports this.

import { ref, shallowRef } from "vue";

/** The game's permanent RingStack slug (must equal `slug` in ringstack.json). */
export const RINGSTACK_GAME = "botsmith";

export interface RsUser {
	id: string;
	username: string;
	displayName: string;
	avatarUrl: string | null;
	points: number;
}

export interface RsDataListItem {
	key: string;
	meta: unknown;
	size: number;
	version: number;
	updatedAt: number;
}

export interface RsDataRecord {
	key: string;
	value: unknown;
	meta: unknown;
	version: number;
	updatedAt: number;
}

export interface RsShopItem {
	sku: string;
	name: string;
	description?: string;
	price: number;
	kind: string;
	rarity: string;
	slot: string | null;
	preview?: { url: string; type: string } | null;
}

export interface RsInventory {
	items: { sku: string; quantity: number; equipped?: boolean; slot?: string | null }[];
	loadout: Record<string, string>;
}

/** A published creation in a game's public gallery (rs.shared). */
export interface RsSharedEntry {
	id: string;
	kind: string;
	title: string;
	description: string;
	tags: string[];
	/** Null for players under 18 (always anonymous). */
	author: { id: string; username: string; displayName: string; avatarUrl: string | null } | null;
	createdAt: number;
	updatedAt: number;
	size: number;
	likes: number;
	likedByMe?: boolean;
	mine?: true;
}

export type RsSharedSort = "new" | "top" | "trending";

/** The subset of the SDK client this game uses. */
interface RsClient {
	mode: "embedded" | "same-origin" | "token" | "offline";
	user: RsUser | null;
	on(event: "user", fn: (u: RsUser | null) => void): void;
	signIn(): Promise<RsUser | null>;
	signOut(): Promise<void>;
	submitStats(stats: Record<string, number>): Promise<unknown>;
	unlockAchievement(key: string): Promise<unknown>;
	getItems(): Promise<{ items: RsShopItem[] } | RsShopItem[]>;
	getInventory(): Promise<RsInventory>;
	purchaseItem(sku: string): Promise<{ purchased?: boolean; cancelled?: boolean } | unknown>;
	getLoadout(): Promise<Record<string, string>>;
	equip(sku: string): Promise<Record<string, string>>;
	unequip(slot: string): Promise<Record<string, string>>;
	data: {
		list(prefix?: string): Promise<{ items: RsDataListItem[]; used: { bytes: number; keys: number } }>;
		get(key: string): Promise<RsDataRecord | null>;
		set(key: string, value: unknown, opts?: { meta?: unknown; ifVersion?: number }): Promise<{ key: string; version: number }>;
		remove(key: string, opts?: { ifVersion?: number }): Promise<{ deleted: boolean }>;
	};
	shared: {
		publish(
			key: string,
			opts: { title: string; description?: string; tags?: string[]; kind?: string },
		): Promise<RsSharedEntry & { key: string; status: "live" | "hidden" }>;
		unpublish(idOrKey: string): Promise<{ ok: boolean; deleted: boolean; id?: string }>;
		mine(): Promise<{
			entries: (RsSharedEntry & { key: string; status: "live" | "hidden" })[];
			used: { entries: number; bytes: number };
			limits: { entries: number; bytes: number; maxBytes: number; kinds: string[] };
		}>;
		list(opts?: { kind?: string; sort?: RsSharedSort; q?: string; cursor?: string; limit?: number }): Promise<{ entries: RsSharedEntry[]; next: string | null }>;
		get(id: string): Promise<RsSharedEntry & { value: unknown }>;
		like(id: string): Promise<{ id: string; likes: number; likedByMe: boolean }>;
		unlike(id: string): Promise<{ id: string; likes: number; likedByMe: boolean }>;
		report(id: string, reason: string): Promise<{ ok: true }>;
	};
}

interface RsGlobal {
	init(opts: { game: string }): Promise<RsClient>;
}

export type RsMode = RsClient["mode"] | "connecting";

/** Reactive connection state for the UI. */
export const rsMode = ref<RsMode>("connecting");
/** The signed-in player, or null (guest / offline). */
export const rsUser = shallowRef<RsUser | null>(null);

const userListeners = new Set<(u: RsUser | null) => void>();

let client: RsClient | null = null;
let connecting: Promise<RsClient | null> | null = null;

/** Wait (briefly) for the portal <script> to define window.RingStack. */
function waitForGlobal(timeoutMs: number): Promise<RsGlobal | null> {
	const read = () => (globalThis as { RingStack?: RsGlobal }).RingStack ?? null;
	const now = read();
	if (now || typeof window === "undefined") return Promise.resolve(now);
	return new Promise((resolve) => {
		const started = Date.now();
		const timer = setInterval(() => {
			const g = read();
			if (g || Date.now() - started > timeoutMs) {
				clearInterval(timer);
				resolve(g);
			}
		}, 100);
	});
}

/**
 * Connect to RingStack once. Never rejects: resolves to the client, or null when
 * the portal is unavailable (rsMode is then "offline").
 */
export function connectRingStack(): Promise<RsClient | null> {
	if (connecting) return connecting;
	connecting = (async () => {
		try {
			const sdk = await waitForGlobal(8000);
			if (!sdk) {
				rsMode.value = "offline";
				return null;
			}
			const c = await sdk.init({ game: RINGSTACK_GAME });
			client = c;
			rsMode.value = c.mode;
			setUser(c.user);
			c.on("user", setUser);
			return c.mode === "offline" ? null : c;
		} catch (err) {
			console.warn("[ringstack] init failed; playing offline:", err);
			rsMode.value = "offline";
			return null;
		}
	})();
	return connecting;
}

function setUser(u: RsUser | null): void {
	rsUser.value = u;
	for (const fn of userListeners) {
		try {
			fn(u);
		} catch (err) {
			console.warn("[ringstack] user listener failed:", err);
		}
	}
}

/** Subscribe to sign-in / sign-out. Returns an unsubscribe function. */
export function onRsUser(fn: (u: RsUser | null) => void): () => void {
	userListeners.add(fn);
	return () => userListeners.delete(fn);
}

export function isSignedIn(): boolean {
	return !!rsUser.value;
}

/** A readable error for UI messages. */
export class RingStackUnavailable extends Error {
	constructor(message = "RingStack is not reachable right now.") {
		super(message);
		this.name = "RingStackUnavailable";
	}
}

/** The connected client, or throws a readable error (offline / signed out). */
async function requireClient(needUser: boolean): Promise<RsClient> {
	const c = client ?? (await connectRingStack());
	if (!c) throw new RingStackUnavailable();
	if (needUser && !c.user) throw new RingStackUnavailable("Sign in to RingStack first.");
	return c;
}

/** Open RingStack sign-in. Call from a click/tap handler only. */
export async function signIn(): Promise<RsUser | null> {
	const c = await requireClient(false);
	const u = await c.signIn();
	setUser(c.user ?? u);
	return c.user ?? u;
}

export async function signOut(): Promise<void> {
	if (!client) return;
	try {
		await client.signOut();
	} finally {
		setUser(client.user ?? null);
	}
}

/** The client's private save store (player-scoped, game-scoped). */
export async function rsData(): Promise<RsClient["data"]> {
	return (await requireClient(true)).data;
}

/** The public gallery (rs.shared). Browsing works for guests; writes need a sign-in. */
export async function rsShared(needUser = false): Promise<RsClient["shared"]> {
	return (await requireClient(needUser)).shared;
}

/** Cosmetics / shop calls. */
export async function rsCosmetics(needUser = true): Promise<RsClient> {
	return requireClient(needUser);
}

/** Fire-and-forget achievement unlock. Silently skipped for guests/offline. */
export function unlockAchievement(key: string): void {
	if (!client || !client.user) return;
	client.unlockAchievement(key).catch((err) => console.warn(`[ringstack] achievement ${key}:`, err));
}

/** Fire-and-forget stat submission (leaderboards). Silently skipped for guests/offline. */
export function submitStats(stats: Record<string, number>): void {
	if (!client || !client.user) return;
	client.submitStats(stats).catch((err) => console.warn("[ringstack] submitStats:", err));
}
