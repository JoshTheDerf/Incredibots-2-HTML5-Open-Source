<script setup lang="ts">
// Port of PartEditWindow.ts ShowTextPanel (m_textEditPanel) — TextPart editor.
// Fully wired to GameCore: reads edit.selectedPart, dispatches setTextContent /
// setTextSize / setTextDisplayKey / setTextAlwaysVisible / setTextScaleWithZoom
// (ported from EnterTextAction / TextSizeChangeAction / TextCheckboxAction /
// ControlKeyAction TEXT_TYPE) plus the shared setColour.
import { computed, ref, watch } from "vue";
import { useGameStore } from "../../gameStore";
import PartColourField from "./PartColourField.vue";
import IbButton from "../IbButton.vue";
import { keyToLabel, labelToKey } from "../../keyLabels";
import KeyField from "./KeyField.vue";

const game = useGameStore();
const sel = computed(() => game.edit.selectedPart);
const ids = computed(() => game.edit.selection);

// Text content is committed on blur so we don't dispatch on every keystroke.
const text = ref("");
watch(sel, () => (text.value = sel.value?.text ?? ""), { immediate: true });
function commitText(): void {
	game.dispatch({ type: "setTextContent", partIds: ids.value, text: text.value });
}

const size = computed({
	get: () => sel.value?.size ?? 14,
	set: (v: number) => game.dispatch({ type: "setTextSize", partIds: ids.value, value: Number(v) }),
});
const displayKey = computed({
	get: () => keyToLabel(sel.value?.displayKey),
	set: (v: string) => {
		const key = labelToKey(v);
		if (key != null) game.dispatch({ type: "setTextDisplayKey", partIds: ids.value, key });
	},
});
const alwaysVisible = computed({
	get: () => sel.value?.alwaysVisible ?? false,
	set: (v: boolean) => game.dispatch({ type: "setTextAlwaysVisible", partIds: ids.value, value: v }),
});
const scaleWithZoom = computed({
	get: () => sel.value?.scaleWithZoom ?? true,
	set: (v: boolean) => game.dispatch({ type: "setTextScaleWithZoom", partIds: ids.value, value: v }),
});
// TextPart.angle: stored in radians, edited in degrees.
const angleDeg = computed({
	get: () => Math.round(((sel.value?.angle ?? 0) * 180) / Math.PI),
	set: (v: number) => game.dispatch({ type: "setTextAngle", partIds: ids.value, value: (Number(v) * Math.PI) / 180 }),
});
// TextPart.visibleOnStart: a key-toggled text starts shown.
const visibleOnStart = computed({
	get: () => sel.value?.visibleOnStart ?? false,
	set: (v: boolean) => game.dispatch({ type: "setTextVisibleOnStart", partIds: ids.value, value: v }),
});
</script>

<template>
	<div class="text-props">
		<UFormField label="Text:" class="field">
			<UTextarea v-model="text" :rows="3" size="xs" class="text-area" @blur="commitText" />
		</UFormField>

		<UFormField label="Text Size:" class="field">
			<UInput v-model.number="size" type="number" size="xs" class="num-input" />
		</UFormField>

		<div class="checkboxes">
			<UCheckbox v-model="scaleWithZoom" label="Scale with Zoom" />
		</div>
		<div class="checkboxes">
			<UCheckbox v-model="alwaysVisible" label="Always Display" />
		</div>

		<UFormField label="Display Text Key:" class="field">
			<KeyField v-model="displayKey" :disabled="alwaysVisible" />
		</UFormField>

		<div class="checkboxes">
			<UCheckbox v-model="visibleOnStart" label="Visible on Start" :disabled="alwaysVisible" />
		</div>

		<UFormField label="Rotation (degrees):" class="field">
			<UInput v-model.number="angleDeg" type="number" size="xs" class="num-input" />
		</UFormField>

		<UFormField label="Color" class="field">
			<PartColourField />
		</UFormField>

		<div class="order-buttons">
			<IbButton
				family="pink"
				label="Move to Front"
				class="order-btn"
				@click="game.dispatch({ type: 'movePartsToFront', partIds: ids })"
			/>
			<IbButton
				family="pink"
				label="Move to Back"
				class="order-btn"
				@click="game.dispatch({ type: 'movePartsToBack', partIds: ids })"
			/>
		</div>
	</div>
</template>

<style scoped>
.text-props {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 4px 8px 10px;
}

.field {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.text-area {
	width: 100%;
}

.num-input,
.key-input {
	width: 64px;
}

.checkboxes {
	display: flex;
	align-items: center;
	gap: 8px;
}




.order-buttons {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.order-buttons :deep(.ib-btn) {
	width: 100%;
}
</style>
