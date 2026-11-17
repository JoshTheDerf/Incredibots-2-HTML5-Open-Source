<script setup lang="ts">
// The shared Botsmith button (pure CSS — see ib-theme.css `.ib-btn`). Purely
// visual: all click/dispatch wiring stays in the parent via the native click
// event. `family` picks the colour; `play` makes it the big transport button.
import { soundService } from "../sound";
import type { ButtonFamily } from "../assets";

const props = withDefaults(
	defineProps<{
		family?: ButtonFamily;
		label?: string;
		pressed?: boolean;
		disabled?: boolean;
		play?: boolean;
	}>(),
	{ family: "purple", label: "", pressed: false, disabled: false, play: false },
);

// Rollover/click SFX. No-op unless sound is enabled; skipped on disabled
// buttons. The click sound does not consume the event — the parent's native
// @click still fires.
function onEnter(e: PointerEvent): void {
	// Touch has no hover; a rollover blip on every tap would double up with the
	// click sound.
	if (!props.disabled && e.pointerType === "mouse") soundService.play("rollover");
}
function onClick(): void {
	if (!props.disabled) soundService.play("click");
}
</script>

<template>
	<button
		type="button"
		class="ib-btn"
		:class="[`ib-btn--${family}`, { 'is-pressed': pressed, 'ib-btn--big': play }]"
		:disabled="disabled"
		:aria-pressed="pressed || undefined"
		@pointerenter="onEnter"
		@click="onClick"
	>
		<span class="ib-btn__label"><slot>{{ label }}</slot></span>
	</button>
</template>
