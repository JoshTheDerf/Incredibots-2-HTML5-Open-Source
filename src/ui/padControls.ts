// What the on-screen controls show for a robot (pure, DOM-free, unit-tested).
//
// Parts are driven by keyboard keys (a rotating joint spins on its CW/CCW keys,
// thrusters fire on their thrust key, and so on). On a phone those keys become:
//   - a D-pad for the four arrow keys (the default for every part), and
//   - one action button per other key.
// Each control is labelled with what it DOES on this robot ("Spin ⟳",
// "Thrust", "Fire"), worked out from the parts that listen to that key.

export const KEY_LEFT = 37;
export const KEY_UP = 38;
export const KEY_RIGHT = 39;
export const KEY_DOWN = 40;
export const ARROW_KEYS = [KEY_LEFT, KEY_UP, KEY_RIGHT, KEY_DOWN] as const;

/** The fields read off live parts (structural; names match src/Parts/*). */
export interface PartKeyFields {
	type?: string;
	enableMotor?: boolean;
	motorCWKey?: number;
	motorCCWKey?: number;
	autoCW?: boolean;
	autoCCW?: boolean;
	enableKeyCW?: boolean;
	enableKeyCCW?: boolean;
	enablePiston?: boolean;
	pistonUpKey?: number;
	pistonDownKey?: number;
	autoOscillate?: boolean;
	enableKeyExpand?: boolean;
	enableKeyRetract?: boolean;
	thrustKey?: number;
	enableKey?: boolean;
	fireKey?: number;
	displayKey?: number;
}

export interface PadControl {
	key: number;
	/** What pressing it does, e.g. "Spin ⟳" or "Thrust + Fire". */
	action: string;
}

export interface PadLayout {
	/** Arrow keys this robot uses, with their actions. Empty = no D-pad. */
	dpad: Partial<Record<"left" | "up" | "right" | "down", PadControl>>;
	/** Every other key, in a stable order. */
	buttons: PadControl[];
}

const DIR_OF: Record<number, "left" | "up" | "right" | "down"> = {
	[KEY_LEFT]: "left",
	[KEY_UP]: "up",
	[KEY_RIGHT]: "right",
	[KEY_DOWN]: "down",
};

/** Work out the D-pad and buttons for a robot's parts. */
export function buildPadLayout(parts: readonly unknown[]): PadLayout {
	const actions = new Map<number, string[]>();
	const add = (key: number | undefined, action: string): void => {
		if (key == null || key < 0) return;
		const list = actions.get(key) ?? [];
		if (!list.includes(action)) list.push(action);
		actions.set(key, list);
	};

	for (const raw of parts) {
		const p = raw as PartKeyFields;
		switch (p.type) {
			case "RevoluteJoint":
				// Keys only matter on a motor; an auto-spinning direction needs no key.
				if (p.enableMotor) {
					if (!p.autoCW && p.enableKeyCW !== false) add(p.motorCWKey, "Spin ⟳");
					if (!p.autoCCW && p.enableKeyCCW !== false) add(p.motorCCWKey, "Spin ⟲");
				}
				break;
			case "PrismaticJoint":
				if (p.enablePiston && !p.autoOscillate) {
					if (p.enableKeyExpand !== false) add(p.pistonUpKey, "Extend");
					if (p.enableKeyRetract !== false) add(p.pistonDownKey, "Retract");
				}
				break;
			case "Thrusters":
				if (p.enableKey !== false) add(p.thrustKey, "Thrust");
				break;
			case "Cannon":
				add(p.fireKey, "Fire");
				break;
			case "TextPart":
				add(p.displayKey, "Show text");
				break;
		}
	}

	const layout: PadLayout = { dpad: {}, buttons: [] };
	for (const [key, list] of actions) {
		const control = { key, action: describe(list) };
		const dir = DIR_OF[key];
		if (dir) layout.dpad[dir] = control;
		else layout.buttons.push(control);
	}
	layout.buttons.sort((a, b) => a.key - b.key);
	return layout;
}

/** "Thrust", "Thrust + Fire", or "Thrust + 2 more". */
function describe(list: string[]): string {
	if (list.length <= 2) return list.join(" + ");
	return `${list[0]} + ${list.length - 1} more`;
}

/**
 * Which arrow keys a touch at (dx, dy) from the D-pad centre presses, for a pad
 * of the given radius: nothing in the small dead zone, one direction near an
 * axis, two near a diagonal (so you can drive and extend at once). Screen y
 * points down.
 */
export function dpadKeysAt(dx: number, dy: number, radius: number): number[] {
	const dist = Math.hypot(dx, dy);
	if (dist < radius * 0.22) return [];
	const angle = (Math.atan2(dy, dx) * 180) / Math.PI; // 0 = right, 90 = down
	const keys: number[] = [];
	// Each axis covers 67.5° either side, so diagonals (the 45° in between) press both.
	const near = (target: number) => {
		const d = Math.abs(((angle - target + 540) % 360) - 180);
		return d < 67.5;
	};
	if (near(0)) keys.push(KEY_RIGHT);
	if (near(180)) keys.push(KEY_LEFT);
	if (near(90)) keys.push(KEY_DOWN);
	if (near(-90)) keys.push(KEY_UP);
	return keys;
}
