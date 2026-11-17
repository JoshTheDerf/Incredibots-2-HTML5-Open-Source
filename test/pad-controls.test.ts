// Phone controls: what the D-pad and buttons show for a robot, and how a touch
// on the D-pad maps to arrow keys.
import { describe, expect, it } from "vitest";
import { buildPadLayout, dpadKeysAt, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP } from "../src/ui/padControls";

describe("buildPadLayout", () => {
	it("puts arrow keys on the D-pad and other keys on buttons, labelled by what they do", () => {
		const layout = buildPadLayout([
			{ type: "RevoluteJoint", enableMotor: true, motorCWKey: KEY_RIGHT, motorCCWKey: KEY_LEFT },
			{ type: "Thrusters", thrustKey: 90 /* Z */ },
			{ type: "Cannon", fireKey: 90 },
			{ type: "PrismaticJoint", enablePiston: true, pistonUpKey: KEY_UP, pistonDownKey: KEY_DOWN },
		]);
		expect(layout.dpad.right?.action).toBe("Spin ⟳");
		expect(layout.dpad.left?.action).toBe("Spin ⟲");
		expect(layout.dpad.up?.action).toBe("Extend");
		expect(layout.dpad.down?.action).toBe("Retract");
		expect(layout.buttons).toEqual([{ key: 90, action: "Thrust + Fire" }]);
	});

	it("skips keys that do nothing: motors off, auto directions, disabled keys", () => {
		const layout = buildPadLayout([
			{ type: "RevoluteJoint", enableMotor: false, motorCWKey: KEY_RIGHT, motorCCWKey: KEY_LEFT },
			{ type: "RevoluteJoint", enableMotor: true, autoCW: true, motorCWKey: 68, motorCCWKey: 65, enableKeyCCW: false },
			{ type: "PrismaticJoint", enablePiston: true, autoOscillate: true, pistonUpKey: KEY_UP, pistonDownKey: KEY_DOWN },
			{ type: "Thrusters", thrustKey: 87, enableKey: false },
			{ type: "Rectangle" },
		]);
		expect(layout.dpad).toEqual({});
		expect(layout.buttons).toEqual([]);
	});

	it("shortens long combinations", () => {
		const layout = buildPadLayout([
			{ type: "Thrusters", thrustKey: 32 },
			{ type: "Cannon", fireKey: 32 },
			{ type: "TextPart", displayKey: 32 },
		]);
		expect(layout.buttons[0].action).toBe("Thrust + 2 more");
	});
});

describe("dpadKeysAt", () => {
	const R = 78;
	it("presses nothing in the dead zone", () => {
		expect(dpadKeysAt(5, -5, R)).toEqual([]);
	});
	it("presses one direction near an axis", () => {
		expect(dpadKeysAt(60, 4, R)).toEqual([KEY_RIGHT]);
		expect(dpadKeysAt(-60, 0, R)).toEqual([KEY_LEFT]);
		expect(dpadKeysAt(0, -60, R)).toEqual([KEY_UP]);
		expect(dpadKeysAt(3, 60, R)).toEqual([KEY_DOWN]);
	});
	it("presses two directions on a diagonal", () => {
		expect(dpadKeysAt(45, -45, R).sort()).toEqual([KEY_UP, KEY_RIGHT].sort());
		expect(dpadKeysAt(-45, 45, R).sort()).toEqual([KEY_LEFT, KEY_DOWN].sort());
	});
});
