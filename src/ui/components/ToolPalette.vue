<script setup lang="ts">
// Editor toolbar — full-width strip pinned to the top of the stage, overlaying
// the canvas (descended from the legacy MainEditPanel two-row toolbar).
//
// Layout: [ tool groups (flex: 1) ] [ More ⋯ ] [ transport ]
//
// The TRANSPORT (Play! / Stop + Pause/Resume + Save Replay) is never allowed to
// leave the screen: it is a fixed, non-shrinking flex item at the right edge,
// and everything else competes for the remaining width. When the tool groups
// don't fit, the toolbar steps down a "collapse level" at a time — moving the
// lowest-priority groups into the More ⋯ overflow menu, then switching the
// build tools to icon-only, and finally letting the build grid wrap into extra
// rows — until they fit (see fit()). This replaces the old desktop/mobile split
// that let Play get pushed off the right edge between ~770px and ~1300px.
//
// When the sim is RUNNING/PAUSED the build/edit/file tools are hidden (legacy
// m_gamePanel / m_pausePanel kept only Zoom + the transport).
//
// Tool buttons dispatch {type:'setTool'} (active tool shown pressed); the
// file/edit/zoom/menu actions dispatch their commands or emit `open` so App.vue
// mounts the matching panel.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { DropdownMenuItem } from "@nuxt/ui";
import { useGameStore } from "../gameStore";
import IbButton from "./IbButton.vue";
import type { ToolMode } from "../../core";
import type { ButtonFamily } from "../assets";
import type { PanelKey } from "./MenuBar.vue";

const game = useGameStore();

const emit = defineEmits<{ saveReplay: []; open: [panel: PanelKey] }>();

interface BarItem {
	key: string;
	label: string;
	family: ButtonFamily;
	icon: string; // shown INSTEAD of the label in icon-only mode
	tool?: ToolMode; // present → a tool button (pressed state + setTool)
	onClick?: () => void; // present → an action button
}

interface BarGroup {
	key: string;
	cols: number; // grid columns = row-1 button count (rows align to it)
	items: BarItem[]; // row 1 first, then row 2
}

const phase = computed(() => game.sim.phase);
const editing = computed(() => phase.value === "editing");
const currentTool = computed(() => game.edit.tool);

function selectTool(tool: ToolMode): void {
	// Select is a TOGGLE: clicking it while already active drops to "pan" (a
	// single-pointer drag pans instead of marquee-selecting). Every other tool is
	// a plain set. See GameCanvas.onPointerDown.
	if (tool === "select" && game.edit.tool === "select") {
		game.dispatch({ type: "setTool", tool: "pan" });
		return;
	}
	game.dispatch({ type: "setTool", tool });
}

function onItem(item: BarItem): void {
	if (item.tool) selectTool(item.tool);
	else item.onClick?.();
}

const isPressed = (item: BarItem): boolean => (item.tool ? currentTool.value === item.tool : false);

// ─── Groups ──────────────────────────────────────────────────────────────

const buildGroup: BarGroup = {
	key: "build",
	cols: 6,
	items: [
		{ key: "select", label: "Select", family: "blue", icon: "i-lucide-mouse-pointer-2", tool: "select" },
		{ key: "circle", label: "Circle", family: "blue", icon: "i-lucide-circle", tool: "newCircle" },
		{ key: "rect", label: "Rectangle", family: "blue", icon: "i-lucide-square", tool: "newRect" },
		{ key: "triangle", label: "Triangle", family: "blue", icon: "i-lucide-triangle", tool: "newTriangle" },
		{ key: "polygon", label: "Polygon", family: "blue", icon: "i-lucide-pentagon", tool: "newPolygon" },
		{ key: "text", label: "Text", family: "blue", icon: "i-lucide-type", tool: "newText" },
		// row 2
		{ key: "fj", label: "Fixed Joint", family: "blue", icon: "i-lucide-anchor", tool: "newFixedJoint" },
		{ key: "rj", label: "Rotating Joint", family: "blue", icon: "i-lucide-rotate-cw", tool: "newRevoluteJoint" },
		{ key: "pj", label: "Sliding Joint", family: "blue", icon: "i-lucide-move-horizontal", tool: "newPrismaticJoint" },
		{ key: "thrusters", label: "Thrusters", family: "blue", icon: "i-lucide-flame", tool: "newThrusters" },
		{ key: "cannon", label: "Cannon", family: "blue", icon: "i-lucide-crosshair", tool: "newCannon" },
		{ key: "bomb", label: "Bomb", family: "blue", icon: "i-lucide-bomb", tool: "newBomb" },
	],
};

