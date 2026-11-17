// UI-layer sound service — the audio the game core intentionally does NOT own.
//
// The headless core (src/core) stays renderer/audio-free: it EMITS plain string
// sound events (GameCore.onSound) and this service, living in the UI layer,
// turns them into sound. Every sound is SYNTHESISED with the Web Audio API at
// play time — Botsmith ships no audio files. The set mirrors the events the
// game has always had: shape created, joint created, win, lose, the GUI
// rollover/click, and the main-menu music loop.
//
// Autoplay: nothing is created until sound is enabled. The AudioContext is made
// (or resumed) lazily on the first play/enable, which only ever happens from a
// user gesture (the Enable Sound buttons, a button click), so browsers allow it.

import { ref } from "vue";

// The core's plain sound-event union (mirrored here; GameCore emits these).
export type CoreSoundEvent = "shapeCreated" | "jointCreated" | "won" | "lost";
// UI-only sounds that never originate in the core (button roll/click).
export type UiSoundEvent = "rollover" | "click";
export type SoundEvent = CoreSoundEvent | UiSoundEvent;

// ─── Audio graph ────────────────────────────────────────────────────────────

interface Graph {
	ctx: AudioContext;
	/** SFX bus. */
	sfx: GainNode;
	/** Music bus (faded in/out by playIntro/stopIntro). */
	music: GainNode;
	noise: AudioBuffer;
}

let graph: Graph | null = null;

function getGraph(): Graph | null {
	if (graph) {
		if (graph.ctx.state === "suspended") void graph.ctx.resume();
		return graph;
	}
	const Ctor: typeof AudioContext | undefined =
		typeof window === "undefined"
			? undefined
			: window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!Ctor) return null;
	const ctx = new Ctor();
	const comp = ctx.createDynamicsCompressor();
	comp.threshold.value = -14;
	comp.ratio.value = 4;
	comp.connect(ctx.destination);
	const master = ctx.createGain();
	master.gain.value = 0.8;
	master.connect(comp);
	const sfx = ctx.createGain();
	sfx.gain.value = 1;
	sfx.connect(master);
	const music = ctx.createGain();
	music.gain.value = 0;
	music.connect(master);
	// One second of white noise, reused for clicks / hats / clinks.
	const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
	const data = noise.getChannelData(0);
	for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
	graph = { ctx, sfx, music, noise };
	if (ctx.state === "suspended") void ctx.resume();
	return graph;
}

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

interface ToneOpts {
	type?: OscillatorType;
	freq: number;
	/** Glide target (exponential) reached at the end of the note. */
	toFreq?: number;
	start: number;
	dur: number;
	gain: number;
	attack?: number;
	/** Optional low-pass cutoff. */
	cutoff?: number;
	detune?: number;
	dest: AudioNode;
}

/** One enveloped oscillator note. */
function tone(g: Graph, o: ToneOpts): void {
	const { ctx } = g;
	const osc = ctx.createOscillator();
	osc.type = o.type ?? "sine";
	osc.frequency.setValueAtTime(o.freq, o.start);
	if (o.toFreq) osc.frequency.exponentialRampToValueAtTime(o.toFreq, o.start + o.dur);
	if (o.detune) osc.detune.value = o.detune;
	const env = ctx.createGain();
	const a = o.attack ?? 0.005;
	env.gain.setValueAtTime(0.0001, o.start);
	env.gain.exponentialRampToValueAtTime(o.gain, o.start + a);
	env.gain.exponentialRampToValueAtTime(0.0001, o.start + o.dur);
	let head: AudioNode = osc;
	if (o.cutoff) {
		const lp = ctx.createBiquadFilter();
		lp.type = "lowpass";
		lp.frequency.value = o.cutoff;
		osc.connect(lp);
		head = lp;
	}
	head.connect(env);
	env.connect(o.dest);
	osc.start(o.start);
	osc.stop(o.start + o.dur + 0.02);
}

