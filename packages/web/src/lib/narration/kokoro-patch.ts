/**
 * A fix to the Kokoro model for WebGPU. On some GPUs (seen on an AMD RX 9070 XT, ONNX Runtime Web 1.22–1.33) the
 * vocoder's second upsampling layer, a 1-D ConvTranspose (256→128 channels, kernel 12, stride 6), comes out wrong
 * while every other layer is right, and the voice is mangled. This rewrites that one node as the same maths with
 * ordinary ops (spread the input out with zeros, then a Conv with the kernel turned around), which those GPUs get
 * right. The model is the pinned one, so the node is found by its exact bytes; anything else is left as it is.
 *
 * ONNX files are protobuf: ModelProto field 7 is the graph, GraphProto field 1 the nodes. The graph is rebuilt with
 * the one node swapped for the new ones, in its place (nodes stay in order).
 */

// ---- a little protobuf, enough to write NodeProtos ----
const enc = new TextEncoder();
function varint(n: number | bigint): number[] {
  let v = BigInt.asUintN(64, BigInt(n));
  const out: number[] = [];
  while (v >= 0x80n) { out.push(Number(v & 0x7fn) | 0x80); v >>= 7n; }
  out.push(Number(v));
  return out;
}
const key = (field: number, wire: number) => varint((field << 3) | wire);
const bytesField = (field: number, b: Uint8Array | number[]) => [...key(field, 2), ...varint(b.length), ...b];
const str = (field: number, s: string) => bytesField(field, enc.encode(s));
const int = (field: number, n: number) => [...key(field, 0), ...varint(n)];
const packed = (field: number, ns: number[]) => bytesField(field, ns.flatMap((n) => varint(n)));

// AttributeProto: name 1, i 3, t 5, ints 8, s 4, type 20 (INT 2, STRING 3, TENSOR 4, INTS 7)
const attrInts = (name: string, ns: number[]) => bytesField(5, [...str(1, name), ...ns.flatMap((n) => int(8, n)), ...int(20, 7)]);
const attrInt = (name: string, n: number) => bytesField(5, [...str(1, name), ...int(3, n), ...int(20, 2)]);
const attrStr = (name: string, s: string) => bytesField(5, [...str(1, name), ...str(4, s), ...int(20, 3)]);
// TensorProto: dims 1, data_type 2 (INT64 7), int64_data 7, name 8
const attrInt64s = (name: string, tensor: string, ns: number[]) =>
  bytesField(5, [...str(1, name), ...bytesField(5, [...int(1, ns.length), ...int(2, 7), ...packed(7, ns), ...str(8, tensor)]), ...int(20, 4)]);

// NodeProto: input 1, output 2, name 3, op_type 4, attribute 5
function node(op: string, name: string, inputs: string[], outputs: string[], attrs: number[][] = []): number[] {
  return [...inputs.flatMap((s) => str(1, s)), ...outputs.flatMap((s) => str(2, s)), ...str(3, name), ...str(4, op), ...attrs.flat()];
}

// ---- the node to replace, as stored in the pinned model ----
const G = "/decoder/decoder/generator/";
const X = `${G}LeakyRelu_1_output_0`, W = `${G}Mul_1_output_0`, B = "decoder.decoder.generator.ups.1.bias";
const Y = `${G}ups.1/ConvTranspose_output_0`;
const K = 12, S = 6, PAD = 3;
const OLD = node("ConvTranspose", `${G}ups.1/ConvTranspose`, [X, W, B], [Y], [
  attrInts("dilations", [1]), attrInt("group", 1), attrInts("kernel_shape", [K]), attrInts("pads", [PAD, PAD]), attrInts("strides", [S]),
]);

