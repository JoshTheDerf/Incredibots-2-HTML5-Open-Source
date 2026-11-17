// Box2D20Backend — engine 0 (Box2DFlash 2.0.2 TS port in src/Box2D).
//
// A THIN wrapper: every method delegates 1:1 to the existing b2World/b2Body
// calls the parts + GameCore used to make directly, so routing through the
// backend is byte-identical to the pre-seam code (same bodies, same order,
// same fixtures/userData). Near-zero overhead. This is the ONLY backend wired
// in P1.5b-1; engines 1/2 land in later sub-phases.

import { b2AABB, b2ContactListener, b2Controller, b2Segment, b2Vec2, b2World } from "../../Box2D";
import type { b2ControllerEdge, b2TimeStep } from "../../Box2D";
import type { b2Body, b2BodyDef, b2JointDef, b2Joint, b2MassData, b2Shape, b2ShapeDef, b2XForm } from "../../Box2D";
import { ContactFilter } from "../../Game/ContactFilter";
import type {
	BodyTransform,
	ContactHooks,
	ContactPointLike,
	PhysicsBackend,
	SegmentHit,
	Vec2Like,
	WaterControllerDef,
	WaterSurfaceReadback,
	WorldDef,
} from "./PhysicsBackend";
import { impulseToSpeed } from "./PhysicsBackend";
import { addSubmersion, applyFluidLoads, FluidSurface, type FluidBody, type Submersion } from "./fluid";

/**
 * Engine-0 water controller: drives a FluidSurface and applies its loads to
 * every attached body from inside b2World.Solve (via the controller hook).
 * Per-shape submerged area comes from b2Shape.ComputeSubmergedArea; a shape
 * whose userData carries a falsy isBuoyant flag (part.buoyant = false) is
 * ignored.
 */
class WaterController20 extends b2Controller {
	readonly surface: FluidSurface;

	constructor(def: WaterControllerDef) {
		super();
		this.surface = new FluidSurface(def);
	}

	public Step(step: b2TimeStep): void {
		this.surface.advance(step.dt);
		if (!this.m_bodyList) return;
		const g = this.m_world!.m_gravity;
		const waveTrain = this.surface.isWaveTrain;
		for (let edge: b2ControllerEdge | null = this.m_bodyList; edge; edge = edge.nextBody) {
			const body = edge.body!;
			const x = body.GetPosition().x;
			if (this.surface.isDisturbedAt(x)) body.WakeUp();
			// A still wave-train surface is a function of position only, so a
			// sleeping body there can be left alone. A tidal surface moves, so
			// sleeping bodies are still processed (the applied force wakes them).
			else if (waveTrain && body.IsSleeping()) continue;
			const plane = this.surface.planeAt(x);
			const normal = new b2Vec2(plane.nx, plane.ny);
			const xf = body.GetXForm();
			const total: Submersion = { area: 0, cx: 0, cy: 0 };
			const centroid = new b2Vec2();
			for (let shape = body.GetShapeList(); shape; shape = shape.GetNext()) {
				const ud = shape.GetUserData();
				if (ud && !ud.isBuoyant) continue;
				const area = shape.ComputeSubmergedArea(normal, plane.offset, xf, centroid);
				if (area > 0) addSubmersion(total, area, centroid.x, centroid.y);
			}
			applyFluidLoads(fluidBody20(body), total, this.surface.def, g.x, g.y);
		}
	}
}

/**
 * FluidBody view of a 2.0.2 body. The point velocity is computed here rather
 * than with b2Body.GetLinearVelocityFromWorldPoint, which carries the upstream
 * 2.0.2 sign/component typo that the legacy contact code depends on.
 */
