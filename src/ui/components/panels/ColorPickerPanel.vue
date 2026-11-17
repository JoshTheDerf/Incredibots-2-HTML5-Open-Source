<script setup lang="ts">
// Colour picker for the selected parts: a saturation/hue picker (Nuxt UI
// UColorPicker), one-click palette swatches, recently used colours, a hex field
// and an opacity slider. Changes preview live on the canvas without touching
// undo history ("previewColours"); Apply commits ONE undoable setColour, and
// Cancel (or closing the window) puts the original colours back.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useGameStore } from "../../gameStore";
import IbButton from "../IbButton.vue";
import { DEFAULT_B, DEFAULT_G, DEFAULT_O, DEFAULT_R } from "../../../Parts/partDefaults";

// `embedded`: rendered inside another surface (the part panels' popover), so no
// window frame or title of its own.
const props = defineProps<{ embedded?: boolean }>();
const emit = defineEmits<{ cancel: []; close: [] }>();
const game = useGameStore();

type Rgb = { r: number; g: number; b: number };

// Botsmith's named presets. "Beige" is exactly 255/216/136: the HomeMovies
// tutorial checks for it.
const PRESETS: (Rgb & { label: string })[] = [
	{ label: "Amber", r: DEFAULT_R, g: DEFAULT_G, b: DEFAULT_B },
	{ label: "Red", r: 232, g: 72, b: 72 },
	{ label: "Orange", r: 247, g: 124, b: 46 },
	{ label: "Yellow", r: 250, g: 214, b: 72 },
	{ label: "Green", r: 98, g: 200, b: 92 },
	{ label: "Turquoise", r: 56, g: 196, b: 186 },
	{ label: "Blue", r: 70, g: 128, b: 232 },
	{ label: "Purple", r: 138, g: 118, b: 214 },
	{ label: "Pink", r: 244, g: 140, b: 180 },
	{ label: "Beige", r: 255, g: 216, b: 136 },
	{ label: "Brown", r: 150, g: 104, b: 66 },
	{ label: "White", r: 246, g: 244, b: 238 },
	{ label: "Grey", r: 150, g: 152, b: 160 },
	{ label: "Black", r: 40, g: 36, b: 52 },
];

const byte = (n: number) => Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
const toHex = ({ r, g, b }: Rgb) => "#" + [r, g, b].map((v) => byte(v).toString(16).padStart(2, "0")).join("").toUpperCase();

/** "#abc", "abc", "#aabbcc", "rgb(1, 2, 3)" -> Rgb, else null. */
function parseColour(s: string | undefined): Rgb | null {
	if (!s) return null;
	const t = s.trim();
	const rgb = t.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
	if (rgb) return { r: byte(+rgb[1]), g: byte(+rgb[2]), b: byte(+rgb[3]) };
	let h = t.replace(/^#/, "");
	if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, (c) => c + c);
	if (!/^[0-9a-f]{6}$/i.test(h)) return null;
	return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

// --- the parts being coloured, and their colours when the picker opened -------

interface Original extends Rgb {
	partId: number;
	opacity: number; // 0-1
}
const ids = [...game.edit.selection];
// setColour paints shapes, text and sliding joints; other joints and thrusters
// have no colour of their own.
const COLOURABLE = (type: string) => !["RevoluteJoint", "FixedJoint", "Thrusters"].includes(type);
const originals: Original[] = game.parts
	.filter((p) => ids.includes(p.id) && COLOURABLE(p.type))
	.map((p) => {
		const q = p as unknown as { red: number; green: number; blue: number; opacity?: number };
		return { partId: p.id, r: byte(q.red), g: byte(q.green), b: byte(q.blue), opacity: (q.opacity ?? 255) / 255 };
	});
const hasSelection = originals.length > 0;
const hasOpacity = computed(() => game.parts.some((p) => ids.includes(p.id) && COLOURABLE(p.type) && p.type !== "TextPart"));

const start: Original = originals[0] ?? { partId: -1, r: DEFAULT_R, g: DEFAULT_G, b: DEFAULT_B, opacity: DEFAULT_O / 255 };

// --- picker state ------------------------------------------------------------------

const hex = ref(toHex(start));
const alphaPct = ref(Math.round(start.opacity * 100));
const hexText = ref(hex.value);
const makeDefault = ref(false);

const current = computed<Rgb>(() => parseColour(hex.value) ?? start);

watch(hex, (v) => {
	const c = parseColour(v);
	if (c) hexText.value = toHex(c);
});

function commitHexText(): void {
	const c = parseColour(hexText.value);
	if (c) hex.value = toHex(c);
	else hexText.value = toHex(current.value);
}

function pick(c: Rgb): void {
	hex.value = toHex(c);
}

const isCurrent = (c: Rgb) => toHex(c) === toHex(current.value);

// --- recently used colours (per viewer, best-effort) -----------------------------

const RECENT_KEY = "botsmith:recentColours";
function readRecent(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
		return Array.isArray(v) ? v.filter((s) => typeof s === "string" && parseColour(s)).slice(0, 7) : [];
	} catch {
		return [];
	}
}
const recent = ref<string[]>(readRecent());
function remember(h: string): void {
	const next = [h, ...recent.value.filter((x) => x !== h)].slice(0, 7);
	recent.value = next;
	try {
		localStorage.setItem(RECENT_KEY, JSON.stringify(next));
	} catch {
		/* storage blocked: fine */
	}
}

