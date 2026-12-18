import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { mapConfig, mapElicitation, elicitationContent, HttpApi } from "../api/http";
import { createApi } from "../api/index";
import { createRefreshScheduler, GenerationGuard } from "../lib/refresh";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { PermissionCards } from "../views/Acum";

/* Regresii din review-ul orar pe 5a1acfb9: #7 elicitation/config, #10 refresh SSE,
 * CANAL_MOCK fără persistență în localStorage. */

describe("#7 mapConfig: boolean și opțiuni grupate", () => {
  it("boolean rămâne boolean, nu string «true»", () => {
    const c = mapConfig({ id: "fast", name: "Mod rapid", type: "boolean", currentValue: true });
    expect(c.type).toBe("boolean");
    expect(c.value).toBe(true);
    const c2 = mapConfig({ id: "fast", type: "boolean", currentValue: false });
    expect(c2.value).toBe(false);
  });
  it("opțiunile grupate se aplatizează cu grupul păstrat, fără valori goale", () => {
    const c = mapConfig({
      id: "model", name: "Model", type: "select", category: "model", currentValue: "opus",
      options: [
        { group: "rec", name: "Recomandate", options: [
          { value: "opus", name: "Opus" }, { value: "sonnet", name: "Sonnet" }] },
        { value: "haiku", name: "Haiku" },
      ],
    });
    expect(c.options).toEqual([
      { value: "opus", label: "Opus", group: "Recomandate" },
      { value: "sonnet", label: "Sonnet", group: "Recomandate" },
      { value: "haiku", label: "Haiku" },
    ]);
    expect(c.value).toBe("opus");
  });
  it("id din configId (drafturi ACP) e tolerat", () => {
    expect(mapConfig({ configId: "effort", currentValue: "high", options: [] }).id).toBe("effort");
  });
});

describe("#7 elicitation: form + url, tipuri reale", () => {
  it("cererea URL își păstrează modul și URL-ul, fără formular gol", () => {
    const e = mapElicitation({
      id: 9, handle: "agy", mod: "url", mesaj: "Autentifică-te",
      url: "https://example.invalid/auth", schema: {}, ts: "2026-12-18T12:00:00+02:00",
    });
    expect(e.mode).toBe("url");
    expect(e.url).toBe("https://example.invalid/auth");
    expect(e.fields).toEqual([]);
  });
  it("formularul mapează enum/oneOf/boolean/integer/default/obligatoriu", () => {
    const e = mapElicitation({
      id: 3, handle: "gemini", mod: "form", mesaj: "Precizări", ts: "",
      schema: {
        type: "object", required: ["public", "densitate"],
        properties: {
          public: { type: "string", title: "Public", enum: ["owner", "public"] },
          stil: { type: "string", title: "Stil", oneOf: [
            { const: "dens", title: "Dens" }, { const: "simplu", title: "Simplu" }] },
          densitate: { type: "integer", title: "Densitate", default: 3 },
          raport: { type: "number", title: "Raport" },
          scurtaturi: { type: "boolean", title: "Scurtături", default: true },
          nota: { type: "string", title: "Notă" },
        },
      },
    });
    expect(e.mode).toBe("form");
    const byName = Object.fromEntries(e.fields.map((f) => [f.name, f]));
    expect(byName.public.type).toBe("select");
    expect(byName.stil.options).toEqual([
      { value: "dens", label: "Dens" }, { value: "simplu", label: "Simplu" }]);
    expect(byName.densitate).toMatchObject({ type: "integer", required: true, defaultValue: 3 });
    expect(byName.scurtaturi.defaultValue).toBe(true);
  });
  it("conținutul pleacă tipizat: boolean/number/integer reali, gol opțional omis", () => {
    const e = mapElicitation({
      id: 3, handle: "g", mod: "form", mesaj: "", ts: "",
      schema: { required: ["public"], properties: {
        public: { type: "string", enum: ["owner"] },
        densitate: { type: "integer", title: "Densitate" },
        raport: { type: "number", title: "Raport" },
        scurtaturi: { type: "boolean", title: "Scurtături" },
        nota: { type: "string", title: "Notă" },
      } },
    });
    const continut = elicitationContent(e.fields, {
      public: "owner", densitate: "4", raport: "1,5", scurtaturi: "true", nota: "",
    });
    expect(continut).toEqual({ public: "owner", densitate: 4, raport: 1.5, scurtaturi: true });
    expect(typeof continut.scurtaturi).toBe("boolean");
    expect(typeof continut.densitate).toBe("number");
  });
  it("obligatoriu lipsă și număr invalid dau eroare clară, nu {} tăcut", () => {
    const fields = mapElicitation({
      id: 1, handle: "g", mod: "form", mesaj: "", ts: "",
      schema: { required: ["public"], properties: {
        public: { type: "string", title: "Public", enum: ["owner"] },
        n: { type: "number", title: "Număr" },
      } },
    }).fields;
    expect(() => elicitationContent(fields, {})).toThrow(/obligatoriu/);
    expect(() => elicitationContent(fields, { public: "owner", n: "abc" })).toThrow(/număr/);
  });
  it("HttpApi trimite boolean real la config și conținut tipizat la elicitation", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({}) };
    }));
    const api = new HttpApi();
    await api.setAgentConfig("s", "claude-acp", "fast", true);
    await api.answerElicitation("s", "9", { scurtaturi: true, densitate: 4 }, "accept");
    expect(bodies[0]).toMatchObject({ config_id: "fast", valoare: true });
    expect(bodies[1]).toMatchObject({ actiune: "accept", continut: { scurtaturi: true, densitate: 4 } });
    vi.unstubAllGlobals();
  });
  it("cardul URL din UI arată URL-ul și acceptul trimite consimțământ {}", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    snap.permissions = [];
    snap.elicitations = snap.elicitations.filter((e) => e.mode === "url");
    const spy = vi.spyOn(api, "answerElicitation");
    const ctx = {
      snap, api, sid: snap.session.id,
      act: async (fn: () => Promise<void>) => { await fn(); },
      toast: vi.fn(),
    } as unknown as ViewProps;
    vi.spyOn(window, "open").mockReturnValue({} as Window);
    render(<PermissionCards ctx={ctx} />);
    expect(screen.getByText(/example\.invalid\/autentificare-acp/)).toBeTruthy();
    fireEvent.click(screen.getByText("✓ Deschide URL-ul"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(snap.session.id, "elic-2", {}, "accept"));
  });
});

