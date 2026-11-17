// Pure value logic for WaterSettingsPanel.vue: field limits and defaults, the
// text-field sanitizers applied on "Ok", RGB packing, and the colour presets.
// UI-framework-free so it can be unit-tested (test/water-panel.test.ts).

/** Inclusive numeric range for a slider-backed setting, plus its fallback. */
interface FieldLimits {
	min: number;
	max: number;
	fallback: number;
}

/** Limits/defaults per water field (defaults match SandboxSettings). */
export const WATER_LIMITS = {
	density: { min: 0.1, max: 40, fallback: 20 },
	linearDrag: { min: 0, max: 40, fallback: 5 },
	angularDrag: { min: 0, max: 40, fallback: 2 },
	height: { min: -Infinity, max: Infinity, fallback: 0 },
	heightOsc: { min: 0, max: Infinity, fallback: 0.167 },
	heightOscSpeed: { min: -Infinity, max: Infinity, fallback: 4000 },
} as const satisfies Record<string, FieldLimits>;

export const WATER_DENSITY_MIN = WATER_LIMITS.density.min;
export const WATER_DENSITY_MAX = WATER_LIMITS.density.max;
export const WATER_LINEAR_DRAG_MIN = WATER_LIMITS.linearDrag.min;
export const WATER_LINEAR_DRAG_MAX = WATER_LIMITS.linearDrag.max;
export const WATER_ANGULAR_DRAG_MIN = WATER_LIMITS.angularDrag.min;
export const WATER_ANGULAR_DRAG_MAX = WATER_LIMITS.angularDrag.max;

export function clamp(v: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, v));
}

/** Round to an integer byte (0-255); NaN becomes 0. */
export function clampByte(n: number): number {
	return Number.isNaN(n) ? 0 : clamp(Math.round(n), 0, 255);
}

/** Pack r/g/b (each clamped to a byte) into 0xRRGGBB. */
export function hexColor(r: number, g: number, b: number): number {
	return (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b);
}

export function redFromHex(c: number): number {
	return (c >> 16) & 0xff;
}

export function greenFromHex(c: number): number {
	return (c >> 8) & 0xff;
}

export function blueFromHex(c: number): number {
	return c & 0xff;
}

// --- sanitizers: parse the raw field text; an unparsable value falls back to
// the field default, otherwise it is clamped into the field's range. ---

function sanitize(raw: string | number, limits: FieldLimits, parse: (s: string) => number = parseFloat): number {
	const v = parse(String(raw));
	return Number.isNaN(v) ? limits.fallback : clamp(v, limits.min, limits.max);
}

export function sanitizeDensity(raw: string | number): number {
	return sanitize(raw, WATER_LIMITS.density);
}

export function sanitizeLinearDrag(raw: string | number): number {
	return sanitize(raw, WATER_LIMITS.linearDrag);
}

export function sanitizeAngularDrag(raw: string | number): number {
	return sanitize(raw, WATER_LIMITS.angularDrag);
}

/** Surface height: any finite number (negative = above the classic ground line). */
export function sanitizeHeight(raw: string | number): number {
	return sanitize(raw, WATER_LIMITS.height);
}

/** Oscillation amplitude: never negative. */
export function sanitizeHeightOsc(raw: string | number): number {
	return sanitize(raw, WATER_LIMITS.heightOsc);
}

/** Oscillation period in whole milliseconds. */
export function sanitizeSpeed(raw: string | number): number {
	return sanitize(raw, WATER_LIMITS.heightOscSpeed, (s) => parseInt(s, 10));
}

// --- colour presets. Index 0 is "Custom" (no preset matches the colour). ---

const PRESETS: ReadonlyArray<readonly [label: string, color: number]> = [
	["Custom", -1],
	["Red", 0xe53935],
	["Orange", 0xfb8c00],
	["Yellow", 0xfdd835],
	["Green", 0x43a047],
	["Teal", 0x00acc1],
	["Blue", 0x1e63e9],
	["Purple", 0x8e24aa],
	["Pink", 0xf48fb1],
	["Sand", 0xe6d3a3],
	["Brown", 0x795548],
	["White", 0xffffff],
	["Grey", 0x9e9e9e],
	["Black", 0x212121],
];

export const WATER_COLOR_LABELS: string[] = PRESETS.map(([label]) => label);

/** Preset colours, parallel to WATER_COLOR_LABELS (entry 0 is a placeholder). */
export const WATER_PRE_COLORS: number[] = PRESETS.map(([, color]) => Math.max(0, color));

/** Combo index for a colour: its preset position, or 0 ("Custom") if none matches. */
export function presetIndexForColor(color: number): number {
	const c = color >>> 0;
	const i = PRESETS.findIndex(([, preset], idx) => idx > 0 && preset === c);
	return i > 0 ? i : 0;
}