// Challenge authoring (Set Conditions / Restrictions) — legacy showed these on
// the edit panel only when a challenge was active.
const challengeGroup = computed<BarGroup | null>(() =>
	game.challenge != null
		? {
				key: "challenge",
				cols: 1,
				items: [
					{ key: "conditions", label: "Set Conditions", family: "blue", icon: "i-lucide-flag", onClick: () => emit("open", "conditions") },
					{ key: "restrictions", label: "Restrictions", family: "blue", icon: "i-lucide-ban", onClick: () => emit("open", "restrictions") },
				],
			}
		: null,
);

const undoItem: BarItem = { key: "undo", label: "Undo", family: "orange", icon: "i-lucide-undo-2", onClick: () => game.dispatch({ type: "undo" }) };
const redoItem: BarItem = { key: "redo", label: "Redo", family: "orange", icon: "i-lucide-redo-2", onClick: () => game.dispatch({ type: "redo" }) };
const pasteItem: BarItem = { key: "paste", label: "Paste", family: "orange", icon: "i-lucide-clipboard-paste", onClick: () => game.dispatch({ type: "pasteParts" }) };

const zoomGroup: BarGroup = {
	key: "zoom",
	cols: 1,
	items: [
		{ key: "zoomIn", label: "Zoom In", family: "pink", icon: "i-lucide-zoom-in", onClick: () => game.dispatch({ type: "zoomIn" }) },
		{ key: "zoomOut", label: "Zoom Out", family: "pink", icon: "i-lucide-zoom-out", onClick: () => game.dispatch({ type: "zoomOut" }) },
	],
};

// Rotate/Resize live next to Zoom (the "view/transform" area). Tool buttons
// (pressed state), so onItem routes them via setTool.
const transformGroup: BarGroup = {
	key: "transform",
	cols: 1,
	items: [
		{ key: "rotate", label: "Rotate", family: "pink", icon: "i-lucide-rotate-3d", tool: "rotate" },
		{ key: "resize", label: "Resize", family: "pink", icon: "i-lucide-scaling", tool: "resize" },
	],
};

const fileGroup: BarGroup = {
	key: "file",
	cols: 2,
	items: [
		{ key: "save", label: "Save...", family: "purple", icon: "i-lucide-save", onClick: () => emit("open", "export") },
		{ key: "menu", label: "Main Menu", family: "purple", icon: "i-lucide-home", onClick: () => game.goToMenu() },
		// row 2
		{ key: "load", label: "Load...", family: "purple", icon: "i-lucide-folder-open", onClick: () => emit("open", "import") },
	],
};

// ─── Collapse levels ─────────────────────────────────────────────────────
// 0  everything inline, labelled
// 1  File (Save / Load / Main Menu)      → More
// 2  Rotate / Resize                     → More
// 3  Zoom In / Out                       → More
// 4  build / edit / challenge buttons become icon-only
// 5  Paste + challenge buttons           → More (Undo/Redo stay)
// 6  phones: the two-row build grid becomes a horizontally swipeable strip,
//    with Undo/Redo pinned beside it (outside the strip) so they never scroll
//    away. The toolbar stays two rows tall instead of wrapping into more.
const MAX_LEVEL = 6;
const level = ref(0);
const iconOnly = computed(() => level.value >= 4);

