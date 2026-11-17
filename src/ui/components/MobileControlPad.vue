<script setup lang="ts">
// On-screen robot controls for phones, shown while the simulation runs.
//
// Parts listen to keyboard keys (see padControls.ts). Here the four arrow keys,
// which every part uses by default, become a D-pad under the left thumb, and any
// other key becomes an action button under the right thumb. Each control says
// what it does on this robot ("Spin ⟳", "Thrust", "Fire"), not which key it is.
// Several controls can be held at once (one finger each), and sliding a finger
// across the D-pad changes direction, diagonals included.
//
// Pressing sends the same `keyInput` command as a physical keyboard.
import { computed, onBeforeUnmount, reactive } from "vue";
import { useGameStore } from "../gameStore";
import { buildPadLayout, dpadKeysAt, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP } from "../padControls";
import { keyCodeToLabel } from "../keyLabels";

const game = useGameStore();
const layout = computed(() => buildPadLayout(game.parts));
const hasDpad = computed(() => Object.keys(layout.value.dpad).length > 0);

/** Keys currently held, by the pointer holding them (refcounted across fingers). */
const held = reactive(new Map<number, number>());
const byPointer = new Map<number, number[]>();

function setPointerKeys(pointerId: number, keys: number[]): void {
	const before = byPointer.get(pointerId) ?? [];
	for (const k of keys) if (!before.includes(k)) down(k);
	for (const k of before) if (!keys.includes(k)) up(k);
	if (keys.length) byPointer.set(pointerId, keys);
	else byPointer.delete(pointerId);
}

function down(key: number): void {
	const n = held.get(key) ?? 0;
	held.set(key, n + 1);
	if (n === 0) {
		game.dispatch({ type: "keyInput", key, up: false });
		try {
			navigator.vibrate?.(8);
		} catch {
			/* not supported */
		}
	}
}

function up(key: number): void {
	const n = held.get(key) ?? 0;
	if (n <= 1) {
		held.delete(key);
		if (n === 1) game.dispatch({ type: "keyInput", key, up: true });
	} else held.set(key, n - 1);
}

const isHeld = (key: number) => (held.get(key) ?? 0) > 0;

// --- D-pad ---------------------------------------------------------------------

function dpadKeys(ev: PointerEvent): number[] {
	const el = ev.currentTarget as HTMLElement;
	const r = el.getBoundingClientRect();
	return dpadKeysAt(ev.clientX - (r.left + r.width / 2), ev.clientY - (r.top + r.height / 2), r.width / 2);
}

