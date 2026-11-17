// Bomb part: a circle that, once its fuse burns down, fires a fan of blast rays
// that push nearby shapes away (optionally bouncing off surfaces), then either
// disappears or re-arms.
//
// WHAT ARMS THE FUSE
//  - impact:   explodeOnImpact and the bomb starts touching something new;
//  - trigger:  a trigger source named in triggerList fires (DoTriggerAction);
//  - jolt:     sensitive and the body's velocity changes sharply in one frame;
//  - nothing:  a bomb with no impact/trigger gating at all (explodeOnImpact,
//              delayAfterImpact and delayAfterTrigger all false) is armed from
//              the start.
// Once armed the fuse counts `delay` ms of sim time. delayAfterImpact /
// delayAfterTrigger = false make the respective event cut the fuse short to
// FUSE_SHORTCUT_FRAMES (the jolt path follows delayAfterImpact).
//
// THE BLAST
// Rays leave the bomb's rim at evenly spaced angles (more rays for a larger
// blast radius, never fewer than MIN_RAYS). Each ray carries a quarter of the
// bomb's force. At the nearest shape it hits, it pushes along the surface's
// inward normal with  energy * (1 - travelled / blastRadius) * |cos(incidence)|
// and loses that much energy; with `deflect` it then reflects off the surface
// and continues (up to MAX_BOUNCES legs). Forces are collected first and
// applied after the fan, so ray order never matters. A bomb hit by a blast is
// treated as impacted, which lets bombs chain.
//
// All physics access goes through the PhysicsBackend seam, so bombs work on
// every engine. Fields listed under "persisted" are saved by name (AMF writes
// public fields): do not rename them.

import { b2Body, b2Shape, b2Vec2, b2World } from "../Box2D";
import { ContactFilter } from "../Game/ContactFilter";
import { Circle } from "./Circle";
import { JointPart } from "./JointPart";
import { getPhysicsBackend } from "./partGlobals";
import { ShapePart } from "./ShapePart";
import { Thrusters } from "./Thrusters";
import { TRIGGER_NONE } from "./partDefaults";

/** Logical sim frames per second (each GameCore frame is two 1/60 s sub-steps). */
const FRAMES_PER_SECOND = 30;
/** Frames left on the fuse after an "instant" (no-delay) arming event. */
const FUSE_SHORTCUT_FRAMES = 2;
/** How long the explosion flash is shown (ms). */
const FLASH_MS = 1000;
/** Upper bound on blast candidates gathered per explosion. */
const MAX_BLAST_CANDIDATES = 1000;

/** Collision filter used to skip shapes the bomb could never touch. */
const blastFilter = new ContactFilter();

/** Contact partner identity used when the other shape carries no userData. */
const ANONYMOUS_CONTACT = {};

/** Per-shape userData fields a bomb adds (on top of the ShapePart bag). */
interface BombShapeData {
  /** Read by the renderer to draw the bomb's cross. */
  isBomb: true;
  /** Back-reference used by markBombImpact. */
  bombPart: Bomb;
  /** Set on the frame before detonation so other blasts skip this shape. */
  detonatingNextFrame: boolean;
}

interface PendingForce {
  shape: b2Shape;
  fx: number;
  fy: number;
  px: number;
  py: number;
}

export class Bomb extends Circle {
  public static MIN_RAYS = 8;
  public static MAX_BOUNCES = 5;
  public static COLOR_DEFAULT_R = 232;
  public static COLOR_DEFAULT_G = 72;
  public static COLOR_DEFAULT_B = 72;
  public static MIN_BLAST_RADIUS = 0;
  public static MAX_BLAST_RADIUS = 50;
  public static MIN_STRENGTH = 0;
  public static MAX_STRENGTH = 40;
  public static MIN_SENSITIVITY = 0;
  public static MAX_SENSITIVITY = 100;

