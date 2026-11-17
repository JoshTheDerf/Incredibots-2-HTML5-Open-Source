// Cosmetics — looks-only extras for robot parts, sold on RingStack for Rings.
//
// Four slots, one item equipped per slot:
//   part_finish     a surface finish drawn over every robot shape
//   motion_trail    a trail behind moving parts while the simulation runs
//   thruster_flame  an exhaust flame on firing thrusters
//   blast_effect    a burst on bomb explosions and challenge wins
//
// Nothing here touches physics or scoring: the cosmetics renderer only reads
// part positions and draws on its own layer. The catalogue below is the source
// of truth for how each sku LOOKS; ringstack.json declares the same skus (name,
// price, rarity, preview) for the RingStack shop. Ownership and the equipped
// loadout come from RingStack (rs.getInventory / rs.getLoadout).
//
// Two layers decide what a part looks like:
//   1. the part's OWN choices (Part.cosmetics, see core/partCosmetics.ts), set
//      per part in the editor from the items the player owns. They are saved
//      with the bot, so everyone who loads it sees them, owner or not.
//   2. the viewer's equipped loadout (plus shop try-ons), the default for any
//      slot a part hasn't chosen — but ONLY on parts built in this editor. A
//      loaded bot's parts are "fixed": they show their author's choices and
//      nothing else (the author's equipped items were baked in on export).
//
// Guests and offline players keep the default look. The last known loadout is
// cached in localStorage so a returning player's look appears before the portal
// answers; the portal's answer always wins.

import { ref, computed, shallowRef } from "vue";
import { rsCosmetics, rsUser, onRsUser, connectRingStack, type RsShopItem } from "./ringstack";
import { isFixedPartCosmetics, parsePartCosmetics } from "../core/partCosmetics";

export type CosmeticSlot = "part_finish" | "motion_trail" | "thruster_flame" | "blast_effect";

export type FinishStyle = "chrome" | "neon" | "wood" | "blueprint";
export type TrailStyle = "sparks" | "rainbow" | "smoke";
export type FlameStyle = "plasma";
export type BlastStyle = "confetti";

export type CosmeticLook =
	| { slot: "part_finish"; style: FinishStyle }
	| { slot: "motion_trail"; style: TrailStyle }
	| { slot: "thruster_flame"; style: FlameStyle }
	| { slot: "blast_effect"; style: BlastStyle };

export interface CosmeticDef {
	sku: string;
	name: string;
	description: string;
	slot: CosmeticSlot | null;
	/** Undefined for bundles. */
	look?: CosmeticLook;
	/** Skus a bundle grants. */
	bundle?: string[];
	/** Fallback price (Rings) when the portal hasn't answered; the portal's price wins. */
	price: number;
	rarity: "common" | "uncommon" | "rare" | "epic" | "legendary";
	/** Preview image path, relative to the app root (also declared in ringstack.json). */
	preview: string;
}