function onDpadDown(ev: PointerEvent): void {
	ev.preventDefault();
	(ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
	setPointerKeys(ev.pointerId, dpadKeys(ev));
}

function onDpadMove(ev: PointerEvent): void {
	if (!byPointer.has(ev.pointerId) && ev.buttons === 0) return;
	setPointerKeys(ev.pointerId, dpadKeys(ev));
}

// --- buttons --------------------------------------------------------------------

function onButtonDown(key: number, ev: PointerEvent): void {
	ev.preventDefault();
	(ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
	setPointerKeys(ev.pointerId, [key]);
}

function release(ev: PointerEvent): void {
	setPointerKeys(ev.pointerId, []);
}

// Never leave a key stuck down when the pad goes away (Stop, leaving the editor).
onBeforeUnmount(() => {
	for (const id of [...byPointer.keys()]) setPointerKeys(id, []);
});

const ARMS = [
	{ dir: "up", key: KEY_UP, glyph: "▲" },
	{ dir: "left", key: KEY_LEFT, glyph: "◀" },
	{ dir: "right", key: KEY_RIGHT, glyph: "▶" },
	{ dir: "down", key: KEY_DOWN, glyph: "▼" },
] as const;
</script>

<template>
	<div v-if="hasDpad || layout.buttons.length" class="mobile-controls" aria-label="Robot controls">
		<div
			v-if="hasDpad"
			class="dpad"
			role="group"
			aria-label="Direction pad"
			@pointerdown="onDpadDown"
			@pointermove="onDpadMove"
			@pointerup="release"
			@pointercancel="release"
			@lostpointercapture="release"
			@contextmenu.prevent
		>
			<div
				v-for="arm in ARMS"
				:key="arm.dir"
				class="arm"
				:class="[arm.dir, { used: !!layout.dpad[arm.dir], on: isHeld(arm.key) }]"
				:aria-label="layout.dpad[arm.dir]?.action"
			>
				<span class="glyph">{{ arm.glyph }}</span>
			</div>
			<div class="hub" />
			<span v-for="arm in ARMS" v-show="layout.dpad[arm.dir]" :key="`c-${arm.dir}`" class="caption" :class="arm.dir">
				{{ layout.dpad[arm.dir]?.action }}
			</span>
		</div>

		<div v-if="layout.buttons.length" class="buttons">
			<button
				v-for="b in layout.buttons"
				:key="b.key"
				type="button"
				class="action"
				:class="{ on: isHeld(b.key) }"
				:aria-label="b.action"
				@pointerdown="onButtonDown(b.key, $event)"
				@pointerup="release"
				@pointercancel="release"
				@lostpointercapture="release"
				@contextmenu.prevent
			>
				<span class="action-name">{{ b.action }}</span>
				<span class="action-key">{{ keyCodeToLabel(b.key) }}</span>
			</button>
		</div>
	</div>
</template>

<style scoped>
.mobile-controls {
	position: absolute;
	left: 0;
	right: 0;
	bottom: calc(64px + env(safe-area-inset-bottom, 0px));
	z-index: 25;
	display: flex;
	justify-content: space-between;
	align-items: flex-end;
	padding: 0 calc(14px + env(safe-area-inset-left, 0px)) 0 calc(14px + env(safe-area-inset-right, 0px));
	pointer-events: none;
	-webkit-user-select: none;
	user-select: none;
}

/* --- D-pad: a cross with a hub; the whole square takes the touch. --- */
.dpad {
	position: relative;
	width: 156px;
	height: 156px;
	margin-bottom: 18px;
	pointer-events: auto;
	touch-action: none;
	-webkit-tap-highlight-color: transparent;
}

.arm {
	position: absolute;
	width: 52px;
	height: 52px;
	display: flex;
	align-items: center;
	justify-content: center;
	box-sizing: border-box;
	background: linear-gradient(180deg, #6f8fe0, #3f5fb8);
	border: 2px solid var(--bs-ink);
	color: #fff;
	opacity: 0.35;
	font-size: 18px;
	text-shadow: 0 1px 0 rgba(20, 10, 40, 0.45);
}

.arm.used {
	opacity: 0.88;
}

.arm.on {
	opacity: 1;
	background: linear-gradient(180deg, #f5a43a, #d77e1c);
	transform: scale(0.96);
}

.arm.up {
	left: 52px;
	top: 0;
	border-radius: 12px 12px 4px 4px;
}
.arm.down {
	left: 52px;
	bottom: 0;
	border-radius: 4px 4px 12px 12px;
}
.arm.left {
	left: 0;
	top: 52px;
	border-radius: 12px 4px 4px 12px;
}
.arm.right {
	right: 0;
	top: 52px;
	border-radius: 4px 12px 12px 4px;
}

.hub {
	position: absolute;
	left: 52px;
	top: 52px;
	width: 52px;
	height: 52px;
	background: #3f5fb8;
	opacity: 0.8;
	border-top: 2px solid var(--bs-ink);
	border-bottom: 2px solid var(--bs-ink);
	box-sizing: border-box;
}

/* Captions sit just outside each used arm. */
.caption {
	position: absolute;
	font-size: 10.5px;
	font-weight: 700;
	line-height: 1;
	color: #fdf9ea;
	background: rgba(36, 41, 48, 0.75);
	padding: 3px 6px;
	border-radius: 6px;
	white-space: nowrap;
	pointer-events: none;
}
.caption.up {
	left: 50%;
	bottom: calc(100% + 4px);
	transform: translateX(-50%);
}
.caption.down {
	left: 50%;
	top: calc(100% + 4px);
	transform: translateX(-50%);
}
.caption.left {
	right: calc(100% - 52px);
	top: -16px;
}
.caption.right {
	left: calc(100% - 52px);
	top: -16px;
}

/* --- Action buttons: round, labelled by what they do. --- */
.buttons {
	display: flex;
	flex-wrap: wrap-reverse;
	flex-direction: row-reverse;
	justify-content: flex-start;
	align-items: flex-end;
	gap: 10px;
	max-width: 52vw;
	margin-bottom: 18px;
}

.action {
	position: relative;
	width: 72px;
	height: 72px;
	border-radius: 50%;
	border: 2px solid var(--bs-ink);
	background: linear-gradient(180deg, #8a76d6, #5440a0);
	box-shadow: 0 3px 0 #33256e;
	color: #fff;
	font-family: var(--bs-font);
	font-weight: 800;
	pointer-events: auto;
	touch-action: none;
	-webkit-tap-highlight-color: transparent;
	opacity: 0.9;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 6px;
}

.action.on {
	opacity: 1;
	background: linear-gradient(180deg, #f5a43a, #d77e1c);
	box-shadow: 0 1px 0 #8a4e0e;
	transform: translateY(2px);
}

.action-name {
	font-size: 11.5px;
	line-height: 1.1;
	text-align: center;
	text-shadow: 0 1px 0 rgba(20, 10, 40, 0.45);
}

/* The keyboard key, small, for players who also use a keyboard. */
.action-key {
	position: absolute;
	top: -6px;
	right: -6px;
	min-width: 20px;
	height: 20px;
	padding: 0 4px;
	box-sizing: border-box;
	border-radius: 10px;
	border: 2px solid var(--bs-ink);
	background: var(--bs-panel-top);
	color: var(--bs-ink);
	font-size: 10px;
	line-height: 16px;
	text-align: center;
}
</style>
