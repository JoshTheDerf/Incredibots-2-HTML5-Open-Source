import { b2Body, b2World } from "../Box2D";

export class IllegalOperationError extends Error {}

export class Part {
  /** Stable unique id assigned by GameCore on creation. */
  public id!: number;
  public isEnabled: boolean = true;
  public isStatic: boolean = false;
  public isEditable: boolean = true;
  public isInitted: boolean = false;
  public checkedCollisionGroup: boolean = false;
  public drawAnyway: boolean = true;
  public isSandbox: boolean = false;
  public type!: string;

  // --- Extended display/editor fields (not in the original format; persisted
  // as optional fields, functional where noted).
  /**
   * graphic/skin selector.
   * Stored + round-tripped; skin RENDERING is a follow-up, so parts currently draw
   * with the default skin regardless. Kept on Part so every part type carries it.
   */
  public graphicType: number = 0;
  /**
   * outline opacity 0..255.
   * FUNCTIONAL: Draw uses it as the outline stroke alpha (0 = invisible border).
   */
  public borderOpacity: number = 255;
  /**
   * editor lock. FUNCTIONAL: a locked part
   * can't be selected/dragged/edited in the editor. Not persisted-blocking — it's
   * an editor convenience that round-trips.
   */
  public locked: boolean = false;
  /**
   * joint/thruster "show graphic during simulation" (default true). FUNCTIONAL for joints/thrusters: when false their
   * graphic is hidden once the sim runs.
   */
  public visualInSim: boolean = true;
  /**
   * joint/thruster "scale graphic with zoom" (default false). Stored + round-tripped (render use is a follow-up).
   */
  public scaleToZoom: boolean = false;
  /**
   * Per-part cosmetic looks as "slot:sku" pairs (see src/core/partCosmetics.ts).
   * Looks-only: rendered by the UI's cosmetics layer, never read by physics.
   * Saved with the part so everyone who loads the bot sees the same looks.
   */
  public cosmetics: string = "";

  public rotateAngle!: number;
  public rotateOrientation!: number;
  public dragXOff!: number;
  public dragYOff!: number;

  protected IsEnabled(p?: Part, i?: number, a?: Array<any>): boolean {
    return this.isEnabled;
  }

  public Init(world: b2World, body: b2Body | null = null): void {
    this.isInitted = true;
  }

  public UnInit(world: b2World): void {
    this.isInitted = false;
  }

  public InsideShape(xVal: number, yVal: number, scale: number): boolean {
    throw new IllegalOperationError("abstract Part.InsideShape() called");
  }

  public Move(xVal: number, yVal: number): void {
    throw new IllegalOperationError("abstract Part.Move() called");
  }

  public RotateAround(xVal: number, yVal: number, angle: number): void {
    throw new IllegalOperationError("abstract Part.RotateAround() called");
  }

  public KeyInput(key: number, up: boolean, replay: boolean): void {
    throw new IllegalOperationError("abstract Part.KeyInput() called");
  }

  public Update(world: b2World): void {
    throw new IllegalOperationError("abstract Part.Update() called");
  }

  public GetAttachedParts(partList: Array<any> | null = null): Array<any> {
    throw new IllegalOperationError("abstract Part.GetAttachedParts() called");
  }

  public IntersectsBox(boxX: number, boxY: number, boxW: number, boxH: number): boolean {
    throw new IllegalOperationError("abstract Part.IntersectsBox() called");
  }

  public PrepareForResizing(): void {
    throw new IllegalOperationError("abstract Part.PrepareForResizing() called");
  }

  public ToString(): string {
    return (
      "isEnabled=" +
      this.isEnabled +
      ", isStatic=" +
      this.isStatic +
      ", isEditable=" +
      this.isEditable +
      ", isInitted=" +
      this.isInitted +
      ", type=" +
      this.type
    );
  }
}
