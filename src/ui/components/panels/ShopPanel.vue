<script setup lang="ts">
// Cosmetics shop — buy, equip and try on looks for your robot's parts. Items
// are sold for Rings on RingStack (purchases are confirmed in RingStack's own
// window); everything here is looks-only. Guests can browse and try items on;
// buying and equipping need a RingStack sign-in.
import { ref, computed, onMounted } from "vue";
import IbButton from "../IbButton.vue";
import { frameTextures } from "../../assets";
import {
	COSMETICS,
	SLOT_LABELS,
	loadout,
	owned,
	shopItems,
	preview,
	refreshCosmetics,
	purchase,
	equip,
	unequip,
	priceOf,
	ownsAll,
	cosmeticBySku,
	type CosmeticDef,
	type CosmeticSlot,
} from "../../cosmetics";
import { rsUser, rsMode, signIn } from "../../ringstack";

const panelStyle = { "--ib-panel-src": `url(${frameTextures.panelFrameCream})` };

const emit = defineEmits<{ close: [] }>();

const busy = ref<string | null>(null);
const message = ref("");
const errorMsg = ref("");

const signedIn = computed(() => !!rsUser.value);
const offline = computed(() => rsMode.value === "offline");

const SLOT_ORDER: (CosmeticSlot | "bundle")[] = ["part_finish", "motion_trail", "thruster_flame", "blast_effect", "bundle"];
const groups = computed(() =>
	SLOT_ORDER.map((slot) => ({
		slot,
		label: slot === "bundle" ? "Bundles" : SLOT_LABELS[slot],
		items: COSMETICS.filter((c) => (slot === "bundle" ? !c.slot : c.slot === slot)),
	})).filter((g) => g.items.length > 0),
);

onMounted(() => void refreshCosmetics());

// Try-ons last until the page is reloaded (or removed here), so players can
// close the shop and run their bot to see them.
const tryingAny = computed(() => Object.keys(preview.value).length > 0);
function clearTryOns(): void {
	preview.value = {};
	message.value = "Try-ons removed.";
}

function previewUrl(def: CosmeticDef): string {
	return shopItems.value.get(def.sku)?.preview?.url || def.preview;
}

function isEquipped(def: CosmeticDef): boolean {
	return !!def.slot && loadout.value[def.slot] === def.sku;
}

function isTryingOn(def: CosmeticDef): boolean {
	return !!def.slot && preview.value[def.slot] === def.sku;
}

function toggleTryOn(def: CosmeticDef): void {
	if (!def.slot) return;
	const next = { ...preview.value };
	if (next[def.slot] === def.sku) delete next[def.slot];
	else next[def.slot] = def.sku;
	preview.value = next;
	message.value = isTryingOn(def) ? `Trying on ${def.name}. Close the shop and press Play to see it in action.` : "";
}

function bundleNames(def: CosmeticDef): string {
	return (def.bundle ?? []).map((s) => cosmeticBySku(s)?.name ?? s).join(", ");
}

async function run(sku: string, fn: () => Promise<void>): Promise<void> {
	if (busy.value) return;
	busy.value = sku;
	errorMsg.value = "";
	message.value = "";
	try {
		await fn();
	} catch (err) {
		const code = (err as { code?: string })?.code;
		errorMsg.value =
			code === "insufficient_funds"
				? "Not enough Rings. Get more on RingStack."
				: code === "popup_blocked"
					? "Allow pop-ups to complete the purchase."
					: (err as Error)?.message || "Something went wrong.";
	} finally {
		busy.value = null;
	}
}

async function doSignIn(): Promise<void> {
	await run("signin", async () => {
		await signIn();
	});
}

function buy(def: CosmeticDef): void {
	void run(def.sku, async () => {
		const ok = await purchase(def.sku);
		if (!ok) return;
		// Equip what was just bought (every item in a bundle).
		for (const sku of def.bundle ?? [def.sku]) await equip(sku);
		if (def.slot) {
			const next = { ...preview.value };
			delete next[def.slot];
			preview.value = next;
		}
		message.value = `${def.name} is yours and equipped.`;
	});
}

function toggleEquip(def: CosmeticDef): void {
	if (!def.slot) return;
	const slot = def.slot;
	void run(def.sku, async () => {
		if (isEquipped(def)) {
			await unequip(slot);
			message.value = `${SLOT_LABELS[slot]} back to the default look.`;
		} else {
			await equip(def.sku);
			message.value = `${def.name} equipped.`;
		}
	});
}
</script>

