/**
 * Narration for read-aloud text: speak it with the browser's offline voices (the default) or Kokoro voices made on this
 * device, give quoted speech to a cast of character voices, respell names the DM lists, and light up the sentence read.
 * Settings live on this device (localStorage); the cast and pronunciations are per adventure.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { speechLines, type SpeechLine } from "@cs/engine";
import { narrator, parseKokoro, type Utterance, type VoiceRef } from "../lib/narration/narrator";
import { KOKORO_MODELS, KOKORO_VOICES, kokoroVoiceLabel } from "../lib/narration/kokoro-voices";
import { chooseModel, cpuOnly, downloadModel, dropPrepared, getSpeed, hasWebGpu, kokoroSupported, prepare, removeModel, setCpuOnly, storedModels, subscribeSpeed, warmUp } from "../lib/narration/kokoro";
import { respell } from "../lib/narration/say";
import { Button, Card, Select } from "./ui";

// ------------------------------------------------------------ settings (this device)

export type NarrationSettings = { narrator: VoiceRef; character: VoiceRef; rate: number; cast: Record<string, Record<string, VoiceRef>>; say: Record<string, Record<string, string>> };
const KEY = "narration:v1";
const DEFAULTS: NarrationSettings = { narrator: "", character: "", rate: 1, cast: {}, say: {} };
let current: NarrationSettings = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULTS; }
})();
const settingsListeners = new Set<() => void>();
function setSettings(fn: (s: NarrationSettings) => NarrationSettings) {
  current = fn(current);
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* not persisted */ }
  for (const f of settingsListeners) f();
}
export const useNarrationSettings = () => useSyncExternalStore((f) => { settingsListeners.add(f); return () => { settingsListeners.delete(f); }; }, () => current);

// ------------------------------------------------------------ voices

function useWebVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => (typeof speechSynthesis === "undefined" ? [] : speechSynthesis.getVoices()));
  useEffect(() => {
    if (typeof speechSynthesis === "undefined") return;
    const upd = () => setVoices(speechSynthesis.getVoices());
    upd();
    speechSynthesis.addEventListener("voiceschanged", upd);
    return () => speechSynthesis.removeEventListener("voiceschanged", upd);
  }, []);
  return voices;
}

let storedCache: string[] = [];
const storedListeners = new Set<() => void>();
async function refreshStored() { storedCache = await storedModels(); for (const f of storedListeners) f(); }
function useStoredModels() {
  useEffect(() => { void refreshStored(); }, []);
  return useSyncExternalStore((f) => { storedListeners.add(f); return () => { storedListeners.delete(f); }; }, () => storedCache);
}

/** The first offline English voice (else any offline one, else any). */
function autoVoice(web: SpeechSynthesisVoice[]): VoiceRef | null {
  const local = web.filter((v) => v.localService);
  const v = local.find((x) => /^en/i.test(x.lang)) ?? local[0] ?? web.find((x) => /^en/i.test(x.lang)) ?? web[0];
  return v ? `web:${v.voiceURI}` : null;
}

/** A voice that can speak now: a Kokoro voice once the model is downloaded, a web voice only if this browser has it. */
function usable(ref: VoiceRef, stored: string[], web: SpeechSynthesisVoice[]): boolean {
  if (!ref) return false;
  const kv = parseKokoro(ref);
  if (kv) return stored.length > 0 && KOKORO_VOICES.some((v) => v.id === kv);
  return web.some((v) => `web:${v.voiceURI}` === ref);
}

function VoiceSelect({ value, onChange, stored, web, empty, label }: { value: VoiceRef; onChange: (v: VoiceRef) => void; stored: string[]; web: SpeechSynthesisVoice[]; empty: string; label: string }) {
  const local = web.filter((v) => v.localService), online = web.filter((v) => !v.localService);
  return (
    <Select aria-label={label} className="w-full! min-w-0 px-2! py-0.5! text-xs!" value={value} onChange={(ev) => onChange(ev.target.value)}>
      <option value="">{empty}</option>
      {kokoroSupported() && (["UK", "US"] as const).map((acc) => (
        <optgroup key={acc} label={`Kokoro, ${acc} (made on this device)${stored.length ? "" : ": download it first"}`}>
          {KOKORO_VOICES.filter((v) => v.accent === acc).map((v) => <option key={v.id} value={`kokoro:${v.id}`} disabled={!stored.length}>{kokoroVoiceLabel(v)}</option>)}
        </optgroup>
      ))}
      {local.length > 0 && <optgroup label="Device voices (offline)">{local.map((v) => <option key={v.voiceURI} value={`web:${v.voiceURI}`}>{v.name} ({v.lang})</option>)}</optgroup>}
      {online.length > 0 && <optgroup label="Online voices (send the text to Microsoft or Google)">{online.map((v) => <option key={v.voiceURI} value={`web:${v.voiceURI}`}>{v.name} ({v.lang}) · online</option>)}</optgroup>}
    </Select>
  );
}