export const COSMETICS: CosmeticDef[] = [
	{ sku: "finish_chrome", name: "Chrome finish", description: "Shiny metal on every part.", slot: "part_finish", look: { slot: "part_finish", style: "chrome" }, price: 150, rarity: "rare", preview: "previews/finish_chrome.svg" },
	{ sku: "finish_neon", name: "Neon finish", description: "Glowing edges that pulse while your robot runs.", slot: "part_finish", look: { slot: "part_finish", style: "neon" }, price: 200, rarity: "epic", preview: "previews/finish_neon.svg" },
	{ sku: "finish_wood", name: "Woodgrain finish", description: "Wood grain on every shape, so it looks hand-built.", slot: "part_finish", look: { slot: "part_finish", style: "wood" }, price: 100, rarity: "uncommon", preview: "previews/finish_wood.svg" },
	{ sku: "finish_blueprint", name: "Blueprint finish", description: "Blue drafting lines and hatching, like it's still on paper.", slot: "part_finish", look: { slot: "part_finish", style: "blueprint" }, price: 80, rarity: "common", preview: "previews/finish_blueprint.svg" },
	{ sku: "trail_sparks", name: "Spark trail", description: "Moving parts throw off orange sparks.", slot: "motion_trail", look: { slot: "motion_trail", style: "sparks" }, price: 120, rarity: "uncommon", preview: "previews/trail_sparks.svg" },
	{ sku: "trail_rainbow", name: "Rainbow trail", description: "A rainbow ribbon follows anything that moves.", slot: "motion_trail", look: { slot: "motion_trail", style: "rainbow" }, price: 250, rarity: "epic", preview: "previews/trail_rainbow.svg" },
	{ sku: "trail_smoke", name: "Smoke trail", description: "Fast parts leave puffs of smoke behind them.", slot: "motion_trail", look: { slot: "motion_trail", style: "smoke" }, price: 80, rarity: "common", preview: "previews/trail_smoke.svg" },
	{ sku: "flame_plasma", name: "Plasma thrusters", description: "Thrusters fire a flickering blue jet.", slot: "thruster_flame", look: { slot: "thruster_flame", style: "plasma" }, price: 150, rarity: "rare", preview: "previews/flame_plasma.svg" },
	{ sku: "blast_confetti", name: "Confetti blast", description: "Bombs and challenge wins burst into confetti.", slot: "blast_effect", look: { slot: "blast_effect", style: "confetti" }, price: 100, rarity: "uncommon", preview: "previews/blast_confetti.svg" },
	{ sku: "bundle_workshop", name: "Workshop bundle", description: "Chrome finish, Spark trail and Plasma thrusters for less than buying them separately.", slot: null, bundle: ["finish_chrome", "trail_sparks", "flame_plasma"], price: 300, rarity: "epic", preview: "previews/bundle_workshop.svg" },
];

export const SLOT_LABELS: Record<CosmeticSlot, string> = {
	part_finish: "Part finish",
	motion_trail: "Motion trail",
	thruster_flame: "Thruster flame",
	blast_effect: "Blast effect",
};

const BY_SKU = new Map(COSMETICS.map((c) => [c.sku, c]));

export function cosmeticBySku(sku: string): CosmeticDef | undefined {
	return BY_SKU.get(sku);
}

const LOADOUT_CACHE_KEY = "botsmith:loadout";