describe("#10 refresh SSE: debounce, single-flight, generație", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("o furtună de evenimente produce un singur refresh", async () => {
    const run = vi.fn(async () => {});
    const sch = createRefreshScheduler(run, 300, 1200);
    for (let i = 0; i < 20; i++) { sch.schedule(); vi.advanceTimersByTime(50); }
    await vi.runAllTimersAsync();
    expect(run.mock.calls.length).toBeLessThanOrEqual(2); // maxWait poate forța unul intermediar
    sch.dispose();
  });
  it("în timpul zborului se marchează pending și se rulează o singură dată după", async () => {
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const sch = createRefreshScheduler(run, 10, 100);
    const flushed = sch.flush();
    sch.schedule(); sch.schedule(); sch.schedule();
    release();
    await flushed;
    await vi.runAllTimersAsync();
    expect(run).toHaveBeenCalledTimes(2);
    release();
    sch.dispose();
  });
  it("garda de generație respinge snapshot-ul vechi", () => {
    const g = new GenerationGuard();
    const veche = g.next();
    const noua = g.next();
    expect(g.isCurrent(veche)).toBe(false);
    expect(g.isCurrent(noua)).toBe(true);
    g.invalidate();
    expect(g.isCurrent(noua)).toBe(false);
  });
});

describe("CANAL_MOCK nu persistă în localStorage", () => {
  it("localStorage canal-mock e ignorat și șters; sessionStorage e explicit per sesiune", () => {
    localStorage.setItem("canal-mock", "1");
    sessionStorage.removeItem("canal-mock");
    expect(createApi().forcedMock).toBe(false);
    expect(localStorage.getItem("canal-mock")).toBeNull();
    sessionStorage.setItem("canal-mock", "1");
    expect(createApi().forcedMock).toBe(true);
    sessionStorage.removeItem("canal-mock");
  });
});