// ------------------------------------------------------------ narrated read-aloud text

export function useNarrator() {
  return useSyncExternalStore(narrator.subscribe, narrator.getState);
}

/**
 * Read-aloud boxes with narration: ▶ on each box, the sentence being read lit up. `play` (from useNarration) starts
 * all of them.
 */
export function useNarration(texts: string[], adventure: string) {
  const s = useNarrationSettings();
  const web = useWebVoices();
  const stored = useStoredModels();
  const cast = s.cast[adventure] ?? {};
  const names = Object.keys(cast).join("\n");
  const lines = useMemo(() => speechLines(texts, names ? names.split("\n") : []), [texts, names]);
  const auto = autoVoice(web);
  const pick = (ref: VoiceRef | undefined, fallback: VoiceRef | null) => (ref && usable(ref, stored, web) ? ref : fallback);
  const say = s.say[adventure] ?? {};
  const narr = pick(s.narrator, auto);
  const charV = pick(s.character, narr);
  // get the model going while the DM reads the scene
  useEffect(() => { for (const v of [narr, charV]) { const k = v && parseKokoro(v); if (k) warmUp(k); } }, [narr, charV]);
  const voiceFor = (l: SpeechLine) => (l.speaker === undefined ? narr : l.speaker ? pick(cast[l.speaker], charV) : charV);
  const utterances = (box?: number) => {
    const list: Utterance[] = [];
    lines.forEach((l, key) => {
      if (box !== undefined && l.box !== box) return;
      const voice = voiceFor(l);
      if (voice) list.push({ key, text: respell(l.text, say), voice });
    });
    return list;
  };
  // make the scene's Kokoro lines in the background while the DM reads it, so narration doesn't stall on slow devices
  const all = utterances();
  const plan = JSON.stringify(all.flatMap((u) => { const k = parseKokoro(u.voice); return k ? [{ voice: k, text: u.text }] : []; }));
  useEffect(() => {
    const todo = JSON.parse(plan) as { voice: string; text: string }[];
    if (!todo.length) return;
    prepare(todo, s.rate);
    return () => dropPrepared();
  }, [plan, s.rate]);
  const play = (box?: number) => {
    const list = box === undefined ? all : utterances(box);
    if (!list.length) return narrator.fail("No voice to read with: this browser has no speech voices; download Kokoro under Narration.");
    void narrator.play(list, s.rate);
  };
  return { lines, play };
}

export function NarratedText({ texts, lines, play }: { texts: string[]; lines: SpeechLine[]; play: (box?: number) => void }) {
  const st = useNarrator();
  if (!texts.length) return null;
  return (
    <div className="space-y-2" aria-label="Read aloud">
      {texts.map((t, box) => {
        const mine = lines.map((l, key) => ({ ...l, key })).filter((l) => l.box === box);
        const parts: React.ReactNode[] = [];
        let at = 0;
        for (const l of mine) {
          if (l.start > at) parts.push(t.slice(at, l.start));
          parts.push(<span key={l.key} className={st.line === l.key ? "rounded bg-amber-400/40 not-italic" : l.speaker !== undefined ? "text-amber-900 dark:text-amber-200" : ""} data-line={l.key}>{t.slice(l.start, l.end)}</span>);
          at = l.end;
        }
        if (at < t.length) parts.push(t.slice(at));
        return (
          <div key={box} className="flex items-start gap-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-2">
            <p className="min-w-0 flex-1 text-sm italic">{parts}</p>
            <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-label={`Read box ${box + 1} aloud`} title="Read this aloud" onClick={() => play(box)}>▶</Button>
          </div>
        );
      })}
    </div>
  );
}

/** Read the story aloud by itself as each scene opens (this device; assisted mode's Play page). */
export const storyAutoRead = () => { try { return localStorage.getItem("story-autoplay") !== "0"; } catch { return true; } };
export const setStoryAutoRead = (on: boolean) => { try { localStorage.setItem("story-autoplay", on ? "1" : "0"); } catch { /* private mode */ } };

/**
 * One segment of the story (assisted mode): the scene's read-aloud text, read out by itself when allowed (the browser
 * lets sound start only after a click on the page), and done when the reading ends or the party presses Continue.
 */