  // --- persisted ----------------------------------------------------------
  /** Blast reach in world units (0..50). */
  public blastRadius: number;
  /** Blast strength, UI scale 0..40. */
  public strength: number = 10;
  /** Fuse length in MILLISECONDS of sim time. */
  public delay: number = 2000;
  /** A trigger arms the full fuse (true) or cuts it short (false). */
  public delayAfterTrigger: boolean = false;
  /** Arm on a new physical contact. */
  public explodeOnImpact: boolean = true;
  /** An impact/jolt arms the full fuse (true) or cuts it short (false). */
  public delayAfterImpact: boolean = true;
  /** Number of re-arms allowed when repeatable (0 = unlimited). */
  public repeat: number = 0;
  /** Re-arm after exploding instead of disappearing. */
  public repeatable: boolean = false;
  /** Arm on sharp velocity changes. */
  public sensitive: boolean = false;
  /** Jolt sensitivity 0..100 (higher = smaller jolt needed). */
  public sensitivity: number = 95;
  /** Blast rays bounce off surfaces. */
  public deflect: boolean = true;
  /** Comma-separated trigger names this bomb listens to. */
  public triggerList: string = "";

  // --- runtime (not persisted; triggerTouches is listed in the AMF3 runtime-only keys) ---
  /** Live count of firing trigger sources. */
  public triggerTouches: number = 0;
  private armed = false;
  private fuseFrames = 0;
  private fuseElapsed = 0;
  private readonly flashFrames = (FLASH_MS / 1000) * FRAMES_PER_SECOND;
  private flashElapsed = 0;
  private flashing = false;
  private gone = false;
  private explodedAt: b2Vec2 | null = null;
  private rayEnds: b2Vec2[][] = [];
  private timesRearmed = 0;
  private lastVelX = 0;
  private lastVelY = 0;
  private joltThreshold = 0;
  private reachAtStart = 0;
  /** Contact partner of the most recent impact (null after a contact ends). */
  private lastPartner: unknown = null;
  /** A new impact happened since the last Update. */
  private impactPending = false;

  constructor(x: number, y: number, rad: number, blastRadius: number = 4, checkLimits: boolean = true) {
    super(x, y, rad, checkLimits);
    this.blastRadius = Bomb.ClampBlastRadius(blastRadius);
    this.type = "Bomb";
    this.red = Bomb.COLOR_DEFAULT_R;
    this.green = Bomb.COLOR_DEFAULT_G;
    this.blue = Bomb.COLOR_DEFAULT_B;
  }

  // --- unit conversions ---------------------------------------------------
  public static ClampBlastRadius(v: number): number {
    return Math.max(Bomb.MIN_BLAST_RADIUS, Math.min(Bomb.MAX_BLAST_RADIUS, v));
  }

  /** Total blast force for a UI strength. */
  public static StrengthToBox2D(v: number): number {
    return Math.max(Bomb.MIN_STRENGTH, Math.min(Bomb.MAX_STRENGTH, v)) * 100;
  }

  /**
   * Per-frame velocity change (world units/s, either axis) that counts as a
   * jolt: (100 - sensitivity)² / 50, i.e. 200 at sensitivity 0, 0.5 at the
   * default 95, and effectively zero at 100.
   */
  public static JoltThreshold(sensitivity: number): number {
    const s = Math.max(Bomb.MIN_SENSITIVITY, Math.min(Bomb.MAX_SENSITIVITY, sensitivity));
    return Math.max(Number.MIN_VALUE, ((100 - s) * (100 - s)) / 50);
  }

  // --- copy / equality ----------------------------------------------------
  public MakeCopy(): ShapePart {
    const b = new Bomb(this.centerX, this.centerY, this.radius, this.blastRadius);
    b.density = this.density;
    b.angle = this.angle;
    b.collide = this.collide;
    b.isStatic = this.isStatic;
    b.red = this.red;
    b.green = this.green;
    b.blue = this.blue;
    b.opacity = this.opacity;
    b.outline = this.outline;
    b.terrain = this.terrain;
    b.undragable = this.undragable;
    b.strength = this.strength;
    b.triggerList = this.triggerList;
    b.delay = this.delay;
    b.delayAfterTrigger = this.delayAfterTrigger;
    b.explodeOnImpact = this.explodeOnImpact;
    b.delayAfterImpact = this.delayAfterImpact;
    b.repeat = this.repeat;
    b.repeatable = this.repeatable;
    b.sensitive = this.sensitive;
    b.sensitivity = this.sensitivity;
    b.deflect = this.deflect;
    this.CopyExtendedFieldsTo(b);
    return b;
  }