/** A short filtered noise burst. */
function noiseBurst(
	g: Graph,
	start: number,
	dur: number,
	gain: number,
	filter: BiquadFilterType,
	freq: number,
	dest: AudioNode,
	q = 1,
): void {
	const { ctx } = g;
	const src = ctx.createBufferSource();
	src.buffer = g.noise;
	const f = ctx.createBiquadFilter();
	f.type = filter;
	f.frequency.value = freq;
	f.Q.value = q;
	const env = ctx.createGain();
	env.gain.setValueAtTime(gain, start);
	env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
	src.connect(f);
	f.connect(env);
	env.connect(dest);
	src.start(start, Math.random() * 0.5);
	src.stop(start + dur + 0.02);
}

// ─── Sound effects ──────────────────────────────────────────────────────────

// Five pitch variants each (the game always picked one of five at random).
const SHAPE_NOTES = [72, 74, 76, 79, 81]; // C5 D5 E5 G5 A5 — major pentatonic
const JOINT_NOTES = [84, 86, 88, 91, 93];

const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

function sfxRollover(g: Graph): void {
	const t = g.ctx.currentTime;
	tone(g, { type: "sine", freq: 1500, toFreq: 1900, start: t, dur: 0.035, gain: 0.035, dest: g.sfx });
}

function sfxClick(g: Graph): void {
	const t = g.ctx.currentTime;
	tone(g, { type: "triangle", freq: 700, toFreq: 340, start: t, dur: 0.07, gain: 0.16, dest: g.sfx });
	noiseBurst(g, t, 0.03, 0.05, "highpass", 3000, g.sfx);
}

/** A rounded "plonk" — a pitch-dropping sine with a soft octave overtone. */
function sfxShape(g: Graph): void {
	const t = g.ctx.currentTime;
	const f = midi(pick(SHAPE_NOTES));
	tone(g, { type: "sine", freq: f * 1.5, toFreq: f, start: t, dur: 0.22, gain: 0.28, dest: g.sfx });
	tone(g, { type: "triangle", freq: f * 2, toFreq: f * 2, start: t, dur: 0.12, gain: 0.06, dest: g.sfx });
	noiseBurst(g, t, 0.02, 0.05, "bandpass", 1800, g.sfx, 2);
}

/** A bright metallic "clink" — two inharmonic partials over a ticked noise. */
function sfxJoint(g: Graph): void {
	const t = g.ctx.currentTime;
	const f = midi(pick(JOINT_NOTES));
	tone(g, { type: "triangle", freq: f, start: t, dur: 0.28, gain: 0.14, dest: g.sfx });
	tone(g, { type: "sine", freq: f * 2.76, start: t, dur: 0.16, gain: 0.07, dest: g.sfx });
	tone(g, { type: "sine", freq: f * 5.4, start: t, dur: 0.07, gain: 0.03, dest: g.sfx });
	noiseBurst(g, t, 0.025, 0.08, "highpass", 5000, g.sfx);
}

/** A rising major arpeggio that lands on a bright chord. */
function sfxWin(g: Graph): void {
	const t = g.ctx.currentTime + 0.02;
	const arp = [72, 76, 79, 84, 88];
	arp.forEach((n, i) => {
		const s = t + i * 0.09;
		tone(g, { type: "triangle", freq: midi(n), start: s, dur: 0.3, gain: 0.16, dest: g.sfx });
		tone(g, { type: "square", freq: midi(n), start: s, dur: 0.12, gain: 0.025, cutoff: 3000, dest: g.sfx });
	});
	const c = t + arp.length * 0.09 + 0.02;
	for (const n of [72, 76, 79, 84]) {
		tone(g, { type: "triangle", freq: midi(n), start: c, dur: 1.1, gain: 0.1, attack: 0.02, dest: g.sfx });
		tone(g, { type: "sine", freq: midi(n + 12), start: c, dur: 0.9, gain: 0.04, attack: 0.02, detune: 6, dest: g.sfx });
	}
	noiseBurst(g, c, 0.4, 0.04, "highpass", 7000, g.sfx);
}