// --- live preview (no undo steps) ---------------------------------------------------

function previewAll(c: Rgb, opacity: number): void {
	if (!hasSelection) return;
	game.dispatch({ type: "previewColours", colours: originals.map((o) => ({ partId: o.partId, ...c, opacity })) });
}

function restoreOriginals(): void {
	if (hasSelection) game.dispatch({ type: "previewColours", colours: originals });
}

let frame = 0;
watch([current, alphaPct], () => {
	if (frame) cancelAnimationFrame(frame);
	frame = requestAnimationFrame(() => {
		frame = 0;
		previewAll(current.value, alphaPct.value / 100);
	});
});

let finished = false;

function apply(): void {
	if (frame) cancelAnimationFrame(frame);
	const c = current.value;
	const opacity = Math.max(0, Math.min(1, alphaPct.value / 100));
	// Put the originals back first so the undo snapshot setColour takes holds
	// them: one Apply = one undo step back to the colours before the picker.
	restoreOriginals();
	game.dispatch({ type: "setColour", partIds: ids, r: c.r, g: c.g, b: c.b, opacity, makeDefault: makeDefault.value });
	remember(toHex(c));
	finished = true;
	emit("close");
}

function cancel(): void {
	if (frame) cancelAnimationFrame(frame);
	restoreOriginals();
	finished = true;
	emit("cancel");
}

// Closing the window any other way (Esc, clicking outside) counts as Cancel.
onBeforeUnmount(() => {
	if (frame) cancelAnimationFrame(frame);
	if (!finished) restoreOriginals();
});

const beforeStyle = computed(() => ({ background: `rgba(${start.r}, ${start.g}, ${start.b}, ${start.opacity})` }));
const afterStyle = computed(() => ({ background: `rgba(${current.value.r}, ${current.value.g}, ${current.value.b}, ${alphaPct.value / 100})` }));
</script>