function readCachedLoadout(): Record<string, string> {
	try {
		const raw = localStorage.getItem(LOADOUT_CACHE_KEY);
		const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

function writeCachedLoadout(l: Record<string, string>): void {
	try {
		localStorage.setItem(LOADOUT_CACHE_KEY, JSON.stringify(l));
	} catch {
		/* storage blocked: fine */
	}
}

/** The player's equipped items, { slot: sku }. Empty for guests. */
export const loadout = ref<Record<string, string>>(readCachedLoadout());
/** Skus the player owns. */
export const owned = ref<Set<string>>(new Set());
/** Portal shop data (prices, preview urls), keyed by sku. */
export const shopItems = shallowRef<Map<string, RsShopItem>>(new Map());
/** Temporary try-on look while the shop is open: { slot: sku | "" }. */
export const preview = ref<Record<string, string>>({});

/** What the renderer draws: the loadout with any try-on applied on top. */
/** The equipped { slot: sku } that exports bake into parts built in the editor (no try-ons). */
export const exportLoadout = computed<Record<string, string>>(() => {
	const out: Record<string, string> = {};
	for (const [slot, sku] of Object.entries(loadout.value)) if (sku && BY_SKU.get(sku)?.slot === slot) out[slot] = sku;
	return out;
});

export const activeLooks = computed<Partial<Record<CosmeticSlot, CosmeticLook>>>(() => {
	const merged: Record<string, string> = { ...loadout.value, ...preview.value };
	const out: Partial<Record<CosmeticSlot, CosmeticLook>> = {};
	for (const [slot, sku] of Object.entries(merged)) {
		const def = sku ? BY_SKU.get(sku) : undefined;
		if (def?.look && def.look.slot === slot) out[slot as CosmeticSlot] = def.look;
	}
	return out;
});

function setLoadout(l: Record<string, string> | null | undefined): void {
	loadout.value = { ...(l ?? {}) };
	writeCachedLoadout(loadout.value);
}

/** Refresh ownership + loadout from RingStack. Safe to call any time. */
export async function refreshCosmetics(): Promise<void> {
	await connectRingStack();
	try {
		const rs = await rsCosmetics(false);
		const res = await rs.getItems();
		const list = Array.isArray(res) ? res : res.items;
		shopItems.value = new Map(list.map((it) => [it.sku, it]));
	} catch (err) {
		console.warn("[cosmetics] shop list unavailable:", err);
	}
	if (!rsUser.value) {
		owned.value = new Set();
		setLoadout({});
		return;
	}
	try {
		const rs = await rsCosmetics(true);
		const inv = await rs.getInventory();
		owned.value = new Set(inv.items.filter((i) => i.quantity > 0).map((i) => i.sku));
		setLoadout(inv.loadout);
	} catch (err) {
		console.warn("[cosmetics] inventory unavailable:", err);
	}
}

/** Buy an item (RingStack shows its own confirmation). Resolves true when bought. */
export async function purchase(sku: string): Promise<boolean> {
	const rs = await rsCosmetics(true);
	const res = (await rs.purchaseItem(sku)) as { purchased?: boolean; cancelled?: boolean } | undefined;
	await refreshCosmetics();
	return !!res?.purchased || owned.value.has(sku);
}

export async function equip(sku: string): Promise<void> {
	const rs = await rsCosmetics(true);
	setLoadout(await rs.equip(sku));
}

export async function unequip(slot: CosmeticSlot): Promise<void> {
	const rs = await rsCosmetics(true);
	setLoadout(await rs.unequip(slot));
}

/** Price shown in the shop: the portal's, else the catalogue fallback. */
export function priceOf(def: CosmeticDef): number {
	return shopItems.value.get(def.sku)?.price ?? def.price;
}

/** Whether a bundle's contents are all owned (so buying it would add nothing). */
export function ownsAll(def: CosmeticDef): boolean {
	if (def.bundle) return def.bundle.every((s) => owned.value.has(s));
	return owned.value.has(def.sku);
}

// --- per-part looks -------------------------------------------------------------

export type Looks = Partial<Record<CosmeticSlot, CosmeticLook>>;

/** Which slots a part type can wear (by Part.type). */
export function slotsForPartType(type: string | undefined): CosmeticSlot[] {
	switch (type) {
		case "Circle":
		case "Rectangle":
		case "Triangle":
		case "Polygon":
		case "Cannon":
			return ["part_finish", "motion_trail"];
		case "Bomb":
			return ["part_finish", "motion_trail", "blast_effect"];
		case "Thrusters":
			return ["thruster_flame"];
		default:
			return [];
	}
}

/** Catalogue items (not bundles) for a slot. */
export function itemsForSlot(slot: CosmeticSlot): CosmeticDef[] {
	return COSMETICS.filter((c) => c.slot === slot && c.look);
}

const parsedCache = new Map<string, Record<string, string>>();
function parsedChoices(s: string): Record<string, string> {
	let r = parsedCache.get(s);
	if (!r) {
		if (parsedCache.size > 500) parsedCache.clear();
		r = parsePartCosmetics(s);
		parsedCache.set(s, r);
	}
	return r;
}

/**
 * What one part looks like: its own saved choices first (an unknown sku, e.g.
 * from a newer build, falls back to the default), then the viewer's defaults
 * unless the part is fixed (loaded from a save). Ownership is NOT checked here,
 * so a shared bot renders the same for everyone.
 */
export function looksForPart(cosmetics: string, defaults: Looks): Looks {
	if (!cosmetics) return defaults;
	const choices = parsedChoices(cosmetics);
	const out: Looks = isFixedPartCosmetics(cosmetics) ? {} : { ...defaults };
	for (const [slot, sku] of Object.entries(choices)) {
		if (sku === "") {
			delete out[slot as CosmeticSlot];
			continue;
		}
		const def = BY_SKU.get(sku);
		if (def?.look && def.look.slot === slot) (out as Record<string, CosmeticLook>)[slot] = def.look;
	}
	return out;
}

/** Bumped to ask the app shell to open the Cosmetics shop (watched in App.vue). */
export const shopRequests = ref(0);
export function openShop(): void {
	shopRequests.value++;
}

let started = false;
/** Start tracking cosmetics: load now and again on every sign-in / sign-out. */
export function startCosmetics(): void {
	if (started) return;
	started = true;
	void refreshCosmetics();
	onRsUser(() => void refreshCosmetics());
}