  public equals(other: ShapePart): boolean {
    return (
      other instanceof Bomb &&
      this.NumbersEqual(this.blastRadius, other.blastRadius) &&
      this.NumbersEqual(this.strength, other.strength) &&
      this.delay === other.delay &&
      this.delayAfterTrigger === other.delayAfterTrigger &&
      this.explodeOnImpact === other.explodeOnImpact &&
      this.delayAfterImpact === other.delayAfterImpact &&
      this.repeat === other.repeat &&
      this.repeatable === other.repeatable &&
      this.sensitive === other.sensitive &&
      this.NumbersEqual(this.sensitivity, other.sensitivity) &&
      this.deflect === other.deflect &&
      this.triggerList === other.triggerList &&
      super.equals(other)
    );
  }

  // --- lifecycle ----------------------------------------------------------
  public Init(world: b2World, body: b2Body | null = null): void {
    const firstInit = !this.isInitted;
    super.Init(world, body);
    if (!firstInit) return;

    this.fuseFrames = (this.delay / 1000) * FRAMES_PER_SECOND;
    this.fuseElapsed = 0;
    this.flashElapsed = this.flashFrames;
    this.flashing = false;
    this.gone = false;
    this.triggerTouches = 0;
    this.timesRearmed = 0;
    this.lastVelX = 0;
    this.lastVelY = 0;
    this.joltThreshold = Bomb.JoltThreshold(this.sensitivity);
    this.reachAtStart = Bomb.ClampBlastRadius(this.blastRadius);
    this.lastPartner = null;
    this.impactPending = false;

    const ud = this.shapeData();
    if (ud) {
      ud.isBomb = true;
      ud.bombPart = this;
      ud.detonatingNextFrame = false;
    }
    this.armed = this.startsArmed();
  }

  public UnInit(world: b2World): void {
    if (!this.isInitted) return;
    super.UnInit(world);
    this.fuseElapsed = 0;
    this.flashElapsed = 0;
    this.armed = false;
    this.triggerTouches = 0;
    this.gone = false;
    this.flashing = false;
    this.rayEnds = [];
    this.explodedAt = null;
  }

  /** A bomb with no impact or trigger gating burns its fuse from the start. */
  private startsArmed(): boolean {
    return !this.explodeOnImpact && !this.delayAfterImpact && !this.delayAfterTrigger;
  }

  private shapeData(): (Record<string, unknown> & Partial<BombShapeData>) | null {
    return this.m_shape ? (this.m_shape.GetUserData() as Record<string, unknown>) : null;
  }

  /** Arm the fuse; `shortcut` cuts the remaining fuse down to FUSE_SHORTCUT_FRAMES. */
  private arm(shortcut: boolean): void {
    this.armed = true;
    const cutTo = this.fuseFrames - FUSE_SHORTCUT_FRAMES;
    if (shortcut && this.fuseElapsed < cutTo) this.fuseElapsed = cutTo;
  }

  // --- per-frame update ---------------------------------------------------
  /** Called once per logical frame while the sim runs (not during replay playback). */
  public Update(world: b2World): void {
    if (!this.isInitted) return;
    if (!this.gone) {
      this.pollArmingEvents();
      if (this.armed) {
        if (this.fuseElapsed < this.fuseFrames) this.fuseElapsed++;
        if (this.fuseElapsed + 1 >= this.fuseFrames) {
          const ud = this.shapeData();
          if (ud) ud.detonatingNextFrame = true;
        }
        if (this.fuseElapsed >= this.fuseFrames) this.Explode(world);
      }
    }
    if (this.flashing && this.flashElapsed < this.flashFrames) {
      this.flashElapsed++;
      if (this.flashElapsed >= this.flashFrames) this.flashing = false;
    }
  }

  private pollArmingEvents(): void {
    if (!this.m_body) return;
    if (this.sensitive) {
      const v = getPhysicsBackend().bodyVelocity(this.m_body);
      const jolted = Math.abs(v.x - this.lastVelX) > this.joltThreshold || Math.abs(v.y - this.lastVelY) > this.joltThreshold;
      if (jolted) this.arm(!this.delayAfterImpact);
      this.lastVelX = v.x;
      this.lastVelY = v.y;
    }
    if (this.triggerTouches > 0) this.arm(!this.delayAfterTrigger);
    if (this.impactPending) {
      this.impactPending = false;
      if (this.explodeOnImpact) this.arm(!this.delayAfterImpact);
    }
  }

  /** Contact bookkeeping (see markBombImpact). */
  public NoteContact(partner: unknown, isAdd: boolean): void {
    if (!isAdd) {
      this.lastPartner = null;
      return;
    }
    if (partner !== this.lastPartner) {
      this.lastPartner = partner;
      this.impactPending = true;
    }
  }

