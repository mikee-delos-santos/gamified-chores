// Music for the Year Wrapped story (web/PWA only).
//
// A grown-up uploads a soundtrack (stored with the app's photos, never in the repo): a background
// track for the slides that aren't about one kid, a song per kid for their chapter, and a drumroll
// for the winner reveal. The story tells the engine which scene it is on and the engine crossfades
// to that track. Any slot without an upload falls back to sound made live with the Web Audio API:
// an upbeat four-chord loop for the background and a building snare roll for the drumroll. The
// presenter can also pick a song file from their own device for the background; it plays from a
// local object URL and is never uploaded.
//
// Browsers only allow sound after a user gesture, so the screen calls start() from its first
// tap or key press. After that the page is allowed to start the other tracks on its own.

export type MusicScene =
  | { kind: 'background' }
  | { kind: 'kid'; id: number }
  | { kind: 'drumroll' }
  | { kind: 'winner'; id: number };

export interface MusicTracks {
  backgroundUrl: string | null;
  drumrollUrl: string | null;
  kidSongs: Record<number, string | null>;
}

type Mode = 'loop' | 'drumroll';

const BPM = 116;
const BEAT = 60 / BPM;
const STEP = BEAT / 4; // sixteenth note
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;
const MUSIC_LEVEL = 0.55;
const TRACK_LEVEL = 0.85;
const CROSSFADE = 1.2;

// I - V - vi - IV in C, one bar each. MIDI note numbers.
const CHORDS: number[][] = [
  [60, 64, 67], // C
  [55, 59, 62], // G
  [57, 60, 64], // Am
  [53, 57, 60], // F
];
const ARP = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1, 2, 1, 0, 1];

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function makeTrack(url: string, loop: boolean): HTMLAudioElement {
  const el = new Audio(url);
  el.loop = loop;
  el.preload = 'auto';
  el.volume = 0;
  return el;
}

