import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { PanouProiecte, grupeaza, varsta, type PanouProps } from "../components/PanouProiecte";
import type { SessionInfo, SessionSignals } from "../api/types";

const ses = (id: string, name: string, dir: string, extra: Partial<SessionInfo> = {}): SessionInfo => ({
  id, name, goal: "", phase: "implementare", mode: "implementare", projectDir: dir,
  closed: false, participants: 0, messages: 0, ...extra,
});
const sem = (o: Partial<SessionSignals> = {}): SessionSignals => ({ waiting: 0, working: 0, agents: 0, messages: 0, ...o });

function monteaza(over: Partial<PanouProps> = {}) {
  localStorage.clear();
  const props: PanouProps = {
    sessions: [
      ses("a1", "AITalk optimizări", "/p/canal"),
      ses("a2", "Skiluri", "/p/canal", { closed: true }),
      ses("b1", "Cardash ADAS", "/p/cardash"),
      ses("z1", "Veche", "/p/canal", { closed: true, archived: true }),
      ses("f1", "buna", ""),
    ],
    activeSid: "a1",
    signals: { a1: sem({ working: 1, agents: 1, messages: 10 }), b1: sem({ waiting: 2, agents: 1, messages: 30 }), f1: sem({ messages: 5 }) },
    seen: { a1: 10, b1: 25, f1: 5 },
    projectName: (d) => ({ "/p/canal": "canal-agenti", "/p/cardash": "cardash" }[d] ?? ""),
    railOpen: true,
    onSelect: vi.fn(), onExpandRail: vi.fn(), onNew: vi.fn(), onMenu: vi.fn(), onProjects: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(),
    ...over,
  };
  render(<PanouProiecte {...props} />);
  return props;
}

describe("panoul de proiecte din rail", () => {
  it("grupează pe proiect: cele cu nume întâi, fără proiect la urmă, arhivatele separat", () => {
    monteaza();
    const nume = screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent);
    expect(nume[0]).toContain("canal-agenti");
    expect(nume[1]).toContain("cardash");
    expect(nume[2]).toContain("Fără proiect");
    expect(screen.queryByText("Veche")).toBeNull();
    expect(screen.getByText("Arhivă")).toBeTruthy();
  });

  it("arată semnalele: în așteptare și mesaje necitite, dar nu pe sesiunea activă", () => {
    monteaza({ signals: { a1: sem({ messages: 40 }), b1: sem({ waiting: 2, messages: 30 }) }, seen: { a1: 10, b1: 25 } });
    const b1 = screen.getByText("Cardash ADAS").closest("button")!;
    expect(within(b1).getByTitle("Te așteaptă un răspuns").textContent).toBe("2");
    expect(within(b1).getByTitle("Mesaje noi").textContent).toBe("5");
    const a1 = screen.getByText("AITalk optimizări").closest("button")!;
    expect(within(a1).queryByTitle("Mesaje noi")).toBeNull();
  });

  it("o sesiune întâlnită prima dată nu se numără necitită", () => {
    monteaza({ signals: { b1: sem({ messages: 500 }) }, seen: {} });
    expect(within(screen.getByText("Cardash ADAS").closest("button")!).queryByTitle("Mesaje noi")).toBeNull();
  });

  it("clic activează sesiunea; clic-dreapta cere meniul ei", () => {
    const p = monteaza();
    fireEvent.click(screen.getByText("Cardash ADAS"));
    expect(p.onSelect).toHaveBeenCalledWith("b1");
    fireEvent.contextMenu(screen.getByText("Skiluri"));
    expect((p.onMenu as ReturnType<typeof vi.fn>).mock.calls[0][1].id).toBe("a2");
  });

  it("«+» de pe proiect creează sesiunea în acel proiect", () => {
    const p = monteaza();
    fireEvent.click(screen.getByLabelText("Sesiune nouă în canal-agenti"));
    expect(p.onNew).toHaveBeenCalledWith("/p/canal");
  });

  it("proiectul se pliază, iar starea rămâne pe disc", () => {
    monteaza();
    fireEvent.click(screen.getByText("canal-agenti"));
    expect(screen.queryByText("AITalk optimizări")).toBeNull();
    expect(JSON.parse(localStorage.getItem("canal.proiecte")!)).toEqual(["/p/canal"]);
  });

  it("proiectul pliat arată totalul celor care te așteaptă", () => {
    monteaza({ signals: { a1: sem({ waiting: 1 }), a2: sem({ waiting: 2 }) } });
    fireEvent.click(screen.getByText("canal-agenti"));
    expect(screen.getByText("canal-agenti").closest("button")!.querySelector(".rbadge")!.textContent).toBe("3");
  });

  it("căutarea filtrează după nume de sesiune sau de proiect", () => {
    monteaza();
    fireEvent.click(screen.getByLabelText("Caută sesiuni"));
    fireEvent.change(screen.getAllByLabelText("Caută sesiuni").find((e) => e.tagName === "INPUT")!, { target: { value: "cardash" } });
    expect(screen.getByText("Cardash ADAS")).toBeTruthy();
    expect(screen.queryByText("AITalk optimizări")).toBeNull();
  });

  it("filtrul «mă așteaptă» ține doar sesiunile cu ceva de răspuns", () => {
    monteaza();
    fireEvent.click(screen.getByLabelText("Doar sesiunile care mă așteaptă"));
    expect(screen.getByText("Cardash ADAS")).toBeTruthy();
    expect(screen.queryByText("AITalk optimizări")).toBeNull();
  });

  it("arhiva se deschide și arată sesiunile arhivate", () => {
    monteaza();
    fireEvent.click(screen.getByText("Arhivă"));
    expect(screen.getByText("Veche")).toBeTruthy();
  });

  it("bara restrânsă arată câte un folder pe proiect și extinde bara la clic", () => {
    const p = monteaza({ railOpen: false });
    expect(screen.queryByText("canal-agenti")).toBeNull();
    fireEvent.click(screen.getByTitle(/canal-agenti/));
    expect(p.onExpandRail).toHaveBeenCalled();
  });

  it("proiectele fără sesiuni se văd, cu mențiune", () => {
    monteaza({ sessions: [ses("a1", "x", "/p/canal", { archived: true, closed: true })] });
    expect(screen.getByText("Nicio sesiune încă")).toBeTruthy();
  });
});

