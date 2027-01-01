import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import React from "react";
import App, { citesteSplit, citesteVazut, loadLayout, splitDinMouse, ORDINE_ALT } from "../App";
import { MockApi } from "../api/mock";
import { NoSessionsError } from "../api/http";
import { PanouProiecte, type PanouProps } from "../components/PanouProiecte";
import { VedereErrorBoundary } from "../components/VedereErrorBoundary";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({ mock: false })), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); history.replaceState(null, "", "/"); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); sessionStorage.clear(); });

const mock = () => sessionStorage.setItem("canal-mock", "1");

describe("#1 mock doar după 3 eșecuri de rețea consecutive", () => {
  it("un eșec nu comută pe mock; al treilea da, cu bannerul; erorile HTTP nu comută niciodată", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    vi.stubGlobal("fetch", f);
    render(<App />);
    await waitFor(() => expect(screen.getByText(/Nucleul local nu răspunde\./)).toBeTruthy());
    expect(screen.queryByText(/Date mock de demonstrație/)).toBeNull();
    await waitFor(() => expect(screen.getByText(/Date mock de demonstrație/)).toBeTruthy(), { timeout: 9000 });
    expect(f.mock.calls.length).toBeGreaterThanOrEqual(3);
  }, 15000);
  it("răspuns HTTP 500 nu duce pe mock", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) })));
    render(<App />);
    await waitFor(() => expect(screen.getByText("boom")).toBeTruthy());
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(screen.queryByText(/Date mock de demonstrație/)).toBeNull();
  });
});

describe("#3 schimbarea sesiunii nu combină sid nou cu snapshot vechi", () => {
  it("până sosește snapshot-ul sesiunii noi se vede «Se conectează…», nu chatul vechi", async () => {
    mock();
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("section.chat")).toBeTruthy());
    const orig = MockApi.prototype.getSnapshot as (this: MockApi, sid?: string, o?: unknown) => ReturnType<MockApi["getSnapshot"]>;
    let elibereaza!: () => void;
    vi.spyOn(MockApi.prototype, "getSnapshot").mockImplementation(function (this: MockApi, sid?: string, o?: { light?: boolean }) {
      if (sid === "biblie") return new Promise((r) => { elibereaza = () => r(orig.call(this, sid, o)); });
      return orig.call(this, sid, o);
    });
    fireEvent.click(await screen.findByText("Biblia conceptuală — implementare"));
    await waitFor(() => expect(screen.getByText(/Se conectează la nucleul local/)).toBeTruthy());
    expect(container.querySelector("section.chat")).toBeNull();
    expect(localStorage.getItem("canal.cc.lastSeen.biblie")).toBeNull();
    await act(async () => { elibereaza(); });
    await waitFor(() => expect(container.querySelector("section.chat")).toBeTruthy());
  });
});

describe("#5 polling de rezervă cât SSE e căzut", () => {
  it("la live=false: refresh ușor la 15 s; cu live=true: nu", async () => {
    mock();
    for (const live of [false, true]) {
      vi.restoreAllMocks();
      vi.spyOn(MockApi.prototype, "subscribe").mockImplementation((_s, _c, onStatus) => { onStatus?.(live); return () => {}; });
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { container, unmount } = render(<App />);
      await waitFor(() => expect(container.querySelector("section.chat")).toBeTruthy());
      const spy = vi.spyOn(MockApi.prototype, "getSnapshot");
      await vi.advanceTimersByTimeAsync(15100);
      if (live) expect(spy).not.toHaveBeenCalled(); else expect(spy).toHaveBeenCalled();
      vi.useRealTimers();
      unmount();
    }
  });
});

describe("#13 punctul «live»", () => {
  it("clasa .off cât SSE e căzut", async () => {
    mock();
    vi.spyOn(MockApi.prototype, "subscribe").mockImplementation((_s, _c, onStatus) => { onStatus?.(false); return () => {}; });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".bar .live.off")).toBeTruthy());
    expect(container.querySelector(".bar .live")!.textContent).toMatch(/reconectez/);
  });
});

describe("#21 Alt+N urmează ordinea railului", () => {
  it("Alt+3 = Modificări (git), ordinea = rail", async () => {
    mock();
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("section.chat")).toBeTruthy());
    expect(ORDINE_ALT.slice(0, 4)).toEqual(["lucru", "tablou", "git", "documente"]);
    fireEvent.keyDown(window, { key: "3", altKey: true });
    await waitFor(() => expect(container.querySelector('.ritem[data-v="git"]')!.getAttribute("aria-current")).toBe("true"));
    expect(container.querySelector('.ritem[data-v="git"]')!.getAttribute("title")).toMatch(/Alt\+3/);
    expect(screen.getAllByText(/Alt 1–8/).length).toBeGreaterThan(0);
  });
});

