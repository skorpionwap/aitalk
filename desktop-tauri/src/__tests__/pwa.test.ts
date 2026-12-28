import { describe, expect, it, vi } from "vitest";
import { inregistreazaSw } from "../lib/pwa";

describe("service worker", () => {
  it("se înregistrează doar de la distanță", () => {
    const register = vi.fn(async () => ({}));
    const nav = { serviceWorker: { register } } as unknown as Navigator;
    expect(inregistreazaSw(false, nav)).toBe(false);
    expect(register).not.toHaveBeenCalled();
    expect(inregistreazaSw(true, nav)).toBe(true);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });
  it("fără suport în browser nu face nimic", () => {
    expect(inregistreazaSw(true, {} as Navigator)).toBe(false);
    expect(inregistreazaSw(true, undefined)).toBe(false);
  });
  it("o înregistrare eșuată nu aruncă", async () => {
    const nav = { serviceWorker: { register: vi.fn(async () => { throw new Error("x"); }) } } as unknown as Navigator;
    expect(() => inregistreazaSw(true, nav)).not.toThrow();
    await Promise.resolve();
  });
});
