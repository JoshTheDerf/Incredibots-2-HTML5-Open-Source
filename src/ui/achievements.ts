// RingStack achievements + leaderboard stats, derived from game state.
//
// Watches the store for milestones and reports them through ringstack.ts, which
// silently skips guests and offline play. Every key used here is declared in
// ringstack.json. ("first_save" is unlocked by ExportPanel when a robot is saved
// to RingStack.)

import { watch } from "vue";
import type { useGameStore } from "./gameStore";
import { unlockAchievement, submitStats } from "./ringstack";

type GameStore = ReturnType<typeof useGameStore>;

/** Robot parts at least this many count for the "big_bot" achievement. */
const BIG_BOT_PARTS = 50;

let started = false;

export function startAchievements(game: GameStore): void {
	if (started) return;
	started = true;

	// Simulation started (editing -> running).
	watch(
		() => game.sim.phase,
		(phase, prev) => {
			if (phase !== "running" || prev !== "editing") return;
			unlockAchievement("first_run");
			const robotParts = game.parts.filter((p) => !(p as { isSandbox?: boolean }).isSandbox && !(p as { terrain?: boolean }).terrain).length;
			if (robotParts >= BIG_BOT_PARTS) unlockAchievement("big_bot");
		},
	);

	// Tutorial level won.
	watch(
		() => !!game.tutorial?.won,
		(won, prev) => {
			if (won && !prev) unlockAchievement("tutorial_win");
		},
	);

	// Challenge won: achievement + the "challenges won" leaderboard.
	watch(
		() => game.challenge?.outcome ?? null,
		(outcome, prev) => {
			if (outcome !== "won" || prev === "won") return;
			unlockAchievement("challenge_win");
			submitStats({ challenges_won: 1 });
		},
	);
}
