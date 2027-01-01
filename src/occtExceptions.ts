/**
 * Lets OCCT catch its own C++ exceptions.
 *
 * OCCT throws and catches while it works: the mesher skips a face it cannot
 * triangulate, a boolean falls back to another method. The shipped
 * opencascade.js glue decides whether a `catch` clause matches by calling
 * `___cxa_can_catch`, and unwraps what it caught with `___cxa_is_pointer_type`,
 * but the build left both functions out, so the first exception ended in "___cxa_can_catch is not defined" halfway through the
 * kernel, whose every later call then failed. The glue looks both
 * names up as plain globals, so they can be supplied from here.
 *
 * The answer is in memory: each C++ type has a `std::type_info` record that
 * names its base classes (Itanium C++ ABI, 2.9.5).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

type Kind = "si" | "vmi" | "pointer" | "none";

/** The mangled name in a type_info record. */
function nameOf(oc: any, type: number): string {
  let name = "";
  for (let at = oc.HEAP32[(type + 4) >> 2]; oc.HEAPU8[at] && name.length < 200; at++) name += String.fromCharCode(oc.HEAPU8[at]);
  return name;
}

/** Which layout the record of `type` has, read from the name of the record's own class. */
function kindOf(oc: any, type: number, known: Map<number, Kind>): Kind {
  const vtable = oc.HEAP32[type >> 2];
  let kind = known.get(vtable);
  if (!kind) {
    const name = nameOf(oc, oc.HEAP32[(vtable - 4) >> 2]);
    kind = name.includes("__si_class_type_info") ? "si" : name.includes("__vmi_class_type_info") ? "vmi" : name.includes("__pointer_type_info") ? "pointer" : "none";
    known.set(vtable, kind);
  }
  return kind;
}

/** Byte offset of base class `wanted` inside an object of class `type`, or undefined when it is not one. */
export function baseOffset(oc: any, wanted: number, type: number, known: Map<number, Kind> = new Map()): number | undefined {
  if (type === wanted) return 0;
  const word = (address: number): number => oc.HEAP32[address >> 2];
  switch (kindOf(oc, type, known)) {
    case "si":
      return baseOffset(oc, wanted, word(type + 8), known);
    case "vmi":
      for (let i = 0; i < word(type + 12); i++) {
        const flags = word(type + 20 + i * 8);
        // Bit 0 is a virtual base (its offset is not in the record), bit 1 a public one.
        if (flags & 1 || !(flags & 2)) continue;
        const inner = baseOffset(oc, wanted, word(type + 16 + i * 8), known);
        if (inner !== undefined) return (flags >> 8) + inner;
      }
      return undefined;
    default:
      return undefined;
  }
}

/** Call with every new kernel: the answers come from that kernel's memory. */
export function installOcctCatch(oc: any): void {
  const known = new Map<number, Kind>();
  (globalThis as any).___cxa_can_catch = (caught: number, thrown: number, pointer: number): number => {
    const offset = baseOffset(oc, caught, thrown, known);
    if (offset === undefined) return 0;
    oc.HEAP32[pointer >> 2] += offset;
    return 1;
  };
  (globalThis as any).___cxa_is_pointer_type = (type: number): number => (kindOf(oc, type, known) === "pointer" ? 1 : 0);
}

/** A C++ exception no `catch` in OCCT took: it arrives as a bare pointer, and the kernel itself is still sound. */
export function isOcctException(err: unknown): boolean {
  return typeof err === "number";
}

/** Messages of a kernel that is beyond repair. `occtService.ts` tells the story of each. */
export const KERNEL_FAULT = /out of bounds|abort|RuntimeError|unreachable|null function|table index|function table|funcref table|wasmtable|signature mismatch|maximum call stack|___cxa_/i;

/**
 * For a `catch` that turns a failed OCCT call into "leave it out": passes a dead
 * kernel on, so that it is replaced and the work done again. Swallowed, it made
 * a whole OpenSCAD model open empty.
 */
export function rethrowKernelFault(err: unknown): void {
  if (err instanceof Error && KERNEL_FAULT.test(`${err.name}: ${err.message}`)) throw err;
}