describe("#9 dialoguri accesibile", () => {
  it("aria-modal + etichetă, focus înăuntru, Tab prins, scrim doar cu mousedown+mouseup, focus restaurat", async () => {
    mock();
    render(<App />);
    const opener = await screen.findByRole("button", { name: /Invită agent/ });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Din aplicație/ }));
    const dlg = await screen.findByRole("dialog");
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    const lab = dlg.getAttribute("aria-labelledby");
    expect(lab && document.getElementById(lab)?.textContent).toBeTruthy();
    expect(dlg.contains(document.activeElement)).toBe(true);
    // Tab de pe ultimul control revine pe primul
    const foc = Array.from(dlg.querySelectorAll<HTMLElement>("button,input,select,textarea")).filter((x) => !(x as HTMLButtonElement).disabled);
    foc[foc.length - 1].focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(foc[0]);
    // mousedown în dialog, mouseup pe scrim: NU se închide
    const scrim = dlg.parentElement!;
    fireEvent.mouseDown(foc[0]); fireEvent.mouseUp(scrim);
    expect(screen.queryByRole("dialog")).toBeTruthy();
    // mousedown + mouseup pe scrim: se închide, focusul revine
    fireEvent.mouseDown(scrim); fireEvent.mouseUp(scrim);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

describe("#9/#10 meniul contextual", () => {
  it("role=menu, săgeți, Esc, poziție limitată la viewport", async () => {
    mock();
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("section.chat")).toBeTruthy());
    const orig = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("ctxmenu")
        ? { x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 400, width: 300, height: 400, toJSON() {} } as DOMRect
        : orig.call(this);
    });
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    fireEvent.contextMenu(container.querySelector(".sessbtn")!, { clientX: 990, clientY: 590 });
    const menu = await screen.findByRole("menu");
    await waitFor(() => expect(menu.style.visibility).toBe("visible"));
    expect(parseFloat(menu.style.left)).toBe(1000 - 300 - 8);
    expect(parseFloat(menu.style.top)).toBe(600 - 400 - 8);
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(1);
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  });
});

describe("#26 meniurile se închid la blur și la pointerdown în captură", () => {
  it("sesMenu: blur de fereastră; pointerdown pe un element cu stopPropagation", async () => {
    mock();
    const { container } = render(<App />);
    const btn = await waitFor(() => { const b = container.querySelector(".sessbtn"); if (!b) throw new Error("x"); return b as HTMLElement; });
    fireEvent.click(btn);
    expect(container.querySelector(".sesmenu")).toBeTruthy();
    fireEvent.blur(window);
    await waitFor(() => expect(container.querySelector(".sesmenu")).toBeNull());
    fireEvent.click(btn);
    expect(container.querySelector(".sesmenu")).toBeTruthy();
    const alt = container.querySelector(".chat-h")!;
    alt.addEventListener("pointerdown", (e) => e.stopPropagation());
    fireEvent.pointerDown(alt);
    await waitFor(() => expect(container.querySelector(".sesmenu")).toBeNull());
  });
});

describe("#16 Note de design fără scrim dublu", () => {
  it("un singur .dlgscrim", async () => {
    mock();
    const { container } = render(<App />);
    fireEvent.click(await screen.findByLabelText("Mai multe acțiuni"));
    fireEvent.click(screen.getByText("Note de design"));
    await screen.findByText(/Note de design — ce s-a schimbat/);
    expect(container.querySelectorAll(".dlgscrim").length).toBe(1);
    expect(container.querySelectorAll(".dlg").length).toBe(1);
  });
});

describe("#8 ErrorBoundary per vedere", () => {
  it("«Reîncarcă vederea» remontează copiii", () => {
    let arunca = true;
    const Rau = () => { if (arunca) throw new Error("kaboom"); return <div>vedere ok</div>; };
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<VedereErrorBoundary nume="Test"><Rau /></VedereErrorBoundary>);
    expect(screen.getByText("kaboom")).toBeTruthy();
    arunca = false;
    fireEvent.click(screen.getByRole("button", { name: "Reîncarcă vederea" }));
    expect(screen.getByText("vedere ok")).toBeTruthy();
  });
});

