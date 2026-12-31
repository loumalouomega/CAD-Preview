import { afterEach, describe, expect, it } from "vitest";
import { baseOffset, installOcctCatch, isOcctException, rethrowKernelFault } from "./occtExceptions";

/** Lays out Itanium type_info records in a fake kernel memory. */
function memory() {
  const HEAPU8 = new Uint8Array(4096), HEAP32 = new Int32Array(HEAPU8.buffer);
  let top = 16;
  const words = (...values: number[]): number => { const at = top; HEAP32.set(values, at >> 2); top += values.length * 4; return at; };
  const text = (s: string): number => { const at = top; [...s].forEach((c, i) => { HEAPU8[at + i] = c.charCodeAt(0); }); top += (s.length + 4) & ~3; return at; };
  // A vtable is preceded by a pointer to the type_info of the class it belongs to.
  const vtable = (name: string): number => { const info = words(0, text(name)); return words(info, 0) + 4; };
  const plain = vtable("N10__cxxabiv117__class_type_infoE"), si = vtable("N10__cxxabiv120__si_class_type_infoE");
  const vmi = vtable("N10__cxxabiv121__vmi_class_type_infoE"), pointer = vtable("N10__cxxabiv119__pointer_type_infoE");
  return {
    oc: { HEAPU8, HEAP32 }, words,
    root: (n: string) => words(plain, text(n)),
    derived: (n: string, base: number) => words(si, text(n), base),
    many: (n: string, ...bases: [number, number][]) => words(vmi, text(n), 0, bases.length, ...bases.flat()),
    pointer: (n: string) => words(pointer, text(n), 0, 0),
  };
}

describe("OCCT exceptions", () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).___cxa_can_catch;
    delete (globalThis as Record<string, unknown>).___cxa_is_pointer_type;
  });

  it("matches a type with itself and with the classes it derives from", () => {
    const m = memory();
    const transient = m.root("18Standard_Transient"), failure = m.derived("16Standard_Failure", transient), domain = m.derived("20Standard_DomainError", failure);
    expect(baseOffset(m.oc, domain, domain)).toBe(0);
    expect(baseOffset(m.oc, transient, domain)).toBe(0);
    expect(baseOffset(m.oc, domain, failure)).toBeUndefined();
    expect(baseOffset(m.oc, m.root("St9exception"), domain)).toBeUndefined();
  });

  it("finds a public base at its offset, and neither a private nor a virtual one", () => {
    const m = memory();
    const a = m.root("1A"), b = m.root("1B"), c = m.root("1C"), d = m.root("1D");
    const mixed = m.many("5Mixed", [a, 2], [b, (12 << 8) | 2], [c, 16 << 8], [d, (20 << 8) | 3]);
    expect([a, b, c, d].map((t) => baseOffset(m.oc, t, mixed))).toEqual([0, 12, undefined, undefined]);
  });

  it("answers the glue's two questions, moving the pointer to the base", () => {
    const m = memory();
    const b = m.root("1B"), mixed = m.many("5Mixed", [b, (12 << 8) | 2]), slot = m.words(1000);
    installOcctCatch(m.oc);
    const glue = globalThis as unknown as Record<string, (...args: number[]) => number>;
    expect(glue.___cxa_can_catch!(b, mixed, slot)).toBe(1);
    expect(m.oc.HEAP32[slot >> 2]).toBe(1012);
    expect(glue.___cxa_can_catch!(mixed, b, slot)).toBe(0);
    expect(glue.___cxa_is_pointer_type!(m.pointer("P1B"))).toBe(1);
    expect(glue.___cxa_is_pointer_type!(b)).toBe(0);
  });

  it("tells an uncaught OCCT exception from a dead kernel", () => {
    expect(isOcctException(24012480)).toBe(true);
    expect(isOcctException(new Error("memory access out of bounds"))).toBe(false);
    expect(() => rethrowKernelFault(24012480)).not.toThrow();
    expect(() => rethrowKernelFault(new Error("Unknown entity id"))).not.toThrow();
    expect(() => rethrowKernelFault(new WebAssembly.RuntimeError("memory access out of bounds"))).toThrow("out of bounds");
  });
});
