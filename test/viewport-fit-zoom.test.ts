// Viewport-aware default zoom: a fresh session's DEFAULT camera zoom is scaled to
// the canvas size so a large display frames the same amount of world the original
// 800x600 Flash stage did (instead of reading as "zoomed out"). Pins:
//   - fitViewportFactor = min(w/800, h/600), clamped to [0.4, 2.5] (letterbox fit);
//   - newSandbox / loadTutorial scale scale+offset uniformly, so the world point at
//     the view CENTRE (the framing) is preserved while the visible extent shrinks;
//   - setViewport never touches the current camera (pure view hint);
//   - tutorialControlText carries the on-play arrow-key instructions.

import { describe, expect, it } from "vitest";
import { GameCore } from "../src/core/GameCore";
import { applyViewportZoom, fitViewportFactor } from "../src/core/cameraOps";
import { tutorialControlText } from "../src/core/tutorials";

/** World point at the view centre: screen x=view/2 => world = offset/scale. */
function centreWorld(cam: { scale: number; offsetX: number; offsetY: number }) {
	return { x: cam.offsetX / cam.scale, y: cam.offsetY / cam.scale };
}

describe("fitViewportFactor", () => {
	it("is 1 at the 800x600 reference and unknown viewports", () => {
		expect(fitViewportFactor({ w: 800, h: 600 })).toBe(1);
		expect(fitViewportFactor({ w: 0, h: 0 })).toBe(1);
	});

	it("takes the LETTERBOX min of the two dimension ratios", () => {
		// Wide canvas: height is the limiting dimension.
		expect(fitViewportFactor({ w: 4000, h: 1200 })).toBeCloseTo(2, 5); // min(5, 2)
		// Tall canvas: width limits.
		expect(fitViewportFactor({ w: 800, h: 3000 })).toBeCloseTo(1, 5); // min(1, 5)
	});

	it("clamps to [0.4, 2.5] so scale stays inside the [12,75] zoom range", () => {
		expect(fitViewportFactor({ w: 8000, h: 8000 })).toBe(2.5); // 30*2.5 = 75
		expect(fitViewportFactor({ w: 100, h: 100 })).toBe(0.4);
	});
});

describe("applyViewportZoom", () => {
	it("scales scale+offset uniformly, preserving the view-centre world point", () => {
		const base = { scale: 30, offsetX: 0, offsetY: 250 };
		const zoomed = applyViewportZoom(base, { w: 1600, h: 1200 }); // factor 2
		expect(zoomed.scale).toBe(60);
		expect(zoomed.offsetY).toBe(500);
		expect(centreWorld(zoomed)).toEqual(centreWorld(base));
	});
});

describe("newSandbox default zoom fits the reported viewport", () => {
	it("scales the default camera while holding the framing fixed", () => {
		const core = new GameCore();
		core.dispatch({ type: "setViewport", w: 1600, h: 1200 }); // factor 2
		core.dispatch({ type: "newSandbox" });
		const cam = core.getState().camera;
		expect(cam.scale).toBe(60); // 30 * 2
		// Default sandbox framing (world centre) unchanged: offsetY 250/scale 30 = 8.33.
		expect(centreWorld(cam).y).toBeCloseTo(250 / 30, 5);
	});

	it("leaves the default 800x600 framing untouched (factor 1)", () => {
		const core = new GameCore();
		core.dispatch({ type: "setViewport", w: 800, h: 600 });
		core.dispatch({ type: "newSandbox" });
		expect(core.getState().camera.scale).toBe(30);
	});
});

describe("setViewport is a pure view hint", () => {
	it("does not move the current camera", () => {
		const core = new GameCore();
		core.dispatch({ type: "newSandbox" });
		const before = core.getState().camera;
		core.dispatch({ type: "setViewport", w: 2560, h: 1440 });
		expect(core.getState().camera).toEqual(before);
	});
});

describe("loadTutorial fits the authored framing to the viewport", () => {
	it("preserves the tutorial's world-centre framing while scaling zoom", () => {
		const small = new GameCore();
		small.dispatch({ type: "setViewport", w: 800, h: 600 }); // factor 1
		small.dispatch({ type: "loadTutorial", levelIndex: 0 });
		const camSmall = small.getState().camera;

		const big = new GameCore();
		big.dispatch({ type: "setViewport", w: 1600, h: 1200 }); // factor 2
		big.dispatch({ type: "loadTutorial", levelIndex: 0 });
		const camBig = big.getState().camera;

		expect(camBig.scale).toBeCloseTo(camSmall.scale * 2, 5);
		// Same world point centred despite the different zoom.
		expect(centreWorld(camBig).x).toBeCloseTo(centreWorld(camSmall).x, 4);
		expect(centreWorld(camBig).y).toBeCloseTo(centreWorld(camSmall).y, 4);
	});
});

describe("tutorialControlText", () => {
	it("returns the on-play arrow-key instructions for driving tutorials", () => {
		expect(tutorialControlText(0)).toContain("arrow keys to control the tank");
		expect(tutorialControlText(2)).toContain("arrow keys to control the car");
		expect(tutorialControlText(5)).toContain("catapult's arm");
	});

	it("returns null for build-only / dialog-only tutorials", () => {
		expect(tutorialControlText(1)).toBeNull(); // Shape Up
		expect(tutorialControlText(6)).toBeNull(); // Home Movies
	});
});
