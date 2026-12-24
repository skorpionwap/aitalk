import { describe, expect, it, vi, afterEach } from "vitest";
import { plural } from "../lib/plural";
import { FlightGate } from "../lib/refresh";
import { blocheazaScrieri, MESAJ_FARA_NUCLEU } from "../lib/mockGuard";
import { MockApi } from "../api/mock";
import { HttpApi, NucleuIndisponibil } from "../api/http";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("#22 plural românesc", () => {
  it("singular, plural, «de» de la 20", () => {
    expect(plural(1, "agent activ", "agenți activi")).toBe("1 agent activ");
    expect(plural(0, "agent activ", "agenți activi")).toBe("0 agenți activi");
    expect(plural(2, "agent activ", "agenți activi")).toBe("2 agenți activi");
    expect(plural(19, "mesaj nou", "mesaje noi")).toBe("19 mesaje noi");
    expect(plural(20, "mesaj nou", "mesaje noi")).toBe("20 de mesaje noi");
    expect(plural(119, "mesaj nou", "mesaje noi")).toBe("119 mesaje noi"); expect(plural(121, "mesaj nou", "mesaje noi")).toBe("121 de mesaje noi");
  });
});

describe("#6 FlightGate", () => {
  it("fără fresh reutilizează zborul; cu fresh așteaptă și rulează încă unul", async () => {
    const gate = new FlightGate();
    let nr = 0;
    let elibereaza!: () => void;
    const start = () => { nr++; return new Promise<void>((r) => { elibereaza = r; }); };
    const a = gate.run(["x"], start);
    const b = gate.run(["x"], start);
    expect(nr).toBe(1);
    expect(a).toBe(b);
    const c = gate.run(["x"], start, true);
    expect(nr).toBe(1); // zborul vechi nu e refolosit, dar încă nu a pornit altul
    elibereaza();
    await new Promise((r) => setTimeout(r, 5));
    expect(nr).toBe(2); // al doilea rulează după primul
    elibereaza();
    await c;
  });
});

describe("#1 mock de rezervă: scrierile sunt blocate", () => {
  it("citirile merg, acțiunile de scriere aruncă mesajul clar", async () => {
    const api = blocheazaScrieri(new MockApi());
    const snap = await api.getSnapshot();
    expect(snap.session.id).toBeTruthy();
    await expect(api.decidePermission(snap.session.id, 1, "allow_once")).rejects.toThrow(MESAJ_FARA_NUCLEU);
    await expect(api.postMessage(snap.session.id, "x", "info", "toți")).rejects.toThrow(/nu s-a trimis nimic/);
  });
});

describe("#2/#14 http: timeout și erori de rețea traduse", () => {
  it("fetch primește un semnal; TypeError devine «Nucleul local nu răspunde»", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    vi.stubGlobal("fetch", f);
    const api = new HttpApi();
    await expect(api.getSnapshot()).rejects.toBeInstanceOf(NucleuIndisponibil);
    await expect(api.getSnapshot()).rejects.toThrow(/Nucleul local nu răspunde/);
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeTruthy();
  });
  it("cerere agățată: se abandonează după timeout", async () => {
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => {
      init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("t"), { name: "TimeoutError" })));
    })));
    const orig = AbortSignal.timeout;
    AbortSignal.timeout = ((ms: number) => orig.call(AbortSignal, Math.min(ms, 30))) as typeof AbortSignal.timeout;
    try {
      await expect(new HttpApi().getSnapshot()).rejects.toThrow(/Nucleul local nu răspunde/);
    } finally { AbortSignal.timeout = orig; }
  });
});
