// Per-part cosmetics: the Part.cosmetics string (core/partCosmetics.ts) is set
// per part, survives every export/copy/undo path, and resolves to looks for any
// viewer without checking ownership (ui/cosmetics.ts looksForPart).

import { describe, expect, it } from "vitest";
import { Circle } from "../src/Parts/Circle";
import { Rectangle } from "../src/Parts/Rectangle";
import { Bomb } from "../src/Parts/Bomb";
import { Thrusters } from "../src/Parts/Thrusters";
import { encodeRobot, decodeRobot } from "../src/core/robotSerialization";
import {
	parsePartCosmetics,
	withPartCosmetic,
	loadedPartCosmetics,
	formatPartCosmetics,
	bakePartCosmetics,
	isFixedPartCosmetics,
} from "../src/core/partCosmetics";
import { looksForPart, slotsForPartType } from "../src/ui/cosmetics";
import { coreWithParts, getPart } from "./helpers";

describe("partCosmetics string", () => {
	it("sets, clears and marks slots plain", () => {
		let s = withPartCosmetic("", "part_finish", "finish_neon");
		s = withPartCosmetic(s, "motion_trail", "trail_sparks");
		expect(s).toBe("motion_trail:trail_sparks,part_finish:finish_neon");
		s = withPartCosmetic(s, "motion_trail", "");
		expect(parsePartCosmetics(s)).toEqual({ part_finish: "finish_neon", motion_trail: "" });
		s = withPartCosmetic(s, "part_finish", null);
		expect(s).toBe("motion_trail:");
	});

	it("drops malformed input from codes", () => {
		expect(loadedPartCosmetics("part_finish:finish_neon,BAD:x,nocolon,motion_trail:<script>")).toBe("!part_finish:finish_neon");
		expect(loadedPartCosmetics(42)).toBe("!");
		expect(formatPartCosmetics(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`slot_${i}_xxxxxxxx`, "sku_xxxxxxxx"])))).toBe("");
	});
});

describe("Part.cosmetics persistence", () => {
	it("round-trips through a robot code", async () => {
		const a = new Rectangle(0, 0, 2, 1);
		a.cosmetics = "part_finish:finish_chrome";
		const b = new Bomb(5, 0, 0.5, 4);
		b.cosmetics = "blast_effect:blast_confetti,part_finish:";
		const t = new Thrusters(a, 0.5, 0.5);
		t.cosmetics = "thruster_flame:flame_plasma";
		const plain = new Circle(-3, 0, 1);
		const decoded = await decodeRobot(await encodeRobot([a, b, plain, t]));
		const byType = (type: string) => decoded.parts.find((p) => p.type === type)!;
		// Loaded parts are fixed ("!"): they show only their author's choices.
		expect(byType("Rectangle").cosmetics).toBe("!part_finish:finish_chrome");
		expect(byType("Bomb").cosmetics).toBe("!blast_effect:blast_confetti,part_finish:");
		expect(byType("Thrusters").cosmetics).toBe("!thruster_flame:flame_plasma");
		expect(byType("Circle").cosmetics).toBe("!");
	});

	it("bakes the exporter's equipped looks into parts they built, leaving loaded parts and live parts alone", async () => {
		const mine = new Rectangle(0, 0, 2, 1);
		mine.cosmetics = "motion_trail:";
		const theirs = new Circle(4, 0, 1);
		theirs.cosmetics = "!part_finish:finish_wood";
		const equipped = { part_finish: "finish_neon", motion_trail: "trail_sparks" };
		const decoded = await decodeRobot(await encodeRobot([mine, theirs], undefined, "", "", undefined, equipped));
		expect(decoded.parts.find((p) => p.type === "Rectangle")!.cosmetics).toBe("!motion_trail:,part_finish:finish_neon");
		expect(decoded.parts.find((p) => p.type === "Circle")!.cosmetics).toBe("!part_finish:finish_wood");
		// The live parts still follow the equipped items.
		expect(mine.cosmetics).toBe("motion_trail:");
		expect(bakePartCosmetics("", {})).toBe("!");
		expect(isFixedPartCosmetics(bakePartCosmetics("", {}))).toBe(true);
	});

	it("GameCore exports bake its cosmeticDefaults", async () => {
		const { core } = coreWithParts(new Rectangle(0, 0, 2, 1));
		core.cosmeticDefaults = { part_finish: "finish_chrome" };
		const decoded = await decodeRobot(await core.exportRobot());
		expect(decoded.parts[0].cosmetics).toBe("!part_finish:finish_chrome");
	});

	it("is set by setPartCosmetic, kept by copy/paste, and restored by undo", () => {
		const { core, ids } = coreWithParts(new Circle(0, 0, 1), new Rectangle(3, 0, 1, 1));
		core.dispatch({ type: "setPartCosmetic", partIds: [ids[0]], slot: "part_finish", value: "finish_neon" });
		expect(getPart(core, ids[0]).cosmetics).toBe("part_finish:finish_neon");
		expect(getPart(core, ids[1]).cosmetics).toBe(""); // only the chosen part

		core.dispatch({ type: "copyParts", partIds: [ids[0]] });
		core.dispatch({ type: "pasteParts" });
		const pasted = core.getState().parts.slice(2);
		expect(pasted.map((p) => p.cosmetics)).toEqual(["part_finish:finish_neon"]);

		const original = () => core.getState().parts[0];
		core.dispatch({ type: "setPartCosmetic", partIds: [original().id], slot: "part_finish", value: null });
		expect(original().cosmetics).toBe("");
		core.dispatch({ type: "undo" });
		expect(original().cosmetics).toBe("part_finish:finish_neon");
	});
});

describe("looksForPart", () => {
	const defaults = { part_finish: { slot: "part_finish" as const, style: "wood" as const } };

	it("uses the part's own items regardless of who views it", () => {
		const looks = looksForPart("part_finish:finish_neon,motion_trail:trail_rainbow", defaults);
		expect(looks.part_finish?.style).toBe("neon");
		expect(looks.motion_trail?.style).toBe("rainbow");
	});

	it("shows only the author's choices on a loaded (fixed) part", () => {
		expect(looksForPart("!", defaults)).toEqual({});
		expect(looksForPart("!motion_trail:trail_smoke", defaults)).toEqual({ motion_trail: { slot: "motion_trail", style: "smoke" } });
	});

	it("falls back to the viewer's defaults, honours plain, ignores unknown skus", () => {
		expect(looksForPart("", defaults)).toBe(defaults);
		expect(looksForPart("part_finish:", defaults).part_finish).toBeUndefined();
		expect(looksForPart("part_finish:finish_from_the_future", defaults).part_finish?.style).toBe("wood");
		// A sku in the wrong slot is ignored.
		expect(looksForPart("part_finish:trail_sparks", defaults).part_finish?.style).toBe("wood");
	});

	it("offers slots by part type", () => {
		expect(slotsForPartType("Rectangle")).toEqual(["part_finish", "motion_trail"]);
		expect(slotsForPartType("Bomb")).toContain("blast_effect");
		expect(slotsForPartType("Thrusters")).toEqual(["thruster_flame"]);
		expect(slotsForPartType("RevoluteJoint")).toEqual([]);
	});
});
