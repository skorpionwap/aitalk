import { describe, expect, it } from "vitest";
import { countChangedLines } from "./diffcount";

describe("countChangedLines", () => {
  it("numără doar liniile schimbate, nu tot fișierul", () => {
    expect(countChangedLines("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual({ added: 2, removed: 1 });
  });
  it("fișier nou și fișier neschimbat", () => {
    expect(countChangedLines("", "x\ny")).toEqual({ added: 2, removed: 0 });
    expect(countChangedLines("x\ny", "x\ny")).toEqual({ added: 0, removed: 0 });
  });
});
