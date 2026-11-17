// RingStack integration (UI layer): private cloud saves through rs.data and the
// cosmetics loadout model, against an in-memory fake of the RingStack SDK.

import { describe, it, expect, beforeAll } from "vitest";

interface FakeRecord {
	value: unknown;
	meta: unknown;
	version: number;
	updatedAt: number;
}

const store = new Map<string, FakeRecord>();
interface FakeShared {
	id: string;
	key: string | null;
	kind: string;
	title: string;
	description: string;
	value: unknown;
	likes: number;
	likedByMe: boolean;
	mine: boolean;
}
const sharedStore: FakeShared[] = [];
const KINDS = ["robots", "replays", "challenges"];
const entryOut = (e: FakeShared) => ({
	id: e.id,
	kind: e.kind,
	title: e.title,
	description: e.description,
	tags: [],
	author: e.mine ? { id: "u1", username: "tester", displayName: "Tester", avatarUrl: null } : null,
	createdAt: 1,
	updatedAt: 1,
	size: JSON.stringify(e.value).length,
	likes: e.likes,
	likedByMe: e.likedByMe,
	...(e.mine ? { mine: true as const } : {}),
});
let loadout: Record<string, string> = {};
const user = { id: "u1", username: "tester", displayName: "Tester", avatarUrl: null, points: 0 };

const fakeClient = {
	mode: "embedded" as const,
	user,
	on() {},
	async signIn() {
		return user;
	},
	async signOut() {},
	async submitStats() {
		return {};
	},
	async unlockAchievement() {
		return {};
	},
	async getItems() {
		return { items: [{ sku: "finish_neon", name: "Neon finish", price: 222, kind: "skin", rarity: "epic", slot: "part_finish" }] };
	},
	async getInventory() {
		return { items: [{ sku: "finish_neon", quantity: 1 }], loadout };
	},
	async purchaseItem() {
		return { purchased: true };
	},
	async getLoadout() {
		return loadout;
	},
	async equip(sku: string) {
		loadout = { ...loadout, part_finish: sku };
		return loadout;
	},
	async unequip(slot: string) {
		const next = { ...loadout };
		delete next[slot];
		loadout = next;
		return loadout;
	},
	shared: {
		async publish(key: string, opts: { title: string; description?: string; kind?: string }) {
			if (!opts.kind || !KINDS.includes(opts.kind)) throw Object.assign(new Error("kind"), { code: "unknown_kind" });
			const rec = store.get(key);
			if (!rec) throw Object.assign(new Error("missing"), { code: "not_found" });
			let e = sharedStore.find((x) => x.key === key);
			if (!e) {
				e = { id: `sh_${sharedStore.length + 1}`, key, kind: opts.kind, title: "", description: "", value: null, likes: 0, likedByMe: false, mine: true };
				sharedStore.push(e);
			}
			Object.assign(e, { title: opts.title, description: opts.description ?? "", value: JSON.parse(JSON.stringify(rec.value)) });
			return { ...entryOut(e), key, status: "live" as const };
		},
		async unpublish(idOrKey: string) {
			const i = sharedStore.findIndex((x) => x.id === idOrKey || x.key === idOrKey);
			if (i >= 0) sharedStore.splice(i, 1);
			return { ok: true, deleted: i >= 0 };
		},
		async mine() {
			const entries = sharedStore.filter((e) => e.mine).map((e) => ({ ...entryOut(e), key: e.key!, status: "live" as const }));
			return { entries, used: { entries: entries.length, bytes: 0 }, limits: { entries: 100, bytes: 16777216, maxBytes: 1048576, kinds: KINDS } };
		},
		async list(opts: { kind?: string; q?: string } = {}) {
			const q = (opts.q ?? "").toLowerCase();
			return { entries: sharedStore.filter((e) => (!opts.kind || e.kind === opts.kind) && (!q || e.title.toLowerCase().includes(q))).map(entryOut), next: null };
		},
		async get(id: string) {
			const e = sharedStore.find((x) => x.id === id);
			if (!e) throw Object.assign(new Error("missing"), { code: "not_found" });
			return { ...entryOut(e), value: e.value };
		},
		async like(id: string) {
			const e = sharedStore.find((x) => x.id === id)!;
			if (e.mine) throw Object.assign(new Error("own"), { code: "forbidden" });
			if (!e.likedByMe) e.likes++;
			e.likedByMe = true;
			return { id, likes: e.likes, likedByMe: true };
		},
		async unlike(id: string) {
			const e = sharedStore.find((x) => x.id === id)!;
			if (e.likedByMe) e.likes--;
			e.likedByMe = false;
			return { id, likes: e.likes, likedByMe: false };
		},
		async report() {
			return { ok: true as const };
		},
	},
	data: {
		async list(prefix = "") {
			const items = [...store.entries()]
				.filter(([k]) => k.startsWith(prefix))
				.map(([key, r]) => ({ key, meta: r.meta, size: JSON.stringify(r.value).length, version: r.version, updatedAt: r.updatedAt }));
			return { items, used: { bytes: 0, keys: items.length } };
		},
		async get(key: string) {
			const r = store.get(key);
			return r ? { key, ...r } : null;
		},
		async set(key: string, value: unknown, opts: { meta?: unknown } = {}) {
			if (JSON.stringify(value).length > 1024 * 1024) throw Object.assign(new Error("too big"), { code: "too_large" });
			const prev = store.get(key);
			const rec = { value, meta: opts.meta ?? null, version: (prev?.version ?? 0) + 1, updatedAt: Date.now() + store.size };
			store.set(key, rec);
			return { key, version: rec.version };
		},
		async remove(key: string) {
			return { deleted: store.delete(key) };
		},
	},
};

