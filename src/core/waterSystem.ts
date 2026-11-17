// Water system — turns the sandbox water settings into a physics-engine water
// controller and keeps track of which bodies are registered with it.
// Node-clean: rendering lives in src/ui/renderer/waterRenderer.ts, which reads
// the surface read-model exposed here.
//
// The surface animation and force law are engine-agnostic (core/physics/
// fluid.ts); the engine-specific parts — CREATE the controller, REGISTER a
// body, READ the surface back — route through the active PhysicsBackend.
//
// UNITS:
// - height is stored directly in WORLD units; the controller's plane offset is
//   -height with the surface normal (0,-1), so water occupies y > height (+y is
//   down). Pixel conversion happens render-side through the camera.
// - density uses the SAME scale as parts, (clamp(d, 0.1, 40) + 5) / 10, so a
//   part floats iff its density slider is below the water density slider.
// - linearDrag / angularDrag pass through unconverted.
// - heightOscSpeed is the tide PERIOD in milliseconds and tiltOscSpeed is the
//   tilt FREQUENCY in oscillations per second. With t = elapsed sim seconds:
//     tide(t) = heightOsc * sin(2*PI * 1000 * t / heightOscSpeed)
//     tilt(t) = tiltOsc   * sin(2*PI * tiltOscSpeed * t)

import type { b2Body, b2World } from "../Box2D";
import { SandboxSettings } from "../Game/SandboxSettings";
import { getPhysicsBackend } from "../Parts/partGlobals";
import type { WaterControllerDef } from "./physics";

const PI2 = Math.PI * 2;

/**
 * The 12 water settings carried on GameState.sandbox (plain-serializable
 * mirror of the SandboxSettings water fields). Field meanings/defaults are
 * documented in src/Game/SandboxSettings.ts.
 */
export interface WaterState {
	enabled: boolean;
	/** SandboxSettings.WATER_TYPE_TIDE (0) / WATER_TYPE_WAVE (1). */
	type: number;
	density: number;
	/** surface height in world units; water occupies y > height (+y down). */
	height: number;
	/** 0xRRGGBB. */
	color: number;
	/** 0-255. */
	opacity: number;
	linearDrag: number;
	angularDrag: number;
	heightOsc: number;
	/** tide period in ms. */
	heightOscSpeed: number;
	tiltOsc: number;
	/** tilt oscillations per second. */
	tiltOscSpeed: number;
}

/** Water defaults — the SandboxSettings field initializers (enabled FALSE). */
export function defaultWaterState(): WaterState {
	return waterStateFromSettings(new SandboxSettings(15, 0, 0, 0, 0));
}

/** Project a SandboxSettings' water fields into the state slice. */
export function waterStateFromSettings(s: SandboxSettings): WaterState {
	return {
		enabled: s.waterEnabled,
		type: s.waterType,
		density: s.waterDensity,
		height: s.waterHeight,
		color: s.waterColor,
		opacity: s.waterOpacity,
		linearDrag: s.waterLinearDrag,
		angularDrag: s.waterAngularDrag,
		heightOsc: s.waterHeightOsc,
		heightOscSpeed: s.waterHeightOscSpeed,
		tiltOsc: s.waterTiltOsc,
		tiltOscSpeed: s.waterTiltOscSpeed,
	};
}

/** Apply a water slice back onto a SandboxSettings (for export/serialization). */
export function applyWaterState(settings: SandboxSettings, w: WaterState): SandboxSettings {
	settings.waterEnabled = w.enabled;
	settings.waterType = w.type;
	settings.waterDensity = w.density;
	settings.waterHeight = w.height;
	settings.waterColor = w.color;
	settings.waterOpacity = w.opacity;
	settings.waterLinearDrag = w.linearDrag;
	settings.waterAngularDrag = w.angularDrag;
	settings.waterHeightOsc = w.heightOsc;
	settings.waterHeightOscSpeed = w.heightOscSpeed;
	settings.waterTiltOsc = w.tiltOsc;
	settings.waterTiltOscSpeed = w.tiltOscSpeed;
	return settings;
}

/**
 * Live water-surface read-model for the renderer, refreshed after each step
 * (GameState.water). Surface plane: dot((normalX,-1), p) = offset, i.e.
 * worldY(x) = normalX * x - offset — see waterRenderer.ts for the GetGPath /
 * GenerateGPath draw math.
 */
export interface WaterSurfaceState {
	/** current controller offset (tide-animated; -height when static). */
	offset: number;
	/** current surface normal.x (tilt); 0 = level. */
	normalX: number;
	/**
	 * live travelling waves (wave type only): centre x, amplitude, width and
	 * profile, for drawing the surface (see fluid.waveHeightAt).
	 */
	waves: { x: number; amplitude: number; width: number; fn: "sin" | "cos" }[];
}

/** Water density slider -> Box2D density: (clamp(d, 0.1, 40) + 5) / 10. */
function densityToBox2D(density: number): number {
	return (Math.max(0.1, Math.min(40, density)) + 5) / 10;
}

/**
 * Builds the water controller from the water settings, registers it on the
 * world, and tracks which bodies were added (each body at most once). One
 * instance per play; dropped with the world on reset/stop.
 */
export class WaterSystem {
	private readonly settings: WaterState;
	/**
	 * The active backend's opaque water-controller handle (engine 0: an
	 * src/Box2D controller; engine 1: an src/Box2D21 controller). Never method-
	 * called here — only passed back to the backend's addWaterBody / waterSurface.
	 */
	private controller: unknown = null;
	/** Bodies already registered with the controller. */
	private readonly added = new Set<b2Body>();

	constructor(settings: WaterState) {
		this.settings = settings;
	}

	/**
	 * Project the settings into a controller def (unit scaling and the tide
	 * closures live HERE, once, for every engine) and let the active backend
	 * build + register the engine's controller on the world.
	 */
	init(world: b2World): void {
		const s = this.settings;
		if (!s.enabled) return;
		// Tide closures — see the unit notes in the file header (t is elapsed sim
		// seconds). Only meaningful for the tide type; null for wave.
		const isWave = s.type === SandboxSettings.WATER_TYPE_WAVE;
		const heightOscMult = s.heightOscSpeed > 0 ? (PI2 * 1000) / s.heightOscSpeed : 0;
		const def: WaterControllerDef = {
			type: s.type,
			density: densityToBox2D(s.density),
			surfaceOffset: -s.height,
			linearDrag: s.linearDrag,
			angularDrag: s.angularDrag,
			tideFunc: isWave ? null : (t: number) => s.heightOsc * Math.sin(t * heightOscMult),
			normalXFunc: isWave ? null : (t: number) => s.tiltOsc * Math.sin(PI2 * s.tiltOscSpeed * t),
		};
		this.controller = getPhysicsBackend().createWaterController(world, def);
	}

	/**
	 * Register a part's body with the water controller once (welded groups
	 * share a body). Static bodies are skipped (forces on them are no-ops).
	 */
	addBody(body: b2Body | null | undefined): void {
		if (!body || this.controller == null || this.added.has(body) || getPhysicsBackend().bodyIsStatic(body)) return;
		getPhysicsBackend().addWaterBody(this.controller, body);
		this.added.add(body);
	}

	/** Current surface geometry for the renderer (GameState.water). */
	surface(): WaterSurfaceState {
		if (this.controller == null) {
			return { offset: -this.settings.height, normalX: 0, waves: [] };
		}
		return getPhysicsBackend().waterSurface(this.controller);
	}
}