export function StorySegment({ texts, adventure, autoplay, done, onDone }: { texts: string[]; adventure: string; autoplay: boolean; done: boolean; onDone: () => void }) {
  const { lines, play } = useNarration(texts, adventure);
  const st = useNarrator();
  const started = useRef(false), was = useRef(false);
  useEffect(() => {
    const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive ?? true;
    if (!autoplay || done || !texts.length || started.current || !active) return;
    started.current = true;
    const t = setTimeout(() => play(), 500);
    return () => clearTimeout(t);
  }, [autoplay]); // eslint-disable-line react-hooks/exhaustive-deps
  // the reading ended (or was stopped): the segment is done
  useEffect(() => {
    if (st.playing) was.current = true;
    else if (was.current) { was.current = false; if (!st.error) onDone(); }
  }, [st.playing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!texts.length) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2"><NarrationControls play={play} /><NarrationError /></div>
      <NarratedText texts={texts} lines={lines} play={play} />
      {!done && <div className="flex justify-end"><Button className="px-3 py-1 text-sm" aria-label="Continue the story" onClick={() => { narrator.stop(); onDone(); }}>Continue ›</Button></div>}
    </div>
  );
}

export function NarrationControls({ play }: { play: () => void }) {
  const st = useNarrator();
  useEffect(() => () => narrator.stop(), []);
  return (
    <span className="flex items-center gap-1">
      {!st.playing && <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => play()}>▶ Narrate</Button>}
      {st.playing && !st.paused && <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => narrator.pause()}>Pause</Button>}
      {st.playing && st.paused && <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => narrator.resume()}>Resume</Button>}
      {st.playing && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => narrator.stop()}>Stop</Button>}
      {st.playing && st.line === null && <span className="text-xs text-subtle" role="status">Preparing voice…</span>}
    </span>
  );
}

export function NarrationError() {
  const st = useNarrator();
  return st.error ? <p className="text-xs text-red-600 dark:text-red-400" role="alert">Narration: {st.error}</p> : null;
}

// ------------------------------------------------------------ the voices panel

function speedNote(x: number) {
  const r = x >= 10 ? Math.round(x) : Math.round(x * 10) / 10;
  if (x >= 1.5) return `It makes speech ${r}× faster than it plays.`;
  return `It makes speech about ${r}× as fast as it plays, so each scene is prepared while you read it: wait a little before narrating a long one.`;
}

const SAMPLE = "The road ahead is dark, but the lantern still burns. Stay close, and keep your blades ready.";

/** The voices in one line (assisted mode's Play page); "More voices" opens the full panel (Kokoro, cast, pronunciations). */
export function VoiceBar({ adventure, suggestions }: { adventure: string; suggestions: string[] }) {
  const s = useNarrationSettings();
  const web = useWebVoices();
  const stored = useStoredModels();
  const [more, setMore] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs" aria-label="Voices">
        <label className="flex min-w-0 items-center gap-1.5"><span className="text-muted">Narrator</span>
          <span className="w-44 min-w-0"><VoiceSelect label="Narrator voice" value={s.narrator} onChange={(v) => setSettings((x) => ({ ...x, narrator: v }))} stored={stored} web={web} empty="Automatic" /></span></label>
        <label className="flex min-w-0 items-center gap-1.5"><span className="text-muted">Characters</span>
          <span className="w-44 min-w-0"><VoiceSelect label="Character voice" value={s.character} onChange={(v) => setSettings((x) => ({ ...x, character: v }))} stored={stored} web={web} empty="Same as the narrator" /></span></label>
        <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer voice settings" : "More voices…"}</Button>
      </div>
      {more && <NarrationPanel adventure={adventure} suggestions={suggestions} open />}
    </div>
  );
}

