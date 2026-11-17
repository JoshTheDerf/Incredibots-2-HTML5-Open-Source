<script setup lang="ts">
// Credits / attribution. Botsmith is a derivative of IncrediBots 2; the original
// MIT notice must travel with the game (see LICENSE.md). Shown from the main
// menu and from the editor's About menu.
import IbButton from "../IbButton.vue";
import { frameTextures } from "../../assets";

const panelStyle = { "--ib-panel-src": `url(${frameTextures.panelFrameCream})` };
const emit = defineEmits<{ close: [] }>();
</script>

<template>
	<div class="ib-panel credits-panel" :style="panelStyle">
		<h2 class="picker-title">Credits</h2>
		<div class="credits-text">
			<p>
				<strong>Botsmith</strong> is built on <strong>IncrediBots 2</strong>, the physics
				robot-building game created by Grubby Games and published by Big Fish Games.
				Its source code was released as open source under the MIT license:
			</p>
			<p class="credits-notice">Copyright © 2010 Big Fish Games, Inc. Used under the MIT license.</p>
			<p>
				Botsmith also includes features and save-code compatibility from IncrediBots 2
				Community Edition (© 2010 IncrediFriends), and loads IncrediBots 3 save codes,
				so older creations still work. Full license text: LICENSE.md in the source.
			</p>
			<p>
				IncrediBots is a trademark of its respective owners. Botsmith is an independent
				project and is not affiliated with or endorsed by Grubby Games, Big Fish Games or
				IncrediFriends. Botsmith's artwork, sounds and cosmetics are original.
			</p>
			<p>Rebuilt for the browser with TypeScript, Vue, Nuxt UI and PixiJS. Hosted on RingStack.</p>
		</div>
		<IbButton family="purple" class="picker-btn" label="Close" @click="emit('close')" />
	</div>
</template>

<style scoped>
.credits-panel {
	box-sizing: border-box;
	width: 440px;
	max-width: 100%;
	max-height: 86dvh;
	overflow-y: auto;
	padding: 18px 20px 20px;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	font-family: Arial, Helvetica, sans-serif;
}

.credits-text {
	margin: 0;
	font-size: 13px;
	line-height: 1.5;
	text-align: left;
	color: var(--ib-dark);
}

.credits-text p {
	margin: 0 0 8px;
}

.credits-notice {
	font-family: ui-monospace, Menlo, Consolas, monospace;
	font-size: 12px;
	padding: 6px 8px;
	background: rgba(0, 0, 0, 0.05);
	border-radius: 4px;
}

.picker-title {
	margin: 0 0 6px;
	font-size: 18px;
	font-weight: bold;
	color: var(--ib-dark);
}

.picker-btn {
	width: 180px;
	height: 42px;
	font-size: 14px;
}
</style>
