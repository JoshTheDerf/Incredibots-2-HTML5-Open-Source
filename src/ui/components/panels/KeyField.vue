<script setup lang="ts">
// Picks the key a part listens to (motor, piston, thruster, cannon, text).
// A drop-in for the old text box: v-model is the same key name ("Left", "Z").
//
// Tapping it opens a picker laid out like the phone controls: a D-pad for the
// arrow keys (every part's default) and a row of action buttons. On a computer
// you can also just press the key you want while the picker is open.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { keyToLabel, labelToKey } from "../../keyLabels";
import { useIsMobile } from "../../useIsMobile";

const props = defineProps<{ modelValue: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [label: string] }>();

const isMobile = useIsMobile();
const open = ref(false);
// Beside the inspector on desktop; above the bottom-sheet inspector on phones.
const placement = computed(() =>
	isMobile.value
		? { side: "top" as const, align: "center" as const, sideOffset: 6, collisionPadding: 8 }
		: { side: "right" as const, align: "start" as const, sideOffset: 6, collisionPadding: 8 },
);

const ARROWS = [
	{ code: 38, glyph: "▲", name: "Up", cls: "up" },
	{ code: 37, glyph: "◀", name: "Left", cls: "left" },
	{ code: 39, glyph: "▶", name: "Right", cls: "right" },
	{ code: 40, glyph: "▼", name: "Down", cls: "down" },
];
const BUTTON_KEYS = [32, 90, 88, 67, 86, 65, 83, 68]; // Space Z X C V A S D

const code = computed(() => labelToKey(props.modelValue ?? ""));
const display = computed(() => {
	const arrow = ARROWS.find((a) => a.code === code.value);
	if (arrow) return `${arrow.glyph} ${arrow.name}`;
	return props.modelValue || "None";
});
const extra = computed(() =>
	code.value != null && !ARROWS.some((a) => a.code === code.value) && !BUTTON_KEYS.includes(code.value) ? code.value : null,
);

function choose(keyCode: number): void {
	const label = keyToLabel(keyCode);
	if (label) emit("update:modelValue", label);
	open.value = false;
}

// While open on a computer: the next key pressed becomes the binding (Esc cancels).
function onKey(e: KeyboardEvent): void {
	e.preventDefault();
	e.stopPropagation();
	if (e.key === "Escape") {
		open.value = false;
		return;
	}
	if (keyToLabel(e.keyCode)) choose(e.keyCode);
}

watch(open, (v) => {
	if (v && !isMobile.value) window.addEventListener("keydown", onKey, true);
	else window.removeEventListener("keydown", onKey, true);
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
	<UPopover v-model:open="open" :disabled="disabled" :content="placement">
		<button type="button" class="key-field" :disabled="disabled" :aria-label="`Control: ${display}. Change`">
			<span class="key-value">{{ display }}</span>
			<span class="key-change">Change</span>
		</button>

		<template #content>
			<div class="key-picker">
				<p class="picker-title">{{ isMobile ? "Pick a control" : "Press a key, or pick one" }}</p>
				<div class="picker-row">
					<div class="mini-dpad" role="group" aria-label="Arrow keys (D-pad)">
						<button
							v-for="a in ARROWS"
							:key="a.code"
							type="button"
							class="mini-arm"
							:class="[a.cls, { on: code === a.code }]"
							:aria-label="a.name"
							@click="choose(a.code)"
						>
							{{ a.glyph }}
						</button>
					</div>
					<div class="mini-buttons">
						<button
							v-for="k in BUTTON_KEYS"
							:key="k"
							type="button"
							class="mini-btn"
							:class="{ on: code === k }"
							@click="choose(k)"
						>
							{{ keyToLabel(k) }}
						</button>
						<button v-if="extra != null" type="button" class="mini-btn on">{{ keyToLabel(extra) }}</button>
					</div>
				</div>
				<p class="picker-hint">
					{{
						isMobile
							? "On a phone, arrows are the D-pad on the left and the others get their own button on the right."
							: "On a phone, arrows show up as a D-pad and the others as buttons. Esc to cancel."
					}}
				</p>
			</div>
		</template>
	</UPopover>
</template>

<style scoped>
.key-field {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-height: 32px;
	padding: 2px 4px 2px 10px;
	border: 1px solid var(--ib-purple-light);
	border-radius: 8px;
	background: #fff;
	color: var(--ib-dark);
	font-size: 12px;
	font-weight: 700;
	cursor: pointer;
}

.key-field:disabled {
	opacity: 0.5;
	cursor: default;
}

.key-change {
	font-size: 10.5px;
	font-weight: 700;
	padding: 3px 8px;
	border-radius: 6px;
	background: rgba(67, 54, 111, 0.12);
	color: var(--ib-purple);
}

.key-picker {
	width: 268px;
	padding: 10px;
	background: var(--bs-panel-top);
	color: var(--ib-dark);
}

.picker-title {
	margin: 0 0 8px;
	font-size: 12px;
	font-weight: 700;
}

.picker-row {
	display: flex;
	gap: 12px;
	align-items: center;
}

.mini-dpad {
	position: relative;
	width: 96px;
	height: 96px;
	flex-shrink: 0;
}

.mini-arm,
.mini-btn {
	border: 2px solid var(--bs-ink);
	background: linear-gradient(180deg, #6f8fe0, #3f5fb8);
	color: #fff;
	font-weight: 800;
	cursor: pointer;
}

.mini-arm {
	position: absolute;
	width: 32px;
	height: 32px;
	padding: 0;
	font-size: 13px;
	border-radius: 8px;
}

.mini-arm.up {
	left: 32px;
	top: 0;
}
.mini-arm.down {
	left: 32px;
	bottom: 0;
}
.mini-arm.left {
	left: 0;
	top: 32px;
}
.mini-arm.right {
	right: 0;
	top: 32px;
}

.mini-buttons {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 6px;
	flex: 1;
}

.mini-btn {
	min-height: 32px;
	border-radius: 999px;
	background: linear-gradient(180deg, #8a76d6, #5440a0);
	font-size: 11px;
}

.mini-arm.on,
.mini-btn.on {
	background: linear-gradient(180deg, #f5a43a, #d77e1c);
}

.picker-hint {
	margin: 8px 0 0;
	font-size: 10.5px;
	line-height: 1.35;
	color: var(--ib-label);
}
</style>
