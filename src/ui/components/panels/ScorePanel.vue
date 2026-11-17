<script setup lang="ts">
// Visual port of src/Gui/ScoreWindow.ts — the challenge-results / score panel
// shown after finishing a challenge or sandbox run. Original was a 200px-wide
// cream window with a "Congratulations" header (now CSS text), an optional score
// line (hidden for Tutorial/HomeMovies/RubeGoldberg/NewFeatures/ChallengeEditor
// modes), and a stack of purple buttons (View Replay, Save Replay, Submit
// Score, Main Menu, Retry/Close), plus a blue "Next Level" button that only
// appears in the tutorial-like modes.
//
// The score comes from the live challenge read-model (game.challenge.score =
// 10000 - frame at win; ControllerChallenge.GetScore). The outcome (won/failed)
// is game.challenge.outcome. "Main Menu" (ScoreWindow.m_mainMenuButton ->
// cont.newButton :60) and "Retry" (cancelButton -> cont.resetButton :62/78) are
// wired to goToMenu() / reset. The replay / submit / next-level buttons remain
// unwired (dead cloud path + no replay-session model here) and stay flagged.
import { computed, ref } from "vue";
import { useGameStore } from "../../gameStore";
import IbButton from "../IbButton.vue";
import { frameTextures } from "../../assets";

const game = useGameStore();

const emit = defineEmits<{ close: []; saveReplay: [] }>();

const panelStyle = { "--ib-panel-src": `url(${frameTextures.panelFrameCream})` };

// Live challenge outcome + score. Score is null until a win (ScoreWindow hides
// the score line for tutorial-like modes and when there is no score).
const outcome = computed(() => game.challenge?.outcome ?? null);
const score = computed<number | null>(() => game.challenge?.score ?? null);
const hidesScoreField = computed(() => score.value === null);

const isTutorialLikeMode = ref(false); // Tutorial/HomeMovies/RubeGoldberg/NewFeatures
const isHomeMoviesOrChallengeEditor = ref(false); // affects the close/retry label
const viewingUnsavedReplay = ref(false); // affects the view-replay label

// ScoreWindow always shows the "Congratulations" header (it's the win/completion
// window; loss is surfaced elsewhere). When the outcome is a failure we still
// render the panel but adjust the heading text accordingly.
const didWin = computed(() => outcome.value !== "failed");

// Whether a replay is available to save (recorded during the challenge run).
const hasReplay = computed(() => game.replay.canSave || game.replay.finished);

// "View Replay" (ScoreWindow.viewReplayButton): re-plays the just-recorded replay.
function viewReplay(): void {
	game.dispatch({ type: "viewReplayAgain" });
}

// "Save Replay" (ScoreWindow.saveReplayButton): emit so App opens ExportPanel.
function saveReplay(): void {
	emit("saveReplay");
}

// "Main Menu" -> cont.newButton (return to the menu screen).
function mainMenu(): void {
	game.goToMenu();
	emit("close");
}

// "Retry" (or "Close" for HomeMovies/ChallengeEditor) -> cancelButton, which
// calls cont.resetButton() except in those two modes (:78).
function retryOrClose(): void {
	if (!isHomeMoviesOrChallengeEditor.value) game.dispatch({ type: "reset" });
	emit("close");
}
</script>

<template>
	<div class="score-panel ib-panel" :style="panelStyle">
		<h2 v-if="didWin" class="header">Congratulations!</h2>
		<p v-else class="fail-header">Challenge Failed</p>

		<p v-if="!hidesScoreField" class="score-line">Your score is: {{ score }}</p>

		<div class="actions">
			<IbButton
				v-if="hasReplay"
				family="purple"
				:label="viewingUnsavedReplay ? 'View Again!' : 'View Replay'"
				class="action-btn"
				@click="viewReplay"
			/>
			<IbButton v-if="hasReplay" family="purple" label="Save Replay" class="action-btn" @click="saveReplay" />
			<IbButton family="purple" label="Submit Score" class="action-btn ib-todo" />
			<IbButton family="purple" label="Main Menu" class="action-btn" @click="mainMenu" />
			<IbButton
				family="purple"
				:label="isHomeMoviesOrChallengeEditor ? 'Close' : 'Retry'"
				class="action-btn"
				@click="retryOrClose"
			/>
			<IbButton v-if="isTutorialLikeMode" family="blue" label="Next Level" class="action-btn ib-todo" />
		</div>
	</div>
</template>

<style scoped>
.score-panel {
	width: 200px;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: 10px;
	padding: 6px 8px 10px;
	font-family: Arial, Helvetica, sans-serif;
}

/* Celebratory heading drawn in CSS: amber letters with an ink outline (stacked
   text-shadows) and a drop shadow, matching the logo. */
.header {
	margin: 2px 0 0;
	align-self: center;
	text-align: center;
	font-family: var(--bs-font);
	font-size: 22px;
	font-weight: 900;
	line-height: 1.1;
	letter-spacing: 0.01em;
	color: #ffc04d;
	text-shadow:
		2px 0 0 var(--bs-ink),
		-2px 0 0 var(--bs-ink),
		0 2px 0 var(--bs-ink),
		0 -2px 0 var(--bs-ink),
		1.5px 1.5px 0 var(--bs-ink),
		-1.5px 1.5px 0 var(--bs-ink),
		1.5px -1.5px 0 var(--bs-ink),
		-1.5px -1.5px 0 var(--bs-ink),
		0 5px 0 rgba(35, 26, 58, 0.35);
	overflow-wrap: anywhere;
}

.fail-header {
	margin: 0;
	text-align: center;
	font-size: 18px;
	font-weight: bold;
	color: var(--ib-dark);
}

.score-line {
	margin: 0;
	text-align: center;
	font-size: 12px;
	font-weight: bold;
	color: var(--ib-dark);
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	flex-wrap: wrap;
}

.actions {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.action-btn {
	width: 100%;
	min-height: 35px;
	font-size: 12px;
}
</style>
