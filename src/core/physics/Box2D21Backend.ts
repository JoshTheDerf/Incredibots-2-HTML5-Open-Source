// Box2D21Backend — engine 1 (Box2DFlash 2.1alpha TS port in src/Box2D21).
//
// P1.5b-2a. Implements the PhysicsBackend seam over the FIXTURE-based 2.1a
// engine. Parts + GameCore build from the SAME plain-data b2*Def objects they
// pass to engine 0 (from src/Box2D); this adapter READS those 2.0 defs and
// mechanically translates them into 2.1a bodies/fixtures/joints. All unit
// conversions (density (v+5)/10, friction/restitution v/40, motor torque/force,
// deg->rad limits) already happened in the shared part code before the def
// reached here, so this adapter copies the converted values verbatim — it does
// NOT re-convert. The shared TS part code decides WHAT to build; this adapter
// supplies the 2.1a API calls.
//
// KEY 2.1a-vs-2.0 differences handled here:
//  - World: `new b2World(gravity, doSleep)` (no world AABB bounds; 2.1a uses a
//    dynamic tree). Step takes SEPARATE velocity/position iteration counts and
//    does not auto-clear forces, so step() clears them (2.1a convention;
//    box2d21-smoke.test.ts ClearForces after each Step).
//  - Bodies are typed (b2_staticBody/b2_dynamicBody) at creation. The 2.0 model
//    infers static-ness from a later zero-mass assignment, so createBody makes
//    every body DYNAMIC and setMass(zero) flips it static
//    (static -> SetType(static); dynamic -> ResetMassData).
//  - Shapes attach as b2Fixtures (b2FixtureDef density/friction/restitution/
//    filter/isSensor/userData) via body.CreateFixture; a b2Fixture IS the shape
//    handle S (so contact fixtures compare == a part's stored GetShape()).
//  - Fixed-joint welds need no joint object: the shared part code re-inits the
//    welded partner onto the SAME body, so createShape simply adds a second
//    fixture (a fixed joint stores no physics object; the weld IS the shared
//    body). A TRIGGERED fixed joint still arrives here as a revolute def
//    with zero limits (a locked hinge) so TRIGGER_DESTROY can break it.

import { b2Joint as b2Joint20, b2Shape as b2Shape20 } from "../../Box2D";
import type {
	b2BodyDef,
	b2CircleDef,
	b2JointDef,
	b2MassData,
	b2MouseJointDef,
	b2PolygonDef,
	b2PrismaticJointDef,
	b2RevoluteJointDef,
	b2ShapeDef,
} from "../../Box2D";
import {
	b2AABB,
	b2Body,
	b2BodyDef as b2BodyDef21,
	b2CircleShape,
	b2Controller,
	b2FixtureDef,
	b2MouseJointDef as b2MouseJointDef21,
	b2PolygonShape,
	b2PrismaticJointDef as b2PrismaticJointDef21,
	b2RayCastInput,
	b2RayCastOutput,
	b2RevoluteJointDef as b2RevoluteJointDef21,
	b2Settings as b2Settings21,
	b2Vec2,
	b2World,
} from "../../Box2D21";
import type { b2Contact, b2Fixture, b2Joint, b2MassData as b2MassData21, b2TimeStep, b2ControllerEdge } from "../../Box2D21";
import { installBox2D21Contacts } from "./Box2D21Contacts";
import type {
	BodyTransform,
	ContactHooks,
	PhysicsBackend,
	SegmentHit,
	Vec2Like,
	WaterControllerDef,
	WaterSurfaceReadback,
	WorldDef,
} from "./PhysicsBackend";
import { addSubmersion, applyFluidLoads, FluidSurface, type FluidBody, type Submersion } from "./fluid";

/**
 * Engine-1 water controller: the 2.1a counterpart of engine 0's controller
 * (same FluidSurface + force law; see Box2D20Backend.ts). Stepped by the 2.1a
 * b2World.Solve controller hook. Fixtures whose userData carries a falsy
 * isBuoyant flag are ignored.
 */
class WaterController21 extends b2Controller {
	readonly surface: FluidSurface;

	constructor(def: WaterControllerDef) {
		super();
		this.surface = new FluidSurface(def);
	}