/** Groups shown inline in the tools area, in display order. */
const inlineGroups = computed<BarGroup[]>(() => {
	const L = level.value;
	if (!editing.value) return L >= 3 ? [] : [zoomGroup];
	const groups: BarGroup[] = [buildGroup];
	if (challengeGroup.value && L < 5) groups.push(challengeGroup.value);
	if (L < 5) groups.push({ key: "edit", cols: 2, items: [undoItem, redoItem, pasteItem] });
	else if (L < MAX_LEVEL) groups.push(undoRedoGroup);
	if (L < 3) groups.push(zoomGroup);
	if (L < 2) groups.push(transformGroup);
	if (L < 1) groups.push(fileGroup);
	return groups;
});

const undoRedoGroup: BarGroup = { key: "edit", cols: 1, items: [undoItem, redoItem] };

/** Groups pinned OUTSIDE the scrolling strip (level 6 only). */
const pinnedGroups = computed<BarGroup[]>(() => (editing.value && level.value >= MAX_LEVEL ? [undoRedoGroup] : []));

/** Everything that didn't fit inline, as More-menu groups. */
const overflowGroups = computed<BarItem[][]>(() => {
	const L = level.value;
	if (!editing.value) return L >= 3 ? [zoomGroup.items] : [];
	const out: BarItem[][] = [];
	const edit: BarItem[] = [];
	if (L >= 5) edit.push(pasteItem);
	if (L >= 5 && challengeGroup.value) out.push(challengeGroup.value.items);
	if (edit.length) out.push(edit);
	if (L >= 3) out.push(zoomGroup.items);
	if (L >= 2) out.push(transformGroup.items);
	if (L >= 1) out.push(fileGroup.items);
	return out;
});

const overflowMenu = computed<DropdownMenuItem[][]>(() =>
	overflowGroups.value.map((grp) =>
		grp.map<DropdownMenuItem>((item) =>
			item.tool
				? {
						label: item.label,
						icon: item.icon,
						type: "checkbox",
						checked: isPressed(item),
						onUpdateChecked: () => onItem(item),
					}
				: { label: item.label, icon: item.icon, onSelect: () => onItem(item) },
		),
	),
);

// ─── Fitting ─────────────────────────────────────────────────────────────
const rootEl = ref<HTMLElement | null>(null);
const toolsEl = ref<HTMLElement | null>(null);

const overflowing = (): boolean => {
	const el = toolsEl.value;
	return !!el && el.scrollWidth > el.clientWidth + 1;
};

let fitting = false;
let refitQueued = false;
/**
 * Re-derive the collapse level for the current width: start fully expanded and
 * step down until the tool groups fit. Each step waits for Vue to patch the DOM
 * and reads layout synchronously, so it all settles before the next paint.
 */
async function fit(): Promise<void> {
	if (fitting) {
		refitQueued = true;
		return;
	}
	fitting = true;
	try {
		level.value = 0;
		await nextTick();
		while (level.value < MAX_LEVEL && overflowing()) {
			level.value++;
			await nextTick();
		}
	} finally {
		fitting = false;
	}
	if (refitQueued) {
		refitQueued = false;
		void fit();
	}
}

let ro: ResizeObserver | null = null;
let lastWidth = -1;
onMounted(() => {
	void fit();
	if (typeof ResizeObserver === "undefined" || !rootEl.value) return;
	ro = new ResizeObserver((entries) => {
		const w = Math.round(entries[0]?.contentRect.width ?? 0);
		// Only width matters; ignore the height changes our own wrapping causes.
		if (w === lastWidth) return;
		lastWidth = w;
		void fit();
	});
	ro.observe(rootEl.value);
});
onBeforeUnmount(() => ro?.disconnect());

// Content changes (entering/leaving the sim, a challenge appearing) change what
// has to fit.
watch([editing, () => game.challenge != null], () => void fit());

