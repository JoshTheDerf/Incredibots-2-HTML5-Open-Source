export class SandboxSettings {
  public gravity: number;
  // Field NAMES are part of the save format: the settings object is written to
  // AMF with all of its public fields, so renaming one breaks existing codes.
  // Fields newer than the original IB2 format are absent on older codes and the
  // loaders guard them back to the defaults below.

  // Horizontal gravity + restitution combine mode (0 = no horizontal gravity /
  // RES_HIGHEST, i.e. classic behaviour). See GameState.SandboxState.
  public gravityX: number = 0;
  public restitutionType: number = 0;
  public size: number;
  public terrainType: number;
  public terrainTheme: number;
  public background: number;
  public backgroundR: number;
  public backgroundG: number;
  public backgroundB: number;

  // --- Water. Defaults match the values IncrediBots 3 save codes assume when
  // a field is missing, except waterEnabled, which defaults FALSE so existing
  // sandboxes stay dry until a code or the UI turns water on.
  public waterEnabled: boolean = false;
  /** WATER_TYPE_TIDE (0) or WATER_TYPE_WAVE (1). */
  public waterType: number = SandboxSettings.WATER_TYPE_TIDE;
  /** Density on the part-density slider scale (a part floats if it is less dense). */
  public waterDensity: number = 20;
  /** Surface height in world units (water occupies y > height; +y is down). */
  public waterHeight: number = 0;
  /** uint 0xRRGGBB (default pure blue). */
  public waterColor: number = 255;
  /** 0-255. */
  public waterOpacity: number = 127;
  public waterLinearDrag: number = 5;
  public waterAngularDrag: number = 2;
  /** Tide amplitude (world units). */
  public waterHeightOsc: number = 0.167;
  /** Tide period in milliseconds. */
  public waterHeightOscSpeed: number = 4000;
  /** Surface tilt amplitude (slope). */
  public waterTiltOsc: number = 0;
  /** Tilt oscillations per second. */
  public waterTiltOscSpeed: number = 1;

  // --- Physics engine selection. 0 = Box2DFlash 2.0.2 (the default, src/Box2D)
  // | 1 = Box2DFlash 2.1a (src/Box2D21) | 2 = Box2D 3.x (box2d3-wasm, falls back
  // to engine 1 while it loads). Absent on older codes -> 0. Imported
  // IncrediBots 3 designs use 1 (their bots were tuned on 2.1a).
  public physicsEngine: number = SandboxSettings.ENGINE_IB2;

  public static ENGINE_IB2: number = 0;
  public static ENGINE_IB3: number = 1;
  public static ENGINE_BOX2D3: number = 2;

  // Which sandbox GROUND geometry to build: 0 = classic IB2 platform (surface
  // at y=12), 1 = IncrediBots-3-compatible shore/island ground (surface at
  // y=-1), which imported IB3 bots need because they are positioned in that
  // coordinate frame. Absent on older codes -> 0. Kept independent of
  // physicsEngine so a design keeps its ground on any engine (the deserializers
  // also fall back to style 1 for old engine-1 saves that predate this field).
  public groundStyle: number = SandboxSettings.GROUND_STYLE_IB2;

  public static GROUND_STYLE_IB2: number = 0;
  public static GROUND_STYLE_IB3: number = 1;

  public static WATER_TYPE_TIDE: number = 0;
  public static WATER_TYPE_WAVE: number = 1;

  public static SIZE_SMALL: number = 0;
  public static SIZE_MEDIUM: number = 1;
  public static SIZE_LARGE: number = 2;
  // A fourth, larger world size (also used by IncrediBots 3 codes).
  public static SIZE_XLARGE: number = 3;

  public static TERRAIN_LAND: number = 0;
  public static TERRAIN_BOX: number = 1;
  public static TERRAIN_EMPTY: number = 2;
  // A centred platform. LAND is already a symmetric rounded platform, so ISLAND
  // reuses that geometry, but is a distinct value so imported IncrediBots 3
  // island sandboxes round-trip as island, not land.
  public static TERRAIN_ISLAND: number = 3;

  public static TERRAIN_GRASS: number = 0;
  public static TERRAIN_DIRT: number = 1;
  public static TERRAIN_SAND: number = 2;
  public static TERRAIN_ROCK: number = 3;
  public static TERRAIN_SNOW: number = 4;
  public static TERRAIN_MOON: number = 5;
  public static TERRAIN_MARS: number = 6;

  public static BACKGROUND_SKY: number = 0;
  public static BACKGROUND_SPACE: number = 1;
  public static BACKGROUND_NIGHT: number = 2;
  public static BACKGROUND_DUSK: number = 3;
  public static BACKGROUND_MARS: number = 4;
  public static BACKGROUND_SUNSET: number = 5;
  public static BACKGROUND_SOLID_COLOUR: number = 6;

  constructor(
    grav: number,
    s: number,
    type: number,
    theme: number,
    bg: number,
    r: number = 0,
    g: number = 0,
    b: number = 0
  ) {
    this.gravity = grav;
    this.size = s;
    this.terrainType = type;
    this.terrainTheme = theme;
    this.background = bg;
    this.backgroundR = r;
    this.backgroundG = g;
    this.backgroundB = b;
  }
}
