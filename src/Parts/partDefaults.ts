// Pixi/DOM-free default constants used by Parts (ShapePart, Thrusters, joints, etc).
//
// These values MUST stay in sync with ControllerGameGlobals's defaultR/G/B/O and
// min/maxDensity (and the related max*Strength/Speed fields). They are broken out
// into this standalone module so that headless/core Part code does not need to
// import ControllerGameGlobals, which transitively pulls in Resource -> pixi-sound
// (and therefore the DOM) at module-init time.
//
// ControllerGameGlobals re-exports/reads these same constants so legacy game code
// is unaffected.

// Botsmith amber (the brand accent, --bs-amber in ib-theme.css). Only NEW parts
// use it: every saved part stores its own colour.
export const DEFAULT_R = 245;
export const DEFAULT_G = 164;
export const DEFAULT_B = 58;
export const DEFAULT_O = 255;

// Material slider ranges. The original game used a 1..30 UI scale for all
// three; the ranges are WIDENED so that friction and restitution can span the
// full Box2D [0, 1] range and density goes up to 40 (which also lets imported
// IncrediBots 3 materials through unclamped). The conversion formulas are
// UNCHANGED, so every existing value converts exactly as before:
//   friction:     Box2D (f+5)/40  -> [0,1] needs f in [-5, 35]
//   restitution:  Box2D (r+8)/50  -> [0,1] needs r in [-8, 42]
//   density:      Box2D (d+5)/10  -> d in [1, 40]
export const MIN_DENSITY = 1;
export const MAX_DENSITY = 40;

// Defaults 11 / 7 are chosen so the Box2D conversion reproduces CE's hardcoded
// friction=0.4 / restitution=0.3 exactly (Util.ConvertFrictionToBox2D /
// ConvertRestitutionToBox2D).
export const MIN_FRICTION = -5;
export const MAX_FRICTION = 35;
export const DEFAULT_FRICTION = 11;
export const MIN_RESTITUTION = -8;
export const MAX_RESTITUTION = 42;
export const DEFAULT_RESTITUTION = 7;

// --- Fragility (superset / prototype) ------------------------------------
// A per-shape "how easily does this shatter" scalar. 0 == indestructible (the
// default, so existing content behaves EXACTLY as before). Higher values lower
// the collision-impact speed needed to fracture the shape into fragments (see
// src/core/fractureSystem.ts). Not an IB2/field — a new superset feature.
export const MIN_FRAGILITY = 0;
export const MAX_FRAGILITY = 10;
export const DEFAULT_FRAGILITY = 0;

// Runtime-only "collision group not yet assigned" sentinel for
// ShapePart/PrismaticJoint.m_collisionGroup (int.MIN_VALUE; never
// persisted). Shared so the parts' Init guards test the SAME value the field
// defaults to — the old code compared against Number.MIN_VALUE (5e-324) while
// the field defaulted to Number.MIN_SAFE_INTEGER, so the guard was always true
// and an unassigned part got groupIndex = -9007199254740991.
export const COLLISION_GROUP_UNSET = Number.MIN_SAFE_INTEGER;

// Trigger action enum (values are persisted). TRIGGER_NONE is the default for
// ShapePart.triggerAction / triggerAction_2; see src/core/triggers.ts.
export const TRIGGER_DESTROY = 0;
export const TRIGGER_ROTATECW = 1;
export const TRIGGER_ROTATECCW = 2;
export const TRIGGER_EXPAND = 3;
export const TRIGGER_CONTRACT = 4;
export const TRIGGER_FIRE = 5;
export const TRIGGER_NONE = 6;

// Joint / thruster slider maxima. Rotating-joint speed and piston strength go
// up to 40 and piston speed to 100 (the original cap was 30 for all); the
// IncrediBots 3 importer's unit mappings (see ib3Import.ts) stay within these.
export const MAX_RJ_STRENGTH = 30;
export const MAX_RJ_SPEED = 40;
export const MAX_SJ_STRENGTH = 40;
export const MAX_SJ_SPEED = 100;
export const MAX_THRUSTER_STRENGTH = 30;