<template>
	<div class="shop-panel ib-panel" :style="panelStyle">
		<p class="title">Cosmetics</p>
		<p class="subtitle">These only change how your robot looks.</p>
		<p class="subtitle">Equipped items go on every part you build. To style one part, select it and use "Looks" in the part editor.</p>

		<div v-if="!signedIn" class="signin-bar">
			<span v-if="offline">RingStack isn't reachable, so the shop is read-only. You can still try items on.</span>
			<template v-else>
				<span>Sign in to RingStack to buy and equip. You can try items on without signing in.</span>
				<IbButton family="blue" label="Sign in" class="signin-btn" :disabled="busy === 'signin'" @click="doSignIn" />
			</template>
		</div>

		<p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>
		<p v-else-if="message" class="ok-msg">{{ message }}</p>

		<div class="shop-scroll">
			<section v-for="g in groups" :key="g.slot" class="group">
				<h3 class="group-title">{{ g.label }}</h3>
				<div class="grid">
					<article v-for="item in g.items" :key="item.sku" class="card" :class="{ equipped: isEquipped(item), trying: isTryingOn(item) }">
						<img :src="previewUrl(item)" :alt="item.name" class="thumb" loading="lazy" />
						<div class="card-body">
							<div class="card-head">
								<span class="name">{{ item.name }}</span>
								<span class="rarity" :data-rarity="item.rarity">{{ item.rarity }}</span>
							</div>
							<p class="desc">{{ item.bundle ? `Includes ${bundleNames(item)}.` : item.description }}</p>
							<div class="card-actions">
								<template v-if="item.bundle">
									<span v-if="ownsAll(item)" class="owned-tag">Owned</span>
									<IbButton
										v-else
										family="orange"
										:label="busy === item.sku ? '...' : `Buy · ${priceOf(item)} Rings`"
										class="card-btn wide"
										:disabled="!signedIn || !!busy"
										@click="buy(item)"
									/>
								</template>
								<template v-else-if="owned.has(item.sku)">
									<IbButton
										:family="isEquipped(item) ? 'purple' : 'blue'"
										:label="busy === item.sku ? '...' : isEquipped(item) ? 'Unequip' : 'Equip'"
										class="card-btn wide"
										:disabled="!!busy"
										@click="toggleEquip(item)"
									/>
								</template>
								<template v-else>
									<IbButton
										family="blue"
										:label="isTryingOn(item) ? 'Stop' : 'Try on'"
										class="card-btn"
										@click="toggleTryOn(item)"
									/>
									<IbButton
										family="orange"
										:label="busy === item.sku ? '...' : `${priceOf(item)} Rings`"
										class="card-btn"
										:disabled="!signedIn || !!busy"
										@click="buy(item)"
									/>
								</template>
							</div>
						</div>
					</article>
				</div>
			</section>
		</div>

		<div class="bottom-actions">
			<IbButton v-if="tryingAny" family="orange" label="Remove try-ons" class="close-btn wide" @click="clearTryOns" />
			<IbButton family="purple" label="Close" class="close-btn" @click="emit('close')" />
		</div>
	</div>
</template>

<style scoped>
.shop-panel {
	width: 640px;
	max-width: 100%;
	max-height: min(86dvh, 760px);
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	font-family: Arial, Helvetica, sans-serif;
	padding: 10px 12px 8px;
	color: var(--ib-dark);
}

.title {
	margin: 2px 0 0;
	font-size: 16px;
	font-weight: bold;
	text-align: center;
}

.subtitle {
	margin: 2px 0 8px;
	font-size: 11px;
	text-align: center;
	opacity: 0.7;
}

.signin-bar {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 6px 8px;
	margin-bottom: 8px;
	font-size: 11px;
	background: rgba(67, 54, 111, 0.08);
	border-radius: 6px;
}

.signin-bar span {
	flex: 1;
	min-width: 0;
}

.signin-btn {
	flex-shrink: 0;
	min-width: 90px;
	min-height: 44px;
}

.error-msg,
.ok-msg {
	margin: 0 0 6px;
	font-size: 11px;
	text-align: center;
}

.error-msg {
	color: #a11;
}

.ok-msg {
	color: #1a6d2a;
}

.shop-scroll {
	flex: 1;
	min-height: 0;
	overflow-y: auto;
	padding-right: 2px;
}

.group-title {
	margin: 6px 0 6px;
	font-size: 12px;
	font-weight: bold;
	color: var(--ib-purple);
	text-transform: uppercase;
	letter-spacing: 0.04em;
}

.grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
	gap: 8px;
}

.card {
	display: flex;
	flex-direction: column;
	background: rgba(255, 255, 255, 0.6);
	border: 2px solid transparent;
	border-radius: 8px;
	overflow: hidden;
}

.card.equipped {
	border-color: var(--ib-purple-light);
}

.card.trying {
	border-color: var(--ib-peach);
}

.thumb {
	display: block;
	width: 100%;
	aspect-ratio: 2 / 1;
	object-fit: cover;
	background: #20242c;
}

.card-body {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 6px 8px 8px;
	flex: 1;
}

.card-head {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 6px;
}

.name {
	font-size: 12px;
	font-weight: bold;
	min-width: 0;
	overflow-wrap: anywhere;
}

.rarity {
	flex-shrink: 0;
	font-size: 9px;
	font-weight: bold;
	text-transform: uppercase;
	letter-spacing: 0.05em;
	padding: 1px 5px;
	border-radius: 999px;
	background: #ddd;
	color: #333;
}

.rarity[data-rarity="uncommon"] {
	background: #cdeccd;
	color: #1f5a1f;
}
.rarity[data-rarity="rare"] {
	background: #cfe0ff;
	color: #1d3f86;
}
.rarity[data-rarity="epic"] {
	background: #e6d4ff;
	color: #4a2286;
}
.rarity[data-rarity="legendary"] {
	background: #ffe2b0;
	color: #7a4700;
}

.desc {
	margin: 0;
	font-size: 10.5px;
	line-height: 1.3;
	opacity: 0.8;
	flex: 1;
}

.card-actions {
	display: flex;
	gap: 6px;
	align-items: center;
}

.card-btn {
	flex: 1;
	min-width: 0;
	min-height: 44px;
	font-size: 11px;
	white-space: normal;
}

.card-btn.wide {
	flex: 1 1 100%;
}

.owned-tag {
	flex: 1;
	text-align: center;
	font-size: 11px;
	font-weight: bold;
	color: var(--ib-purple);
	padding: 12px 0;
}

.bottom-actions {
	display: flex;
	gap: 8px;
	justify-content: center;
	padding-top: 8px;
}

.close-btn {
	min-width: 100px;
	min-height: 44px;
	font-size: 12px;
}
</style>