/** A deflating "wah-wah" — four falling steps, the last one wobbling. */
function sfxLose(g: Graph): void {
	const t = g.ctx.currentTime + 0.02;
	const steps = [67, 66, 65];
	steps.forEach((n, i) => {
		tone(g, { type: "sawtooth", freq: midi(n), start: t + i * 0.28, dur: 0.26, gain: 0.09, cutoff: 1200, dest: g.sfx });
	});
	const s = t + steps.length * 0.28;
	const { ctx } = g;
	const osc = ctx.createOscillator();
	osc.type = "sawtooth";
	osc.frequency.setValueAtTime(midi(64), s);
	osc.frequency.linearRampToValueAtTime(midi(62), s + 0.8);
	const lfo = ctx.createOscillator();
	lfo.frequency.value = 7;
	const lfoGain = ctx.createGain();
	lfoGain.gain.value = 6;
	lfo.connect(lfoGain);
	lfoGain.connect(osc.frequency);
	const lp = ctx.createBiquadFilter();
	lp.type = "lowpass";
	lp.frequency.setValueAtTime(1400, s);
	lp.frequency.exponentialRampToValueAtTime(400, s + 0.8);
	const env = ctx.createGain();
	env.gain.setValueAtTime(0.0001, s);
	env.gain.exponentialRampToValueAtTime(0.1, s + 0.02);
	env.gain.exponentialRampToValueAtTime(0.0001, s + 0.85);
	osc.connect(lp);
	lp.connect(env);
	env.connect(g.sfx);
	osc.start(s);
	lfo.start(s);
	osc.stop(s + 0.9);
	lfo.stop(s + 0.9);
}

// ─── Menu music ─────────────────────────────────────────────────────────────
//
// A short, gentle procedural loop: 8 bars at 96 bpm over I–vi–IV–V in C (two
// passes, the second with the melody up an octave-ish variation). Soft pad,
// round bass, a plucky melody built from chord tones, and off-beat shakers.
// Scheduled with a small look-ahead timer so timing stays tight.

const BPM = 96;
const BEAT = 60 / BPM;
const STEP = BEAT / 2; // eighth notes
const STEPS_PER_BAR = 8;
// Chords (root MIDI note + triad intervals), one per bar.
const PROGRESSION: { root: number; tri: number[] }[] = [
	{ root: 48, tri: [0, 4, 7] }, // C
	{ root: 45, tri: [0, 3, 7] }, // Am
	{ root: 41, tri: [0, 4, 7] }, // F
	{ root: 43, tri: [0, 4, 7] }, // G
	{ root: 48, tri: [0, 4, 7] }, // C
	{ root: 45, tri: [0, 3, 7] }, // Am
	{ root: 41, tri: [0, 4, 7] }, // F
	{ root: 43, tri: [0, 4, 7] }, // G
];
// Melody: per-step index into the bar's chord tones (two octaves up), or -1 for
// a rest. Two phrases, A then B, so the loop doesn't feel like a single bar.
const PHRASE_A = [0, -1, 1, 2, -1, 1, 0, -1];
const PHRASE_B = [2, -1, 3, 2, 1, -1, 2, -1];
const LOOP_STEPS = PROGRESSION.length * STEPS_PER_BAR;

class MusicLoop {
	private timer: ReturnType<typeof setInterval> | null = null;
	private step = 0;
	private nextTime = 0;

	get playing(): boolean {
		return this.timer !== null;
	}

	start(g: Graph): void {
		if (this.timer) return;
		const now = g.ctx.currentTime;
		g.music.gain.cancelScheduledValues(now);
		g.music.gain.setValueAtTime(Math.max(g.music.gain.value, 0.0001), now);
		g.music.gain.linearRampToValueAtTime(0.55, now + 1.5);
		this.step = 0;
		this.nextTime = now + 0.08;
		this.timer = setInterval(() => this.schedule(g), 50);
		this.schedule(g);
	}

