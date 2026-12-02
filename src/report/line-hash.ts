// The SARIF `partialFingerprints.primaryLocationLineHash`.
//
// The same computation as GitHub's codeql-action (`src/fingerprints.ts`, function `hash`), so a
// result keeps its alert across runs whether the hash comes from this tool or from the upload step:
// a rolling hash over the first 100 characters of the file from the start of each line, spaces and
// tabs skipped, every line ending (\r, \n, \r\n) read as \n, the file followed by the code unit
// 65535 and enough zeros to fill the window. Arithmetic is on 64 bits with wrap-around (the action
// uses the `long` package); the value is printed as unsigned hexadecimal without leading zeros, then
// ":" and how many times that value has been printed so far in the file (1 for the first).
//
// Characters are UTF-16 code units of the file decoded as UTF-8 the way Node's stream decoder does
// it: a byte-order mark is kept as a character and an invalid sequence becomes U+FFFD.

const TAB = 9;
const SPACE = 32;
const LF = 10;
const CR = 13;
const EOF = 65535;
const BLOCK_SIZE = 100;
const MOD = 37n;
const MASK = (1n << 64n) - 1n;

function firstMod(): bigint {
  let m = 1n;
  for (let i = 0; i < BLOCK_SIZE; i++) m = (m * MOD) & MASK;
  return m;
}

const FIRST_MOD = firstMod();

/** The hash of every line of `text`, index 0 for line 1. Lines are counted as the action counts them. */
export function lineHashes(text: string): string[] {
  const window: number[] = new Array<number>(BLOCK_SIZE).fill(0);
  const lineNumbers: number[] = new Array<number>(BLOCK_SIZE).fill(-1);
  const out: string[] = [];
  const counts = new Map<string, number>();
  let hash = 0n;
  let index = 0;
  let lineNumber = 0;
  let lineStart = true;
  let prevCR = false;

  const outputHash = (): void => {
    const value = hash.toString(16);
    const n = (counts.get(value) ?? 0) + 1;
    counts.set(value, n);
    out[(lineNumbers[index] as number) - 1] = `${value}:${n}`;
    lineNumbers[index] = -1;
  };
  const updateHash = (current: number): void => {
    const begin = window[index] as number;
    window[index] = current;
    hash = (MOD * hash + BigInt(current) - FIRST_MOD * BigInt(begin)) & MASK;
    index = (index + 1) % BLOCK_SIZE;
  };
  const processCharacter = (code: number): void => {
    let current = code;
    if (current === SPACE || current === TAB || (prevCR && current === LF)) {
      prevCR = false;
      return;
    }
    if (current === CR) {
      current = LF;
      prevCR = true;
    } else {
      prevCR = false;
    }
    if (lineNumbers[index] !== -1) outputHash();
    if (lineStart) {
      lineStart = false;
      lineNumber++;
      lineNumbers[index] = lineNumber;
    }
    if (current === LF) lineStart = true;
    updateHash(current);
  };

  for (let i = 0; i < text.length; i++) processCharacter(text.charCodeAt(i));
  processCharacter(EOF);
  for (let i = 0; i < BLOCK_SIZE; i++) {
    if (lineNumbers[index] !== -1) outputHash();
    updateHash(0);
  }
  return out;
}

const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

/** The text the action hashes: the bytes decoded as Node's UTF-8 stream decoder decodes them. */
export function hashText(bytes: Uint8Array): string {
  return DECODER.decode(bytes);
}
