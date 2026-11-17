// Central Vite-resolved URLs for the UI's branding assets.
//
// Buttons and panel frames are pure CSS (see ib-theme.css `.ib-btn` /
// `.ib-panel`); the only image the chrome uses is the Botsmith logo.

import logo from "../../branding/logo.svg";

/** Colour families understood by IbButton / `.ib-btn--<family>`. */
export const buttonFamilies = ["purple", "red", "blue", "orange", "pink", "play", "x"] as const;

export type ButtonFamily = (typeof buttonFamilies)[number];

/**
 * Logo URL, plus the legacy panel-frame keys. Panels used to feed a nine-patch
 * bitmap into `--ib-panel-src`; the frame is now drawn in CSS and nothing reads
 * that property, so these resolve to `none` (harmless if a component still
 * binds them: `url(none)` is simply never used).
 */
export const frameTextures = {
	/** The Botsmith wordmark + mark (SVG). */
	logo,
	panelFrame: "none",
	panelFrameCream: "none",
};