	public Step(step: b2TimeStep): void {
		this.surface.advance(step.dt);
		if (!this.m_bodyList) return;
		const g = this.GetWorld().GetGravity();
		const waveTrain = this.surface.isWaveTrain;
		for (let edge: b2ControllerEdge | null = this.m_bodyList; edge; edge = edge.nextBody) {
			const body: b2Body = edge.body;
			const x = body.GetPosition().x;
			if (this.surface.isDisturbedAt(x)) body.SetAwake(true);
			// See Box2D20Backend's controller: only a wave-train surface is
			// static enough to leave sleeping bodies alone.
			else if (waveTrain && !body.IsAwake()) continue;
			const plane = this.surface.planeAt(x);
			const normal = new b2Vec2(plane.nx, plane.ny);
			const xf = body.GetTransform();
			const total: Submersion = { area: 0, cx: 0, cy: 0 };
			const centroid = new b2Vec2();
			for (let fixture = body.GetFixtureList(); fixture; fixture = fixture.GetNext()) {
				const ud = fixture.GetUserData();
				if (ud && !ud.isBuoyant) continue;
				const area = fixture.GetShape().ComputeSubmergedArea(normal, plane.offset, xf, centroid);
				if (area > 0) addSubmersion(total, area, centroid.x, centroid.y);
			}
			applyFluidLoads(fluidBody21(body), total, this.surface.def, g.x, g.y);
		}
	}
}

/** FluidBody view of a 2.1a body. */
function fluidBody21(body: b2Body): FluidBody {
	return {
		applyForce: (fx, fy, px, py) => body.ApplyForce(new b2Vec2(fx, fy), new b2Vec2(px, py)),
		applyTorque: (t) => body.ApplyTorque(t),
		pointVelocity: (px, py) => body.GetLinearVelocityFromWorldPoint(new b2Vec2(px, py)),
		mass: () => body.GetMass(),
		inertia: () => body.GetInertia(),
		angularVelocity: () => body.GetAngularVelocity(),
	};
}

export class Box2D21Backend implements PhysicsBackend<b2World, b2Body, b2Fixture, b2Joint> {
	createWorld(def: WorldDef): b2World {
		// Apply the sandbox's restitution combine mode (b2Settings.restitutionMixMode is
		// a global read by b2Contact when mixing restitution). 0 = RES_HIGHEST
		// (== engine 0's fixed behaviour), so a default design is unaffected.
		b2Settings21.restitutionMixMode = def.restitutionType ?? 0;
		// 2.1a b2World takes gravity + doSleep only — the world AABB bounds (used
		// by 2.0's fixed broad-phase) are obsolete; the dynamic tree grows freely.
		return new b2World(new b2Vec2(def.gravityX, def.gravityY), def.doSleep);
	}

	/** Engine 21 is pure JS — dropping the last reference is enough (see PhysicsBackend.destroyWorld). */
	destroyWorld(_world: b2World): void {}

	step(world: b2World, dt: number, iterations: number): void {
		// 2.1a splits velocity/position iterations; feed the single 2.0 count to
		// both (matches box2d21-smoke.test.ts). Clear forces after the step: 2.1a
		// does not auto-clear, and parts re-apply thruster/bomb forces each frame.
		world.Step(dt, iterations, iterations);
		world.ClearForces();
	}

	createBody(world: b2World, bodyDef: b2BodyDef): b2Body {
		const bd = new b2BodyDef21();
		bd.position.Set(bodyDef.position.x, bodyDef.position.y);
		bd.angle = bodyDef.angle;
		bd.fixedRotation = bodyDef.fixedRotation;
		bd.bullet = bodyDef.isBullet; // 2.0 isBullet -> 2.1a bullet
		// Static-ness is unknown at creation in the 2.0 model — it arrives via a
		// later setMass(zero). Create dynamic; setMass flips to static.
		bd.type = b2Body.b2_dynamicBody;
		if (bodyDef.userData != null) bd.userData = bodyDef.userData;
		return world.CreateBody(bd)!;
	}

	createShape(body: b2Body, shapeDef: b2ShapeDef): b2Fixture {
		const fd = new b2FixtureDef();
		// density/friction/restitution are ALREADY converted to Box2D units by the
		// shared part code (Util.Convert*ToBox2D) — copy verbatim, do not re-scale.
		fd.density = shapeDef.density;
		fd.friction = shapeDef.friction;
		fd.restitution = shapeDef.restitution;
		fd.isSensor = shapeDef.isSensor;
		fd.filter.categoryBits = shapeDef.filter.categoryBits;
		fd.filter.maskBits = shapeDef.filter.maskBits;
		fd.filter.groupIndex = shapeDef.filter.groupIndex;
		if (shapeDef.userData != null) fd.userData = shapeDef.userData;

		if (shapeDef.type === b2Shape20.e_circleShape) {
			// b2CircleShape(radius) + m_p = local offset.
			const cd = shapeDef as b2CircleDef;
			const circle = new b2CircleShape(cd.radius);
			circle.m_p.Set(cd.localPosition.x, cd.localPosition.y);
			fd.shape = circle;
		} else {
			// b2PolygonShape.SetAsVector(verts, count). The shared part code already
			// re-based the verts against the body origin (welded/shared bodies).
			const pd = shapeDef as b2PolygonDef;
			const poly = new b2PolygonShape();
			const verts: b2Vec2[] = [];
			for (let i = 0; i < pd.vertexCount; i++) verts.push(new b2Vec2(pd.vertices[i].x, pd.vertices[i].y));
			poly.SetAsVector(verts, pd.vertexCount);
			fd.shape = poly;
		}
		// CreateFixture auto-computes mass when density>0 AND the body is dynamic
		// (b2Body.CreateFixture); setMass/setMassFromShapes finalize below.
		const fixture = body.CreateFixture(fd)!;
		// RENDER READ-PATH SEAM: mirror the fixture's userData onto its b2Shape.
		// 2.1a stores userData on the fixture, but Draw.resolveShape unwraps a
		// fixture to its shape and reads shape.GetUserData() (outline/terrain/isBomb)
		// — 2.0.2 kept userData on the shape. Set it on the LIVE shape (b2Fixture.
		// Create COPIES def.shape, so setting fd.shape wouldn't reach this instance).
		// Without this the engine-1 renderer throws every frame ("GetUserData is not
		// a function", then null.outline once GetUserData exists), freezing the sim.
		fixture.GetShape().SetUserData(shapeDef.userData ?? null);
		return fixture;
	}

