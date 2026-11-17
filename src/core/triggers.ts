// Trigger runtime — collision-driven automation.
//
// MODEL
//  - A trigger SOURCE is an ordinary shape (not a cannon) with up to two named
//    "slots". Each slot has a name (triggerName / triggerName_2, which may be a
//    comma-separated list), an ACTION (rotate CW/CCW, expand/contract, fire,
//    destroy) and two qualifiers: onGroundHit (fire on terrain contact) and
//    onSameName (fire only on contact with a shape sharing a trigger name).
//  - A trigger TARGET (joint, thruster, cannon, bomb, text) lists the source
//    names it listens to in `triggerList` (comma-separated).
//  - At play start, wireTriggers builds on each source shape's userData a
//    dispatch table of (target part index, action, slot) entries — one entry
//    per matching name token. When the source starts or stops touching
//    something, processTriggers runs the qualifying entries on their targets.
//    Everything happens synchronously inside world.Step via the contact
//    listener; there is no per-frame scan.
//
// The dispatch table lives in three parallel arrays on the shape userData
// (jointsToTrigger / actionsToTrigger / isFirstTrigger), created empty by each
// shape's Init. The parsed name tokens (triggerList / triggerList_2) are put
// there by Init too.

import type { b2World } from "../Box2D";
import { Bomb } from "../Parts/Bomb";
import { Cannon } from "../Parts/Cannon";
import { JointPart } from "../Parts/JointPart";
import type { Part } from "../Parts/Part";
import { ShapePart } from "../Parts/ShapePart";
import { TextPart } from "../Parts/TextPart";
import { Thrusters } from "../Parts/Thrusters";
import { TRIGGER_CONTRACT, TRIGGER_EXPAND, TRIGGER_FIRE, TRIGGER_ROTATECCW, TRIGGER_ROTATECW } from "../Parts/partDefaults";

/** The trigger fields of a shape's userData bag (shared with renderer / contact filter fields). */
export interface TriggerUserData {
	isSandbox?: boolean;
	triggerName?: string;
	triggerName_2?: string;
	/** Space-stripped comma tokens of triggerName (note: "".split(",") gives [""]). */
	triggerList?: string[];
	triggerList_2?: string[];
	triggerAction?: number;
	triggerAction_2?: number;
	onGroundHit?: boolean;
	onGroundHit_2?: boolean;
	onSameName?: boolean;
	onSameName_2?: boolean;
	/** Dispatch table (parallel arrays), filled by wireTriggers. */
	jointsToTrigger?: number[];
	actionsToTrigger?: number[];
	isFirstTrigger?: boolean[];
}

/**
 * Records a trigger-driven cannon fire / text display as a key event so it can
 * be replayed (the part effect itself already happened in DoTriggerAction).
 */
export type TriggerKeyInput = (key: number, up: boolean, partIndex: number) => void;

/** One slot of a source, viewed uniformly. */
interface Slot {
	name: string | undefined;
	tokens: string[] | undefined;
	onGround: boolean;
	onSameName: boolean;
}

function slotOf(ud: TriggerUserData, first: boolean): Slot {
	return first
		? { name: ud.triggerName, tokens: ud.triggerList, onGround: !!ud.onGroundHit, onSameName: !!ud.onSameName }
		: { name: ud.triggerName_2, tokens: ud.triggerList_2, onGround: !!ud.onGroundHit_2, onSameName: !!ud.onSameName_2 };
}

const hasContent = (name: string): boolean => name.replace(/[, ]/g, "") !== "";
const tokenize = (csv: string): string[] => csv.replace(/ /g, "").split(",");

/**
 * Is this part a trigger source? It needs a first-slot name, and at least one
 * slot with real content (a name made only of commas/spaces counts as empty).
 * A shape with only a second-slot name is NOT a source.
 */
function isSource(p: Part): p is ShapePart {
	return p instanceof ShapePart && !(p instanceof Cannon) && !!p.triggerName && (hasContent(p.triggerName) || hasContent(p.triggerName_2));
}

/** The name tokens a target listens to, or null if the part is not a listening target. */
function listenTokens(p: Part): string[] | null {
	const listens = p instanceof Cannon || p instanceof Bomb || p instanceof JointPart || p instanceof Thrusters || p instanceof TextPart;
	if (!listens) return null;
	const list = (p as { triggerList: string }).triggerList;
	return list !== "" ? tokenize(list) : null;
}

/**
 * Build every source's dispatch table. Call AFTER every part has been Init'd
 * (the userData bags must exist). Indices refer to `parts` (GameState.parts).
 */
export function wireTriggers(parts: Part[]): void {
	const sources = parts.filter(isSource).reverse();
	if (sources.length === 0) return;

	parts.forEach((target, targetIndex) => {
		const tokens = listenTokens(target);
		if (!tokens) return;
		for (const src of sources) {
			// A concave polygon source has several collision fixtures, each with its
			// own userData; wire all of them so a hit anywhere on the surface fires.
			for (const shape of src.GetCollisionShapes()) {
				const ud = shape.GetUserData() as TriggerUserData;
				if (!ud) continue;
				for (const token of tokens) {
					if (token === "") continue;
					// One entry per matching token per slot.
					for (const first of [true, false]) {
						const slot = slotOf(ud, first);
						const srcName = first ? src.triggerName : src.triggerName_2;
						if ((slot.tokens && slot.tokens.includes(token)) || token === srcName) {
							ud.jointsToTrigger!.push(targetIndex);
							ud.actionsToTrigger!.push(first ? src.triggerAction : src.triggerAction_2);
							ud.isFirstTrigger!.push(first);
						}
					}
				}
			}
		}
	});
}

