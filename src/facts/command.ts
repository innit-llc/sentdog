// Commands (KbVendor.commands): the reader of queued command arrays. Some SDKs are one global
// function whose first arguments name the command (`fbq('init', id, {...})`, `gtag('consent',
// 'default', {...})`, a tag's `snowplow('enableFormTracking', {...})`); others take commands on a
// queue their snippet defines, as the push's own arguments (`uetq.push('set', {...})`) or as one array
// (`_paq.push(['setUserId', id])`, `Countly.q.push(['track_forms'])`). Each is read as the call of the
// path `[global, ...literal words]` (`fbq.init`, `_paq.setUserId`; a command function a package exports: its
// export path and the words), so init shapes, later calls and data
// calls name a command the way they name a method. Every argument keeps its written index (the config
// of `fbq('init', id, {...})` is argument 2), except for a command that is the vendor's method
// (KbCommand.asMethod), whose arguments are the method's. Only string literals name a command; a
// name held in a variable leaves the callee as it is. A command may hand the vendor's script a
// function it calls with its global object once loaded (`LOQ.push(['ready', LO => ...])`,
// KbCommand.callbackGlobal): inside it the parameter is read as that global (callbackGlobal, used by
// the resolver). No vendor is named here.

import type { Node as BabelNode } from "@babel/types";
import type { CalleeRef, KnowledgeBase } from "../types.ts";

interface CommandEntry {
  global: string | null;
  args: string[];
  asMethod: boolean;
  /** The index of the first command word among the written arguments (KbCommand.at). */
  at: number;
  /** KbCommand.instanceSuffix: the first word may carry the instances' names after this separator. */
  suffix?: { separator: string; list: string };
  /** KbCommand.instanceFirst: the array may start with the name of the instance. */
  first?: true;
  /** KbCommand.callbackGlobal: the argument (as the rows index it) whose function's first parameter is this global. */
  callback?: { argIndex: number; global: string };
}

interface CommandTable {
  /** Global function name -> its commands called as `g('cmd', ...)`, longest first. */
  byGlobal: Map<string, CommandEntry[]>;
  /** A queue's global path joined with "." -> its commands pushed as arguments (`q.push('cmd', ...)`), longest first. */
  byQueueArgs: Map<string, CommandEntry[]>;
  /** A queue's global path joined with "." -> its commands pushed as one array (`q.push(['cmd', ...])`), longest first. */
  byQueueArray: Map<string, CommandEntry[]>;
  /** A package and export path (`pkg\0default`) -> the commands of the function it exports, longest first. */
  byExport: Map<string, CommandEntry[]>;
  /** The first words of the exported commands (a cheap filter: such a call can have any local name). */
  exportedWords: Set<string>;
}

const TABLES = new WeakMap<KnowledgeBase, CommandTable>();

function add(map: Map<string, CommandEntry[]>, key: string, e: CommandEntry): void {
  const list = map.get(key) ?? [];
  if (!list.some((x) => x.global === e.global && x.at === e.at && x.args.length === e.args.length && x.args.every((w, i) => w === e.args[i]))) list.push(e);
  map.set(key, list);
}

function table(kb: KnowledgeBase): CommandTable {
  const hit = TABLES.get(kb);
  if (hit !== undefined) return hit;
  const out: CommandTable = { byGlobal: new Map(), byQueueArgs: new Map(), byQueueArray: new Map(), byExport: new Map(), exportedWords: new Set() };
  for (const v of kb.vendors) {
    for (const c of v.commands ?? []) {
      if (c.args.length === 0) continue;
      const g = c.global?.[0];
      const e: CommandEntry = {
        global: g ?? null,
        args: [...c.args],
        asMethod: c.asMethod === true,
        at: c.at ?? 0,
        ...(c.instanceSuffix !== undefined ? { suffix: c.instanceSuffix } : {}),
        ...(c.instanceFirst === true && c.queue?.elements === "array" ? { first: true as const } : {}),
        ...(c.callbackGlobal?.global[0] !== undefined ? { callback: { argIndex: c.callbackGlobal.argIndex, global: c.callbackGlobal.global[0] } } : {}),
      };
      if (c.exported !== undefined) {
        for (const pkg of c.exported.packages) add(out.byExport, `${pkg}\0${c.exported.path.join(".")}`, e);
        out.exportedWords.add(c.args[0] as string);
      }
      if (g === undefined || c.global?.length !== 1) continue;
      if (c.queue === undefined) add(out.byGlobal, g, e);
      else if (c.queue.path.length > 0) add(c.queue.elements === "array" ? out.byQueueArray : out.byQueueArgs, c.queue.path.join("."), e);
    }
  }
  const order = (a: CommandEntry, b: CommandEntry): number => b.args.length - a.args.length || a.at - b.at || (a.args.join("\0") < b.args.join("\0") ? -1 : a.args.join("\0") > b.args.join("\0") ? 1 : 0);
  for (const m of [out.byGlobal, out.byQueueArgs, out.byQueueArray, out.byExport]) for (const list of m.values()) list.sort(order);
  TABLES.set(kb, out);
  return out;
}