	destroyShape(body: b2Body, shape: b2Fixture): void {
		body.DestroyFixture(shape);
	}

	setMass(body: b2Body, massData: b2MassData): void {
		// The 2.0 parts call setMass only to make a body STATIC (a fresh zero-mass
		// b2MassData). 2.1a expresses that as a type change (SetType(static),
		// which zeroes mass + velocity internally). A non-zero
		// mass (not used by the current parts) is applied as-is for completeness.
		if (!massData.mass) {
			body.SetType(b2Body.b2_staticBody);
			return;
		}
		const md = massData as unknown as b2MassData21;
		body.SetMassData(md);
	}

	setMassFromShapes(body: b2Body): void {
		// 2.0 SetMassFromShapes == 2.1a ResetMassData (recompute from fixtures).
		body.ResetMassData();
	}

	createJoint(world: b2World, jointDef: b2JointDef): b2Joint {
		const type = jointDef.type;
		if (type === b2Joint20.e_revoluteJoint) {
			// The shared part code already called the
			// 2.0 def's Initialize (localAnchor1/2 + referenceAngle via the bodies'
			// GetLocalPoint/GetAngle, which the 2.1a bodies also expose) — copy the
			// computed anchors straight across (2.0 "1/2" -> 2.1a "A/B").
			const s = jointDef as b2RevoluteJointDef;
			const d = new b2RevoluteJointDef21();
			d.bodyA = s.body1 as unknown as b2Body;
			d.bodyB = s.body2 as unknown as b2Body;
			d.localAnchorA.Set(s.localAnchor1.x, s.localAnchor1.y);
			d.localAnchorB.Set(s.localAnchor2.x, s.localAnchor2.y);
			d.referenceAngle = s.referenceAngle;
			d.enableMotor = s.enableMotor;
			d.maxMotorTorque = s.maxMotorTorque;
			d.motorSpeed = s.motorSpeed;
			d.enableLimit = s.enableLimit;
			d.lowerAngle = s.lowerAngle;
			d.upperAngle = s.upperAngle;
			d.collideConnected = s.collideConnected;
			return world.CreateJoint(d);
		}
		if (type === b2Joint20.e_prismaticJoint) {
			// The shared part code's Initialize populated the anchors/axis on the
			// 2.0 def, so mirror them onto the 2.1a def (no second Initialize).
			const s = jointDef as b2PrismaticJointDef;
			const d = new b2PrismaticJointDef21();
			d.bodyA = s.body1 as unknown as b2Body;
			d.bodyB = s.body2 as unknown as b2Body;
			d.localAnchorA.Set(s.localAnchor1.x, s.localAnchor1.y);
			d.localAnchorB.Set(s.localAnchor2.x, s.localAnchor2.y);
			d.localAxisA.Set(s.localAxis1.x, s.localAxis1.y);
			d.referenceAngle = s.referenceAngle;
			d.enableMotor = s.enableMotor;
			d.maxMotorForce = s.maxMotorForce;
			d.motorSpeed = s.motorSpeed;
			d.enableLimit = s.enableLimit;
			d.lowerTranslation = s.lowerTranslation;
			d.upperTranslation = s.upperTranslation;
			d.collideConnected = s.collideConnected;
			return world.CreateJoint(d);
		}
		if (type === b2Joint20.e_mouseJoint) {
			// User-drag mouse joint. 2.1a is a soft constraint (frequencyHz +
			// dampingRatio, no timeStep) — the 2.0 def carries both, so copy them.
			const s = jointDef as b2MouseJointDef;
			const d = new b2MouseJointDef21();
			d.bodyA = s.body1 as unknown as b2Body;
			d.bodyB = s.body2 as unknown as b2Body;
			d.target.Set(s.target.x, s.target.y);
			d.maxForce = s.maxForce;
			d.frequencyHz = s.frequencyHz;
			d.dampingRatio = s.dampingRatio;
			return world.CreateJoint(d);
		}
		throw new Error(`Box2D21Backend: unsupported joint type ${type}`);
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
		out: b2Fixture[],
		maxCount: number,
	): number {
		// 2.1a QueryAABB is callback-based (fixture -> continue?); collect into
		// `out` (fixtures ARE the shape handles) until maxCount, like 2.0's
		// world.Query filling a shape array.
		const aabb = new b2AABB();
		aabb.lowerBound.Set(lowerX, lowerY);
		aabb.upperBound.Set(upperX, upperY);
		let count = 0;
		world.QueryAABB((fixture: b2Fixture): boolean => {
			if (count >= maxCount) return false;
			out[count++] = fixture;
			return true;
		}, aabb);
		return count;
	}