// ─── Transport ───────────────────────────────────────────────────────────
function play(): void {
	game.dispatch({ type: "play" });
}
function pause(): void {
	game.dispatch({ type: "pause" });
}
function reset(): void {
	game.dispatch({ type: "reset" });
}
</script>

<template>
	<div
		ref="rootEl"
		class="tool-palette ib-panel ib-panel--cool"
		:class="[`lvl-${level}`, { 'icon-only': iconOnly, editing }]"
	>
		<div ref="toolsEl" class="tools">
			<div
				v-for="grp in inlineGroups"
				:key="grp.key"
				class="group"
				:class="`g-${grp.key}`"
				:style="{ '--cols': grp.cols }"
			>
				<IbButton
					v-for="item in grp.items"
					:key="item.key"
					:family="item.family"
					:pressed="isPressed(item)"
					class="tool-btn"
					:class="{ 'icon-btn': iconOnly && grp.key !== 'zoom' }"
					:title="item.label"
					:aria-label="item.label"
					@click="onItem(item)"
				>
					<UIcon v-if="iconOnly && grp.key !== 'zoom'" :name="item.icon" class="tool-icon" />
					<template v-else>{{ item.label }}</template>
				</IbButton>
			</div>
		</div>

		<div v-for="grp in pinnedGroups" :key="grp.key" class="group pinned" :style="{ '--cols': grp.cols }">
			<IbButton
				v-for="item in grp.items"
				:key="item.key"
				:family="item.family"
				class="tool-btn icon-btn"
				:title="item.label"
				:aria-label="item.label"
				@click="onItem(item)"
			>
				<UIcon :name="item.icon" class="tool-icon" />
			</IbButton>
		</div>

		<!-- Overflow: whatever the width couldn't fit. A plain button (not IbButton)
		     so the dropdown trigger can bind to the real <button> element. -->
		<UDropdownMenu v-if="overflowMenu.length" :items="overflowMenu" :content="{ align: 'end' }">
			<button type="button" class="ib-btn ib-btn--purple tool-btn more-btn" title="More tools" aria-label="More tools">
				<UIcon name="i-lucide-ellipsis" class="tool-icon" />
			</button>
		</UDropdownMenu>

		<!-- Transport — always visible. Play! while editing, Stop during the sim;
		     Pause/Resume + Save Replay stack beside it mid-sim. -->
		<div class="transport">
			<IbButton
				family="play"
				play
				class="play-btn"
				:class="{ 'icon-btn': level >= MAX_LEVEL }"
				:title="editing ? 'Play!' : 'Stop'"
				:aria-label="editing ? 'Play!' : 'Stop'"
				@click="editing ? play() : reset()"
			>
				<span class="play-inner">
					<UIcon :name="editing ? 'i-lucide-play' : 'i-lucide-square'" class="tool-icon" />
					<span v-if="level < MAX_LEVEL" class="play-text">{{ editing ? "Play!" : "Stop" }}</span>
				</span>
			</IbButton>
			<div v-if="!editing" class="transport-secondary">
				<IbButton
					v-if="phase === 'running'"
					family="red"
					class="tool-btn"
					:class="{ 'icon-btn': iconOnly }"
					title="Pause"
					aria-label="Pause"
					@click="pause"
				>
					<UIcon v-if="iconOnly" name="i-lucide-pause" class="tool-icon" />
					<template v-else>Pause</template>
				</IbButton>
				<IbButton
					v-else
					family="red"
					class="tool-btn"
					:class="{ 'icon-btn': iconOnly }"
					title="Resume"
					aria-label="Resume"
					@click="play"
				>
					<UIcon v-if="iconOnly" name="i-lucide-play" class="tool-icon" />
					<template v-else>Resume</template>
				</IbButton>
				<!-- Save Replay — disabled when the recording is marked non-saveable
				     (fracture / bomb detonation / replay caps): exportReplay refuses
				     it, so the button greys out instead. -->
				<IbButton
					family="purple"
					class="tool-btn"
					:class="{ 'icon-btn': iconOnly }"
					:disabled="!game.replay.canSave"
					:title="game.replay.canSave ? 'Save Replay' : 'Replay can\'t be saved (the run isn\'t reproducible)'"
					aria-label="Save Replay"
					@click="emit('saveReplay')"
				>
					<UIcon v-if="iconOnly" name="i-lucide-save" class="tool-icon" />
					<template v-else>Save Replay</template>
				</IbButton>
			</div>
		</div>
	</div>
