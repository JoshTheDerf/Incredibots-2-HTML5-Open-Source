import type { Texture } from "pixi.js";
import type { Sound as PixiSound } from "@pixi/sound";

// Legacy resource registry from the original Pixi GUI port.
//
// Botsmith ships NONE of the original game's art or audio. This module used to
// import every original PNG/MP3; those imports are gone, and the only bundled
// resources left are the MIT-licensed game DATA blobs (demo robot/replay and
// the built-in challenges). The texture and sound members are kept (typed, but
// unassigned / silent) purely so the legacy GUI sources under src/Gui and the
// old Controller* classes still type-check as porting reference — they are no
// longer built or run. The live app's sounds are synthesised in
// src/ui/sound.ts and its art is drawn procedurally / in CSS.

// Data
import cRobot from "../../../resource/robot.dat";
import cReplay from "../../../resource/replay.dat";
import cSpaceship from "../../../resource/spaceship.dat";
import cRace from "../../../resource/race.dat";

/** A no-op stand-in for a @pixi/sound Sound (the legacy surface: play/stop/
 *  pause/resume + volume). Nothing is loaded or played. */
class SilentSound {
  volume = 1;
  play(): undefined {
    return undefined;
  }
  stop(): void {}
  pause(): void {}
  resume(): void {}
}

export class Resource {
  static paths = {
    cReplay: cReplay,
    cRobot: cRobot,
    cSpaceship: cSpaceship,
    cRace: cRace,
  };

  /** Legacy texture URL table — intentionally empty (no original art ships). */
  static textures: Record<string, string> = {};

  // Sounds (silent — see header).
  static cRoll = Resource.silentSound();
  static cClick = Resource.silentSound();
  static cShape1 = Resource.silentSound();
  static cShape2 = Resource.silentSound();
  static cShape3 = Resource.silentSound();
  static cShape4 = Resource.silentSound();
  static cShape5 = Resource.silentSound();
  static cJoint1 = Resource.silentSound();
  static cJoint2 = Resource.silentSound();
  static cJoint3 = Resource.silentSound();
  static cJoint4 = Resource.silentSound();
  static cJoint5 = Resource.silentSound();
  static cIntro = Resource.silentSound();
  static cWin = Resource.silentSound();
  static cLose = Resource.silentSound();

  private static silentSound(): PixiSound {
    return new SilentSound() as unknown as PixiSound;
  }

  // Data blobs, populated by load().
  static cSpaceship: any;
  static cRace: any;
  static cReplay: any;
  static cRobot: any;

