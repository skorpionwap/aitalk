import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { bazaNucleului } from "../api/port";
import { AccesDistanta } from "../components/AccesDistanta";
import { notifica, cereNotificari } from "../lib/notifica";

describe("adresa nucleului după locul de unde e servită pagina", () => {
  const loc = (protocol: string, hostname: string, port = "") =>
    ({ protocol, hostname, port, origin: `${protocol}//${hostname}${port ? ":" + port : ""}` });
  it("în aplicația Tauri și în dezvoltare rămâne 127.0.0.1:8766", () => {
    expect(bazaNucleului(loc("tauri:", "localhost"))).toEqual({ base: "http://127.0.0.1:8766", remote: false });
    expect(bazaNucleului(loc("http:", "localhost", "5173")).base).toBe("http://127.0.0.1:8766");
    expect(bazaNucleului(loc("http:", "127.0.0.1", "5199")).base).toBe("http://127.0.0.1:8766");
    expect(bazaNucleului(undefined).base).toBe("http://127.0.0.1:8766");
  });
  it("servită de portal pe loopback: aceeași origine, nu «de la distanță»", () => {
    expect(bazaNucleului(loc("http:", "127.0.0.1", "8766"))).toEqual({ base: "http://127.0.0.1:8766", remote: false });
  });
  it("http://localhost:8766 e tot același nucleu (altfel cererea ar ieși cross-origin și ar primi 403)", () => {
    expect(bazaNucleului(loc("http:", "localhost", "8766"))).toEqual({ base: "http://localhost:8766", remote: false });
  });
  it("servită prin Tailscale (https): aceeași origine și «de la distanță»", () => {
    expect(bazaNucleului(loc("https:", "calc.exemplu.ts.net")))
      .toEqual({ base: "https://calc.exemplu.ts.net", remote: true });
  });
  it("subdomeniile *.localhost (ex. tauri.localhost) rămân locale", () => {
    expect(bazaNucleului(loc("https:", "tauri.localhost"))).toEqual({ base: "http://127.0.0.1:8766", remote: false });
    expect(bazaNucleului(loc("https:", "app.localhost"))).toEqual({ base: "http://127.0.0.1:8766", remote: false });
  });
});

describe("notificări în browser", () => {
  const ctorul = vi.fn();
  beforeEach(() => {
    ctorul.mockClear();
    class N { static permission = "granted"; static requestPermission = vi.fn(async () => "granted");
      constructor(t: string, o?: unknown) { ctorul(t, o); } }
    vi.stubGlobal("Notification", N);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const vizibil = (v: "visible" | "hidden") => Object.defineProperty(document, "visibilityState", { value: v, configurable: true });

  it("cât timp pagina e ascunsă, apare o notificare", () => {
    vizibil("hidden");
    notifica("Titlu", "Corp");
    expect(ctorul).toHaveBeenCalledWith("Titlu", expect.objectContaining({ body: "Corp" }));
  });
  it("cât pagina e în față nu se dublează ce se vede deja", () => {
    vizibil("visible");
    notifica("Titlu", "Corp");
    expect(ctorul).not.toHaveBeenCalled();
  });
  it("fără permisiune nu se întâmplă nimic și nu se aruncă erori", () => {
    vizibil("hidden");
    (globalThis.Notification as unknown as { permission: string }).permission = "denied";
    expect(() => notifica("T", "C")).not.toThrow();
    expect(ctorul).not.toHaveBeenCalled();
  });
  it("permisiunea se cere doar la comanda explicită", async () => {
    (globalThis.Notification as unknown as { permission: string }).permission = "default";
    expect(await cereNotificari()).toBe("granted");
  });
});

describe("Setări: Acces la distanță", () => {
  it("arată starea oprită și pornește accesul, apoi arată adresa și contul", async () => {
    const api = new MockApi();
    render(<AccesDistanta api={api} />);
    const pornit = await screen.findByRole("button", { name: /Pornește accesul la distanță/ });
    fireEvent.click(pornit);
    expect(await screen.findByText(/https:\/\/.*\.ts\.net/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Oprește accesul la distanță/ })).toBeTruthy();
    expect(screen.getByText(/Intră doar contul owner@exemplu.test/)).toBeTruthy();
  });
  it("erorile de la Tailscale se văd, în clar", async () => {
    const api = new MockApi();
    vi.spyOn(api, "setAccesDistanta").mockRejectedValue(new Error("Tailscale nu e instalat pe acest calculator."));
    render(<AccesDistanta api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Pornește accesul la distanță/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Tailscale nu e instalat");
  });
  it("portalul la boot: comutator separat, cu comanda pentru linger când lipsește", async () => {
    const api = new MockApi();
    render(<AccesDistanta api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Pornește portalul la boot/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Nu mai porni portalul la boot/ })).toBeTruthy());
    expect(screen.getByText(/sudo loginctl enable-linger/)).toBeTruthy();
  });
  it("avertizează că accesul e complet", async () => {
    render(<AccesDistanta api={new MockApi()} />);
    expect(await screen.findByText(/același acces ca pe acest calculator/i)).toBeTruthy();
  });
});
