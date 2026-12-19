/**
 * Narration for read-aloud text: speak it with the browser's offline voices (the default) or Piper voices made on this
 * device, give quoted speech to a cast of character voices, and light up the sentence being read.
 * Settings live on this device (localStorage); the cast is per adventure.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { speechLines, type SpeechLine } from "@dnd/engine";
import { narrator, parsePiper, type Utterance, type VoiceRef } from "../lib/narration/narrator";
import { PIPER_MODELS } from "../lib/narration/piper-voices";
import { downloadModel, piperSupported, removeModel, storedModels } from "../lib/narration/piper";
import { Button, Card, Select } from "./ui";

// ------------------------------------------------------------ settings (this device)

export type NarrationSettings = { narrator: VoiceRef; character: VoiceRef; rate: number; cast: Record<string, Record<string, VoiceRef>> };
const KEY = "narration:v1";
const DEFAULTS: NarrationSettings = { narrator: "", character: "", rate: 1, cast: {} };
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

/** A voice that can speak now: a Piper voice only once downloaded, a web voice only if this browser has it. */
function usable(ref: VoiceRef, stored: string[], web: SpeechSynthesisVoice[]): boolean {
  if (!ref) return false;
  const pp = parsePiper(ref);
  if (pp) return stored.includes(pp.model);
  return web.some((v) => `web:${v.voiceURI}` === ref);
}

export function voiceLabel(ref: VoiceRef, web: SpeechSynthesisVoice[]): string {
  const pp = parsePiper(ref);
  if (pp) return PIPER_MODELS.find((m) => m.id === pp.model)?.speakers.find((s) => s.id === pp.speaker)?.name ?? pp.model;
  return web.find((v) => `web:${v.voiceURI}` === ref)?.name ?? "—";
}

function VoiceSelect({ value, onChange, stored, web, empty, label }: { value: VoiceRef; onChange: (v: VoiceRef) => void; stored: string[]; web: SpeechSynthesisVoice[]; empty: string; label: string }) {
  const local = web.filter((v) => v.localService), online = web.filter((v) => !v.localService);
  return (
    <Select aria-label={label} className="w-full! min-w-0 px-2! py-0.5! text-xs!" value={value} onChange={(ev) => onChange(ev.target.value)}>
      <option value="">{empty}</option>
      {piperSupported() && (
        <optgroup label="Piper (made on this device)">
          {PIPER_MODELS.flatMap((m) => m.speakers.map((s) => (
            <option key={`${m.id}#${s.id}`} value={`piper:${m.id}#${s.id}`} disabled={!stored.includes(m.id)}>
              {s.name}: {s.vibe}{stored.includes(m.id) ? "" : " (download first)"}
            </option>
          )))}
        </optgroup>
      )}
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
  const narr = pick(s.narrator, auto);
  const charV = pick(s.character, narr);
  const voiceFor = (l: SpeechLine) => (l.speaker === undefined ? narr : l.speaker ? pick(cast[l.speaker], charV) : charV);
  const play = (box?: number) => {
    const list: Utterance[] = [];
    lines.forEach((l, key) => {
      if (box !== undefined && l.box !== box) return;
      const voice = voiceFor(l);
      if (voice) list.push({ key, text: l.text, voice });
    });
    if (!list.length) return narrator.fail("No voice to read with: this browser has no speech voices; download a Piper voice under Narration.");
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

const SAMPLE = "The road ahead is dark, but the lantern still burns. Stay close, and keep your blades ready.";

export function NarrationPanel({ adventure, suggestions }: { adventure: string; suggestions: string[] }) {
  const s = useNarrationSettings();
  const web = useWebVoices();
  const stored = useStoredModels();
  const [loading, setLoading] = useState<Record<string, number>>({});
  const [err, setErr] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const cast = s.cast[adventure] ?? {};
  const setCast = (fn: (c: Record<string, VoiceRef>) => Record<string, VoiceRef>) => setSettings((x) => ({ ...x, cast: { ...x.cast, [adventure]: fn(x.cast[adventure] ?? {}) } }));
  const addName = (n: string) => { const t = n.trim(); if (t && !(t in cast)) setCast((c) => ({ ...c, [t]: "" })); };

  const download = async (id: string) => {
    const m = PIPER_MODELS.find((x) => x.id === id)!;
    setErr(null);
    setLoading((l) => ({ ...l, [id]: 0 }));
    try { await downloadModel(m, (f) => setLoading((l) => ({ ...l, [id]: f }))); await refreshStored(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setLoading((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== id)));
  };
  const remove = async (id: string) => { await removeModel(PIPER_MODELS.find((x) => x.id === id)!); await refreshStored(); };
  const tryVoice = (voice: VoiceRef) => { if (voice) void narrator.play([{ key: -1, text: SAMPLE, voice }], s.rate); };
  const offline = web.filter((v) => v.localService).length, online = web.length - offline;

  return (
    <Card title="Narration" collapseKey="cockpit:narration" defaultOpen={false}>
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
          {web.length ? `This browser has ${offline} offline and ${online} online voice${online === 1 ? "" : "s"}.` : "This browser has no speech voices of its own; download a Piper voice."}
          {" "}Offline voices and Piper keep the text on this device; online voices send it to Microsoft or Google.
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

        {piperSupported() && (
          <div>
            <p className="text-xs font-semibold uppercase text-subtle">Piper voices</p>
            <p className="text-xs text-muted">Natural-sounding voices made on this device. Each is a one-time download from Hugging Face, kept in this browser.</p>
            <ul className="mt-1 space-y-1.5" aria-label="Piper voices">
              {PIPER_MODELS.map((m) => {
                const has = stored.includes(m.id), pct = loading[m.id];
                return (
                  <li key={m.id} className="rounded border border-line p-1.5">
                    <div className="flex items-center gap-1">
                      <span className="min-w-0 flex-1 text-xs"><b>{m.name}</b> <span className="text-subtle">{m.mb} MB · {m.license}</span></span>
                      {pct !== undefined ? <span className="text-xs" role="progressbar" aria-valuenow={Math.round(pct * 100)}>{Math.round(pct * 100)}%</span>
                        : has ? <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-label={`Remove ${m.name}`} onClick={() => void remove(m.id)}>Remove</Button>
                        : <Button variant="secondary" className="px-1.5 py-0 text-xs" aria-label={`Download ${m.name}`} onClick={() => void download(m.id)}>Download</Button>}
                    </div>
                    <ul className="mt-0.5 space-y-0.5">
                      {m.speakers.map((sp) => (
                        <li key={sp.id} className="flex items-center gap-1 text-xs text-muted">
                          <span className="min-w-0 flex-1">{m.speakers.length > 1 ? <b>{sp.name}: </b> : null}{sp.vibe}</span>
                          {has && <Button variant="ghost" className="px-1.5 py-0 text-xs" aria-label={`Try ${sp.name}`} onClick={() => tryVoice(`piper:${m.id}#${sp.id}`)}>Try</Button>}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
            {err && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{err}</p>}
            <p className="mt-1 text-[11px] text-subtle">
              Piper narration uses Piper (MIT), ONNX Runtime Web (MIT) and espeak-ng (GPL-3.0, source at github.com/rhasspy/espeak-ng)
              through piper-phonemize; voice models from huggingface.co/rhasspy/piper-voices under the licenses shown.
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
