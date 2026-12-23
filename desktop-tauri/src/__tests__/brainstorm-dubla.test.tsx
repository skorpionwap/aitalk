import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { BrainstormView } from "../views/Brainstorm";

async function ctxCu(altele: { id: number; title: string; phase: string }[]) {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  const activ = snap.brainstorm!;
  snap.brainstorms = [{ id: activ.id, title: activ.title, phase: activ.phase }, ...altele];
  return {
    snap, api, sid: snap.session.id, act: async (fn: () => Promise<void>) => { await fn(); },
    toast: vi.fn(), jumpMsg: vi.fn(), refresh: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(),
  } as unknown as ViewProps;
}

describe("brainstorminguri dublate", () => {
  it("avertizează și oferă «Unifică» și «Închide» pentru cel vechi", async () => {
    const ctx = await ctxCu([{ id: 90, title: "Aceeași temă, alt agent", phase: "generare" }]);
    const unifica = vi.spyOn(ctx.api, "brainstormMerge");
    const inchide = vi.spyOn(ctx.api, "brainstormAbandon");
    render(<BrainstormView ctx={ctx} />);
    expect(screen.getByRole("alert").textContent).toContain("încă un brainstorming");
    fireEvent.click(screen.getByRole("button", { name: /Unifică în/ }));
    expect(unifica).toHaveBeenCalledWith(ctx.sid, 90, ctx.snap.brainstorm!.id);
    fireEvent.click(screen.getByRole("button", { name: "Închide #90" }));
    expect(inchide).toHaveBeenCalledWith(ctx.sid, 90, "duplicat");
  });

  it("fără altele deschise nu apare nimic", async () => {
    const ctx = await ctxCu([{ id: 91, title: "Vechi", phase: "inchis" }]);
    render(<BrainstormView ctx={ctx} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
