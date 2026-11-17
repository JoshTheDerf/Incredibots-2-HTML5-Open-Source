// Controller base class, backported from the Box2DFlash 2.1a controller
// framework (Box2DFlash is (c) Erin Catto and contributors, zlib licence — see
// the notice in src/Box2D21/index.ts) into this 2.0.2 tree.
//
// A controller holds a list of bodies and applies forces to them once per
// world step: b2World.AddController registers it, and b2World.Solve calls
// Step() on every registered controller before island solving. Each body keeps
// the reverse list (b2Body.m_controllerList) so b2World.DestroyBody can detach
// a destroyed body from every controller.

import type { b2Body } from "../b2Body";
import type { b2TimeStep } from "../b2TimeStep";
import type { b2World } from "../b2World";
import { b2ControllerEdge } from "./b2ControllerEdge";

export class b2Controller {
	/** the next controller in the world's controller list */
	public m_next: b2Controller | null = null;
	/** the previous controller in the world's controller list */
	public m_prev: b2Controller | null = null;

	protected m_bodyList: b2ControllerEdge | null = null;
	protected m_bodyCount: number = 0;

	public m_world: b2World | null = null;

	/** Apply the controller's forces; called at the top of b2World.Solve. */
	public Step(step: b2TimeStep): void {}

	/** Attach a body (it is linked into both this controller's and the body's lists). */
	public AddBody(body: b2Body): void {
		const edge = new b2ControllerEdge();
		edge.controller = this;
		edge.body = body;
		// Add edge to controller list.
		edge.nextBody = this.m_bodyList;
		edge.prevBody = null;
		this.m_bodyList = edge;
		if (edge.nextBody) edge.nextBody.prevBody = edge;
		this.m_bodyCount++;
		// Add edge to body list.
		edge.nextController = body.m_controllerList;
		edge.prevController = null;
		body.m_controllerList = edge;
		if (edge.nextController) edge.nextController.prevController = edge;
	}

	/** Detach a body; a no-op if it is not attached. */
	public RemoveBody(body: b2Body): void {
		let edge = body.m_controllerList;
		while (edge && edge.controller != this) edge = edge.nextController;
		if (!edge) return;
		// Remove edge from controller list.
		if (edge.prevBody) edge.prevBody.nextBody = edge.nextBody;
		if (edge.nextBody) edge.nextBody.prevBody = edge.prevBody;
		// Remove edge from body list.
		if (edge.nextController) edge.nextController.prevController = edge.prevController;
		if (edge.prevController) edge.prevController.nextController = edge.nextController;
		if (this.m_bodyList == edge) this.m_bodyList = edge.nextBody;
		if (body.m_controllerList == edge) body.m_controllerList = edge.nextController;
		this.m_bodyCount--;
	}

	/** Detach every body. */
	public Clear(): void {
		while (this.m_bodyList) {
			this.RemoveBody(this.m_bodyList.body!);
		}
	}

	public GetNext(): b2Controller | null {
		return this.m_next;
	}

	public GetWorld(): b2World | null {
		return this.m_world;
	}

	public GetBodyList(): b2ControllerEdge | null {
		return this.m_bodyList;
	}
}