  /** Being caught in another bomb's blast counts as a fresh impact. */
  private NoteBlastHit(): void {
    this.lastPartner = null;
    this.impactPending = true;
  }

  /** Trigger TARGET hook: count live trigger sources (consumed by Update). */
  public DoTriggerAction(action: number, world: b2World | null = null, isAdd: boolean = true): boolean {
    if (action === TRIGGER_NONE) return false;
    if (isAdd) this.triggerTouches++;
    else if (this.triggerTouches > 0) this.triggerTouches--;
    return false;
  }

  // --- explosion ----------------------------------------------------------
  private Explode(world: b2World): void {
    if (!this.m_body || !this.m_shape) return;
    const backend = getPhysicsBackend();
    const finalBlast = !this.repeatable || (this.repeat > 0 && this.timesRearmed >= this.repeat);

    // Blast centre: the circle's local centre through the body transform.
    const xf = backend.bodyTransform(this.m_body);
    const local = backend.shapeLocalCenter(this.m_shape);
    const c = Math.cos(xf.angle);
    const s = Math.sin(xf.angle);
    const centre = new b2Vec2(xf.x + c * local.x - s * local.y, xf.y + s * local.x + c * local.y);
    this.explodedAt = centre.Copy();
    this.flashElapsed = 0;
    this.flashing = true;

    const reach = this.reachAtStart;
    const targets = this.gatherTargets(world, centre, reach);

    if (this.repeatable) {
      const ud = this.shapeData();
      if (ud) ud.detonatingNextFrame = false;
      this.armed = this.startsArmed();
      this.fuseElapsed = 0;
      this.timesRearmed++;
    }
    if (finalBlast) this.removeFromWorld(world);

    const forces = this.castBlast(centre, reach, targets);
    for (const f of forces) {
      const body = f.shape.GetBody();
      if (body) backend.applyForce(body, new b2Vec2(f.fx, f.fy), new b2Vec2(f.px, f.py));
      const ud = f.shape.GetUserData() as Partial<BombShapeData> | null;
      if (ud && ud.bombPart && ud.bombPart !== this) ud.bombPart.NoteBlastHit();
    }

    if (finalBlast) this.gone = true;
  }

  /** Shapes within the blast square that the bomb could collide with. */
  private gatherTargets(world: b2World, centre: b2Vec2, reach: number): b2Shape[] {
    const found: b2Shape[] = new Array(MAX_BLAST_CANDIDATES);
    const n = getPhysicsBackend().queryAABB(
      world,
      centre.x - reach,
      centre.y - reach,
      centre.x + reach,
      centre.y + reach,
      found,
      MAX_BLAST_CANDIDATES,
    );
    const targets: b2Shape[] = [];
    for (let i = 0; i < n; i++) {
      const shape = found[i];
      if (shape === this.m_shape) continue;
      const ud = shape.GetUserData() as Partial<BombShapeData> | null;
      if (ud && ud.detonatingNextFrame) continue;
      if (!blastFilter.ShouldCollide(shape, this.m_shape)) continue;
      targets.push(shape);
    }
    return targets;
  }

  /**
   * Take the bomb out of the world. Attached joints and thrusters go with it;
   * if it is welded into a multi-shape body only its own shape is removed.
   */
  private removeFromWorld(world: b2World): void {
    const backend = getPhysicsBackend();
    for (const j of this.m_joints) {
      if (j instanceof JointPart && j.isEnabled) j.DestroyJointPart(world);
    }
    for (const t of this.m_thrusters) {
      if (t instanceof Thrusters && t.isEnabled) t.DestroyThruster(world);
    }
    const body = this.m_body!;
    if (backend.bodyShapeCount(body) > 1) {
      backend.destroyShape(body, this.m_shape!);
      if (!backend.bodyIsStatic(body)) backend.setMassFromShapes(body);
    } else {
      let bud = body.GetUserData() as Record<string, unknown> | null;
      if (!bud) {
        bud = {};
        body.SetUserData(bud);
      }
      if (!bud.deleted) {
        bud.deleted = true;
        backend.destroyBody(world, body);
      }
    }
    this.m_shape = null;
    this.m_body = null;
  }

