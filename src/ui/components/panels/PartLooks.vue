<script setup lang="ts">
// "Looks" section of the part inspector: per-part cosmetics for the selected
// part(s). Each applicable slot can follow the player's equipped default, be
// plain, or wear an item the player owns. Parts loaded from a save are fixed
// (they show only their author's choices), so they have no "Default". Choices are saved on the part (see
// core/partCosmetics.ts), so anyone who loads the bot sees them — whether or
// not they own the items. An item already on a loaded bot stays selectable for
// that part even if this player doesn't own it, so editing a shared bot never
// strips its looks.
import { computed } from "vue";
import { useGameStore } from "../../gameStore";
import { isFixedPartCosmetics, parsePartCosmetics } from "../../../core/partCosmetics";
import {
	SLOT_LABELS,
	loadout,
	owned,
	cosmeticBySku,
	itemsForSlot,
	slotsForPartType,
	openShop,
	type CosmeticSlot,
} from "../../cosmetics";
import { rsMode } from "../../ringstack";
import IbButton from "../IbButton.vue";

const game = useGameStore();

const DEFAULT = "__default";
const PLAIN = "__plain";
const MIXED = "__mixed";

const selectedParts = computed(() => {
	const ids = new Set(game.edit.selection);
	return game.parts.filter((p) => ids.has(p.id));
});

/** Slots any selected part can wear, in a stable order. */
const slots = computed<CosmeticSlot[]>(() => {
	const all = new Set<CosmeticSlot>();
	for (const p of selectedParts.value) for (const s of slotsForPartType(p.type)) all.add(s);
	return (["part_finish", "motion_trail", "thruster_flame", "blast_effect"] as CosmeticSlot[]).filter((s) => all.has(s));
});

function partsFor(slot: CosmeticSlot) {
	return selectedParts.value.filter((p) => slotsForPartType(p.type).includes(slot));
}

/** The selection's current choice for a slot ("__mixed" when parts disagree). */
function current(slot: CosmeticSlot): string {
	let value: string | null = null;
	for (const p of partsFor(slot)) {
		const sku = parsePartCosmetics(p.cosmetics)[slot];
		const v = sku === undefined ? (isFixedPartCosmetics(p.cosmetics) ? PLAIN : DEFAULT) : sku === "" ? PLAIN : sku;
		if (value === null) value = v;
		else if (value !== v) return MIXED;
	}
	return value ?? DEFAULT;
}

function options(slot: CosmeticSlot): { label: string; value: string; disabled?: boolean }[] {
	const equipped = cosmeticBySku(loadout.value[slot] ?? "");
	const out: { label: string; value: string; disabled?: boolean }[] = [];
	if (partsFor(slot).some((p) => !isFixedPartCosmetics(p.cosmetics))) {
		out.push({ label: equipped ? `Default (${equipped.name})` : "Default", value: DEFAULT });
	}
	out.push({ label: "Plain", value: PLAIN });
	const onBot = new Set(partsFor(slot).map((p) => parsePartCosmetics(p.cosmetics)[slot]).filter(Boolean));
	for (const def of itemsForSlot(slot)) {
		if (owned.value.has(def.sku)) out.push({ label: def.name, value: def.sku });
		else if (onBot.has(def.sku)) out.push({ label: `${def.name} (on this bot)`, value: def.sku });
	}
	if (current(slot) === MIXED) out.unshift({ label: "Mixed", value: MIXED, disabled: true });
	return out;
}

function choose(slot: CosmeticSlot, v: string): void {
	if (v === MIXED) return;
	const value = v === DEFAULT ? null : v === PLAIN ? "" : v;
	game.dispatch({ type: "setPartCosmetic", partIds: partsFor(slot).map((p) => p.id), slot, value });
}

const ownsAny = computed(() => slots.value.some((s) => itemsForSlot(s).some((d) => owned.value.has(d.sku))));
const shopAvailable = computed(() => rsMode.value !== "offline" && rsMode.value !== "connecting");
</script>

<template>
	<div v-if="slots.length" class="part-looks">
		<p class="section-title">Looks</p>
		<UFormField v-for="slot in slots" :key="slot" :label="SLOT_LABELS[slot]" class="field">
			<USelectMenu
				:model-value="current(slot)"
				:items="options(slot)"
				value-key="value"
				:search-input="false"
				size="xs"
				class="look-select"
				:ui="{ base: 'w-full' }"
				@update:model-value="(v: string) => choose(slot, v)"
			/>
		</UFormField>
		<p class="hint">
			{{
				ownsAny
					? "Looks are saved with your bot, so everyone sees them. When you save, parts left on Default keep your equipped looks."
					: "Buy looks in the Cosmetics shop to style single parts. They're saved with your bot."
			}}
		</p>
		<IbButton v-if="shopAvailable" family="orange" label="Cosmetics Shop" class="shop-btn" @click="openShop" />
	</div>
</template>

<style scoped>
.part-looks {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin-top: 10px;
	padding-top: 8px;
	border-top: 1px solid rgba(67, 54, 111, 0.2);
}

.section-title {
	margin: 0;
	font-size: 12px;
	font-weight: bold;
	color: var(--ib-purple);
	text-transform: uppercase;
	letter-spacing: 0.04em;
}

.look-select {
	width: 100%;
}

.hint {
	margin: 0;
	font-size: 11px;
	line-height: 1.35;
	color: var(--ib-label);
}

.shop-btn {
	align-self: flex-start;
	min-height: 36px;
	min-width: 120px;
	font-size: 11px;
}
</style>
