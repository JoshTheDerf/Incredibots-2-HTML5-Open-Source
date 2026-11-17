// Water settings panel pure-logic helpers (src/ui/waterPresets.ts): the colour
// combo preset table + index derivation, the RGB pack/unpack round-trip, and
// each sanitizer's clamp/default path.

import { describe, expect, it } from "vitest";
import {
	WATER_COLOR_LABELS,
	WATER_PRE_COLORS,
	blueFromHex,
	clampByte,
	greenFromHex,
	hexColor,
	presetIndexForColor,
	redFromHex,
	sanitizeAngularDrag,
	sanitizeDensity,
	sanitizeHeight,
	sanitizeHeightOsc,
	sanitizeLinearDrag,
	sanitizeSpeed,
} from "../src/ui/waterPresets";

describe("water colour presets", () => {
	it("has one colour per combo label", () => {
		expect(WATER_PRE_COLORS.length).toBe(WATER_COLOR_LABELS.length);
		expect(WATER_COLOR_LABELS[0]).toBe("Custom");
	});

	it("presets are distinct packed 0xRRGGBB values", () => {
		const presets = WATER_PRE_COLORS.slice(1);
		expect(new Set(presets).size).toBe(presets.length);
		for (const c of presets) expect(c).toBe(c & 0xffffff);
	});

	it("derives the combo index from a colour, with no match -> 'Custom'", () => {
		WATER_PRE_COLORS.forEach((c, i) => {
			if (i > 0) expect(presetIndexForColor(c)).toBe(i);
		});
		expect(WATER_COLOR_LABELS[presetIndexForColor(0x1e63e9)]).toBe("Blue");
		// Pure black (the placeholder in slot 0) is NOT treated as a preset.
		expect(presetIndexForColor(0x000000)).toBe(0);
		// An arbitrary custom colour has no preset.
		expect(presetIndexForColor(0x123456)).toBe(0);
	});
});

describe("RGB pack/unpack", () => {
	it("round-trips r/g/b channels", () => {
		const c = hexColor(253, 116, 10);
		expect(c).toBe(0xfd740a);
		expect(redFromHex(c)).toBe(253);
		expect(greenFromHex(c)).toBe(116);
		expect(blueFromHex(c)).toBe(10);
	});

	it("clamps out-of-range channels to a byte", () => {
		expect(hexColor(999, -5, 128)).toBe((255 << 16) + (0 << 8) + 128);
		expect(clampByte(300)).toBe(255);
		expect(clampByte(-1)).toBe(0);
		expect(clampByte(Number.NaN)).toBe(0);
		expect(clampByte(127.6)).toBe(128);
	});
});

describe("sanitizers", () => {
	it("density: NaN -> 20 default, else clamp [0.1,40]", () => {
		expect(sanitizeDensity("")).toBe(20);
		expect(sanitizeDensity("abc")).toBe(20);
		expect(sanitizeDensity("100")).toBe(40);
		expect(sanitizeDensity("0")).toBe(0.1);
		expect(sanitizeDensity("12.5")).toBe(12.5);
	});

	it("linear drag: NaN -> 5, clamp [0,40]", () => {
		expect(sanitizeLinearDrag("")).toBe(5);
		expect(sanitizeLinearDrag("-3")).toBe(0);
		expect(sanitizeLinearDrag("41")).toBe(40);
	});

	it("angular drag: NaN -> 2, clamp [0,40]", () => {
		expect(sanitizeAngularDrag("")).toBe(2);
		expect(sanitizeAngularDrag("50")).toBe(40);
	});

	it("height: NaN -> 0, otherwise unclamped (incl. negative)", () => {
		expect(sanitizeHeight("")).toBe(0);
		expect(sanitizeHeight("-12.5")).toBe(-12.5);
		expect(sanitizeHeight("500")).toBe(500);
	});

	it("height osc: NaN -> 0.167, clamp to >= 0", () => {
		expect(sanitizeHeightOsc("")).toBe(0.167);
		expect(sanitizeHeightOsc("-4")).toBe(0);
		expect(sanitizeHeightOsc("2.5")).toBe(2.5);
	});

	it("osc duration/speed: parseInt, NaN -> 4000", () => {
		expect(sanitizeSpeed("")).toBe(4000);
		expect(sanitizeSpeed("6000")).toBe(6000);
		expect(sanitizeSpeed("-2000")).toBe(-2000);
	});
});