</template>

<style scoped>
.tool-palette {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 0 2px;
	/* A strip hanging from the menu bar: thin inset, rounded bottom only. */
	border-width: 5px 6px 4px;
	border-radius: 0 0 14px 14px;
	/* Never scroll the page sideways, whatever happens inside. */
	overflow: hidden;
	box-sizing: border-box;
	width: 100%;
}

/* The tool groups take whatever width the More button + transport leave. */
.tools {
	flex: 1 1 0;
	min-width: 0;
	display: flex;
	align-items: center;
	gap: 10px;
	overflow: hidden;
}

/* Each group is a 2-row grid whose columns size to their content, so the two
   rows line up in columns and each button is only as wide as its label needs.
   --cols is the row-1 button count; row-2 buttons flow beneath. */
.group {
	flex: none;
	display: grid;
	grid-template-columns: repeat(var(--cols, 1), auto);
	grid-auto-rows: 1fr;
	gap: 3px 4px;
}

/* Toolbar buttons are compact and single-line while labelled: the fit loop
   (not wrapping) is what keeps them on screen. */
.tool-btn {
	width: 100%;
	min-height: 30px;
	margin-bottom: 2px;
	padding: 2px 9px;
	font-size: 12px;
	white-space: nowrap;
}
.tool-btn :deep(.ib-btn__label) {
	display: block;
}

/* Icon-only buttons: square-ish finger targets. */
.tool-btn.icon-btn {
	width: 40px;
	min-width: 40px;
	padding: 0;
}

.tool-icon {
	width: 20px;
	height: 20px;
	flex: none;
	display: block;
}

/* Level 6: the tools area becomes a horizontally swipeable strip (the build
   grid keeps its two rows). Scrollbar hidden; a fade on the right edge hints
   that there is more. */
.lvl-6 .tools {
	overflow-x: auto;
	overscroll-behavior-x: contain;
	scroll-snap-type: x proximity;
	scrollbar-width: none;
	-webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 18px), transparent);
	mask-image: linear-gradient(90deg, #000 calc(100% - 18px), transparent);
	padding-right: 14px;
}
.lvl-6 .tools::-webkit-scrollbar {
	display: none;
}
.lvl-6 .tools .tool-btn {
	scroll-snap-align: start;
}

.pinned {
	flex: none;
}

.more-btn {
	flex: none;
	width: 40px;
	min-width: 40px;
	padding: 0;
}

.transport {
	flex: none;
	display: flex;
	align-items: center;
	gap: 6px;
}

.play-btn {
	min-width: 84px;
	min-height: 52px;
	margin-bottom: 3px;
	font-size: 16px;
}
.play-btn.icon-btn {
	min-width: 52px;
	width: 52px;
	padding: 0;
}
.play-inner {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	white-space: nowrap;
}
.play-btn .tool-icon {
	width: 22px;
	height: 22px;
}

.transport-secondary {
	display: flex;
	flex-direction: column;
	gap: 3px;
}

/* Touch: 44px targets everywhere. */
@media (pointer: coarse) {
	.tool-btn {
		min-height: 44px;
	}
	.tool-btn.icon-btn,
	.more-btn {
		width: 44px;
		min-width: 44px;
	}
	.play-btn {
		min-height: 56px;
	}
	.play-btn.icon-btn {
		width: 56px;
		min-width: 56px;
	}
}
</style>