describe("#11 localStorage validat", () => {
  it("splitW corupt → implicit; layout: tab necunoscut, ambele ascunse; vazut curățat", () => {
    expect(citesteSplit("31.5%")).toBe("31.5%");
    expect(citesteSplit("340px")).toBe("340px");
    expect(citesteSplit("calc(1px)")).toBe("340px");
    expect(citesteSplit("NaN%")).toBe("340px");
    expect(citesteSplit(null)).toBe("340px");
    localStorage.setItem("canal.layout", JSON.stringify({ tab: "inexistent", chatHidden: true, workHidden: true }));
    expect(loadLayout()).toMatchObject({ tab: "lucru", chatHidden: true, workHidden: false });
    localStorage.setItem("canal.layout", "[[[");
    expect(loadLayout().tab).toBe("lucru");
    expect(citesteVazut('{"a":3,"b":"x","c":null}')).toEqual({ a: 3 });
    expect(citesteVazut("[1]")).toEqual({});
  });
  it("intrările `canal.vazut` ale sesiunilor dispărute se curăță", async () => {
    mock();
    localStorage.setItem("canal.vazut", JSON.stringify({ fantoma: 5, biblie: 2 }));
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("section.chat")).toBeTruthy());
    await waitFor(() => expect(JSON.parse(localStorage.getItem("canal.vazut")!).fantoma).toBeUndefined());
    expect(JSON.parse(localStorage.getItem("canal.vazut")!).biblie).toBeDefined();
  });
});

describe("#12 splitter relativ la main", () => {
  it("procentul pleacă de la capătul railului și lasă ≥320 px zonei de lucru", () => {
    // main 1400 px la x=0, rail 232, dock 408: maxim chat = 1400−232−408−320 = 440 px
    expect(splitDinMouse(1000, 0, 1400, 232, 408)).toBe(((440 / 1400) * 100).toFixed(1) + "%");
    // fără dock: cursorul la 600 → chat = 600−232 = 368 px
    expect(splitDinMouse(600, 0, 1400, 232, 0)).toBe(((368 / 1400) * 100).toFixed(1) + "%");
    // minim 24% din main
    expect(splitDinMouse(10, 0, 1400, 232, 0)).toBe("24.0%");
    // main nu începe la 0
    expect(splitDinMouse(700, 100, 1300, 232, 0)).toBe(((368 / 1300) * 100).toFixed(1) + "%");
  });
});

const ses = (id: string, name: string, projectDir: string, extra: object = {}) => ({
  id, name, goal: "", phase: "implementare", mode: "implementare", projectDir, closed: false, participants: 1, messages: 1,
  updatedAt: new Date().toISOString(), ...extra,
}) as PanouProps["sessions"][number];
const props = (over: Partial<PanouProps> = {}): PanouProps => ({
  sessions: [ses("1", "unu", "/p/a"), ses("2", "doi", ""), ses("3", "arh", "/p/a", { archived: true })],
  activeSid: "1", signals: {}, seen: {}, projectName: () => "", railOpen: true,
  onSelect: vi.fn(), onExpandRail: vi.fn(), onNew: vi.fn(), onMenu: vi.fn(), onProjects: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), ...over,
});

describe("#24/#18 PanouProiecte", () => {
  it("fără elemente interactive imbricate", () => {
    const { container } = render(<PanouProiecte {...props()} />);
    expect(container.querySelectorAll("button [role=button], button button, button a")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText("Sesiune nouă în a"));
  });
  it("starea restrânsă păstrează sesiuni fără proiect, «sesiune nouă» și arhiva", () => {
    const p = props({ railOpen: false });
    render(<PanouProiecte {...p} />);
    fireEvent.click(screen.getByLabelText("Sesiune nouă"));
    expect(p.onNew).toHaveBeenCalledWith("");
    expect(screen.getByTitle(/Fără proiect/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Arhivă"));
    expect(p.onExpandRail).toHaveBeenCalled();
  });
});

describe("#20 mock aliniat cu nucleul real", () => {
  it("getSnapshot întoarce copie; updateSession/archiveSession țin cont de sid; ștergerea curentei; NoSessionsError; stopPortal", async () => {
    const api = new MockApi();
    const a = await api.getSnapshot();
    expect(await api.getSnapshot()).not.toBe(a);
    await api.updateSession("biblie", { goal: "alt scop" });
    expect((await api.getSnapshot("biblie")).session.goal).toBe("alt scop");
    expect((await api.getSnapshot()).session.goal).not.toBe("alt scop");
    await api.deleteSession(a.session.id);
    expect((await api.getSnapshot()).session.id).not.toBe(a.session.id);
    for (const s of (await api.getSnapshot()).sessions.map((x) => x.id)) await api.deleteSession(s);
    await expect(api.getSnapshot()).rejects.toBeInstanceOf(NoSessionsError);
    const b = new MockApi();
    await b.stopPortal();
    await expect(b.getSnapshot()).rejects.toThrow(/nu răspunde/);
  });
});

// React e folosit în JSX de mai sus
void React;