<template>
	<div class="color-picker-panel" :class="{ 'ib-panel': !props.embedded, embedded: props.embedded }">
		<p v-if="!props.embedded" class="title">Colour</p>

		<div class="picker-row">
			<UColorPicker v-model="hex" size="xs" :throttle="30" class="picker" />
			<div class="side">
				<div class="compare" title="Before / after">
					<span class="chip-big checker"><span :style="beforeStyle" /></span>
					<span class="chip-big checker"><span :style="afterStyle" /></span>
				</div>
				<label class="small-label" for="cp-hex">Hex</label>
				<UInput
					id="cp-hex"
					v-model="hexText"
					size="xs"
					maxlength="7"
					class="hex-input"
					:ui="{ base: 'font-mono uppercase' }"
					@blur="commitHexText"
					@keydown.enter.prevent="commitHexText"
				/>
			</div>
		</div>

		<div class="swatches" role="listbox" aria-label="Palette">
			<button
				v-for="p in PRESETS"
				:key="p.label"
				type="button"
				class="swatch"
				:class="{ on: isCurrent(p) }"
				:title="p.label"
				:aria-label="p.label"
				:aria-selected="isCurrent(p)"
				:style="{ background: `rgb(${p.r}, ${p.g}, ${p.b})` }"
				@click="pick(p)"
			/>
		</div>

		<template v-if="recent.length">
			<p class="small-label">Recent</p>
			<div class="swatches">
				<button
					v-for="h in recent"
					:key="h"
					type="button"
					class="swatch"
					:class="{ on: h === toHex(current) }"
					:title="h"
					:aria-label="h"
					:style="{ background: h }"
					@click="hex = h"
				/>
			</div>
		</template>

		<div v-if="hasOpacity" class="opacity-row">
			<label class="small-label" for="cp-opacity">Opacity</label>
			<USlider id="cp-opacity" v-model="alphaPct" :min="0" :max="100" :step="1" size="sm" class="opacity-slider" />
			<span class="pct">{{ alphaPct }}%</span>
		</div>

		<UCheckbox v-model="makeDefault" label="Use for new parts" class="default-row" />

		<div class="actions">
			<IbButton family="orange" label="Apply" :disabled="!hasSelection" @click="apply" />
			<IbButton family="purple" label="Cancel" @click="cancel" />
		</div>
		<p v-if="!hasSelection" class="hint">Select a part to colour it.</p>
	</div>
</template>

<style scoped>
.color-picker-panel {
	width: 300px;
	max-width: 100%;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 6px 8px 8px;
	color: var(--ib-dark);
}

.color-picker-panel.embedded {
	padding: 10px;
	background: var(--bs-panel-top);
}

.title {
	margin: 0;
	font-size: 15px;
	font-weight: bold;
	text-align: center;
}

.picker-row {
	display: flex;
	gap: 10px;
	align-items: flex-start;
}

.picker {
	flex-shrink: 0;
}

.side {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
	flex: 1;
}

.compare {
	display: flex;
	border-radius: 8px;
	overflow: hidden;
	border: 2px solid var(--bs-ink);
	margin-bottom: 4px;
}

.chip-big {
	flex: 1;
	height: 40px;
	position: relative;
}

.chip-big > span {
	position: absolute;
	inset: 0;
}

.checker {
	background-image:
		linear-gradient(45deg, #ccc 25%, transparent 25%),
		linear-gradient(-45deg, #ccc 25%, transparent 25%),
		linear-gradient(45deg, transparent 75%, #ccc 75%),
		linear-gradient(-45deg, transparent 75%, #ccc 75%);
	background-size: 10px 10px;
	background-position:
		0 0,
		0 5px,
		5px -5px,
		-5px 0;
	background-color: #fff;
}

.small-label {
	margin: 0;
	font-size: 11px;
	font-weight: bold;
	color: var(--ib-label);
}

.hex-input {
	width: 100%;
}

.swatches {
	display: grid;
	grid-template-columns: repeat(7, 1fr);
	gap: 6px;
}

.swatch {
	aspect-ratio: 1;
	min-height: 28px;
	border-radius: 8px;
	border: 2px solid var(--bs-ink);
	cursor: pointer;
	padding: 0;
	transition: transform 0.08s ease;
}

.swatch:hover {
	transform: scale(1.08);
}

.swatch.on {
	box-shadow:
		0 0 0 2px var(--bs-panel-top),
		0 0 0 4px var(--ib-purple-light);
}

.swatch:focus-visible {
	outline: 2px dashed var(--ib-peach);
	outline-offset: 2px;
}

.opacity-row {
	display: grid;
	grid-template-columns: auto 1fr 40px;
	align-items: center;
	gap: 8px;
}

.pct {
	font-size: 11px;
	font-weight: bold;
	text-align: right;
	color: var(--ib-muted);
}

.actions {
	display: flex;
	gap: 8px;
}

.actions :deep(.ib-btn) {
	flex: 1;
	min-height: 40px;
}

.hint {
	margin: 0;
	font-size: 11px;
	color: var(--ib-label);
	text-align: center;
}
</style>
