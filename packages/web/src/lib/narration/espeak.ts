/**
 * espeak-ng (GPL-3.0, github.com/espeak-ng/espeak-ng), compiled to WebAssembly in the phonemizer package
 * (github.com/xenova/phonemizer.js), is not part of this app's bundle and is not served by this site: the first time
 * narration needs phonemes, the browser downloads the unmodified phonemizer 1.2.1 file from the jsDelivr CDN as a
 * separate program, checks it against a pinned SHA-384 hash and runs it.
 */
export const ESPEAK_URL = "https://cdn.jsdelivr.net/npm/phonemizer@1.2.1/dist/phonemizer.js";
const ESPEAK_SHA384 = "w+2+zdHrz1bNypuNWcuFSZ+lMZIDvqjQsAHIHSu/L7QRv91/YI4G2Q7kypzaCtEx";

type Phonemizer = { phonemize(text: string, language?: string): Promise<string[]> };
let loading: Promise<Phonemizer> | undefined;

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));

/** The phonemizer, downloaded and checked once per page or worker. */
export function loadPhonemizer(): Promise<Phonemizer> {
  loading ??= (async () => {
    const res = await fetch(ESPEAK_URL, { mode: "cors", credentials: "omit" });
    if (!res.ok) throw new Error(`Couldn't download espeak-ng (HTTP ${res.status})`);
    const code = await res.arrayBuffer();
    if (b64(await crypto.subtle.digest("SHA-384", code)) !== ESPEAK_SHA384) throw new Error("The downloaded espeak-ng file doesn't match the expected version");
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    try {
      return (await import(/* @vite-ignore */ url)) as Phonemizer;
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  loading.catch(() => { loading = undefined; }); // try again next time
  return loading;
}
