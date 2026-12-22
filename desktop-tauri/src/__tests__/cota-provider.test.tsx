import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { AgentInstance } from "../api/types";
import { cotePeProvider, fereastraTrecuta } from "../lib/cota";
import { ConsumView } from "../views/Rest";
import type { ViewProps } from "../components/context";

const acum = Date.parse("2026-12-22T13:00:00Z");
const ag = (o: Partial<AgentInstance>): AgentInstance => ({ handle: "h", preset: "claude", status: "oprit", capabilities: [], ...o }) as AgentInstance;

describe("cota pe provider", () => {
  it("ia cea mai recentă valoare și marchează fereastra a cărei reînnoire a trecut", () => {
    const carduri = cotePeProvider([
      ag({ handle: "vechi", cota: { ts: "2026-12-21T20:00:00Z", ferestre: [
        { id: "five_hour", eticheta: "5 ore", procent: 75.7, reset: "2026-12-21T21:30:00Z" },
        { id: "seven_day", eticheta: "săptămâna", procent: 40, reset: "2026-12-23T10:00:00Z" }] } }),
      ag({ handle: "nou", cota: { ts: "2026-12-22T12:00:00Z", ferestre: [
        { id: "seven_day", eticheta: "săptămâna", procent: 64.6, reset: "2026-12-23T10:00:00Z" }] } }),
    ], acum);
    const claude = carduri[0];
    expect(claude.ferestre.map((f) => [f.id, f.stare, f.procent, f.de])).toEqual([
      ["five_hour", "reinnoita", 75.7, "vechi"], ["seven_day", "valabila", 64.6, "nou"]]);
    expect(fereastraTrecuta("")).toBe(false);
  });

  it("spune de ce lipsește cota, pe fiecare provider", () => {
    const m = (agenti: AgentInstance[]) => Object.fromEntries(cotePeProvider(agenti, acum).map((c) => [c.preset, c.mesaj]));
    expect(m([]).codex).toMatch(/Niciun agent GPT/);
    expect(m([ag({ preset: "zcode" })]).zcode).toMatch(/nu raportează cota prin ACP/);
    expect(m([ag({ preset: "antigravity" })]).antigravity).toMatch(/nu raportează cota prin ACP/);
    expect(m([ag({ preset: "claude", status: "oprit" })]).claude).toMatch(/oprit/);
    expect(m([ag({ preset: "claude", status: "liber" })]).claude).toMatch(/după primul lui răspuns/);
    expect(m([ag({ preset: "codex", status: "autentificare" })]).codex).toMatch(/cere autentificare/);
  });

  it("pagina Bugete & context arată cardurile providerilor", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    render(<ConsumView ctx={{ snap, api, sid: snap.session.id } as unknown as ViewProps} />);
    expect(screen.getByText("Cota abonamentelor")).toBeTruthy();
    for (const n of ["Claude", "GPT (Codex)", "zcode", "Antigravity"]) expect(screen.getAllByText(new RegExp("^" + n.replace(/[()]/g, "\\$&"))).length).toBeGreaterThan(0);
  });
});