function fluidBody20(body: b2Body): FluidBody {
	return {
		applyForce: (fx, fy, px, py) => body.ApplyForce(new b2Vec2(fx, fy), new b2Vec2(px, py)),
		applyTorque: (t) => body.ApplyTorque(t),
		pointVelocity: (px, py) => {
			const v = body.GetLinearVelocity();
			const w = body.GetAngularVelocity();
			const c = body.GetWorldCenter();
			return { x: v.x - w * (py - c.y), y: v.y + w * (px - c.x) };
		},
		mass: () => body.GetMass(),
		inertia: () => body.GetInertia(),
		angularVelocity: () => body.GetAngularVelocity(),
	};
}

export class Box2D20Backend implements PhysicsBackend<b2World, b2Body, b2Shape, b2Joint> {
	createWorld(def: WorldDef): b2World {
		const aabb = new b2AABB();
		aabb.lowerBound.Set(def.lowerX, def.lowerY);
		aabb.upperBound.Set(def.upperX, def.upperY);
		return new b2World(aabb, new b2Vec2(def.gravityX, def.gravityY), def.doSleep);
	}

	/** Engine 20 is pure JS — dropping the last reference is enough (see PhysicsBackend.destroyWorld). */
	destroyWorld(_world: b2World): void {}

	step(world: b2World, dt: number, iterations: number): void {
		world.Step(dt, iterations);
	}

	createBody(world: b2World, bodyDef: b2BodyDef): b2Body {
		return world.CreateBody(bodyDef);
	}

	createShape(body: b2Body, shapeDef: b2ShapeDef): b2Shape {
		return body.CreateShape(shapeDef);
	}

	destroyShape(body: b2Body, shape: b2Shape): void {
		body.DestroyShape(shape);
	}

	setMass(body: b2Body, massData: b2MassData): void {
		body.SetMass(massData);
	}

	setMassFromShapes(body: b2Body): void {
		body.SetMassFromShapes();
	}

	createJoint(world: b2World, jointDef: b2JointDef): b2Joint {
		return world.CreateJoint(jointDef);
	}

	destroyBody(world: b2World, body: b2Body): void {
		world.DestroyBody(body);
	}

	destroyJoint(world: b2World, joint: b2Joint): void {
		world.DestroyJoint(joint);
	}

	queryAABB(
		world: b2World,
		lowerX: number,
		lowerY: number,
		upperX: number,
		upperY: number,
		out: b2Shape[],
		maxCount: number,
	): number {
		const aabb = new b2AABB();
		aabb.lowerBound.Set(lowerX, lowerY);
		aabb.upperBound.Set(upperX, upperY);
		return world.Query(aabb, out, maxCount);
	}

	applyForce(body: b2Body, force: Vec2Like, point: Vec2Like): void {
		body.ApplyForce(force as b2Vec2, point as b2Vec2);
	}

	applyImpulse(body: b2Body, impulse: Vec2Like, point: Vec2Like): void {
		body.ApplyImpulse(impulse as b2Vec2, point as b2Vec2);
	}

	bodyVelocity(body: b2Body): Vec2Like {
		const v = body.GetLinearVelocity();
		return { x: v.x, y: v.y };
	}

	bodyTransform(body: b2Body): BodyTransform {
		const p = body.GetPosition();
		return { x: p.x, y: p.y, angle: body.GetAngle() };
	}

	setBodyTransform(body: b2Body, x: number, y: number, angle: number): void {
		body.SetXForm(new b2Vec2(x, y), angle);
	}

	shapeLocalCenter(shape: b2Shape): Vec2Like {
		// 2.0.2 b2CircleShape exposes GetLocalPosition(); non-circles have none.
		const s = shape as unknown as { GetLocalPosition?: () => Vec2Like };
		const p = typeof s.GetLocalPosition === "function" ? s.GetLocalPosition() : null;
		return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
	}

	forEachBody(world: b2World, cb: (body: b2Body) => void): void {
		for (let b: b2Body | null = world.GetBodyList(); b; b = b.GetNext()) cb(b);
	}

	wakeBody(body: b2Body): void {
		body.WakeUp();
	}

