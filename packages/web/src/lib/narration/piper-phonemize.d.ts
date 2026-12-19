declare module "@diffusionstudio/piper-wasm/build/piper_phonemize.js" {
  type PhonemizeModule = { callMain(args: string[]): number };
  const createPiperPhonemize: (opts: { print?: (s: string) => void; printErr?: (s: string) => void; locateFile?: (f: string) => string }) => Promise<PhonemizeModule>;
  export default createPiperPhonemize;
}
