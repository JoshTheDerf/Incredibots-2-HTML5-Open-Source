import {
  b2Color,
  b2Joint,
  b2Math,
  b2Settings,
  b2Shape,
  b2Vec2,
} from "../Box2D";
import { Container, Text, TextStyle } from "pixi.js";
import { Challenge } from "./Challenge"
import { ControllerGameGlobals } from "./Globals/ControllerGameGlobals"
import { b2DebugDraw } from "./Graphics/b2DebugDraw"
import { Util } from "../General/Util"
import { Main } from "../Main"
import { Bomb } from "../Parts/Bomb"
import { Cannon } from "../Parts/Cannon"
import { Circle } from "../Parts/Circle"
import { FixedJoint } from "../Parts/FixedJoint"
import { JointPart } from "../Parts/JointPart"
import { Part } from "../Parts/Part"
import { PrismaticJoint } from "../Parts/PrismaticJoint"
import { Polygon } from "../Parts/Polygon"
import { Rectangle } from "../Parts/Rectangle"
import { RevoluteJoint } from "../Parts/RevoluteJoint"
import { ShapePart } from "../Parts/ShapePart"
import { TextPart } from "../Parts/TextPart"
import { Thrusters } from "../Parts/Thrusters"
import { Triangle } from "../Parts/Triangle"

export class Draw extends b2DebugDraw {
  private static s_jointColor = new b2Color(0.8, 0.8, 0.4);
  private static s_selectedColor = new b2Color(0.4, 0.4, 0.9);
  private static s_normalColor = new b2Color(0.5, 0.5, 0.5);
  private static s_uneditableColor = new b2Color(0.6, 0.6, 0.6);
  private static s_jointCreatingColor = new b2Color(0.9, 0.4, 0.4);
  private static s_staticColor = new b2Color(0.4, 0.9, 0.4);
  private static s_staticEditableColor = new b2Color(0.6, 0.8, 0.6);
  private m_world: any = null;

  /**
   * Joint-visualization fill-alpha nudge: a shape connected to the selected joint shifts its fill
   * alpha by ±0.1 — nearly-transparent shapes get MORE opaque, everything else
   * slightly LESS — so the two connected shapes visibly "blink" vs their
   * neighbours. Applies in colour mode only (m_fillAlpha is the colour-mode fill).
   */
  private ApplyJointVizNudge(on: boolean): void {
    if (!on) return;
    if (this.m_fillAlpha < 0.1) this.m_fillAlpha += 0.1;
    else this.m_fillAlpha -= 0.1;
  }

  // Visible viewport size in the SAME (CSS-pixel) screen space b2DebugDraw's
  // on-screen culling uses (screen = world * m_drawScale - m_drawOff). The base
  // b2DebugDraw.IsPolygonOnScreen / IsCircleOnScreen hardcode the legacy Flash
  // 800x600 stage (the literal 805/605 bounds), which clips every shape past
  // ~800x600 on the responsive Vue canvas. The renderer sets these each frame to
  // the real canvas size so culling matches what's actually visible.
  public m_screenWidth: number = 800;
  public m_screenHeight: number = 600;

  /**
   * Optional render-interpolation hook. When set, the running-sim draw path
   * resolves each body's transform through it instead of body.GetXForm(),
   * letting the Vue renderer draw bodies at 30fps-step-interpolated poses on
   * faster displays. Null (the default) draws raw body transforms — the legacy
   * Pixi entry (src/index.ts) never sets it and is unaffected. The hook must
   * return a b2XForm-shaped {position, R}; bodies unknown to the interpolator
   * (e.g. cannonballs created mid-step) fall back to their raw transform
   * inside the hook itself.
   */
  public getRenderXForm: ((body: any) => any) | null = null;

  /** A body's transform for drawing: interpolated when the hook is set, raw otherwise. */
  private RenderXForm(body: any): any {
    return this.getRenderXForm ? this.getRenderXForm(body) : body.GetXForm();
  }

  /**
   * Resolve a part's stored "shape handle" to a b2Shape the geometry readers
   * (DrawShape/DrawCannon) understand. Under the IB3 (2.1a) engine that handle
   * is a b2Fixture (so runtime contact fixtures compare == GetShape()); the
   * classic (2.0) engine stores a raw b2Shape. A b2Shape carries an `m_type`
   * field; a fixture does not but exposes GetShape() — so unwrap only the
   * fixture case, leaving 2.0 shapes untouched.
   */
  private resolveShape(handle: any): any {
    return handle && handle.m_type === undefined && typeof handle.GetShape === "function"
      ? handle.GetShape()
      : handle;
  }

  /**
   * On-screen test for a polygon, overriding b2DebugDraw's 800x600-hardcoded
   * version to use the live viewport size (m_screenWidth/Height). Keeps the base
   * class's -5 / +5 screen-edge margins; a polygon is on screen if ANY vertex
   * falls inside the padded viewport (the base also short-circuits huge polygons
   * spanning the screen via the xLeft/yTop flags — preserved here verbatim).
   */
  public IsPolygonOnScreen(vertices: Array<any>, vertexCount: number): boolean {
    const right = this.m_screenWidth + 5;
    const bottom = this.m_screenHeight + 5;
    const xLeft = vertices[0].x < -5;
    const yTop = vertices[0].y < -5;
    for (let i = 0; i < vertexCount; i++) {
      const xVal = vertices[i].x * this.m_drawScale - this.m_drawXOff;
      const yVal = vertices[i].y * this.m_drawScale - this.m_drawYOff;
      if ((xVal >= -5 || !xLeft) && (xVal < right || xLeft) && (yVal >= -5 || !yTop) && (yVal < bottom || yTop))
        return true;
    }
    return false;
  }

  /** On-screen test for a circle — same live-viewport override as above. */
  public IsCircleOnScreen(center: any, radius: number): boolean {
    const right = this.m_screenWidth + 5;
    const bottom = this.m_screenHeight + 5;
    const newRadius = radius * this.m_drawScale;
    const cx = center.x * this.m_drawScale - this.m_drawXOff;
    const cy = center.y * this.m_drawScale - this.m_drawYOff;
    return cx + newRadius >= -5 && cx - newRadius < right && cy + newRadius >= -5 && cy - newRadius < bottom;
  }

  // Renderer-side ownership of the Pixi Text display objects for TextParts.
  // The headless game core (TextPart) holds only plain data; the live Pixi
  // Text objects live here and are created/updated/destroyed per-frame.
  private m_textFields: Map<TextPart, Text> = new Map();
  // Last style inputs applied to each TextPart's Text. Assigning a fresh
  // TextStyle forces Pixi to re-rasterize the text, so DrawWorld only rebuilds
  // the style when one of its inputs (size/colour/wrap width, all derived from
  // the part + m_drawScale) actually changed.
  private m_textStyleCache: Map<TextPart, { fontSize: number; fill: number; wordWrapWidth: number }> = new Map();
  // Two containers hold the text: one drawn behind the canvas (m_sprite),
  // one in front. This preserves the original z-order semantics, which placed
  // each TextPart's Text just below or just above m_canvas based on `inFront`.
  private m_textBehind: Container = new Container();
  private m_textFront: Container = new Container();
  private m_textContainersAttached: boolean = false;

  // Ensure the two text containers are attached to the display list, straddling
  // the canvas (m_sprite): behind at the canvas index, front just above it.
  private EnsureTextContainers(): void {
    var canvas: any = this.m_sprite;
    if (!canvas || !canvas.parent) return;
    var parent: any = canvas.parent;
    if (!this.m_textContainersAttached || this.m_textBehind.parent !== parent) {
      var canvasIndex: number = parent.getChildIndex(canvas);
      parent.addChildAt(this.m_textBehind, canvasIndex);
      // Re-fetch index in case insertion shifted it, then place front above canvas.
      parent.addChildAt(this.m_textFront, parent.getChildIndex(canvas) + 1);
      this.m_textContainersAttached = true;
    }
  }

  // Returns (creating if needed) the Text for a given TextPart.
  private GetTextField(part: TextPart): Text {
    var field = this.m_textFields.get(part);
    if (!field) {
      field = new Text({ text: part.text });
      field.zIndex = 0;
      this.m_textFields.set(part, field);
    }
    return field;
  }