/**
 * The written names a call of a command can have (a cheap filter for callers that look at written
 * names): the global functions, and `push` when a queue takes commands.
 */
export function commandGlobals(kb: KnowledgeBase): ReadonlySet<string> {
  const t = table(kb);
  const out = new Set(t.byGlobal.keys());
  if (t.byQueueArgs.size > 0 || t.byQueueArray.size > 0) out.add("push");
  return out;
}

/**
 * Whether a call may be a command of a function a package exports (KbCommand.exported): its first
 * argument is written as one of those commands' first words. Such a call can have any local name.
 */
export function mayBeExportedCommand(kb: KnowledgeBase, args: readonly unknown[]): boolean {
  const t = table(kb);
  if (t.exportedWords.size === 0) return false;
  const w = literalString(args[0] as BabelNode | undefined);
  return w !== null && t.exportedWords.has(w);
}

/** The string a written argument is, when it is a string literal (or a template literal with no expression). */
function literalString(node: BabelNode | undefined): string | null {
  if (node === undefined) return null;
  let n = node;
  while (n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression" || n.type === "TSNonNullExpression" || n.type === "ParenthesizedExpression") n = n.expression as BabelNode;
  if (n.type === "StringLiteral") return n.value;
  if (n.type === "TemplateLiteral" && n.expressions.length === 0 && n.quasis.length === 1) return n.quasis[0]?.value.cooked ?? null;
  return null;
}

function unwrapped(node: BabelNode | undefined): BabelNode | undefined {
  let n = node;
  while (n !== undefined && (n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression" || n.type === "TSNonNullExpression" || n.type === "ParenthesizedExpression")) n = n.expression as BabelNode;
  return n;
}

/** A command read from a call: the callee it stands for and the arguments the knowledge base's rows index. */
export interface CommandRead {
  callee: CalleeRef;
  args: readonly BabelNode[];
  /**
   * The names of the instances the command says it acts on (KbCommand.instanceSuffix,
   * KbCommand.instanceFirst); null when it names them in a way the scan cannot settle (a name held
   * in a variable); absent when it names none (it acts on every instance).
   */
  instances?: string[] | null;
  /** KbCommand.callbackGlobal: the argument (one of `args`) whose function's first parameter is the global named. */
  callback?: { arg: BabelNode; global: string };
}

const READS = new WeakMap<KnowledgeBase, WeakMap<object, readonly BabelNode[]>>();
const INSTANCES = new WeakMap<KnowledgeBase, WeakMap<object, string[] | null>>();

/**
 * The command a call is (the reader of queued command arrays), or null. Three written forms, none
 * named by vendor: a call of a global command function (`g('cmd', ...)`), a push of the command's
 * words and arguments onto a queue the snippet defines (`q.push('cmd', ...)`), and a push of one array
 * holding them (`q.push(['cmd', ...])`, the array read as the argument list). The callee is
 * `[global, ...command words]`; the arguments keep their written index, or, for a command that is the
 * vendor's method (KbCommand.asMethod), are the ones after the command's words. Only words written as
 * string literals name a command; an array with a spread before the words is not read.
 */
export function readCommand(kb: KnowledgeBase, callee: CalleeRef | null, args: readonly unknown[]): CommandRead | null {
  if (callee === null || callee.path.length === 0) return null;
  const t = table(kb);
  let list: CommandEntry[] | undefined;
  let written: readonly (BabelNode | undefined)[];
  if (callee.module !== null) {
    // A command of a function a package exports (`import aa from 'pkg'; aa('init', {...})`).
    list = t.byExport.get(`${callee.module}\0${callee.path.join(".")}`);
    if (list === undefined) return null;
    written = args as readonly (BabelNode | undefined)[];
  } else if (callee.path.length === 1 && t.byGlobal.has(callee.path[0] as string)) {
    list = t.byGlobal.get(callee.path[0] as string);
    written = args as readonly (BabelNode | undefined)[];
  } else if (callee.path.length >= 2 && callee.path[callee.path.length - 1] === "push") {
    const queue = callee.path.slice(0, -1).join(".");
    const first = unwrapped(args[0] as BabelNode | undefined);
    if (args.length === 1 && first?.type === "ArrayExpression" && t.byQueueArray.has(queue)) {
      // An array with a hole is not read (no element stands at that index).
      if ((first.elements as (BabelNode | null)[]).some((e) => e === null)) return null;
      list = t.byQueueArray.get(queue);
      written = first.elements as BabelNode[];
    } else if (t.byQueueArgs.has(queue)) {
      list = t.byQueueArgs.get(queue);
      written = args as readonly (BabelNode | undefined)[];
    } else return null;
  } else return null;
  const words = written.map((a) => (a !== undefined && a.type === "SpreadElement" ? null : literalString(a)));
  for (const cmd of list ?? []) {
    // The command's words from `at` on; the first may carry the instances' names (instanceSuffix).
    const wordsAt = (at: number): { names?: string[] } | null => {
      let names: string[] | undefined;
      for (let i = 0; i < cmd.args.length; i++) {
        const word = words[at + i];
        const want = cmd.args[i] as string;
        if (word === want) continue;
        const sep = cmd.suffix?.separator;
        if (i === 0 && sep !== undefined && word !== null && word !== undefined && word.startsWith(want + sep)) {
          names = word.slice(want.length + sep.length).split(cmd.suffix?.list ?? "");
          continue;
        }
        return null;
      }
      return names === undefined ? {} : { names };
    };
    let at = cmd.at;
    let found = wordsAt(at);
    let instances: string[] | null | undefined = found?.names;
    if (found === null && cmd.first === true && written.length > cmd.at + cmd.args.length) {
      // The array starts with the name of the instance the command acts on (instanceFirst): a
      // literal names it; anything else names one the scan cannot settle.
      at = cmd.at + 1;
      found = wordsAt(at);
      const name = words[cmd.at];
      instances = name === null || name === undefined ? null : [name];
    }
    if (found === null) continue;
    // A method's arguments are the ones after its words; any other command keeps every argument at its
    // written index, less a leading instance name.
    const kept = (cmd.asMethod ? written.slice(at + cmd.args.length) : written.slice(at - cmd.at)).filter((a): a is BabelNode => a !== undefined);
    const cbArg = cmd.callback === undefined ? undefined : kept[cmd.callback.argIndex];
    const named = { ...(instances !== undefined ? { instances } : {}), ...(cbArg !== undefined && cmd.callback !== undefined ? { callback: { arg: cbArg, global: cmd.callback.global } } : {}) };
    if (callee.module !== null) return { callee: { module: callee.module, path: [...callee.path, ...cmd.args] }, args: kept, ...named };
    return { callee: { module: null, path: [cmd.global as string, ...cmd.args] }, args: kept, ...named };
  }
  return null;
}

/**
 * The callee a call is read as: a command (readCommand) gives `[global, ...words]`; anything else is
 * unchanged. The arguments the command's rows index are kept for argumentsOf.
 */
export function commandCallee(kb: KnowledgeBase, callee: CalleeRef | null, args: readonly unknown[], node?: object): CalleeRef | null {
  const read = readCommand(kb, callee, args);
  if (read === null) return callee;
  if (node !== undefined) {
    let m = READS.get(kb);
    if (m === undefined) {
      m = new WeakMap();
      READS.set(kb, m);
    }
    m.set(node, read.args);
    if (read.instances !== undefined) {
      let n = INSTANCES.get(kb);
      if (n === undefined) {
        n = new WeakMap();
        INSTANCES.set(kb, n);
      }
      n.set(node, read.instances);
    }
  }
  return read.callee;
}

/**
 * The names of the instances a call read as a command (commandCallee) says it acts on: undefined
 * when it names none, null when the scan cannot settle them.
 */
export function commandInstances(kb: KnowledgeBase, node: object): string[] | null | undefined {
  const n = INSTANCES.get(kb);
  return n !== undefined && n.has(node) ? (n.get(node) ?? null) : undefined;
}

/**
 * The global a function's first parameter stands for (KbCommand.callbackGlobal), or null: the function
 * is the argument of a call read as a command (readCommand) at the index its row names, and the vendor's
 * script calls it with its global object (`LOQ.push(['ready', LO => ...])`: `LO`). `callee` is the
 * call's callee as written (`[LOQ, push]`); `fn` the function node.
 */
export function callbackGlobal(kb: KnowledgeBase, callee: CalleeRef | null, args: readonly unknown[], fn: object): string | null {
  const read = readCommand(kb, callee, args);
  if (read?.callback === undefined) return null;
  return unwrapped(read.callback.arg) === fn ? read.callback.global : null;
}

/** The arguments a call's knowledge-base rows index: a command's (commandCallee), else the written ones. */
export function argumentsOf<T>(kb: KnowledgeBase, node: { arguments: readonly T[] }): readonly T[] {
  return (READS.get(kb)?.get(node) as readonly T[] | undefined) ?? node.arguments;
}
