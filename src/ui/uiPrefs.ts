// UI-local view preferences (NOT part of GameCore/GameState).
//
// These are editor toggles that gate purely presentational / gesture behaviour,
// so they live in the Vue layer rather than the headless core:
//   - highlightPartsForJoint — "Highlight Parts for Joint" (default on). When
//     on, selecting a joint nudges the fill-alpha of the two shapes it connects.
//   - triangleSnapping — "Triangle Snapping" (default on). When on, Shift while
//     placing a triangle's apex snaps the perpendicular height to the common
//     30-60-90 / 45-45-90 heights.
//   - gridEnabled — editor grid visibility (default hidden).
//   - gridSnap — snap editing gestures to the grid while it is shown (default
//     on; see src/ui/snapping.ts snapToGrid).
//   - gridSpacing — grid cell size in world units (default 2; a small preset
//     list in the View menu changes it).
//
// Persisted in localStorage so the choice survives reloads. A module-level
// reactive singleton (shared across every component that calls useUiPrefs()).

import { ref, watch } from "vue";

const STORAGE_KEY = "ib2.uiPrefs.v1";

interface Persisted {
	highlightPartsForJoint: boolean;
	triangleSnapping: boolean;
	gridEnabled: boolean;
	gridSnap: boolean;
	gridSpacing: number;
}

function load(): Partial<Persisted> {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (raw) return JSON.parse(raw) as Partial<Persisted>;
	} catch {
		// localStorage unavailable / corrupt — fall back to defaults.
	}
	return {};
}

const initial = load();

const highlightPartsForJoint = ref<boolean>(initial.highlightPartsForJoint ?? true);
const triangleSnapping = ref<boolean>(initial.triangleSnapping ?? true);
const gridEnabled = ref<boolean>(initial.gridEnabled ?? false);
const gridSnap = ref<boolean>(initial.gridSnap ?? true);
const gridSpacing = ref<number>(
	typeof initial.gridSpacing === "number" && initial.gridSpacing > 0 ? initial.gridSpacing : 2,
);

watch([highlightPartsForJoint, triangleSnapping, gridEnabled, gridSnap, gridSpacing], () => {
	try {
		localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify({
				highlightPartsForJoint: highlightPartsForJoint.value,
				triangleSnapping: triangleSnapping.value,
				gridEnabled: gridEnabled.value,
				gridSnap: gridSnap.value,
				gridSpacing: gridSpacing.value,
			}),
		);
	} catch {
		// Ignore write failures (private mode / quota).
	}
});

export function useUiPrefs() {
	return {
		highlightPartsForJoint,
		triangleSnapping,
		gridEnabled,
		gridSnap,
		gridSpacing,
		toggleHighlightPartsForJoint(): void {
			highlightPartsForJoint.value = !highlightPartsForJoint.value;
		},
		toggleTriangleSnapping(): void {
			triangleSnapping.value = !triangleSnapping.value;
		},
		toggleGridEnabled(): void {
			gridEnabled.value = !gridEnabled.value;
		},
		toggleGridSnap(): void {
			gridSnap.value = !gridSnap.value;
		},
		setGridSpacing(spacing: number): void {
			if (spacing > 0 && isFinite(spacing)) gridSpacing.value = spacing;
		},
	};
}