/** Do two shapes share a trigger name (token overlap, else exact name match)? */
function sharesName(slot: Slot, other: TriggerUserData): boolean {
	const otherTokens = [other.triggerList ?? [], other.triggerList_2 ?? []];
	if (slot.tokens && slot.tokens.length > 0 && otherTokens.some((t) => t.length > 0)) {
		if (slot.tokens.some((tok) => otherTokens.some((t) => t.includes(tok)))) return true;
	}
	if (slot.name && (other.triggerName || other.triggerName_2)) {
		return slot.name === other.triggerName || slot.name === other.triggerName_2;
	}
	return false;
}

/**
 * Does a slot of `sourceUD` fire for a contact with `otherUD`?
 *  - onGroundHit slots fire on terrain;
 *  - onSameName slots fire ONLY when the other shape shares a trigger name;
 *  - otherwise any non-terrain contact fires;
 *  - a contact with no userData fires unless the slot is onSameName.
 */
export function determineTriggering(
	sourceUD: TriggerUserData,
	isFirstSlot: boolean,
	otherUD: TriggerUserData | null | undefined,
): boolean {
	const slot = slotOf(sourceUD, isFirstSlot);
	if (!otherUD) return !slot.onSameName;
	if (otherUD.isSandbox && slot.onGround) return true;
	if (slot.onSameName) return sharesName(slot, otherUD);
	return !otherUD.isSandbox;
}

const OPPOSITE: Record<number, number> = {
	[TRIGGER_ROTATECW]: TRIGGER_ROTATECCW,
	[TRIGGER_ROTATECCW]: TRIGGER_ROTATECW,
	[TRIGGER_EXPAND]: TRIGGER_CONTRACT,
	[TRIGGER_CONTRACT]: TRIGGER_EXPAND,
};

/**
 * True when entry `k` would cancel the previously fired entry `prevIdx`: same
 * target, opposite action (CW/CCW or expand/contract). Only the earlier entry
 * then applies. prevIdx -1 means nothing has fired yet.
 */
export function didPrevJointDoSimilar(prevIdx: number, k: number, jointsToTrigger: number[], actionsToTrigger: number[]): boolean {
	if (prevIdx < 0 || jointsToTrigger[prevIdx] !== jointsToTrigger[k]) return false;
	const prev = actionsToTrigger[prevIdx];
	return prev in OPPOSITE && OPPOSITE[prev] === actionsToTrigger[k];
}

/**
 * Apply one dispatch entry to its target. Returns true when the target reports
 * the trigger consumed (a destroy), so the entry should be unregistered.
 * Cannon fire / text display transitions are reported through keyInput.
 */
function applyEntry(target: Part | undefined, action: number, world: b2World, isAdd: boolean, partIndex: number, keyInput: TriggerKeyInput): boolean {
	if (
		!(target instanceof JointPart || target instanceof Bomb || target instanceof Thrusters || target instanceof Cannon || target instanceof TextPart)
	) {
		return false;
	}
	const consumed = target.DoTriggerAction(action, world, isAdd);
	if (action !== TRIGGER_FIRE || (isAdd && consumed)) return isAdd && consumed;
	if (target instanceof Cannon && !target.isDestroyed) {
		if (isAdd ? target.triggerTouches > 0 : target.triggerTouches <= 0) keyInput(target.fireKey, !isAdd, partIndex);
	} else if (target instanceof TextPart) {
		if (isAdd ? target.triggerTouches > 0 : target.triggerTouches <= 0) keyInput(target.displayKey, !isAdd, partIndex);
	}
	return false;
}

/**
 * Contact begin (isAdd) / end dispatcher. Each shape takes a turn as the
 * source; every entry that passes determineTriggering and doesn't cancel the
 * previously fired entry is applied. A consumed (destroy) entry is removed from
 * the table on contact begin, so it fires once.
 */
export function processTriggers(
	parts: Part[],
	world: b2World,
	ud1: TriggerUserData | null | undefined,
	ud2: TriggerUserData | null | undefined,
	isAdd: boolean,
	keyInput: TriggerKeyInput,
): void {
	for (const [source, other] of [
		[ud1, ud2],
		[ud2, ud1],
	] as const) {
		const targets = source?.jointsToTrigger;
		if (!source || !targets || targets.length === 0) continue;
		const actions = source.actionsToTrigger!;
		const firsts = source.isFirstTrigger!;
		let lastFired = -1;
		for (let k = 0; k < targets.length; k++) {
			if (!determineTriggering(source, firsts[k], other) || didPrevJointDoSimilar(lastFired, k, targets, actions)) continue;
			lastFired = k;
			if (applyEntry(parts[targets[k]], actions[k], world, isAdd, targets[k], keyInput)) {
				targets.splice(k, 1);
				actions.splice(k, 1);
				firsts.splice(k, 1);
				k--;
			}
		}
	}
}

/** Mirror an action horizontally: CW <-> CCW; everything else is unchanged. */
export function triggerDirectionSwitch(action: number): number {
	if (action === TRIGGER_ROTATECW) return TRIGGER_ROTATECCW;
	if (action === TRIGGER_ROTATECCW) return TRIGGER_ROTATECW;
	return action;
}