function replacement(): number[][] {
  const p = "/kokoro_fix/ups1/";
  const konst = (n: string, v: number[]) => node("Constant", p + n, [], [p + n], [attrInt64s("value", p + n + "_v", v)]);
  return [
    konst("ax3", [3]), konst("pads", [0, 0, 0, 0, 0, 0, 0, S - 1]), konst("shape", [0, 0, -1]),
    konst("flip", Array.from({ length: K }, (_, i) => K - 1 - i)),
    // x [1,C,L] → [1,C,L,1] → [1,C,L,S] (zeros after each sample) → [1,C,L·S]
    node("Unsqueeze", p + "Unsqueeze", [X, p + "ax3"], [p + "x4"]),
    node("Pad", p + "Pad", [p + "x4", p + "pads"], [p + "xpad"], [attrStr("mode", "constant")]),
    node("Reshape", p + "Reshape", [p + "xpad", p + "shape"], [p + "xup"]),
    // weights [Cin,Cout,K] → [Cout,Cin,K], kernel reversed
    node("Transpose", p + "Transpose", [W], [p + "wt"], [attrInts("perm", [1, 0, 2])]),
    node("Gather", p + "Gather", [p + "wt", p + "flip"], [p + "wf"], [attrInt("axis", 2)]),
    // same length out as the ConvTranspose: L·S + (K−1−PAD) + (K−1−PAD−(S−1)) − K + 1 = (L−1)·S + K − 2·PAD
    node("Conv", p + "Conv", [p + "xup", p + "wf", B], [Y], [
      attrInts("dilations", [1]), attrInt("group", 1), attrInts("kernel_shape", [K]), attrInts("pads", [K - 1 - PAD, K - 1 - PAD - (S - 1)]), attrInts("strides", [1]),
    ]),
  ];
}

// ---- reading ----
function readVarint(b: Uint8Array, pos: number): [number, number] {
  let v = 0, mul = 1;
  for (;;) {
    const x = b[pos++];
    v += (x & 0x7f) * mul;
    if (x < 0x80) return [v, pos];
    mul *= 128;
  }
}

/** Each field of a message between start and end: number, wire type, and where its value is. */
function* fields(b: Uint8Array, start: number, end: number) {
  let pos = start;
  while (pos < end) {
    const at = pos;
    const [k, p1] = readVarint(b, pos);
    const field = Math.floor(k / 8), wire = k & 7;
    let vStart = p1, vEnd: number;
    if (wire === 0) vEnd = readVarint(b, p1)[1];
    else if (wire === 1) vEnd = p1 + 8;
    else if (wire === 5) vEnd = p1 + 4;
    else if (wire === 2) { const [len, p2] = readVarint(b, p1); vStart = p2; vEnd = p2 + len; }
    else throw new Error(`Unexpected protobuf wire type ${wire}`);
    pos = vEnd;
    yield { field, wire, at, vStart, vEnd };
  }
}

const same = (b: Uint8Array, start: number, end: number, want: number[]) => {
  if (end - start !== want.length) return false;
  for (let i = 0; i < want.length; i++) if (b[start + i] !== want[i]) return false;
  return true;
};

/** The model with the broken ConvTranspose rewritten, or the same bytes if it isn't there (another model, or done). */
export function patchKokoro(model: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  let graph: { at: number; vStart: number; vEnd: number } | null = null;
  for (const f of fields(model, 0, model.length)) if (f.field === 7 && f.wire === 2) graph = f;
  if (!graph) return model;
  let target: { at: number; vEnd: number } | null = null;
  for (const f of fields(model, graph.vStart, graph.vEnd)) {
    if (f.field === 1 && f.wire === 2 && same(model, f.vStart, f.vEnd, OLD)) { target = f; break; }
  }
  if (!target) return model;
  const insert = Uint8Array.from(replacement().flatMap((n) => bytesField(1, n)));
  const graphLen = (graph.vEnd - graph.vStart) - (target.vEnd - target.at) + insert.length;
  const head = Uint8Array.from([...key(7, 2), ...varint(graphLen)]);
  const out = new Uint8Array(graph.at + head.length + graphLen + (model.length - graph.vEnd));
  let o = 0;
  const put = (part: Uint8Array) => { out.set(part, o); o += part.length; };
  put(model.subarray(0, graph.at));
  put(head);
  put(model.subarray(graph.vStart, target.at));
  put(insert);
  put(model.subarray(target.vEnd, graph.vEnd));
  put(model.subarray(graph.vEnd));
  return out;
}
