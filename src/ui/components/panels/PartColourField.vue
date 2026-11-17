<script setup lang="ts">
// The part panels' colour control: a "Change Color" button showing the
// selection's current colour, opening the full colour picker in a popover
// (live preview on the canvas; Apply = one undo step, Cancel restores).
import { computed, ref } from "vue";
import { useGameStore } from "../../gameStore";
import ColorPickerPanel from "./ColorPickerPanel.vue";
import IbButton from "../IbButton.vue";
import { useIsMobile } from "../../useIsMobile";

const game = useGameStore();
const open = ref(false);
// Beside the inspector on desktop; above the bottom-sheet inspector on phones.
const isMobile = useIsMobile();
// Don't focus the hex field on open (it would raise the keyboard on phones).
const noAutoFocus = (e: Event) => e.preventDefault();
const placement = computed(() =>
	isMobile.value
		? { side: "top" as const, align: "center" as const, sideOffset: 8, collisionPadding: 8, onOpenAutoFocus: noAutoFocus }
		: { side: "right" as const, align: "start" as const, sideOffset: 8, collisionPadding: 8, onOpenAutoFocus: noAutoFocus },
);

const chipStyle = computed(() => {
	const s = game.edit.selectedPart;
	const a = s?.kind === "TextPart" ? 1 : (s?.opacity ?? 1);
	return { background: `rgba(${s?.red ?? 0}, ${s?.green ?? 0}, ${s?.blue ?? 0}, ${a})` };
});
</script>

<template>
	<UPopover v-model:open="open" :content="placement">
		<IbButton family="blue" class="colour-trigger">
			<span class="trigger-inner">
				<span class="chip"><span :style="chipStyle" /></span>
				<span class="label">Change Color</span>
			</span>
		</IbButton>

		<template #content>
			<ColorPickerPanel embedded @close="open = false" @cancel="open = false" />
		</template>
	</UPopover>
</template>

<style scoped>
.colour-trigger {
	width: 100%;
	min-height: 40px;
}

.trigger-inner {
	display: inline-flex;
	align-items: center;
	gap: 8px;
}

.chip {
	position: relative;
	flex-shrink: 0;
	width: 24px;
	height: 24px;
	border-radius: 6px;
	border: 2px solid var(--bs-ink);
	overflow: hidden;
	background-color: #fff;
	background-image:
		linear-gradient(45deg, #ccc 25%, transparent 25%),
		linear-gradient(-45deg, #ccc 25%, transparent 25%),
		linear-gradient(45deg, transparent 75%, #ccc 75%),
		linear-gradient(-45deg, transparent 75%, #ccc 75%);
	background-size: 8px 8px;
	background-position:
		0 0,
		0 4px,
		4px -4px,
		-4px 0;
}

.chip > span {
	position: absolute;
	inset: 0;
}

.label {
	min-width: 0;
}
</style>