  /** Fire the ray fan; returns the forces to apply and records the flash outline. */
  private castBlast(centre: b2Vec2, reach: number, targets: b2Shape[]): PendingForce[] {
    const backend = getPhysicsBackend();
    const forces: PendingForce[] = [];
    this.rayEnds = [];
    if (reach <= 0) return forces;

    const rayCount = Math.max(Bomb.MIN_RAYS, Math.ceil((128 * reach) / 10));
    const legsPerRay = this.deflect ? Bomb.MAX_BOUNCES : 1;
    const rayEnergy = Bomb.StrengthToBox2D(this.strength) / 4;
    const rimOffset = Math.max(0, this.radius - 0.1);

    for (let r = 0; r < rayCount; r++) {
      const theta = (2 * Math.PI * r) / rayCount;
      let dx = Math.cos(theta);
      let dy = Math.sin(theta);
      let ox = centre.x + dx * rimOffset;
      let oy = centre.y + dy * rimOffset;
      let energy = rayEnergy;
      let travelled = 0;
      let outline: b2Vec2 | null = null;

      for (let leg = 0; leg < legsPerRay && travelled < reach; leg++) {
        const legLength = reach - travelled;
        const ex = ox + dx * legLength;
        const ey = oy + dy * legLength;
        let bestT = 1;
        let hitShape: b2Shape | null = null;
        let nx = 0;
        let ny = 0;
        for (const shape of targets) {
          const body = shape.GetBody();
          if (!body) continue;
          const hit = backend.shapeTestSegment(shape, body, ox, oy, ex, ey, 1);
          if (hit && hit.lambda < bestT) {
            bestT = hit.lambda;
            hitShape = shape;
            nx = hit.nx;
            ny = hit.ny;
          }
        }
        if (!hitShape) {
          if (!outline) outline = new b2Vec2(ex, ey);
          break;
        }

        const hx = ox + (ex - ox) * bestT;
        const hy = oy + (ey - oy) * bestT;
        travelled += legLength * bestT;
        if (!outline) outline = new b2Vec2(hx, hy);

        // Push into the surface, scaled by distance falloff and incidence.
        const incidence = Math.abs(dx * nx + dy * ny);
        const delivered = Math.max(0, energy * (1 - travelled / reach) * incidence);
        energy -= delivered;
        forces.push({ shape: hitShape, fx: -nx * delivered, fy: -ny * delivered, px: hx, py: hy });

        // Reflect off the surface and carry on from the hit point.
        const d = dx * nx + dy * ny;
        dx -= 2 * d * nx;
        dy -= 2 * d * ny;
        ox = hx;
        oy = hy;
      }
      this.rayEnds.push([outline ?? new b2Vec2(ox + dx * (reach - travelled), oy + dy * (reach - travelled))]);
    }
    return forces;
  }

  // --- read accessors for the renderer / GameCore -------------------------
  public IsDestroyed(): boolean {
    return this.gone;
  }

  public IsExploding(): boolean {
    return this.flashing;
  }

  /** One array per blast ray holding the point where the ray first stopped. */
  public GetExplosionVectors(): b2Vec2[][] {
    return this.rayEnds;
  }

  public GetExplosionCounter(): number {
    return this.flashElapsed;
  }

  public GetExplosionDelay(): number {
    return this.flashFrames;
  }

  public GetDelayInFrames(): number {
    return this.fuseFrames;
  }

  public GetDelayCounter(): number {
    return this.fuseElapsed;
  }

  public GetLastPos(): b2Vec2 | null {
    return this.explodedAt;
  }

  public GetInitBlastRadius(): number {
    return this.reachAtStart;
  }

  public ToString(): string {
    return "Bomb: blastRadius=" + this.blastRadius + ", strength=" + this.strength + ", " + super.ToString();
  }
}

/**
 * Contact-listener hook GameCore calls on every contact add/remove: tells any
 * bomb involved who it touched, so it can arm on NEW impacts only. The other
 * shape's userData bag is the partner identity (unique per shape).
 */
export function markBombImpact(ud1: unknown, ud2: unknown, isAdd: boolean): void {
  const a = ud1 as Partial<BombShapeData> | null | undefined;
  const b = ud2 as Partial<BombShapeData> | null | undefined;
  if (a && a.bombPart) a.bombPart.NoteContact(b ?? ANONYMOUS_CONTACT, isAdd);
  if (b && b.bombPart) b.bombPart.NoteContact(a ?? ANONYMOUS_CONTACT, isAdd);
}