  public DrawWorld(
    allParts: Array<Part>,
    selectedParts: Array<any>,
    world: any,
    notStarted: boolean,
    drawStatic: boolean = true,
    showJoints: boolean = true,
    showOutlines: boolean = true,
    challenge: Challenge | null = null,
    // Joint visualization: the set of shape part ids to
    // "blink" while a joint is selected — the two shapes the joint connects. The
    // renderer derives this from the current selection each frame (render-derived
    // state, NOT a flag on parts), so passing null disables it.
    highlightForJVIds: Set<number> | null = null
  ): void {
    this.m_world = world
    var i: number;
    // Selection membership is checked per part per frame below; build one Set up
    // front instead of Util.ObjectInArray's linear scan (same ==-on-objects
    // semantics as Set#has for parts).
    var selectedSet: Set<any> = new Set(selectedParts || []);
    this.m_sprite.clear();
    // Outline stroke alpha, reset each frame. Per-part borderOpacity overrides
    // it at the top of each part in the draw loops below (see Part.borderOpacity).
    this.m_alpha = 1.0;

    if (challenge && (notStarted || challenge.showConditions)) {
      for (i = 0; i < challenge.winConditions.length; i++) {
        if (challenge.winConditions[i].object == 0) {
          vertices = new Array(4);
          vertices[0] = new b2Vec2(challenge.winConditions[i].minX, challenge.winConditions[i].minY);
          vertices[1] = new b2Vec2(challenge.winConditions[i].minX, challenge.winConditions[i].maxY);
          vertices[2] = new b2Vec2(challenge.winConditions[i].maxX, challenge.winConditions[i].maxY);
          vertices[3] = new b2Vec2(challenge.winConditions[i].maxX, challenge.winConditions[i].minY);
          if (this.drawColours) this.m_fillAlpha = 0.2;
          this.DrawSolidPolygon(vertices, 4, new b2Color(0.5, 0.8, 0.5));
        } else if (challenge.winConditions[i].object < 5) {
          this.DrawSolidSegment(
            new b2Vec2(challenge.winConditions[i].minX, challenge.winConditions[i].minY),
            new b2Vec2(challenge.winConditions[i].maxX, challenge.winConditions[i].maxY),
            Draw.DarkenColour(new b2Color(0.5, 0.8, 0.5))
          );
        }
      }
      for (i = 0; i < challenge.lossConditions.length; i++) {
        if (challenge.lossConditions[i].object == 0) {
          vertices = new Array(4);
          vertices[0] = new b2Vec2(challenge.lossConditions[i].minX, challenge.lossConditions[i].minY);
          vertices[1] = new b2Vec2(challenge.lossConditions[i].minX, challenge.lossConditions[i].maxY);
          vertices[2] = new b2Vec2(challenge.lossConditions[i].maxX, challenge.lossConditions[i].maxY);
          vertices[3] = new b2Vec2(challenge.lossConditions[i].maxX, challenge.lossConditions[i].minY);
          if (this.drawColours) this.m_fillAlpha = 0.2;
          this.DrawSolidPolygon(vertices, 4, new b2Color(0.8, 0.7, 0.7));
        } else if (challenge.lossConditions[i].object < 5) {
          this.DrawSolidSegment(
            new b2Vec2(challenge.lossConditions[i].minX, challenge.lossConditions[i].minY),
            new b2Vec2(challenge.lossConditions[i].maxX, challenge.lossConditions[i].maxY),
            Draw.DarkenColour(new b2Color(0.7, 0.7, 0.8))
          );
        }
      }
    }

    if (notStarted) {
      if (this.drawColours && showOutlines) {
        for (i = 0; i < allParts.length; i++) {
          if (!allParts[i].isStatic || allParts[i].isEditable || drawStatic || allParts[i].drawAnyway) {
            if (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).terrain && (allParts[i] as ShapePart).outline) {
              var myColor = Draw.s_normalColor;
              var isHighlighted: boolean = false;
              if (this.drawColours) {
                myColor = new b2Color((allParts[i] as ShapePart).red / 255.0, (allParts[i] as ShapePart).green / 255.0, (allParts[i] as ShapePart).blue / 255.0);
                if (
                  (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).highlightForJoint) ||
                  selectedSet.has(allParts[i])
                )
                  isHighlighted = true;
              } else {
                if (!allParts[i].isEditable) myColor = Draw.s_uneditableColor;
                if (allParts[i].isStatic && allParts[i].isEditable) myColor = Draw.s_staticEditableColor;
                if (selectedSet.has(allParts[i])) myColor = Draw.s_selectedColor;
                if (allParts[i].isStatic && !allParts[i].isEditable) myColor = Draw.s_staticColor;
                if (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).highlightForJoint)
                  myColor = Draw.s_jointCreatingColor;
              }

              myColor = Draw.DarkenColour(myColor);
              if (isHighlighted) myColor = Draw.DarkenColour(myColor);
              var thickness: number = Math.max(0.1, (this.m_lineThickness * Math.pow(this.m_drawScale, 0.5)) / 8);
              if (allParts[i] instanceof Circle) {
                var circ: Circle = allParts[i] as Circle;
                this.m_fillAlpha = circ.opacity / 255.0;
                this.DrawSolidCircle(new b2Vec2(circ.centerX, circ.centerY), circ.radius + thickness * 0.8, new b2Vec2(Math.cos(circ.angle), Math.sin(circ.angle)), myColor, false, false);
              } else if (allParts[i] instanceof Rectangle) {
                var rect: Rectangle = allParts[i] as Rectangle;
                this.m_fillAlpha = rect.opacity / 255.0;
                this.DrawSolidPolygon(rect.GetVerticesForOutline(thickness), 4, myColor, false, false);
              } else if (allParts[i] instanceof Triangle) {
                var tri: Triangle = allParts[i] as Triangle;
                this.m_fillAlpha = tri.opacity / 255.0;
                this.DrawSolidPolygon(tri.GetVerticesForOutline(thickness), 3, myColor, false, false);
              } else if (allParts[i] instanceof Polygon) {
                var poly: Polygon = allParts[i] as Polygon;
                this.m_fillAlpha = poly.opacity / 255.0;
                var polyOutline: Array<any> = poly.GetTessellatedVerticesForOutline(thickness);
                this.DrawSolidPolygon(polyOutline, polyOutline.length, myColor, false, false);
              } else if (allParts[i] instanceof Cannon) {
                var ca: Cannon = allParts[i] as Cannon;
                this.m_fillAlpha = ca.opacity / 255.0;
                this.DrawSolidPolygon(ca.GetVerticesForOutline(thickness), 4, myColor, false, false);
              }
            }
          }
        }
      }
      for (i = 0; i < allParts.length; i++) {
        if (!allParts[i].isStatic || allParts[i].isEditable || drawStatic || allParts[i].drawAnyway) {
          // borderOpacity: this part's outline stroke alpha (0..255 -> 0..1).
          this.m_alpha = ((allParts[i] as { borderOpacity?: number }).borderOpacity ?? 255) / 255;
          if (allParts[i] instanceof ShapePart || allParts[i] instanceof PrismaticJoint) {
            myColor = Draw.s_normalColor;
            isHighlighted = false;
            // Joint-visualization: this shape is one of the two connected to the
            // selected joint (see ApplyJointVizNudge).
            var jvHighlight: boolean = !!(highlightForJVIds && highlightForJVIds.has(allParts[i].id));
            if (this.drawColours) {
              myColor = new b2Color((allParts[i] as ShapePart).red / 255.0, (allParts[i] as ShapePart).green / 255.0, (allParts[i] as ShapePart).blue / 255.0);

              if (
                (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).highlightForJoint) ||
                selectedSet.has(allParts[i])
              )
                isHighlighted = true;
            } else {
              if (allParts[i] instanceof JointPart) myColor = Draw.s_jointColor;
              if (!allParts[i].isEditable) myColor = Draw.s_uneditableColor;
              if (allParts[i].isStatic && allParts[i].isEditable) myColor = Draw.s_staticEditableColor;
              if (selectedSet.has(allParts[i])) myColor = Draw.s_selectedColor;
              if (allParts[i].isStatic && !allParts[i].isEditable) myColor = Draw.s_staticColor;
              if (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).highlightForJoint)
                myColor = Draw.s_jointCreatingColor;
            }

            if (allParts[i] instanceof Circle) {
              circ = allParts[i] as Circle;
              if (this.drawColours) { this.m_fillAlpha = circ.opacity / 255.0; this.ApplyJointVizNudge(jvHighlight); }
              this.DrawSolidCircle(
                new b2Vec2(circ.centerX, circ.centerY),
                circ.radius,
                new b2Vec2(Math.cos(circ.angle), Math.sin(circ.angle)),
                myColor,
                isHighlighted,
                circ.outline && (!circ.terrain || !this.drawColours) && showOutlines,
                // A Bomb is a plain circle + X-cross — no rim spokes, so reuse
                // the cannonball no-spokes path.
                circ instanceof Bomb
              );
              // Bomb (extends Circle): marked with an X-cross across the full
              // diameter, rotated 45° off the part angle (full radius at edit
              // time; it shrinks with the fuse during the sim). No blast-radius
              // preview ring is drawn.
              if (circ instanceof Bomb && circ.outline && showOutlines) {
                this.DrawBombCross(
                  new b2Vec2(circ.centerX, circ.centerY),
                  circ.radius,
                  circ.angle,
                  myColor,
                  isHighlighted
                );
              }
            } else if (allParts[i] instanceof Rectangle) {
              rect = allParts[i] as Rectangle;
              if (this.drawColours) { this.m_fillAlpha = rect.opacity / 255.0; this.ApplyJointVizNudge(jvHighlight); }
              this.DrawSolidPolygon(
                rect.GetVertices(),
                4,
                myColor,
                isHighlighted,
                rect.outline && (!rect.terrain || !this.drawColours) && showOutlines
              );
            } else if (allParts[i] instanceof Triangle) {
              tri = allParts[i] as Triangle;
              if (this.drawColours) { this.m_fillAlpha = tri.opacity / 255.0; this.ApplyJointVizNudge(jvHighlight); }
              this.DrawSolidPolygon(
                tri.GetVertices(),
                3,
                myColor,
                isHighlighted,
                tri.outline && (!tri.terrain || !this.drawColours) && showOutlines
              );
            } else if (allParts[i] instanceof Polygon) {
              poly = allParts[i] as Polygon;
              if (this.drawColours) { this.m_fillAlpha = poly.opacity / 255.0; this.ApplyJointVizNudge(jvHighlight); }
              // Dense (tessellated) ring so a curved polygon draws its béziers in
              // edit mode; == GetVertices() for a straight one. Pixi's non-zero
              // fill renders the (possibly concave) dense ring correctly.
              var polyTess: Array<any> = poly.GetTessellatedVertices();
              this.DrawSolidPolygon(
                polyTess,
                polyTess.length,
                myColor,
                isHighlighted,
                poly.outline && (!poly.terrain || !this.drawColours) && showOutlines
              );
            } else if (allParts[i] instanceof Cannon) {
              ca = allParts[i] as Cannon;
              if (this.drawColours) { this.m_fillAlpha = ca.opacity / 255.0; this.ApplyJointVizNudge(jvHighlight); }
              this.DrawSolidCannon(
                ca.GetVertices(),
                4,
                myColor,
                isHighlighted,
                ca.outline && (!ca.terrain || !this.drawColours) && showOutlines
              );
            } else if (allParts[i] instanceof PrismaticJoint) {
              var pjoint: PrismaticJoint = allParts[i] as PrismaticJoint;
              var x1: number = pjoint.anchorX - (pjoint.axis.x * pjoint.initLength) / 2;
              var y1: number = pjoint.anchorY - (pjoint.axis.y * pjoint.initLength) / 2;
              var x2: number = pjoint.anchorX + (pjoint.axis.x * pjoint.initLength) / 2;
              var y2: number = pjoint.anchorY + (pjoint.axis.y * pjoint.initLength) / 2;

              var angle: number = Math.atan2(pjoint.axis.y, pjoint.axis.x);

              if (this.drawColours) this.m_fillAlpha = pjoint.opacity / 255.0;

              verts = new Array();
              verts[0] = new b2Vec2(x1 - 0.25, y1 - 0.05);
              verts[1] = new b2Vec2(x1 + 0.25, y1 - 0.05);
              verts[2] = new b2Vec2(x1 + 0.25, y1 + 0.05);
              verts[3] = new b2Vec2(x1 - 0.25, y1 + 0.05);
              var dist: number = Math.sqrt(0.25 * 0.25 + 0.05 * 0.05);
              for (j = 0; j < 4; j++) {
                var vertAngle: number = Math.atan2(verts[j].y - y1, verts[j].x - x1);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = x1 + dist * Math.cos(vertAngle);
                verts[j].y = y1 + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);

              dist = Math.sqrt(0.2 * 0.2 + (pjoint.initLength * pjoint.initLength) / 4);
              var centerX: number =
                x1 + dist * Math.cos(Math.atan2(-pjoint.initLength / 2, -0.2) + angle + Math.PI / 2);
              var centerY: number =
                y1 + dist * Math.sin(Math.atan2(-pjoint.initLength / 2, -0.2) + angle + Math.PI / 2);
              verts[0] = new b2Vec2(x1 - 0.05, y1 - pjoint.initLength / 2);
              verts[1] = new b2Vec2(x1 + 0.05, y1 - pjoint.initLength / 2);
              verts[2] = new b2Vec2(x1 + 0.05, y1 + pjoint.initLength / 2);
              verts[3] = new b2Vec2(x1 - 0.05, y1 + pjoint.initLength / 2);
              dist = Math.sqrt(0.05 * 0.05 + (pjoint.initLength * pjoint.initLength) / 4);
              for (j = 0; j < 4; j++) {
                vertAngle = Math.atan2(verts[j].y - y1, verts[j].x - x1);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = centerX + dist * Math.cos(vertAngle);
                verts[j].y = centerY + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);

              dist = Math.sqrt(0.2 * 0.2 + (pjoint.initLength * pjoint.initLength) / 4);
              centerX = x1 + dist * Math.cos(Math.atan2(-pjoint.initLength / 2, 0.2) + angle + Math.PI / 2);
              centerY = y1 + dist * Math.sin(Math.atan2(-pjoint.initLength / 2, 0.2) + angle + Math.PI / 2);
              verts[0] = new b2Vec2(x1 - 0.05, y1 - pjoint.initLength / 2);
              verts[1] = new b2Vec2(x1 + 0.05, y1 - pjoint.initLength / 2);
              verts[2] = new b2Vec2(x1 + 0.05, y1 + pjoint.initLength / 2);
              verts[3] = new b2Vec2(x1 - 0.05, y1 + pjoint.initLength / 2);
              dist = Math.sqrt(0.05 * 0.05 + (pjoint.initLength * pjoint.initLength) / 4);
              for (j = 0; j < 4; j++) {
                vertAngle = Math.atan2(verts[j].y - y1, verts[j].x - x1);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = centerX + dist * Math.cos(vertAngle);
                verts[j].y = centerY + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);

              dist = Math.sqrt(0.15 * 0.15 + pjoint.initLength * pjoint.initLength);
              centerX = x1 + dist * Math.cos(Math.atan2(-pjoint.initLength, -0.15) + angle + Math.PI / 2);
              centerY = y1 + dist * Math.sin(Math.atan2(-pjoint.initLength, -0.15) + angle + Math.PI / 2);
              verts[0] = new b2Vec2(x1 - 0.1, y1 - 0.05);
              verts[1] = new b2Vec2(x1 + 0.1, y1 - 0.05);
              verts[2] = new b2Vec2(x1 + 0.1, y1 + 0.05);
              verts[3] = new b2Vec2(x1 - 0.1, y1 + 0.05);
              dist = Math.sqrt(0.1 * 0.1 + 0.05 * 0.05);
              for (j = 0; j < 4; j++) {
                vertAngle = Math.atan2(verts[j].y - y1, verts[j].x - x1);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = centerX + dist * Math.cos(vertAngle);
                verts[j].y = centerY + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);

              dist = Math.sqrt(0.15 * 0.15 + pjoint.initLength * pjoint.initLength);
              centerX = x1 + dist * Math.cos(Math.atan2(-pjoint.initLength, 0.15) + angle + Math.PI / 2);
              centerY = y1 + dist * Math.sin(Math.atan2(-pjoint.initLength, 0.15) + angle + Math.PI / 2);
              verts[0] = new b2Vec2(x1 - 0.1, y1 - 0.05);
              verts[1] = new b2Vec2(x1 + 0.1, y1 - 0.05);
              verts[2] = new b2Vec2(x1 + 0.1, y1 + 0.05);
              verts[3] = new b2Vec2(x1 - 0.1, y1 + 0.05);
              dist = Math.sqrt(0.1 * 0.1 + 0.05 * 0.05);
              for (j = 0; j < 4; j++) {
                vertAngle = Math.atan2(verts[j].y - y1, verts[j].x - x1);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = centerX + dist * Math.cos(vertAngle);
                verts[j].y = centerY + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);

              dist = pjoint.initLength / 2 - 0.1;
              centerX = x2 + dist * Math.cos(Math.atan2(pjoint.initLength / 2 - 0.1, 0) + angle + Math.PI / 2);
              centerY = y2 + dist * Math.sin(Math.atan2(pjoint.initLength / 2 - 0.1, 0) + angle + Math.PI / 2);
              verts[0] = new b2Vec2(x2 - 0.05, y2 - pjoint.initLength / 2);
              verts[1] = new b2Vec2(x2 + 0.05, y2 - pjoint.initLength / 2);
              verts[2] = new b2Vec2(x2 + 0.05, y2 + pjoint.initLength / 2);
              verts[3] = new b2Vec2(x2 - 0.05, y2 + pjoint.initLength / 2);
              dist = Math.sqrt(0.05 * 0.05 + (pjoint.initLength * pjoint.initLength) / 4);
              for (j = 0; j < 4; j++) {
                vertAngle = Math.atan2(verts[j].y - y2, verts[j].x - x2);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = centerX + dist * Math.cos(vertAngle);
                verts[j].y = centerY + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);

              dist = pjoint.initLength - 0.1;
              centerX = x2 + dist * Math.cos(Math.atan2(pjoint.initLength - 0.1, 0) + angle + Math.PI / 2);
              centerY = y2 + dist * Math.sin(Math.atan2(pjoint.initLength - 0.1, 0) + angle + Math.PI / 2);
              verts[0] = new b2Vec2(x2 - 0.15, y2 - 0.05);
              verts[1] = new b2Vec2(x2 + 0.15, y2 - 0.05);
              verts[2] = new b2Vec2(x2 + 0.15, y2 + 0.05);
              verts[3] = new b2Vec2(x2 - 0.15, y2 + 0.05);
              dist = Math.sqrt(0.05 * 0.05 + 0.15 * 0.15);
              for (j = 0; j < 4; j++) {
                vertAngle = Math.atan2(verts[j].y - y2, verts[j].x - x2);
                vertAngle = Util.NormalizeAngle(angle + vertAngle + Math.PI / 2);
                verts[j].x = centerX + dist * Math.cos(vertAngle);
                verts[j].y = centerY + dist * Math.sin(vertAngle);
              }
              this.DrawSolidPolygon(verts, 4, myColor, isHighlighted, pjoint.outline && showOutlines);
            }
          }
        }
      }
      if (showJoints) {
        for (i = 0; i < allParts.length; i++) {
          if (allParts[i] instanceof JointPart || allParts[i] instanceof Thrusters) {
            myColor = Draw.s_jointColor;
            if (!allParts[i].isEditable) myColor = Draw.s_uneditableColor;
            if (allParts[i].isStatic && allParts[i].isEditable) myColor = Draw.s_staticEditableColor;
            if (selectedSet.has(allParts[i])) myColor = Draw.s_selectedColor;
            if (allParts[i].isStatic && !allParts[i].isEditable) myColor = Draw.s_staticColor;
            if (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).highlightForJoint) myColor = Draw.s_jointCreatingColor;

            // scaleToZoom: FALSE (default) draws the joint/thruster marker at a
            // CONSTANT on-screen size (the *30/m_drawScale below); TRUE draws it
            // WORLD-fixed (scales with zoom). zf cancels the 30/scale factor for true.
            const zf = allParts[i].scaleToZoom ? this.m_drawScale / 30 : 1;
            if (allParts[i] instanceof FixedJoint) {
              var fjoint: FixedJoint = allParts[i] as FixedJoint;
              for (var j: number = 0; j < 2; j++) {
                var verts: Array<any> = new Array();
                verts[0] = new b2Vec2(
                  fjoint.anchorX - (0.075 * (j + 1) * 30 * zf) / this.m_drawScale,
                  fjoint.anchorY - (0.075 * (j + 1) * 30 * zf) / this.m_drawScale
                );
                verts[1] = new b2Vec2(
                  fjoint.anchorX - (0.075 * (j + 1) * 30 * zf) / this.m_drawScale,
                  fjoint.anchorY + (0.075 * (j + 1) * 30 * zf) / this.m_drawScale
                );
                verts[2] = new b2Vec2(
                  fjoint.anchorX + (0.075 * (j + 1) * 30 * zf) / this.m_drawScale,
                  fjoint.anchorY + (0.075 * (j + 1) * 30 * zf) / this.m_drawScale
                );
                verts[3] = new b2Vec2(
                  fjoint.anchorX + (0.075 * (j + 1) * 30 * zf) / this.m_drawScale,
                  fjoint.anchorY - (0.075 * (j + 1) * 30 * zf) / this.m_drawScale
                );
                this.DrawPolygon(verts, 4, myColor);
              }
            } else if (allParts[i] instanceof RevoluteJoint) {
              var rjoint: RevoluteJoint = allParts[i] as RevoluteJoint;
              this.DrawCircle(new b2Vec2(rjoint.anchorX, rjoint.anchorY), (0.075 * 30 * zf) / this.m_drawScale, myColor);
              this.DrawCircle(new b2Vec2(rjoint.anchorX, rjoint.anchorY), (0.15 * 30 * zf) / this.m_drawScale, myColor);
            } else if (allParts[i] instanceof Thrusters) {
              var t: Thrusters = allParts[i] as Thrusters;
              for (j = 0; j < 2; j++) {
                verts = new Array();
                verts[0] = new b2Vec2(
                  t.centerX + (0.2 * Math.cos(t.angle) * (j + 1) * 30 * zf) / this.m_drawScale,
                  t.centerY + (0.2 * Math.sin(t.angle) * (j + 1) * 30 * zf) / this.m_drawScale
                );
                verts[1] = new b2Vec2(
                  t.centerX + (0.1 * Math.cos(t.angle + (2 * Math.PI) / 3) * (j + 1) * 30 * zf) / this.m_drawScale,
                  t.centerY + (0.1 * Math.sin(t.angle + (2 * Math.PI) / 3) * (j + 1) * 30 * zf) / this.m_drawScale
                );
                verts[2] = new b2Vec2(
                  t.centerX + (0.1 * Math.cos(t.angle + (4 * Math.PI) / 3) * (j + 1) * 30 * zf) / this.m_drawScale,
                  t.centerY + (0.1 * Math.sin(t.angle + (4 * Math.PI) / 3) * (j + 1) * 30 * zf) / this.m_drawScale
                );
                this.DrawPolygon(verts, 3, myColor);
              }
            }
          }
        }
      }
    } else {
      var flags: number = this.GetFlags();

      var b;
      var s;
      var jnt;
      var bp;
      var xf;

      if (this.drawColours && showOutlines) {
        for (i = 0; i < allParts.length; i++) {
          if (!allParts[i].isStatic || allParts[i].isEditable || drawStatic || allParts[i].drawAnyway) {
            if (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).terrain && (allParts[i] as ShapePart).outline) {
              xf = this.RenderXForm((allParts[i] as ShapePart).GetBody());
              if (allParts[i] instanceof Cannon)
                this.DrawCannonForOutline(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  new b2Color((allParts[i] as ShapePart).red / 255.0, (allParts[i] as ShapePart).green / 255.0, (allParts[i] as ShapePart).blue / 255.0),
                  (allParts[i] as ShapePart).opacity / 255.0
                );
              else if (allParts[i] instanceof Polygon)
                this.DrawPolygonBodyForOutline(
                  allParts[i],
                  xf,
                  new b2Color(
                    (allParts[i] as Polygon).red / 255.0,
                    (allParts[i] as Polygon).green / 255.0,
                    (allParts[i] as Polygon).blue / 255.0
                  ),
                  (allParts[i] as Polygon).opacity / 255.0
                );
              else
                this.DrawShapeForOutline(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  new b2Color((allParts[i] as ShapePart).red / 255.0, (allParts[i] as ShapePart).green / 255.0, (allParts[i] as ShapePart).blue / 255.0),
                  (allParts[i] as ShapePart).opacity / 255.0
                );
            }
          }
        }
      }
      for (i = 0; i < allParts.length; i++) {
        if (!allParts[i].isStatic || allParts[i].isEditable || drawStatic || allParts[i].drawAnyway) {
          // borderOpacity: this part's outline stroke alpha (0..255 -> 0..1).
          this.m_alpha = ((allParts[i] as { borderOpacity?: number }).borderOpacity ?? 255) / 255;
          // Bomb explosion FIRST, at the bomb's own slot in the part order —
          // so every part drawn after this one occludes the blast rays.
          if (allParts[i] instanceof Bomb) {
            this.DrawBombExplosion(allParts[i] as Bomb);
          }
          // An exploded Bomb has no shape/body left (Bomb.Explode destroys
          // them mid-sim) — skip the shape pass.
          if (allParts[i] instanceof ShapePart && (allParts[i] as ShapePart).GetShape() != null) {
            xf = this.RenderXForm((allParts[i] as ShapePart).GetBody());
            if (this.drawColours) {
              if (allParts[i] instanceof Cannon)
                this.DrawCannon(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  new b2Color((allParts[i] as ShapePart).red / 255.0, (allParts[i] as ShapePart).green / 255.0, (allParts[i] as ShapePart).blue / 255.0),
                  (allParts[i] as ShapePart).opacity / 255.0,
                  showOutlines
                );
              else if (allParts[i] instanceof Polygon)
                this.DrawPolygonBody(
                  allParts[i],
                  xf,
                  new b2Color(
                    (allParts[i] as Polygon).red / 255.0,
                    (allParts[i] as Polygon).green / 255.0,
                    (allParts[i] as Polygon).blue / 255.0
                  ),
                  (allParts[i] as Polygon).opacity / 255.0,
                  showOutlines
                );
              else
                this.DrawShape(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  new b2Color((allParts[i] as ShapePart).red / 255.0, (allParts[i] as ShapePart).green / 255.0, (allParts[i] as ShapePart).blue / 255.0),
                  (allParts[i] as ShapePart).opacity / 255.0,
                  showOutlines
                );
            } else if (allParts[i].isStatic) {
              if (allParts[i] instanceof Cannon)
                this.DrawCannon(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  Draw.s_staticColor,
                  1,
                  showOutlines
                );
              else if (allParts[i] instanceof Polygon)
                this.DrawPolygonBody(
                  allParts[i],
                  xf,
                  Draw.s_staticColor,
                  1,
                  showOutlines
                );
              else
                this.DrawShape(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  Draw.s_staticColor,
                  1,
                  showOutlines
                );
            } else {
              if (allParts[i] instanceof Cannon)
                this.DrawCannon(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  Draw.s_normalColor,
                  1,
                  showOutlines
                );
              else if (allParts[i] instanceof Polygon)
                this.DrawPolygonBody(
                  allParts[i],
                  xf,
                  Draw.s_normalColor,
                  1,
                  showOutlines
                );
              else
                this.DrawShape(
                  (allParts[i] as ShapePart).GetShape(),
                  xf,
                  Draw.s_normalColor,
                  1,
                  showOutlines
                );
            }
          } else if (allParts[i] instanceof PrismaticJoint && (allParts[i] as PrismaticJoint).visualInSim) {
            // visualInSim=false hides the joint graphic during the sim (the
            // prismatic shaft is the only joint/thruster graphic drawn while running).
            const pj = allParts[i] as PrismaticJoint;
            var shapes = pj.GetShapes();
            for (j = 0; j < shapes.length; j++) {
              const f = shapes[j];
              xf = this.RenderXForm(shapes[j].GetBody());
              if (this.drawColours) {
                this.DrawShape(
                  shapes[j],
                  xf,
                  new b2Color(pj.red / 255.0, pj.green / 255.0, pj.blue / 255.0),
                  pj.opacity / 255.0,
                  showOutlines
                );
              } else if (allParts[i].isStatic) {
                this.DrawShape(shapes[j], xf, Draw.s_staticColor, 1, showOutlines);
              } else {
                this.DrawShape(shapes[j], xf, Draw.s_normalColor, 1, showOutlines);
              }
            }
          }
        }

        if (allParts[i] instanceof Cannon) {
          for (j = 0; j < (allParts[i] as Cannon).cannonballs.length; j++) {
            const cannonballBody = (allParts[i] as Cannon).cannonballs[j];
            xf = this.RenderXForm(cannonballBody);
            if (this.drawColours) {
              this.DrawShape(
                (allParts[i] as Cannon).cannonballs[j].GetShapeList(),
                xf,
                new b2Color((allParts[i] as Cannon).red / 255.0, (allParts[i] as Cannon).green / 255.0, (allParts[i] as Cannon).blue / 255.0),
                (allParts[i] as Cannon).opacity / 255.0,
                showOutlines,
                true
              );
            } else {
              this.DrawShape(
                (allParts[i] as Cannon).cannonballs[j].GetShapeList(),
                xf,
                Draw.s_normalColor,
                1,
                showOutlines,
                true
              );
            }
          }
        }

        // Bomb X-cross over the live body. During the sim the cross doubles as
        // the FUSE TIMER: once armed, its arm length shrinks from the full
        // radius to zero as the delay counter runs out. Rotates with the body.
        if (allParts[i] instanceof Bomb) {
          var bomb: Bomb = allParts[i] as Bomb;
          var bombShape = bomb.GetShape();
          var bombBody = bomb.GetBody();
          if (bombShape != null && bombBody != null && bomb.outline && showOutlines) {
            var bombXf = this.RenderXForm(bombBody);
            var bombCenter = b2Math.b2MulX(bombXf, this.resolveShape(bombShape).GetLocalPosition());
            var bombAngle: number = Util.NormalizeAngle(
              Math.atan2(bombXf.R.col1.y, bombXf.R.col1.x) + bomb.angle
            );
            var crossRadius: number =
              bomb.delay > 0 && bomb.GetDelayInFrames() > 0
                ? bomb.radius * ((bomb.GetDelayInFrames() - bomb.GetDelayCounter()) / bomb.GetDelayInFrames())
                : bomb.radius;
            var bombColor: b2Color = this.drawColours
              ? new b2Color(bomb.red / 255.0, bomb.green / 255.0, bomb.blue / 255.0)
              : bomb.isStatic
                ? Draw.s_staticColor
                : Draw.s_normalColor;
            this.DrawBombCross(bombCenter, crossRadius, bombAngle, bombColor, false);
          }
        }
      }
    }

    this.EnsureTextContainers();
    // Track which TextParts are present this frame so we can reap the Pixi Text
    // objects for any that have been removed from the world.
    var presentTextParts: Set<TextPart> = new Set();
    for (i = 0; i < allParts.length; i++) {
      if (allParts[i] instanceof TextPart) {
        var part: TextPart = allParts[i] as TextPart;
        presentTextParts.add(part);
        var textField: Text = this.GetTextField(part);
        // Keep the Text's parent container in sync with the part's inFront flag.
        var desiredContainer: Container = part.inFront ? this.m_textFront : this.m_textBehind;
        if (textField.parent !== desiredContainer) {
          if (textField.parent) textField.parent.removeChild(textField);
          desiredContainer.addChild(textField);
        }
        if (textField.text !== part.text) textField.text = part.text;
        textField.visible = notStarted || part.alwaysVisible || part.displayKeyPressed;
        textField.x = part.x * this.m_drawScale - this.m_drawXOff;
        textField.y = part.y * this.m_drawScale - this.m_drawYOff;
        // TextPart.angle (radians): rotate the text about its top-left anchor.
        textField.rotation = part.angle;
        var fontSize: number = part.scaleWithZoom ? (part.size * this.m_drawScale) / 30 : part.size;
        var fill: number = (part.red << 16) | (part.green << 8) | part.blue;
        var wordWrapWidth: number = part.w * this.m_drawScale;
        var cachedStyle = this.m_textStyleCache.get(part);
        if (
          !cachedStyle ||
          cachedStyle.fontSize !== fontSize ||
          cachedStyle.fill !== fill ||
          cachedStyle.wordWrapWidth !== wordWrapWidth
        ) {
          var format: TextStyle = new TextStyle();
          format.fontSize = fontSize;
          format.fill = fill;
          format.fontFamily = Main.GLOBAL_FONT;
          format.breakWords = true
          format.wordWrap = true
          format.wordWrapWidth = wordWrapWidth
          textField.style = format;
          this.m_textStyleCache.set(part, { fontSize, fill, wordWrapWidth });
        }
        if (notStarted) {
          var selected: boolean = selectedSet.has(allParts[i]);
          var color = selected ? new b2Color(1, 1, 1) : new b2Color(0.1, 0.1, 0.1);
          var vertices: Array<any> = new Array();
          vertices[0] = new b2Vec2(part.x, part.y);
          vertices[1] = new b2Vec2(part.x + part.w, part.y);
          vertices[2] = new b2Vec2(part.x + part.w, part.y + part.h);
          vertices[3] = new b2Vec2(part.x, part.y + part.h);
          this.DrawPolygon(vertices, 4, color);
          var newVerts: Array<any> = new Array();
          for (j = 0; j < 4; j++) {
            newVerts[0] = new b2Vec2(vertices[j].x - 4 / this.m_drawScale, vertices[j].y - 4 / this.m_drawScale);
            newVerts[1] = new b2Vec2(vertices[j].x - 4 / this.m_drawScale, vertices[j].y + 4 / this.m_drawScale);
            newVerts[2] = new b2Vec2(vertices[j].x + 4 / this.m_drawScale, vertices[j].y + 4 / this.m_drawScale);
            newVerts[3] = new b2Vec2(vertices[j].x + 4 / this.m_drawScale, vertices[j].y - 4 / this.m_drawScale);
            this.DrawPolygon(newVerts, 4, color);
          }
        }
      }
    }

    // Reap Pixi Text objects for TextParts no longer present in the world.
    this.m_textFields.forEach((field, part) => {
      if (!presentTextParts.has(part)) {
        if (field.parent) field.parent.removeChild(field);
        field.destroy();
        this.m_textFields.delete(part);
        this.m_textStyleCache.delete(part);
      }
    });
  }

  // Renderer-side API for z-order changes previously done by mutating the
  // display list directly. Draw's per-frame sync already honors `part.inFront`,
  // so callers only need to flip the flag; this keeps the container assignment
  // immediate rather than waiting for the next frame.
  public setTextInFront(part: TextPart, inFront: boolean): void {
    var field = this.m_textFields.get(part);
    if (!field) return;
    var desiredContainer: Container = inFront ? this.m_textFront : this.m_textBehind;
    if (field.parent !== desiredContainer) {
      if (field.parent) field.parent.removeChild(field);
      desiredContainer.addChild(field);
    }
  }

  // Hide a TextPart's Text immediately (used when a part is deleted before the
  // next frame reaps it).
  public hideText(part: TextPart): void {
    var field = this.m_textFields.get(part);
    if (field) field.visible = false;
  }

  public DrawJoint(joint: any): void {
    var b1 = joint.GetBody1();
    var b2 = joint.GetBody2();
    var xf1 = b1.GetXForm();
    var xf2 = b2.GetXForm();
    var x1 = xf1.position;
    var x2 = xf2.position;
    var p1 = joint.GetAnchor1();
    var p2 = joint.GetAnchor2();

    var color = Draw.s_jointColor;

    switch (joint.GetType()) {
      case b2Joint.e_revoluteJoint:
        this.DrawCircle(joint.GetAnchor1(), (0.05 * 30) / this.m_drawScale, color);
        this.DrawCircle(joint.GetAnchor1(), (0.1 * 30) / this.m_drawScale, color);
        break;

      case b2Joint.e_prismaticJoint:
        var end1 = new b2Vec2();
        var end2 = new b2Vec2();
        joint.GetBody1().GetWorldPoint(joint.GetUserData().localPoint1, end1);
        joint.GetBody2().GetWorldPoint(joint.GetUserData().localPoint2, end2);
        this.DrawSegment(end1, end2, color);
        var midPoint = Util.Midpoint(end1, end2);
        this.DrawCircle(midPoint, (0.05 * 30) / this.m_drawScale, color);
        this.DrawCircle(midPoint, (0.1 * 30) / this.m_drawScale, color);
        break;

      case b2Joint.e_mouseJoint:
        this.DrawSegment(p1, p2, color);
        break;

      default:
        if (b1 != this.m_world.m_groundBody) {
          this.DrawSegment(x1, p1, color);
        }
        if (b2 != this.m_world.m_groundBody) {
          this.DrawSegment(x2, p2, color);
        }
        this.DrawSegment(p1, p2, color);
    }
  }

  public DrawShape(
    shape: any,
    xf: any,
    color: any,
    alpha: number,
    showOutlines: boolean = true,
    cannonball: boolean = false
  ): void {
    shape = this.resolveShape(shape);
    switch (shape.m_type) {
      case b2Shape.e_circleShape:
        {
          var circle = shape;

          const center = b2Math.b2MulX(xf, circle.GetLocalPosition());
          var radius: number = circle.GetRadius();
          var axis = xf.R.col1;

          if (this.drawColours) this.m_fillAlpha = alpha;
          this.DrawSolidCircle(
            center,
            radius,
            axis,
            color,
            false,
            circle.GetUserData().outline && (!this.drawColours || !circle.GetUserData().terrain) && showOutlines,
            // Bombs draw as a plain circle (no rim spokes) + X-cross; the cross
            // is added by the caller.
            cannonball || !!circle.GetUserData().isBomb
          );
        }
        break;

      case b2Shape.e_polygonShape:
        {
          var i: number;
          var poly = shape;
          var vertexCount: number = poly.GetVertexCount();
          var localVertices: Array<any> = poly.GetVertices();

          var vertices: Array<any> = new Array(b2Settings.b2_maxPolygonVertices);

          for (i = 0; i < vertexCount; ++i) {
            vertices[i] = b2Math.b2MulX(xf, localVertices[i]);
          }
          if (this.drawColours) this.m_fillAlpha = alpha;
          this.DrawSolidPolygon(
            vertices,
            vertexCount,
            color,
            false,
            poly.GetUserData().outline && (!this.drawColours || !poly.GetUserData().terrain) && showOutlines
          );
        }
        break;
    }
  }

  /**
   * Draw a Polygon PART's body during the sim from its own (possibly CONCAVE)
   * body-local outline, transformed by the live body xform — instead of
   * DrawShape, which reads a single b2 shape and so would draw only ONE of a
   * concave polygon's triangulated collision fixtures. DrawSolidPolygon's
   * non-zero fill renders the concave ring correctly; interpolation is preserved
   * because it reuses the same RenderXForm-derived `xf`. Equivalent to DrawShape
   * for a convex polygon (one shape == the whole outline), so all polygons take
   * this path uniformly. Reads outline/terrain from the part (Polygon.outline).
   */
  public DrawPolygonBody(
    poly: any,
    xf: any,
    color: any,
    alpha: number,
    showOutlines: boolean = true
  ): void {
    var local: Array<any> = poly.GetLocalVertices();
    var n: number = local.length;
    if (n < 3) return;
    var vertices: Array<any> = new Array(n);
    for (var i: number = 0; i < n; ++i) vertices[i] = b2Math.b2MulX(xf, local[i]);
    if (this.drawColours) this.m_fillAlpha = alpha;
    this.DrawSolidPolygon(
      vertices,
      n,
      color,
      false,
      poly.outline && (!this.drawColours || !poly.terrain) && showOutlines
    );
  }

  /** DrawShapeForOutline's counterpart for a concave-capable Polygon part. */
  public DrawPolygonBodyForOutline(poly: any, xf: any, color: any, alpha: number): void {
    color = Draw.DarkenColour(color);
    var thickness: number = Math.max(0.1, (this.m_lineThickness * Math.pow(this.m_drawScale, 0.5)) / 8);
    var local: Array<any> = poly.GetLocalVertices();
    var n: number = local.length;
    if (n < 3) return;
    var vertices: Array<any> = new Array(n);
    for (var i: number = 0; i < n; ++i) vertices[i] = b2Math.b2MulX(xf, local[i]);
    vertices = ShapePart.GetOutlineVertices(vertices, n, thickness);
    if (this.drawColours) this.m_fillAlpha = alpha;
    this.DrawSolidPolygon(vertices, n, color, false, false);
  }

  public DrawCannon(
    shape: any,
    xf: any,
    color: any,
    alpha: number,
    showOutlines: boolean = true
  ): void {
    shape = this.resolveShape(shape);
    var poly = shape;

    // Reorganize vertices from Box2D defaults so that cannon points the correct direction.
    var localVertices: Array<any> = poly.GetVertices();
    var vertices: Array<any> = new Array();

    for (var i: number = 0; i < 4; ++i) {
      vertices[i] = b2Math.b2MulX(xf, localVertices[i]);
    }

    if (this.drawColours) this.m_fillAlpha = alpha;
    this.DrawSolidCannon(
      vertices,
      4,
      color,
      false,
      poly.GetUserData().outline && (!this.drawColours || !poly.GetUserData().terrain) && showOutlines
    );
  }

  /**
   * Bomb marking: a crosshair aligned with the part plus a fuse ring. The
   * crosshair arms reach `crossRadius`; callers pass the full radius at edit
   * time and a shrinking radius while the fuse burns, so the marking doubles
   * as the fuse timer (the ring's arc shows the same fraction).
   */
  public DrawBombCross(
    center: b2Vec2,
    crossRadius: number,
    angle: number,
    color: b2Color,
    isHighlighted: boolean = false
  ): void {
    if (crossRadius <= 0) return;
    const s = this.m_drawScale;
    const cx = center.x * s - this.m_drawXOff;
    const cy = center.y * s - this.m_drawYOff;
    const arm = crossRadius * s * 0.8;
    const ink = this.drawColours
      ? Util.b2ColorToHex(isHighlighted ? Draw.DarkenColour(Draw.DarkenColour(color)) : Draw.DarkenColour(color))
      : Util.b2ColorToHex(color);
    const width = this.OutlineWidth();
    for (const a of [angle, angle + Math.PI / 2]) {
      const dx = Math.cos(a) * arm;
      const dy = Math.sin(a) * arm;
      this.m_sprite.moveTo(cx - dx, cy - dy).lineTo(cx + dx, cy + dy);
    }
    this.m_sprite.stroke({ width, color: ink, alpha: this.m_alpha });
    // Fuse ring: a small arc whose sweep is proportional to the crosshair size.
    const ringR = Math.max(width * 2, crossRadius * s * 0.35);
    this.m_sprite.circle(cx, cy, ringR).stroke({ width: Math.max(1, width * 0.75), color: ink, alpha: this.m_alpha });
  }

  /**
   * Bomb explosion flash, drawn at the bomb's slot in the part pass (before the
   * body) so parts drawn later hide the parts of the blast behind them.
   *
   * The blast silhouette is the polygon through every blast-ray hit point,
   * ordered by angle around the blast centre. Over the flash it eases outward
   * and fades; a hot core and an expanding shockwave ring sit on top. Colour
   * follows the bomb's own colour (grey when colours are off).
   */
  public DrawBombExplosion(bomb: Bomb): void {
    if (!bomb.IsExploding()) return;
    const origin = bomb.GetLastPos();
    const frames = bomb.GetExplosionDelay();
    const elapsed = bomb.GetExplosionCounter();
    if (origin == null || frames <= 0 || elapsed >= frames) return;
    const rays: b2Vec2[][] = bomb.GetExplosionVectors();
    if (rays == null || rays.length == 0) return;

    const t = elapsed / frames; // 0 -> 1 over the flash
    const strength = 1 - t * t * (3 - 2 * t); // smooth fade-out
    const push = 0.6 * Math.sqrt(t); // world units the silhouette swells by
    const reach = bomb.radius + bomb.GetInitBlastRadius() + push;
    if (!this.IsCircleOnScreen(origin, reach)) return;

    const pts: { a: number; d: number }[] = [];
    for (const ray of rays) {
      for (const p of ray) {
        const dx = p.x - origin.x;
        const dy = p.y - origin.y;
        pts.push({ a: Math.atan2(dy, dx), d: Math.hypot(dx, dy) + push });
      }
    }
    if (pts.length < 3) return;
    pts.sort((u, v) => u.a - v.a);

    const s = this.m_drawScale;
    const ox = origin.x * s - this.m_drawXOff;
    const oy = origin.y * s - this.m_drawYOff;
    const [tr, tg, tb] = this.drawColours ? [bomb.red / 255, bomb.green / 255, bomb.blue / 255] : [0.5, 0.5, 0.5];
    const opacity = this.drawColours ? bomb.opacity / 255 : 1;
    // Blend the bomb colour toward warm white for the flash.
    const warm = (c: number, w: number) => Math.min(1, c * (1 - w) + w);
    const flash = new b2Color(warm(tr, 0.55), warm(tg, 0.45), warm(tb, 0.25));

    const outline: number[] = [];
    for (const p of pts) outline.push(ox + Math.cos(p.a) * p.d * s, oy + Math.sin(p.a) * p.d * s);
    this.m_sprite.poly(outline).fill({ color: Util.b2ColorToHex(flash), alpha: 0.55 * strength * opacity });

    const core = Math.max(2, bomb.radius * s * (1.2 + t));
    this.m_sprite.circle(ox, oy, core).fill({ color: 0xfff6dc, alpha: 0.85 * strength * opacity });

    const ring = (bomb.radius + bomb.GetInitBlastRadius() * Math.sqrt(t)) * s;
    this.m_sprite.circle(ox, oy, ring).stroke({ width: Math.max(1, s * 0.12 * strength), color: Util.b2ColorToHex(flash), alpha: 0.7 * strength * opacity });
  }

  public DrawShapeForOutline(shape: any, xf: any, color: any, alpha: number): void {
    shape = this.resolveShape(shape);
    color = Draw.DarkenColour(color);
    var thickness: number = Math.max(0.1, (this.m_lineThickness * Math.pow(this.m_drawScale, 0.5)) / 8);

    switch (shape.m_type) {
      case b2Shape.e_circleShape:
        {
          var circle = shape;

					var center = b2Math.b2MulX(xf, circle.GetLocalPosition());
          var radius: number = circle.GetRadius() + thickness;
          var axis = xf.R.col1;

          if (this.drawColours) this.m_fillAlpha = alpha;
          this.DrawSolidCircle(center, radius, axis, color, false, false);
        }
        break;

      case b2Shape.e_polygonShape:
        {
          var i: number;
          var poly = shape;
          var vertexCount: number = poly.GetVertexCount();
          var localVertices: Array<any> = poly.GetVertices();

          var vertices: Array<any> = new Array(b2Settings.b2_maxPolygonVertices);

          for (i = 0; i < vertexCount; ++i) {
            vertices[i] = b2Math.b2MulX(xf, localVertices[i]);
          }
          vertices = ShapePart.GetOutlineVertices(vertices, vertexCount, thickness);
          if (this.drawColours) this.m_fillAlpha = alpha;
          this.DrawSolidPolygon(vertices, vertexCount, color, false, false);
        }
        break;
    }
  }

  public DrawCannonForOutline(shape: any, xf: any, color: any, alpha: number): void {
    shape = this.resolveShape(shape);
    color = Draw.DarkenColour(color);
    var thickness: number = Math.max(0.1, (this.m_lineThickness * Math.pow(this.m_drawScale, 0.5)) / 8);

    var poly = shape;
    var localVertices: Array<any> = poly.GetVertices();
    var vertices: Array<any> = new Array(b2Settings.b2_maxPolygonVertices);

    for (var i: number = 0; i < 4; ++i) {
      vertices[i] = b2Math.b2MulX(xf, localVertices[i]);
    }
    vertices = ShapePart.GetOutlineVertices(vertices, 4, thickness);
    if (this.drawColours) this.m_fillAlpha = alpha;
    this.DrawSolidCannon(vertices, 4, color, false, false);
  }

  public DrawTempShape(
    creatingItem: number,
    actionStep: number,
    firstClickX: number,
    firstClickY: number,
    secondClickX: number,
    secondClickY: number,
    mouseX: number,
    mouseY: number
  ): void {
    var vertices: Array<any>;
    if (this.drawColours) this.m_fillAlpha = 1;
    else this.m_fillAlpha = 0.5;
    if (creatingItem == ControllerGameGlobals.NEW_CIRCLE && actionStep == 1) {
      var rad: number = Util.GetDist(firstClickX, firstClickY, mouseX, mouseY);
      if (rad < Circle.MIN_RADIUS) rad = Circle.MIN_RADIUS;
      if (rad > Circle.MAX_RADIUS) rad = Circle.MAX_RADIUS;
      if (this.drawColours) this.m_fillAlpha = ControllerGameGlobals.defaultO / 255.0;
      this.DrawSolidCircle(new b2Vec2(firstClickX, firstClickY), rad, new b2Vec2((mouseX - firstClickX) / rad, (mouseY - firstClickY) / rad), (this.drawColours ? new b2Color(ControllerGameGlobals.defaultR / 255.0, ControllerGameGlobals.defaultG / 255.0, ControllerGameGlobals.defaultB / 255.0) : Draw.s_selectedColor));
    } else if (creatingItem == ControllerGameGlobals.NEW_RECT && actionStep == 1) {
      var w: number = mouseX - firstClickX;
      var h: number = mouseY - firstClickY;
      if (Math.abs(w) < Rectangle.MIN_WIDTH) {
        if (w < 0) w = -Rectangle.MIN_WIDTH;
        else w = Rectangle.MIN_WIDTH;
      }
      if (Math.abs(w) > Rectangle.MAX_WIDTH) {
        if (w < 0) w = -Rectangle.MAX_WIDTH;
        else w = Rectangle.MAX_WIDTH;
      }
      if (Math.abs(h) < Rectangle.MIN_WIDTH) {
        if (h < 0) h = -Rectangle.MIN_WIDTH;
        else h = Rectangle.MIN_WIDTH;
      }
      if (Math.abs(h) > Rectangle.MAX_WIDTH) {
        if (h < 0) h = -Rectangle.MAX_WIDTH;
        else h = Rectangle.MAX_WIDTH;
      }

      vertices = new Array(4);
      vertices[0] = new b2Vec2(firstClickX, firstClickY);
      vertices[1] = new b2Vec2(firstClickX + w, firstClickY);
      vertices[2] = new b2Vec2(firstClickX + w, firstClickY + h);
      vertices[3] = new b2Vec2(firstClickX, firstClickY + h);
      if (this.drawColours) this.m_fillAlpha = ControllerGameGlobals.defaultO / 255.0;
      this.DrawSolidPolygon(
        vertices,
        4,
        this.drawColours
          ? new b2Color(
              ControllerGameGlobals.defaultR / 255.0,
              ControllerGameGlobals.defaultG / 255.0,
              ControllerGameGlobals.defaultB / 255.0
            )
          : Draw.s_selectedColor
      );
    } else if (creatingItem == ControllerGameGlobals.NEW_CANNON && actionStep == 1) {
      var positive: boolean = mouseX >= firstClickX || mouseY >= firstClickY;
      w = positive
        ? Math.max(mouseX - firstClickX, 2 * (mouseY - firstClickY))
        : Math.min(mouseX - firstClickX, 2 * (mouseY - firstClickY));
      if (Math.abs(w) < Cannon.MIN_WIDTH) {
        if (w < 0) w = -Cannon.MIN_WIDTH;
        else w = Cannon.MIN_WIDTH;
      }
      if (Math.abs(w) > Cannon.MAX_WIDTH) {
        if (w < 0) w = -Cannon.MAX_WIDTH;
        else w = Cannon.MAX_WIDTH;
      }

      vertices = new Array(4);
      vertices[0] = new b2Vec2(firstClickX, firstClickY);
      vertices[1] = new b2Vec2(firstClickX + w, firstClickY);
      vertices[2] = new b2Vec2(firstClickX + w, firstClickY + w / 2);
      vertices[3] = new b2Vec2(firstClickX, firstClickY + w / 2);
      if (this.drawColours) this.m_fillAlpha = ControllerGameGlobals.defaultO / 255.0;
      this.DrawSolidCannon(
        vertices,
        4,
        this.drawColours
          ? new b2Color(
              ControllerGameGlobals.defaultR / 255.0,
              ControllerGameGlobals.defaultG / 255.0,
              ControllerGameGlobals.defaultB / 255.0
            )
          : Draw.s_selectedColor
      );
    } else if (creatingItem == ControllerGameGlobals.NEW_TRIANGLE && actionStep == 1) {
      var x2: number = mouseX;
      var y2: number = mouseY;

      var sideLen: number = Util.GetDist(firstClickX, firstClickY, mouseX, mouseY);
      var angle: number;
      if (sideLen < Triangle.MIN_SIDE_LENGTH) {
        angle = Math.atan2(firstClickY - mouseY, mouseX - firstClickX);
        x2 = firstClickX + Triangle.MIN_SIDE_LENGTH * Math.cos(angle);
        y2 = firstClickY - Triangle.MIN_SIDE_LENGTH * Math.sin(angle);
      } else if (sideLen > Triangle.MAX_SIDE_LENGTH) {
        angle = Math.atan2(firstClickY - mouseY, mouseX - firstClickX);
        x2 = firstClickX + Triangle.MAX_SIDE_LENGTH * Math.cos(angle);
        y2 = firstClickY - Triangle.MAX_SIDE_LENGTH * Math.sin(angle);
      }
      this.DrawSegment(
        new b2Vec2(firstClickX, firstClickY),
        new b2Vec2(x2, y2),
        this.drawColours ? new b2Color(0.0666, 0.0666, 0.0666) : Draw.s_selectedColor
      );
    } else if (creatingItem == ControllerGameGlobals.NEW_TRIANGLE && actionStep == 2) {
      var sideLen1: number = Util.GetDist(firstClickX, firstClickY, mouseX, mouseY);
      var sideLen2: number = Util.GetDist(secondClickX, secondClickY, mouseX, mouseY);
      var sideLen0: number = Util.GetDist(firstClickX, firstClickY, secondClickX, secondClickY);
      var angle1: number = Util.NormalizeAngle(
        Math.acos((sideLen0 * sideLen0 + sideLen1 * sideLen1 - sideLen2 * sideLen2) / (2 * sideLen0 * sideLen1))
      );
      var angle2: number = Util.NormalizeAngle(
        Math.acos((sideLen0 * sideLen0 + sideLen2 * sideLen2 - sideLen1 * sideLen1) / (2 * sideLen0 * sideLen2))
      );
      var angle3: number = Util.NormalizeAngle(
        Math.acos((sideLen1 * sideLen1 + sideLen2 * sideLen2 - sideLen0 * sideLen0) / (2 * sideLen1 * sideLen2))
      );

      if (
        sideLen1 <= Triangle.MAX_SIDE_LENGTH &&
        sideLen1 >= Triangle.MIN_SIDE_LENGTH &&
        sideLen2 <= Triangle.MAX_SIDE_LENGTH &&
        sideLen2 >= Triangle.MIN_SIDE_LENGTH &&
        angle1 >= Triangle.MIN_TRIANGLE_ANGLE &&
        angle2 >= Triangle.MIN_TRIANGLE_ANGLE &&
        angle3 >= Triangle.MIN_TRIANGLE_ANGLE
      ) {
        vertices = new Array(3);
        vertices[0] = new b2Vec2(firstClickX, firstClickY);
        vertices[1] = new b2Vec2(secondClickX, secondClickY);
        vertices[2] = new b2Vec2(mouseX, mouseY);
        if (this.drawColours) this.m_fillAlpha = ControllerGameGlobals.defaultO / 255.0;
        this.DrawSolidPolygon(
          vertices,
          3,
          this.drawColours
            ? new b2Color(
                ControllerGameGlobals.defaultR / 255.0,
                ControllerGameGlobals.defaultG / 255.0,
                ControllerGameGlobals.defaultB / 255.0
              )
            : Draw.s_selectedColor
        );
      } else {
        this.DrawSegment(
          new b2Vec2(firstClickX, firstClickY),
          new b2Vec2(secondClickX, secondClickY),
          this.drawColours ? new b2Color(0.0666, 0.0666, 0.0666) : Draw.s_selectedColor
        );
      }
    } else if (
      creatingItem == ControllerGameGlobals.NEW_FIXED_JOINT ||
      creatingItem == ControllerGameGlobals.NEW_REVOLUTE_JOINT ||
      creatingItem == ControllerGameGlobals.NEW_PRISMATIC_JOINT ||
      creatingItem == ControllerGameGlobals.FINALIZING_JOINT
    ) {
      this.DrawCircle(new b2Vec2(mouseX, mouseY), (0.075 * 30) / this.m_drawScale, Draw.s_selectedColor);
      this.DrawCircle(new b2Vec2(mouseX, mouseY), (0.15 * 30) / this.m_drawScale, Draw.s_selectedColor);
      if (creatingItem == ControllerGameGlobals.NEW_PRISMATIC_JOINT && actionStep == 1) {
        this.DrawCircle(new b2Vec2(firstClickX, firstClickY), (0.075 * 30) / this.m_drawScale, Draw.s_selectedColor);
        this.DrawCircle(new b2Vec2(firstClickX, firstClickY), (0.15 * 30) / this.m_drawScale, Draw.s_selectedColor);
        this.DrawSegment(new b2Vec2(firstClickX, firstClickY), new b2Vec2(mouseX, mouseY), Draw.s_selectedColor);
      }
    } else if (
      creatingItem == ControllerGameGlobals.BOX_SELECTING ||
      (creatingItem == ControllerGameGlobals.NEW_TEXT && actionStep == 1) ||
      (creatingItem == ControllerGameGlobals.DRAWING_BOX && actionStep == 1) ||
      (creatingItem == ControllerGameGlobals.DRAWING_BUILD_BOX && actionStep == 1)
    ) {
      vertices = new Array(4);
      vertices[0] = new b2Vec2(firstClickX, firstClickY);
      vertices[1] = new b2Vec2(firstClickX, mouseY);
      vertices[2] = new b2Vec2(mouseX, mouseY);
      vertices[3] = new b2Vec2(mouseX, firstClickY);
      if (this.drawColours) this.m_fillAlpha = 0.5;
      this.DrawSolidPolygon(vertices, 4, new b2Color(0.8, 0.5, 0.5));
    } else if (creatingItem == ControllerGameGlobals.NEW_THRUSTERS) {
      this.DrawCircle(new b2Vec2(mouseX, mouseY), (0.075 * 30) / this.m_drawScale, Draw.s_selectedColor);
      this.DrawCircle(new b2Vec2(mouseX, mouseY), (0.15 * 30) / this.m_drawScale, Draw.s_selectedColor);
    } else if (creatingItem == ControllerGameGlobals.DRAWING_HORIZONTAL_LINE && actionStep == 1) {
      this.DrawSegment(
        new b2Vec2(firstClickX, firstClickY),
        new b2Vec2(mouseX, firstClickY),
        new b2Color(0.0666, 0.0666, 0.0666)
      );
    } else if (creatingItem == ControllerGameGlobals.DRAWING_VERTICAL_LINE && actionStep == 1) {
      this.DrawSegment(
        new b2Vec2(firstClickX, firstClickY),
        new b2Vec2(firstClickX, mouseY),
        new b2Color(0.0666, 0.0666, 0.0666)
      );
    }
  }
}
function b2MulX(xf: any, arg1: any) {
  throw new Error("Function not implemented.");
}