  // Legacy GUI textures — never assigned (see header).
  static cMainMenuLogo: Texture;
  static cCongrats: Texture;
  static cLevelSelectBox1L: Texture;
  static cLevelSelectBox1M: Texture;
  static cLevelSelectBox1R: Texture;
  static cLevelSelectBox2L: Texture;
  static cLevelSelectBox2M: Texture;
  static cLevelSelectBox2R: Texture;
  static cLevelSelectOtherBoxL: Texture;
  static cLevelSelectOtherBoxM: Texture;
  static cLevelSelectOtherBoxR: Texture;
  static cLevelSelectLevelCheckBoxA: Texture;
  static cLevelSelectLevelCheckBoxB: Texture;
  static cLevelSelectStartHereText: Texture;
  static cLevelSelectStartHereArrow: Texture;
  static cGuiButtonRedBase: Texture;
  static cGuiButtonRedRoll: Texture;
  static cGuiButtonRedClick: Texture;
  static cGuiButtonPurpleBase: Texture;
  static cGuiButtonPurpleRoll: Texture;
  static cGuiButtonPurpleClick: Texture;
  static cGuiButtonBlueBase: Texture;
  static cGuiButtonBlueRoll: Texture;
  static cGuiButtonBlueClick: Texture;
  static cGuiButtonPinkBase: Texture;
  static cGuiButtonPinkRoll: Texture;
  static cGuiButtonPinkClick: Texture;
  static cGuiButtonOrangeBase: Texture;
  static cGuiButtonOrangeRoll: Texture;
  static cGuiButtonOrangeClick: Texture;
  static cGuiButtonPlayBase: Texture;
  static cGuiButtonPlayRoll: Texture;
  static cGuiButtonPlayClick: Texture;
  static cGuiButtonXBase: Texture;
  static cGuiButtonXRoll: Texture;
  static cGuiButtonXClick: Texture;
  static cGuiWindowTop120: Texture;
  static cGuiWindowBottom120: Texture;
  static cGuiWindowMid120: Texture;
  static cGuiWindowTop154: Texture;
  static cGuiWindowBottom154: Texture;
  static cGuiWindowMid154: Texture;
  static cGuiWindowTop200: Texture;
  static cGuiWindowBottom200: Texture;
  static cGuiWindowMid200: Texture;
  static cGuiWindowTop248: Texture;
  static cGuiWindowBottom248: Texture;
  static cGuiWindowMid248: Texture;
  static cGuiWindowTop547: Texture;
  static cGuiWindowBottom547: Texture;
  static cGuiWindowMid547: Texture;
  static cGuiWindowLeft800: Texture;
  static cGuiWindowRight800: Texture;
  static cGuiWindowMid800: Texture;
  static cGuiWindowLeft600: Texture;
  static cGuiWindowRight600: Texture;
  static cGuiWindowMid600: Texture;
  static cGuiWindowLeft700: Texture;
  static cGuiWindowRight700: Texture;
  static cGuiWindowMid700: Texture;
  static cGuiWindowLinebox: Texture;
  static cGuiWindowLine: Texture;
  static cGuiMenuBar: Texture;
  static cGuiMenuBarRoll: Texture;
  static cGuiMenuCheckBoxABase: Texture;
  static cGuiMenuCheckBoxARoll: Texture;
  static cGuiMenuCheckBoxAClick: Texture;
  static cGuiMenuCheckBoxBBase: Texture;
  static cGuiMenuCheckBoxBRoll: Texture;
  static cGuiMenuCheckBoxBClick: Texture;
  static cGuiCheckboxABase: Texture;
  static cGuiCheckboxARoll: Texture;
  static cGuiCheckboxAClick: Texture;
  static cGuiCheckboxADisabled: Texture;
  static cGuiCheckboxBBase: Texture;
  static cGuiCheckboxBRoll: Texture;
  static cGuiCheckboxBClick: Texture;
  static cGuiCheckboxBDisabled: Texture;
  static cGuiTextAreaBase: Texture;
  static cGuiTextAreaRoll: Texture;
  static cGuiTextAreaDisabled: Texture;
  static cGuiComboboxBase: Texture;
  static cGuiComboboxRoll: Texture;
  static cGuiComboboxClick: Texture;
  static cGuiListboxBase: Texture;
  static cGuiListboxRoll: Texture;
  static cGuiListboxClick: Texture;
  static cGuiListboxWideBase: Texture;
  static cGuiListboxWideRoll: Texture;
  static cGuiListboxWideClick: Texture;
  static cGuiSliderGroove: Texture;
  static cGuiSliderGrooveDisabled: Texture;
  static cGuiSliderThumb: Texture;
  static cCloud0: Texture;
  static cCloud1: Texture;
  static cCloud2: Texture;
  static cCloud3: Texture;
  static cCloud4: Texture;
  static cCloud5: Texture;
  static cCloud6: Texture;
  static cCloud7: Texture;
  static cCloud8: Texture;
  static cCloud9: Texture;

  /** Fetch the data blobs (legacy entry only; the Vue app imports the .dat URLs
   *  directly). */
  static async load() {
    const promises = [];
    for (const key in Resource.paths) {
      promises.push(
        fetch((Resource.paths as any)[key])
          .then((res) => res.blob())
          .then((resource) => ((Resource as any)[key] = resource))
      );
    }
    await Promise.all(promises);
  }
}