export function NarrationPanel({ adventure, suggestions, open }: { adventure: string; suggestions: string[]; open?: boolean }) {
  const s = useNarrationSettings();
  const web = useWebVoices();
  const stored = useStoredModels();
  const [loading, setLoading] = useState<Record<string, number>>({});
  const [err, setErr] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [word, setWord] = useState(""), [as, setAs] = useState("");
  const [gpu, setGpu] = useState<boolean | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [cpu, setCpu] = useState(cpuOnly);
  const speed = useSyncExternalStore(subscribeSpeed, getSpeed);
  useEffect(() => { void hasWebGpu().then(setGpu); }, [cpu]);
  useEffect(() => { void chooseModel(stored as ("full" | "compact")[]).then((c) => setRunning(c ? `${c.model.name} on ${c.device === "webgpu" ? "the GPU (WebGPU)" : "the CPU"}` : null)); }, [stored, cpu]);
  const cast = s.cast[adventure] ?? {};
  const say = s.say[adventure] ?? {};
  const setCast = (fn: (c: Record<string, VoiceRef>) => Record<string, VoiceRef>) => setSettings((x) => ({ ...x, cast: { ...x.cast, [adventure]: fn(x.cast[adventure] ?? {}) } }));
  const setSay = (fn: (c: Record<string, string>) => Record<string, string>) => setSettings((x) => ({ ...x, say: { ...x.say, [adventure]: fn(x.say?.[adventure] ?? {}) } }));
  const addName = (n: string) => { const t = n.trim(); if (t && !(t in cast)) setCast((c) => ({ ...c, [t]: "" })); };

  const download = async (id: string) => {
    const m = KOKORO_MODELS.find((x) => x.id === id)!;
    setErr(null);
    setLoading((l) => ({ ...l, [id]: 0 }));
    try { await downloadModel(m, (f) => setLoading((l) => ({ ...l, [id]: f }))); await refreshStored(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setLoading((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== id)));
  };
  const remove = async (id: string) => { await removeModel(KOKORO_MODELS.find((x) => x.id === id)!); await refreshStored(); };
  const tryVoice = (voice: VoiceRef) => { if (voice) void narrator.play([{ key: -1, text: respell(SAMPLE, say), voice }], s.rate); };
  const offline = web.filter((v) => v.localService).length, online = web.length - offline;
  const recommended = gpu === false ? "compact" : "full";

  return (
    <Card title="Narration" {...(open ? {} : { collapseKey: "cockpit:narration", defaultOpen: false })}>
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
          <span className="text-xs text-muted">Narrator</span>
          <span className="flex min-w-0 gap-1"><VoiceSelect label="Narrator voice" value={s.narrator} onChange={(v) => setSettings((x) => ({ ...x, narrator: v }))} stored={stored} web={web} empty="Automatic (first offline voice)" />
            <Button variant="ghost" className="px-1.5 py-0 text-xs" onClick={() => tryVoice(s.narrator || autoVoice(web) || "")}>Try</Button></span>
          <span className="text-xs text-muted">Characters</span>
          <span className="flex min-w-0 gap-1"><VoiceSelect label="Character voice" value={s.character} onChange={(v) => setSettings((x) => ({ ...x, character: v }))} stored={stored} web={web} empty="Same as the narrator" />
            <Button variant="ghost" className="px-1.5 py-0 text-xs" disabled={!s.character} onClick={() => tryVoice(s.character)}>Try</Button></span>
          <span className="text-xs text-muted">Speed</span>
          <span className="flex items-center gap-2"><input type="range" aria-label="Speed" min={0.7} max={1.4} step={0.05} value={s.rate} onChange={(ev) => { const r = Number(ev.target.value); setSettings((x) => ({ ...x, rate: r })); }} /><span className="text-xs">{s.rate.toFixed(2)}×</span></span>
        </div>
        <p className="text-xs text-subtle">
          {web.length ? `This browser has ${offline} offline and ${online} online voice${online === 1 ? "" : "s"}.` : "This browser has no speech voices of its own; download Kokoro."}
          {" "}Offline voices and Kokoro keep the text on this device; online voices send it to Microsoft or Google.
        </p>

        <div>
          <p className="text-xs font-semibold uppercase text-subtle">Cast</p>
          <p className="text-xs text-muted">Quotes go to the character named nearest them in the text; others get the character voice.</p>
          <ul className="mt-1 space-y-1" aria-label="Cast">
            {Object.entries(cast).map(([name, v]) => (
              <li key={name} className="flex items-center gap-1">
                <span className="w-28 shrink-0 truncate text-xs font-medium" title={name}>{name}</span>
                <VoiceSelect label={`Voice for ${name}`} value={v} onChange={(nv) => setCast((c) => ({ ...c, [name]: nv }))} stored={stored} web={web} empty="Character voice" />
                <Button variant="ghost" className="px-1.5 py-0 text-xs" disabled={!v} onClick={() => tryVoice(v)}>Try</Button>
                <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-label={`Remove ${name}`} onClick={() => setCast((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== name)))}>✕</Button>
              </li>
            ))}
          </ul>
          <form className="mt-1 flex gap-1" onSubmit={(ev) => { ev.preventDefault(); addName(newName); setNewName(""); }}>
            <input aria-label="Cast name" className="min-w-0 flex-1 rounded border border-line bg-transparent px-2 py-0.5 text-xs" placeholder="Character name" value={newName} onChange={(ev) => setNewName(ev.target.value)} />
            <Button variant="secondary" className="px-2 py-0.5 text-xs" type="submit">Add</Button>
          </form>
          {suggestions.some((n) => !(n in cast)) && (
            <p className="mt-1 flex flex-wrap gap-1 text-xs">
              {suggestions.filter((n) => !(n in cast)).map((n) => <button key={n} type="button" className="rounded border border-line px-1.5 hover:bg-amber-500/10" onClick={() => addName(n)}>+ {n}</button>)}
            </p>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold uppercase text-subtle">Pronunciations</p>
          <p className="text-xs text-muted">Names the voices get wrong: write how to say them, e.g. Phandalin → fan-DAH-lin.</p>
          <ul className="mt-1 space-y-1" aria-label="Pronunciations">
            {Object.entries(say).map(([w, a]) => (
              <li key={w} className="flex items-center gap-1 text-xs">
                <span className="w-28 shrink-0 truncate font-medium" title={w}>{w}</span>
                <span className="min-w-0 flex-1">→ {a}</span>
                <Button variant="ghost" className="px-1.5 py-0 text-xs" onClick={() => void narrator.play([{ key: -1, text: respell(w, say), voice: s.narrator || autoVoice(web) || "" }], s.rate)}>Try</Button>
                <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-label={`Remove pronunciation ${w}`} onClick={() => setSay((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== w)))}>✕</Button>
              </li>
            ))}
          </ul>
          <form className="mt-1 flex gap-1" onSubmit={(ev) => { ev.preventDefault(); if (word.trim() && as.trim()) setSay((c) => ({ ...c, [word.trim()]: as.trim() })); setWord(""); setAs(""); }}>
            <input aria-label="Word" className="w-28 rounded border border-line bg-transparent px-2 py-0.5 text-xs" placeholder="Word" value={word} onChange={(ev) => setWord(ev.target.value)} />
            <input aria-label="Say it as" className="min-w-0 flex-1 rounded border border-line bg-transparent px-2 py-0.5 text-xs" placeholder="say it as" value={as} onChange={(ev) => setAs(ev.target.value)} />
            <Button variant="secondary" className="px-2 py-0.5 text-xs" type="submit">Add</Button>
          </form>
        </div>

        {kokoroSupported() && (
          <div>
            <p className="text-xs font-semibold uppercase text-subtle">Kokoro voices</p>
            <p className="text-xs text-muted">
              Natural-sounding voices made on this device: one download from Hugging Face, kept in this browser, with {KOKORO_VOICES.length} English voices.
              {gpu === null ? "" : gpu ? " This device has WebGPU: get the full model." : " This device has no WebGPU: the compact model suits it better."}
            </p>
            <ul className="mt-1 space-y-1.5" aria-label="Kokoro models">
              {KOKORO_MODELS.map((m) => {
                const has = stored.includes(m.id), pct = loading[m.id];
                return (
                  <li key={m.id} className="rounded border border-line p-1.5">
                    <div className="flex items-center gap-1">
                      <span className="min-w-0 flex-1 text-xs"><b>{m.name}</b> <span className="text-subtle">{m.mb} MB</span>{m.id === recommended && <span className="text-subtle"> · recommended here</span>}</span>
                      {pct !== undefined ? <span className="text-xs" role="progressbar" aria-valuenow={Math.round(pct * 100)}>{Math.round(pct * 100)}%</span>
                        : has ? <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-label={`Remove ${m.name}`} onClick={() => void remove(m.id)}>Remove</Button>
                        : <Button variant={m.id === recommended ? "secondary" : "ghost"} className="px-1.5 py-0 text-xs" aria-label={`Download ${m.name}`} onClick={() => void download(m.id)}>Download</Button>}
                    </div>
                    <p className="text-xs text-muted">{m.note}</p>
                  </li>
                );
              })}
            </ul>
            {running && <p className="mt-1 text-xs text-muted" role="status">Using {running}.{speed !== null && <> {speedNote(speed)}</>}</p>}
            <label className="mt-1 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={cpu} onChange={(ev) => { const on = ev.target.checked; setCpuOnly(on); setCpu(on); }} />
              Use the CPU, not the GPU (if narration stalls while a game or another app is using the graphics card)
            </label>
            {err && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{err}</p>}
            <p className="mt-1 text-[11px] text-subtle">
              Kokoro-82M (Apache-2.0, hexgrad) runs in ONNX Runtime Web (MIT); phonemes by espeak-ng (GPL-3.0, source at github.com/espeak-ng/espeak-ng)
              in phonemizer.js (Apache-2.0), a separate program your browser downloads from cdn.jsdelivr.net the first time narration speaks; it isn't part of this app. Each voice is a 0.5 MB style file, fetched the first time it speaks.
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
