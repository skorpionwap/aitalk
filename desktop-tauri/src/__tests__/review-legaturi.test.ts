import { describe, expect, it } from "vitest";
import { termenPentru } from "../api/http";
import { highlightHtml } from "../lib/md";

describe("review: legătura cu nucleul și căutarea", () => {
  it("termenele cresc pentru operațiile lungi", () => {
    expect(termenPentru("/api/v1/sesiuni/s/git/trimite", "POST")).toBeGreaterThan(120_000);
    expect(termenPentru("/api/v1/sesiuni/s/opreste", "POST")).toBeGreaterThan(25_000);
    expect(termenPentru("/api/v1/sesiuni/s/stare")).toBe(15_000);
    expect(termenPentru("/api/v1/sesiuni/instalare-git/stare")).toBe(15_000);
    expect(termenPentru("/api/v1/acp/presetari/sondeaza", "POST")).toBe(150_000);
  });
  it("evidențierea nu rupe entitățile HTML", () => {
    expect(highlightHtml("<p>A &amp; lampă</p>", "amp")).toBe('<p>A &amp; l<mark class="search-hl">amp</mark>ă</p>');
  });
});
