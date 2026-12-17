// Background music for the Year Wrapped story (web/PWA only).
//
// The default track is synthesized live with the Web Audio API: an upbeat four-chord loop
// (kick, clap, hats, bass, arpeggio), so there is no audio file to license or download. A
// grown-up can instead pick a song file from their own device; it plays from a local object URL
// and is never uploaded. Either way, the reveal gets its own moment: the music dips under a
// building snare roll on the drumroll slide, then a "ta-da" chord lands with the winner.
//
// Browsers only allow sound after a user gesture, so the screen calls start() from its first
// tap or key press.

type Mode = 'loop' | 'drumroll';

const BPM = 116;
const BEAT = 60 / BPM;
const STEP = BEAT / 4; // sixteenth note
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;
const MUSIC_LEVEL = 0.55;
const SONG_LEVEL = 0.8;

// I - V - vi - IV in C, one bar each. MIDI note numbers.
const CHORDS: number[][] = [
  [60, 64, 67], // C
  [55, 59, 62], // G
  [57, 60, 64], // Am
  [53, 57, 60], // F
];
const ARP = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1, 2, 1, 0, 1];

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class WrappedMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null; // the synth loop
  private fx: GainNode | null = null; // drumroll + stinger, never ducked
  private noise: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private step = 0;
  private rollStart = 0;
  private mode: Mode = 'loop';
  private muted = false;
  private song: HTMLAudioElement | null = null;
  private songUrl: string | null = null;
  private started = false;

  get isStarted() {
    return this.started;
  }

  get isMuted() {
    return this.muted;
  }

  get hasSong() {
    return this.song != null;
  }

  static supported(): boolean {
    return typeof window !== 'undefined' && typeof window.AudioContext !== 'undefined';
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
    this.song?.play().catch(() => {});
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
    this.song?.pause();
    if (this.songUrl) URL.revokeObjectURL(this.songUrl);
    this.song = null;
    this.songUrl = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyLevels(0.4);
  }

  /** Play a song from the grown-up's device instead of the built-in loop. */
  useSongFile(file: File) {
    if (this.songUrl) URL.revokeObjectURL(this.songUrl);
    this.song?.pause();
    this.songUrl = URL.createObjectURL(file);
    const audio = new Audio(this.songUrl);
    audio.loop = true;
    audio.volume = 0;
    this.song = audio;
    if (this.started) audio.play().catch(() => {});
    this.applyLevels(1);
  }

  /** Back to the built-in loop. */
  useBuiltIn() {
    this.song?.pause();
    if (this.songUrl) URL.revokeObjectURL(this.songUrl);
    this.song = null;
    this.songUrl = null;
    this.applyLevels(1);
  }

  /** Follow the story: dip the music and roll the snare on the drumroll slide. */
  setScene(scene: 'drumroll' | 'winner' | 'other') {
    if (!this.ctx) return;
    if (scene === 'drumroll') {
      if (this.mode !== 'drumroll') {
        this.mode = 'drumroll';
        this.rollStart = this.ctx.currentTime;
      }
    } else {
      const wasRolling = this.mode === 'drumroll';
      this.mode = 'loop';
      if (wasRolling && scene === 'winner' && this.started) this.stinger(this.ctx.currentTime + 0.02);
    }
    this.applyLevels(scene === 'drumroll' ? 0.8 : 0.6);
  }

  /** A ta-da on demand, e.g. when the award coins land. */
  celebrate() {
    if (!this.ctx || !this.started) return;
    this.stinger(this.ctx.currentTime + 0.02);
  }

  // --- internals ---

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

  // Fade the synth loop / picked song to where they should be for the current state.
  private applyLevels(fade: number) {
    const ctx = this.ctx;
    const loud = this.started && !this.muted;
    const ducked = this.mode === 'drumroll';
    if (ctx && this.master && this.fx) {
      const synth = loud && !this.song ? (ducked ? 0 : MUSIC_LEVEL) : 0;
      const t = ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setValueAtTime(this.master.gain.value, t);
      this.master.gain.linearRampToValueAtTime(synth, t + fade);
      this.fx.gain.setValueAtTime(this.muted ? 0 : 1, t);
    }
    if (this.song) {
      const target = loud ? (ducked ? 0.12 : SONG_LEVEL) : 0;
      fadeElement(this.song, target, fade * 1000);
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
    if (this.song) return; // the picked song is the music; the synth stays quiet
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
function fadeElement(el: HTMLAudioElement, target: number, ms: number) {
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
    }
  }, 40);
}