beforeAll(async () => {
	(globalThis as { RingStack?: unknown }).RingStack = { init: async () => fakeClient };
	const rs = await import("../src/ui/ringstack");
	await rs.connectRingStack();
});

describe("RingStack cloud saves", () => {
	it("saves, lists, loads, overwrites by name and deletes", async () => {
		const cloud = await import("../src/ui/cloudClient");
		const first = await cloud.saveItem("robots", { name: "Walker", description: "four legs", data: "CODE-1" });
		expect(first.replaced).toBe(false);
		await cloud.saveItem("replays", { name: "Walker", description: "", data: "REPLAY" });

		let list = await cloud.listItems("robots");
		expect(list.map((i) => i.name)).toEqual(["Walker"]);
		expect(list[0].description).toBe("four legs");

		// Same name (different case/spacing) overwrites the same slot.
		const again = await cloud.saveItem("robots", { name: "  walker ", description: "v2", data: "CODE-2" });
		expect(again.replaced).toBe(true);
		list = await cloud.listItems("robots");
		expect(list).toHaveLength(1);
		expect((await cloud.getItem("robots", list[0].id)).data).toBe("CODE-2");

		await cloud.deleteItem("robots", list[0].id);
		expect(await cloud.listItems("robots")).toHaveLength(0);
		// Other types are untouched.
		expect(await cloud.listItems("replays")).toHaveLength(1);
	});

	it("turns RingStack errors into readable messages", async () => {
		const cloud = await import("../src/ui/cloudClient");
		await expect(cloud.saveItem("robots", { name: "Huge", description: "", data: "x".repeat(1024 * 1024 + 10) })).rejects.toThrow(/too big to save/);
		await expect(cloud.getItem("robots", "nope")).rejects.toThrow(/no longer exists/);
	});

	it("maps names to stable, bounded keys", async () => {
		const { saveIdFor } = await import("../src/ui/cloudClient");
		expect(saveIdFor("My  Bot!")).toBe("my bot!");
		expect(saveIdFor("   ")).toBe("untitled");
		expect(saveIdFor("x".repeat(500)).length).toBeLessThanOrEqual(96);
	});
});