	stop(g: Graph | null): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		if (!g) return;
		const now = g.ctx.currentTime;
		g.music.gain.cancelScheduledValues(now);
		g.music.gain.setValueAtTime(g.music.gain.value, now);
		g.music.gain.linearRampToValueAtTime(0, now + 0.4);
	}

	private schedule(g: Graph): void {
		const ahead = g.ctx.currentTime + 0.25;
		// A throttled background tab can leave us far behind; skip ahead rather
		// than firing a burst of stale notes.
		if (this.nextTime < g.ctx.currentTime - 0.1) this.nextTime = g.ctx.currentTime + 0.05;
		while (this.nextTime < ahead) {
			this.playStep(g, this.step, this.nextTime);
			this.step = (this.step + 1) % LOOP_STEPS;
			this.nextTime += STEP;
		}
	}

	private playStep(g: Graph, step: number, t: number): void {
		const bar = Math.floor(step / STEPS_PER_BAR);
		const s = step % STEPS_PER_BAR;
		const chord = PROGRESSION[bar];
		const dest = g.music;
		// Pad: the triad, held for the whole bar.
		if (s === 0) {
			for (const iv of chord.tri) {
				tone(g, {
					type: "triangle",
					freq: midi(chord.root + 12 + iv),
					start: t,
					dur: BEAT * 4 - 0.05,
					gain: 0.035,
					attack: 0.25,
					cutoff: 1600,
					dest,
				});
			}
		}
		// Bass on beats 1 and 3 (root, then fifth).
		if (s === 0 || s === 4) {
			const n = chord.root - 12 + (s === 4 ? 7 : 0);
			tone(g, { type: "sine", freq: midi(n), start: t, dur: BEAT * 1.6, gain: 0.22, attack: 0.01, dest });
		}
		// Melody.
		const phrase = bar % 4 < 2 ? PHRASE_A : PHRASE_B;
		const idx = phrase[s];
		if (idx >= 0) {
			const tones = [...chord.tri, 12, 16].map((iv) => chord.root + 24 + iv);
			const n = tones[Math.min(idx + (bar >= 4 ? 1 : 0), tones.length - 1)];
			tone(g, { type: "square", freq: midi(n), start: t, dur: STEP * 1.6, gain: 0.05, cutoff: 2200, dest });
			tone(g, { type: "sine", freq: midi(n + 12), start: t, dur: STEP, gain: 0.03, dest });
		}
		// Shaker on the off-beats.
		if (s % 2 === 1) noiseBurst(g, t, 0.05, 0.02, "highpass", 8000, dest);
	}
}

const music = new MusicLoop();

// ─── Service ────────────────────────────────────────────────────────────────

/**
 * The single sound service. `enabled` gates all playback. Defaults OFF — the
 * main menu opens with sound disabled and offers an "Enable Sound" toggle.
 */
class SoundService {
	// Vue-reactive so UI that reflects the on/off state (the MainMenu toggle AND
	// the editor MenuBar item) updates live and stays consistent across both.
	private readonly _enabled = ref(false);

	get enabled(): boolean {
		return this._enabled.value;
	}
	setEnabled(v: boolean): void {
		this._enabled.value = v;
		if (v) getGraph(); // create/resume inside the enabling gesture
		else music.stop(graph);
	}

	/** Play a one-shot SFX for a core or UI event. */
	play(event: SoundEvent): void {
		if (!this._enabled.value) return;
		const g = getGraph();
		if (!g) return;
		switch (event) {
			case "shapeCreated":
				return sfxShape(g);
			case "jointCreated":
				return sfxJoint(g);
			case "won":
				return sfxWin(g);
			case "lost":
				return sfxLose(g);
			case "rollover":
				return sfxRollover(g);
			case "click":
				return sfxClick(g);
		}
	}

	/** Main-menu music loop. No-op when sound is disabled. */
	playIntro(): void {
		if (!this._enabled.value) return;
		const g = getGraph();
		if (g) music.start(g);
	}
	stopIntro(): void {
		music.stop(graph);
	}
}

export const soundService = new SoundService();