describe("ajutoare", () => {
  it("vârsta e scurtă", () => {
    const acum = Date.parse("2026-12-23T12:00:00Z");
    expect(varsta("2026-12-23T11:59:50Z", acum)).toBe("acum");
    expect(varsta("2026-12-23T11:30:00Z", acum)).toBe("30m");
    expect(varsta("2026-12-23T09:00:00Z", acum)).toBe("3h");
    expect(varsta("2026-12-20T12:00:00Z", acum)).toBe("3d");
    expect(varsta(undefined, acum)).toBe("");
  });

  it("în proiect, sesiunile deschise preced pe cele închise, iar cele care așteaptă urcă", () => {
    const g = grupeaza([ses("1", "a", "/p"), ses("2", "b", "/p", { closed: true }), ses("3", "c", "/p")], () => "x", { "3": sem({ waiting: 1 }) });
    expect(g[0].sesiuni.map((s) => s.id)).toEqual(["3", "1", "2"]);
  });
});

describe("butoane directe pe rândul sesiunii: arhivează / șterge", () => {
  const rand = (nume: string) => screen.getByText(nume).closest(".pp-srow") as HTMLElement;

  it("sesiunea închisă se arhivează dintr-o apăsare; ștergerea deschide dialogul", () => {
    const onArchive = vi.fn(), onDelete = vi.fn();
    monteaza({ onArchive, onDelete });
    const r = rand("Skiluri"); // închisă
    fireEvent.click(within(r).getByLabelText(/Arhivează: Skiluri/));
    expect(onArchive).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }));
    fireEvent.click(within(r).getByLabelText("Șterge sesiunea Skiluri"));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }));
  });

  it("sesiunea deschisă cere o a doua apăsare, pentru că arhivarea o închide și îi oprește agenții", () => {
    const onArchive = vi.fn();
    monteaza({ onArchive });
    const r = rand("AITalk optimizări");
    fireEvent.click(within(r).getByLabelText(/Închide și arhivează: AITalk optimizări/));
    expect(onArchive).not.toHaveBeenCalled();
    fireEvent.click(within(r).getByLabelText(/Închide și arhivează: AITalk optimizări/));
    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it("butoanele nu sunt imbricate în butonul rândului", () => {
    monteaza();
    expect(document.querySelectorAll("button button")).toHaveLength(0);
  });
});