describe("Community gallery (rs.shared)", () => {
	it("saves and shares, lists by kind, loads a snapshot, and unshares", async () => {
		const cloud = await import("../src/ui/cloudClient");
		const { entry } = await cloud.saveAndShare("robots", { name: "Crawler", description: "six legs", data: "CODE-A" });
		expect(entry.title).toBe("Crawler");
		expect(entry.kind).toBe("robots");

		// The public copy is a snapshot: later private edits don't change it.
		await cloud.saveItem("robots", { name: "Crawler", description: "", data: "CODE-B" });
		expect((await cloud.loadShared(entry.id)).data).toBe("CODE-A");

		expect((await cloud.listShared({ kind: "robots" })).entries.map((e) => e.title)).toContain("Crawler");
		expect((await cloud.listShared({ kind: "replays" })).entries).toHaveLength(0);
		expect([...(await cloud.mySharedItems("robots")).keys()]).toEqual(["crawler"]);

		await cloud.unshareItem("robots", "crawler");
		expect(await cloud.mySharedItems("robots")).toEqual(new Map());
		await expect(cloud.loadShared(entry.id)).rejects.toThrow(/no longer shared/);
	});

	it("likes other players' entries and explains errors", async () => {
		const cloud = await import("../src/ui/cloudClient");
		sharedStore.push({ id: "sh_other", key: null, kind: "robots", title: "Someone's bot", description: "", value: { data: "X", v: 1 }, likes: 2, likedByMe: false, mine: false });
		expect(await cloud.setLiked("sh_other", true)).toEqual({ id: "sh_other", likes: 3, likedByMe: true });
		expect((await cloud.setLiked("sh_other", false)).likes).toBe(2);
		const listed = (await cloud.listShared({ kind: "robots", q: "someone" })).entries[0];
		expect(listed.author).toBeNull(); // anonymous authors stay anonymous
		await expect(cloud.shareItem("robots", "nope", { title: "x" })).rejects.toThrow(/save no longer exists/);
	});

	it("declares the shared kinds in ringstack.json", async () => {
		const { readFileSync } = await import("node:fs");
		const manifest = JSON.parse(readFileSync("ringstack.json", "utf8")) as { shared?: { kinds: string[] } };
		expect(manifest.shared?.kinds).toEqual(["robots", "replays", "challenges"]);
	});
});

describe("cosmetics loadout", () => {
	it("loads ownership + loadout, equips, and merges try-ons over the loadout", async () => {
		const c = await import("../src/ui/cosmetics");
		await c.refreshCosmetics();
		expect(c.owned.value.has("finish_neon")).toBe(true);
		expect(c.priceOf(c.cosmeticBySku("finish_neon")!)).toBe(222); // the portal's price wins
		expect(c.priceOf(c.cosmeticBySku("trail_rainbow")!)).toBe(250); // catalogue fallback

		await c.equip("finish_neon");
		expect(c.activeLooks.value.part_finish).toEqual({ slot: "part_finish", style: "neon" });

		c.preview.value = { part_finish: "finish_wood", motion_trail: "trail_sparks" };
		expect(c.activeLooks.value.part_finish?.style).toBe("wood");
		expect(c.activeLooks.value.motion_trail?.style).toBe("sparks");

		c.preview.value = {};
		await c.unequip("part_finish");
		expect(c.activeLooks.value.part_finish).toBeUndefined();
	});

	it("declares every catalogue item in ringstack.json with matching slot and preview", async () => {
		const { COSMETICS } = await import("../src/ui/cosmetics");
		const { readFileSync, existsSync } = await import("node:fs");
		const manifest = JSON.parse(readFileSync("ringstack.json", "utf8")) as { items: { sku: string; slot?: string; preview: string; bundle?: string[] }[] };
		const bySku = new Map(manifest.items.map((i) => [i.sku, i]));
		for (const def of COSMETICS) {
			const m = bySku.get(def.sku);
			expect(m, def.sku).toBeDefined();
			expect(m!.slot ?? null).toBe(def.slot);
			expect(m!.preview).toBe(def.preview);
			expect(existsSync(`public/${def.preview}`), def.preview).toBe(true);
			for (const s of def.bundle ?? []) expect(bySku.has(s)).toBe(true);
		}
		expect(manifest.items).toHaveLength(COSMETICS.length);
	});
});