	bodyShapeCount(body: b2Body): number {
		return body.m_shapeCount;
	}

	bodyIsStatic(body: b2Body): boolean {
		return body.IsStatic();
	}

	shapeTestPoint(shape: b2Shape, body: b2Body, point: Vec2Like): boolean {
		// 1:1 with the pre-seam bodyAtMouse call: shape.TestPoint(body.GetXForm(), p).
		return shape.TestPoint(body.GetXForm() as b2XForm, point as b2Vec2);
	}

	shapeTestSegment(
		shape: b2Shape,
		body: b2Body,
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		maxFraction: number,
	): SegmentHit | null {
		// 1:1 with the pre-seam Bomb ray: shape.TestSegment(xf, lambda[], normal, seg, maxLambda).
		const segment = new b2Segment();
		segment.p1.Set(x1, y1);
		segment.p2.Set(x2, y2);
		const lambda: number[] = [0];
		const normal = new b2Vec2();
		const hit = shape.TestSegment(body.GetXForm() as b2XForm, lambda, normal, segment, maxFraction);
		if (!hit) return null;
		return { lambda: lambda[0], nx: normal.x, ny: normal.y };
	}

	jointAnchorA(joint: b2Joint): Vec2Like {
		const v = (joint as unknown as { GetAnchor1(): Vec2Like }).GetAnchor1();
		return { x: v.x, y: v.y };
	}

	jointAnchorB(joint: b2Joint): Vec2Like {
		const v = (joint as unknown as { GetAnchor2(): Vec2Like }).GetAnchor2();
		return { x: v.x, y: v.y };
	}

	jointBodyA(joint: b2Joint): b2Body {
		return joint.GetBody1();
	}

	jointBodyB(joint: b2Joint): b2Body {
		return joint.GetBody2();
	}

	installContactHandlers(world: b2World, hooks: ContactHooks): void {
		// Byte-identical to the pre-seam GameCore.createWorld wiring: the vendored
		// ContactFilter (honours collide/group flags) plus a b2ContactListener
		// whose Add/Remove hand the contact point straight to the shared hooks.
		// The 2.0 contact point already exposes shape1/shape2 with GetUserData(),
		// so it IS a ContactPointLike as-is.
		world.SetContactFilter(new ContactFilter());
		const listener = new b2ContactListener();
		listener.Add = (point: unknown): void => hooks.onAdd(point as ContactPointLike);
		listener.Remove = (point: unknown): void => hooks.onRemove(point as ContactPointLike);
		// Solved-contact impact report (fracturing). b2Island.Report -> Result gives
		// the world position + normalImpulse applied at each manifold point; convert
		// the impulse to a relative normal speed via the two bodies' reduced mass so
		// the fracture threshold is engine-neutral (see ContactImpact).
		if (hooks.onImpact) {
			const onImpact = hooks.onImpact;
			listener.Result = (cr: {
				shape1: b2Shape;
				shape2: b2Shape;
				position: b2Vec2;
				normalImpulse: number;
			}): void => {
				const speed = impulseToSpeed(cr.normalImpulse, cr.shape1.m_body.GetMass(), cr.shape2.m_body.GetMass());
				if (speed <= 0) return;
				onImpact({
					shape1: cr.shape1,
					shape2: cr.shape2,
					x: cr.position.x,
					y: cr.position.y,
					speed,
				});
			};
		}
		world.SetContactListener(listener);
	}

	// --- water / buoyancy ---
	createWaterController(world: b2World, def: WaterControllerDef): WaterController20 {
		const controller = new WaterController20(def);
		world.AddController(controller);
		return controller;
	}

	addWaterBody(controller: WaterController20, body: b2Body): void {
		controller.AddBody(body);
	}

	waterSurface(controller: WaterController20): WaterSurfaceReadback {
		return controller.surface.readback();
	}
}

/** The process-wide engine-0 backend singleton (stateless; safe to share). */
export const box2d20Backend = new Box2D20Backend();
