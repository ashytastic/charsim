/**
 * Plays a list of lines, each in its own voice: the browser's speech voices (speechSynthesis) or Piper (made on this
 * device in a worker, played through Web Audio; the next lines are made while one plays).
 * A voice is named by a string: "web:<voiceURI>" or "piper:<model id>#<speaker>".
 */
import { synthesize } from "./piper";

export type VoiceRef = string;
export type Utterance = { key: number; text: string; voice: VoiceRef };
export type NarratorState = { playing: boolean; paused: boolean; line: number | null; error: string | null };

export const parsePiper = (v: VoiceRef) => {
  const m = /^piper:([^#]+)#(.*)$/.exec(v);
  return m ? { model: m[1], speaker: m[2] } : null;
};

const AHEAD = 2;

export class Narrator {
  state: NarratorState = { playing: false, paused: false, line: null, error: null };
  private listeners = new Set<() => void>();
  private run = 0;
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getState = () => this.state;
  private set(s: Partial<NarratorState>) { this.state = { ...this.state, ...s }; for (const f of this.listeners) f(); }

  async play(list: Utterance[], rate = 1) {
    this.stop();
    const run = ++this.run;
    if (!list.length) return;
    this.set({ playing: true, paused: false, line: null, error: null });
    // Piper lines are made ahead of time, a couple at a time
    const made = new Map<number, Promise<{ pcm: Float32Array; sampleRate: number }>>();
    const make = (i: number) => {
      const u = list[i];
      const pp = u && parsePiper(u.voice);
      if (!pp || made.has(i)) return;
      const pr = synthesize(pp.model, pp.speaker, u.text, rate);
      pr.catch(() => {});
      made.set(i, pr);
    };
    try {
      for (let i = 0; i < list.length; i++) {
        if (run !== this.run) return;
        for (let k = i; k <= i + AHEAD; k++) make(k);
        const u = list[i];
        if (parsePiper(u.voice)) {
          const audio = await made.get(i)!;
          if (run !== this.run) return;
          this.set({ line: u.key });
          await this.playPcm(audio, run);
        } else {
          this.set({ line: u.key });
          await this.speakWeb(u, rate, run);
        }
        made.delete(i);
      }
    } catch (e) {
      if (run === this.run) this.set({ error: e instanceof Error ? e.message : String(e) });
    }
    if (run === this.run) this.set({ playing: false, paused: false, line: null });
  }

  private async playPcm(a: { pcm: Float32Array; sampleRate: number }, run: number) {
    if (run !== this.run) return;
    this.ctx ??= new AudioContext();
    if (this.ctx.state === "suspended" && !this.state.paused) await this.ctx.resume();
    const buf = this.ctx.createBuffer(1, a.pcm.length, a.sampleRate);
    buf.copyToChannel(a.pcm as Float32Array<ArrayBuffer>, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    this.source = src;
    await new Promise<void>((done) => { src.onended = () => done(); src.start(); });
    this.source = null;
  }

  private speakWeb(u: Utterance, rate: number, run: number) {
    return new Promise<void>((done, fail) => {
      if (run !== this.run) return done();
      if (typeof speechSynthesis === "undefined") return fail(new Error("This browser has no speech voices"));
      const ut = new SpeechSynthesisUtterance(u.text);
      const uri = u.voice.replace(/^web:/, "");
      const v = speechSynthesis.getVoices().find((x) => x.voiceURI === uri);
      if (v) { ut.voice = v; ut.lang = v.lang; }
      ut.rate = rate;
      ut.onend = () => done();
      ut.onerror = (ev) => (ev.error === "interrupted" || ev.error === "canceled" ? done() : fail(new Error(`Speech failed: ${ev.error}`)));
      speechSynthesis.speak(ut);
    });
  }

  pause() {
    if (!this.state.playing) return;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.pause();
    void this.ctx?.suspend();
    this.set({ paused: true });
  }

  resume() {
    if (!this.state.paused) return;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.resume();
    void this.ctx?.resume();
    this.set({ paused: false });
  }

  fail(message: string) { this.stop(); this.set({ error: message }); }

  stop() {
    this.run++;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    if (this.source) { try { this.source.onended?.(new Event("ended")); this.source.stop(); } catch { /* already stopped */ } this.source = null; }
    void this.ctx?.resume();
    if (this.state.playing) this.set({ playing: false, paused: false, line: null });
  }
}

export const narrator = new Narrator();