	applyForce(body: b2Body, force: Vec2Like, point: Vec2Like): void {
		body.ApplyForce(new b2Vec2(force.x, force.y), new b2Vec2(point.x, point.y));
	}

	applyImpulse(body: b2Body, impulse: Vec2Like, point: Vec2Like): void {
		body.ApplyImpulse(new b2Vec2(impulse.x, impulse.y), new b2Vec2(point.x, point.y));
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
		// 2.1a renamed 2.0's SetXForm; SetTransform(xf) just forwards to this.
		body.SetPositionAndAngle(new b2Vec2(x, y), angle);
	}

	shapeLocalCenter(shape: b2Fixture): Vec2Like {
		// The stored handle is the fixture; the circle's body-local centre is m_p on
		// the b2CircleShape behind it. Non-circles (polygons) have no m_p → (0,0).
		const cs = shape.GetShape() as unknown as { m_p?: Vec2Like };
		return cs && cs.m_p ? { x: cs.m_p.x, y: cs.m_p.y } : { x: 0, y: 0 };
	}

	forEachBody(world: b2World, cb: (body: b2Body) => void): void {
		for (let b: b2Body | null = world.GetBodyList(); b; b = b.GetNext()) cb(b);
	}

	wakeBody(body: b2Body): void {
		body.SetAwake(true);
	}

	bodyShapeCount(body: b2Body): number {
		return body.m_fixtureCount;
	}

	bodyIsStatic(body: b2Body): boolean {
		return body.GetType() === b2Body.b2_staticBody;
	}

	shapeTestPoint(shape: b2Fixture, _body: b2Body, point: Vec2Like): boolean {
		// b2Fixture.TestPoint reads its own body transform.
		return shape.TestPoint(new b2Vec2(point.x, point.y));
	}

	shapeTestSegment(
		shape: b2Fixture,
		_body: b2Body,
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		maxFraction: number,
	): SegmentHit | null {
		// 2.1a b2Fixture.RayCast(output, input) replaces 2.0 b2Shape.TestSegment.
		const input = new b2RayCastInput(new b2Vec2(x1, y1), new b2Vec2(x2, y2), maxFraction);
		const output = new b2RayCastOutput();
		if (!shape.RayCast(output, input)) return null;
		return { lambda: output.fraction, nx: output.normal.x, ny: output.normal.y };
	}

	jointAnchorA(joint: b2Joint): Vec2Like {
		const v = (joint as unknown as { GetAnchorA(): Vec2Like }).GetAnchorA();
		return { x: v.x, y: v.y };
	}

	jointAnchorB(joint: b2Joint): Vec2Like {
		const v = (joint as unknown as { GetAnchorB(): Vec2Like }).GetAnchorB();
		return { x: v.x, y: v.y };
	}

	jointBodyA(joint: b2Joint): b2Body {
		return joint.GetBodyA();
	}

	jointBodyB(joint: b2Joint): b2Body {
		return joint.GetBodyB();
	}

	installContactHandlers(world: b2World, hooks: ContactHooks): void {
		installBox2D21Contacts(world, hooks);
	}

	// --- water / buoyancy (stepped inside world.Step by the controller hook) ---
	createWaterController(world: b2World, def: WaterControllerDef): WaterController21 {
		const controller = new WaterController21(def);
		world.AddController(controller);
		return controller;
	}

	addWaterBody(controller: WaterController21, body: b2Body): void {
		controller.AddBody(body);
	}

	waterSurface(controller: WaterController21): WaterSurfaceReadback {
		return controller.surface.readback();
	}
}

/** Expose the concrete b2Contact type for the contact port. */
export type Box2D21Contact = b2Contact;

/** The process-wide engine-1 backend singleton (stateless; safe to share). */
export const box2d21Backend = new Box2D21Backend();