export class WrappedMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null; // the synth loop
  private fx: GainNode | null = null; // synth drumroll + stinger
  private noise: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private step = 0;
  private rollStart = 0;
  private mode: Mode = 'loop';
  private muted = false;
  private started = false;
  private scene: MusicScene = { kind: 'background' };

  private background: HTMLAudioElement | null = null;
  private drumroll: HTMLAudioElement | null = null;
  private kidSongs = new Map<number, HTMLAudioElement>();
  private picked: HTMLAudioElement | null = null; // a local file chosen by the presenter
  private pickedUrl: string | null = null;

  get isStarted() {
    return this.started;
  }

  get isMuted() {
    return this.muted;
  }

  static supported(): boolean {
    return typeof window !== 'undefined' && typeof window.AudioContext !== 'undefined';
  }

  /** Load the uploaded soundtrack. Call once the recap has loaded; safe to call again. */
  setTracks(tracks: MusicTracks) {
    if (!this.background && tracks.backgroundUrl) this.background = makeTrack(tracks.backgroundUrl, true);
    if (!this.drumroll && tracks.drumrollUrl) this.drumroll = makeTrack(tracks.drumrollUrl, false);
    for (const [id, url] of Object.entries(tracks.kidSongs)) {
      const kidId = Number(id);
      if (url && !this.kidSongs.has(kidId)) this.kidSongs.set(kidId, makeTrack(url, true));
    }
    this.applyLevels(0.6);
  }

  /** Call from a user gesture. Safe to call more than once. */
  start() {
    if (!WrappedMusic.supported()) return;
    if (!this.ctx) this.setup();
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (this.started) return;
    this.started = true;
    this.nextTime = ctx.currentTime + 0.1;
    this.step = 0;
    this.timer = setInterval(() => this.schedule(), LOOKAHEAD_MS);
    this.applyLevels(1.5);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
    for (const el of this.allTracks()) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    if (this.pickedUrl) URL.revokeObjectURL(this.pickedUrl);
    this.background = this.drumroll = this.picked = null;
    this.pickedUrl = null;
    this.kidSongs.clear();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyLevels(0.4);
  }

  /** Play a song from the presenter's device as the background instead. */
  useSongFile(file: File) {
    this.clearPicked();
    this.pickedUrl = URL.createObjectURL(file);
    this.picked = makeTrack(this.pickedUrl, true);
    this.applyLevels(1);
  }

  /** Drop the locally picked song and go back to the uploaded (or built-in) background. */
  useBuiltIn() {
    this.clearPicked();
    this.applyLevels(1);
  }

  /** Follow the story. Each scene crossfades to its track. */
  setScene(scene: MusicScene) {
    const prev = this.scene;
    this.scene = scene;
    const ctx = this.ctx;

    if (scene.kind === 'drumroll' && prev.kind !== 'drumroll') {
      if (this.drumroll) {
        this.drumroll.currentTime = 0;
      } else if (ctx) {
        this.rollStart = ctx.currentTime;
      }
    }
    // No uploaded drumroll means the synth roll played; land it with the ta-da.
    if (scene.kind === 'winner' && prev.kind === 'drumroll' && !this.drumroll && ctx && this.started) {
      this.stinger(ctx.currentTime + 0.02);
    }
    this.mode = scene.kind === 'drumroll' && !this.drumroll ? 'drumroll' : 'loop';
    this.applyLevels(scene.kind === 'drumroll' ? 0.5 : CROSSFADE);
  }

  /** A ta-da on demand, e.g. when the award coins land. */
  celebrate() {
    if (!this.ctx || !this.started) return;
    this.stinger(this.ctx.currentTime + 0.02);
  }

  // --- internals ---

  private clearPicked() {
    if (this.picked) {
      this.picked.pause();
      this.picked = null;
    }
    if (this.pickedUrl) URL.revokeObjectURL(this.pickedUrl);
    this.pickedUrl = null;
  }

  private allTracks(): HTMLAudioElement[] {
    return [this.background, this.drumroll, this.picked, ...this.kidSongs.values()].filter(
      (el): el is HTMLAudioElement => el != null,
    );
  }

  // The file that should be playing for the current scene, or null for the synth.
  private activeTrack(): HTMLAudioElement | null {
    const bg = this.picked ?? this.background;
    switch (this.scene.kind) {
      case 'drumroll':
        return this.drumroll;
      case 'kid':
      case 'winner':
        return this.kidSongs.get(this.scene.id) ?? bg;
      default:
        return bg;
    }
  }

  private setup() {
    const ctx = new AudioContext();
    const out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(out);
    this.fx = ctx.createGain();
    this.fx.gain.value = this.muted ? 0 : 1;
    this.fx.connect(out);
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
    this.ctx = ctx;
  }

  // Crossfade every track (and the synth loop) to where it should be for the current scene.
  private applyLevels(fade: number) {
    const loud = this.started && !this.muted;
    const active = this.activeTrack();

    for (const el of this.allTracks()) {
      const target = loud && el === active ? TRACK_LEVEL : 0;
      if (target > 0 && el.paused) el.play().catch(() => {});
      fadeElement(el, target, fade * 1000, () => {
        if (el.volume === 0 && el !== this.activeTrack()) el.pause();
      });
    }

    const ctx = this.ctx;
    if (ctx && this.master && this.fx) {
      const synthLoop = loud && active == null && this.scene.kind !== 'drumroll' ? MUSIC_LEVEL : 0;
      const t = ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setValueAtTime(this.master.gain.value, t);
      this.master.gain.linearRampToValueAtTime(synthLoop, t + fade);
      this.fx.gain.setValueAtTime(this.muted ? 0 : 1, t);
    }
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx) return;
    while (this.nextTime < ctx.currentTime + SCHEDULE_AHEAD) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += STEP;
      this.step = (this.step + 1) % 64;
    }
  }

  private playStep(step: number, t: number) {
    if (this.mode === 'drumroll') {
      this.rollHit(t);
      return;
    }
    if (this.activeTrack()) return; // a real track is playing; the synth stays quiet
    const s = step % 16;
    const chord = CHORDS[Math.floor(step / 16)];
    if (s % 4 === 0) this.kick(t);
    if (s === 4 || s === 12) this.clap(t);
    if (s % 2 === 1) this.hat(t, 0.05);
    if (s % 2 === 0) this.bass(midiHz(chord[0] - 24), t, STEP * 1.6);
    this.pluck(midiHz(chord[ARP[s]] + 12), t, s % 4 === 0 ? 0.11 : 0.07);
  }

  private env(g: GainNode, t: number, peak: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }

  private kick(t: number, dest: AudioNode = this.master!) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    this.env(g, t, 0.9, 0.25);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.3);
  }

  private noiseHit(t: number, dest: AudioNode, type: BiquadFilterType, freq: number, peak: number, decay: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    this.env(g, t, peak, decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t);
    src.stop(t + decay + 0.05);
  }

  private hat(t: number, peak: number) {
    this.noiseHit(t, this.master!, 'highpass', 7000, peak, 0.05);
  }

  private clap(t: number) {
    this.noiseHit(t, this.master!, 'bandpass', 1500, 0.35, 0.16);
  }

  private bass(freq: number, t: number, len: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 420;
    const g = ctx.createGain();
    this.env(g, t, 0.28, len);
    o.connect(f).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  private pluck(freq: number, t: number, peak: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, t);
    f.frequency.exponentialRampToValueAtTime(700, t + 0.18);
    const g = ctx.createGain();
    this.env(g, t, peak, 0.2);
    o.connect(f).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.25);
  }

  // Snare roll that swells over ~3s, then holds until the winner shows.
  private rollHit(t: number) {
    const swell = Math.min(1, (t - this.rollStart) / 3);
    const peak = 0.05 + 0.4 * swell * swell;
    this.noiseHit(t, this.fx!, 'bandpass', 1800, peak, 0.09);
    if (swell > 0.5) this.noiseHit(t + STEP / 2, this.fx!, 'bandpass', 1800, peak * 0.8, 0.07);
  }

  // The reveal: a big C major chord plus a cymbal wash.
  private stinger(t: number) {
    const ctx = this.ctx!;
    for (const m of [48, 60, 64, 67, 72, 76]) {
      const o = ctx.createOscillator();
      o.type = m < 55 ? 'sawtooth' : 'triangle';
      o.frequency.value = midiHz(m);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 2600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(f).connect(g).connect(this.fx!);
      o.start(t);
      o.stop(t + 2.5);
    }
    this.noiseHit(t, this.fx!, 'highpass', 5000, 0.3, 1.8);
    this.kick(t, this.fx!);
  }
}

// HTMLAudioElement has no ramp, so step its volume on a timer.
function fadeElement(el: HTMLAudioElement, target: number, ms: number, done?: () => void) {
  const anyEl = el as HTMLAudioElement & { _fade?: ReturnType<typeof setInterval> };
  if (anyEl._fade) clearInterval(anyEl._fade);
  const from = el.volume;
  const steps = Math.max(1, Math.round(ms / 40));
  let i = 0;
  anyEl._fade = setInterval(() => {
    i++;
    el.volume = Math.min(1, Math.max(0, from + ((target - from) * i) / steps));
    if (i >= steps && anyEl._fade) {
      clearInterval(anyEl._fade);
      anyEl._fade = undefined;
      done?.();
    }
  }, 40);
}
