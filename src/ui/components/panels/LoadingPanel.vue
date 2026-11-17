<script setup lang="ts">
// Visual port of the legacy Gui/LoadWindow.ts (154x290 parchment window) —
// the "Load What?" menu shown when the user clicks "Load" in the main bar.
//
// Original layout: header "Load What?", then six blue/orange buttons —
// "Load Robot" / "Load Replay" / "Load Challenge" (blue, were DISABLED in the
// original because server-side saving/loading had been shut down) and
// "Import Robot" / "Import Replay" / "Import Challenge" (orange, live —
// these open ImportWindow), then a "Cancel" (purple) button.
//
// The Load buttons are now LIVE: they open the CloudPanel to browse items saved
// to the incredibots-cloud backend. The Import buttons open the ImportPanel
// (paste a code or load a local file).
import IbButton from "../IbButton.vue";
import { frameTextures } from "../../assets";

const panelStyle = { "--ib-panel-src": `url(${frameTextures.panelFrameCream})` };

const emit = defineEmits<{
	loadRobot: [];
	loadReplay: [];
	loadChallenge: [];
	importRobot: [];
	importReplay: [];
	importChallenge: [];
	cancel: [];
}>();
</script>

<template>
	<div class="load-window ib-panel" :style="panelStyle">
		<div class="header">Load What?</div>

		<div class="actions">
			<IbButton family="blue" label="Load Robot" class="action-btn" @click="emit('loadRobot')" />
			<IbButton family="blue" label="Load Replay" class="action-btn" @click="emit('loadReplay')" />
			<IbButton
				family="blue"
				label="Load Challenge"
				class="action-btn"
				@click="emit('loadChallenge')"
			/>
			<IbButton family="orange" label="Import Robot" class="action-btn" @click="emit('importRobot')" />
			<IbButton family="orange" label="Import Replay" class="action-btn" @click="emit('importReplay')" />
			<IbButton
				family="orange"
				label="Import Challenge"
				class="action-btn"
				@click="emit('importChallenge')"
			/>
		</div>

		<IbButton family="purple" label="Cancel" class="cancel-btn" @click="emit('cancel')" />
	</div>
</template>

<style scoped>
.load-window {
	width: 154px;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	align-items: center;
	font-family: Arial, Helvetica, sans-serif;
	padding: 10px 7px 8px;
}

.header {
	font-size: 14px;
	font-weight: bold;
	text-align: center;
	color: var(--ib-dark);
	margin-bottom: 8px;
}

.actions {
	display: flex;
	flex-direction: column;
	gap: 3px;
	width: 140px;
}

.action-btn {
	min-width: 140px;
	min-height: 45px;
	font-size: 12px;
}

.cancel-btn {
	min-width: 90px;
	min-height: 35px;
	font-size: 11px;
	margin-top: 10px;
}
</style>
