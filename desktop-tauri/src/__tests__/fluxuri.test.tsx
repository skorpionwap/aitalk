import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { Chat } from "../views/Chat";
import { AcumView } from "../views/Acum";
import { AgentsView } from "../views/Agents";
import { DocsView } from "../views/Docs";
import { BoardView } from "../views/Board";
import { BrainstormView } from "../views/Brainstorm";
import { ActivitateView, SetariView } from "../views/Rest";
import { pendingAttention, progress, unresolvedReviews } from "../components/ui";
import { md, fmt, setMentionNames } from "../lib/md";
import App from "../App";

async function makeCtx(overrides: Partial<ViewProps> = {}): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  setMentionNames(snap.participants.map((p) => p.handle));
  return {
    snap, api, sid: snap.session.id,
    act: async (fn, _success) => { await fn(); },
    toast: vi.fn(),
    openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(),
    unreadDocs: new Set(["plan-interfata-nativa.md"]), markDocSeen: vi.fn(),
    docName: "plan-interfata-nativa.md", setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(),
    refresh: vi.fn(),
    ...overrides,
  };
}

describe("markdown portat din web", () => {
  it("mențiuni, #n clicabil, cod, bold", () => {
    setMentionNames(["owner", "claude-acp"]);
    const html = md("Salut @claude-acp, vezi #115 și `lib/canal_api.py` **acum**", false, true);
    expect(html).toContain('class="mention">@claude-acp');
    expect(html).toContain('data-jump="115"');
    expect(html).toContain("<code>lib/canal_api.py</code>");
    expect(html).toContain("<b>acum</b>");
  });
  it("titluri cu ancore de secțiune și checkbox-uri", () => {
    const html = md("## Faza 2 — Paritate\n\n- [x] gata\n- [ ] rămas", true, true);
    expect(html).toContain('data-sec="sec-faza-2-paritate"');
    expect(html).toContain("☑");
    expect(html).toContain("☐");
  });
  it("fmt scapă HTML-ul brut", () => {
    expect(fmt("<script>alert(1)</script>")).not.toContain("<script>");
  });
});

describe("logica de atenție/progres ca web", () => {
  it("pendingAttention prinde plan, acord, întrebare, blocaj, recenzii, sarcini blocate", async () => {
    const ctx = await makeCtx();
    const att = pendingAttention(ctx.snap, new Set());
    expect(att.plansPending.length).toBe(1);
    expect(att.pendingApprovals.length).toBe(1);
    expect(att.questions.length).toBe(1);
    expect(att.blocks.length).toBe(1);
    expect(att.durRev.length).toBe(2);
    expect(att.blkTasks.length).toBe(1);
    expect(att.total).toBe(7);
  });
  it("dismissed ascunde și se poate restaura", async () => {
    const ctx = await makeCtx();
    const att = pendingAttention(ctx.snap, new Set(["msg:123", "blk:V1@" + ctx.snap.tasks.find((t) => t.id === "V1")!.at]));
    expect(att.questions.length).toBe(0);
    expect(att.hiddenCount).toBe(2);
  });
  it("progress și recenzii nerezolvate", async () => {
    const ctx = await makeCtx();
    expect(progress(ctx.snap.tasks).done).toBe(2);
    expect(unresolvedReviews(ctx.snap).length).toBe(2);
  });
});

describe("chat la paritate web", () => {
  it("filtre, card mesaj complet, composer", async () => {
    const ctx = await makeCtx();
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    expect(screen.getAllByText("propunere").length).toBeGreaterThan(0);
    expect(screen.getByText("către mine")).toBeTruthy();
    expect(screen.getByPlaceholderText(/Caută în tot istoricul/)).toBeTruthy();
    expect(screen.getByText("fără zgomot")).toBeTruthy();
    // doccard pentru documentul menționat în mesaj
    expect(screen.getAllByText("Deschide").length).toBeGreaterThan(0);
    // ack + memorie pe decizie
    expect(screen.getByText("📌 Memorie")).toBeTruthy();
    // composer complet
    expect(screen.getByText("Trimite")).toBeTruthy();
    expect(screen.getByText("📎 Doc")).toBeTruthy();
    // filtru pe tip
    fireEvent.click(screen.getAllByText("blocaj")[0]);
    await waitFor(() => expect(screen.queryByText(/Interfața densă ca OpenCode/)).toBeNull());
    expect(screen.getByText(/Poarta serială e ocupată/)).toBeTruthy();
  });
  it("trimite mesaj cu prefix @consilier automat", async () => {
    const ctx = await makeCtx();
    const spy = vi.spyOn(ctx.api, "postMessage");
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Destinatar"));
    fireEvent.click(await screen.findByTestId("dest-opt-gemini-consilier"));
    const ta = screen.getByPlaceholderText(/Scrie ca owner/);
    fireEvent.change(ta, { target: { value: "ce părere ai?" } });
    fireEvent.keyDown(ta, { key: "Enter" });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][1]).toBe("@gemini-consilier ce părere ai?");
  });
});

describe("Acum", () => {
  it("scop, rândul de decizii cu Proceed/acorduri, progres", async () => {
    const ctx = await makeCtx();
    const { container } = render(<AcumView ctx={ctx} />);
    expect(screen.getByText("Scopul sesiunii")).toBeTruthy();
    expect(screen.getByText(/Cere atenția ta/)).toBeTruthy();
    expect(screen.getByText(/Progres plan/)).toBeTruthy();
    expect(screen.getByText(/Rulează acum/)).toBeTruthy();
    expect(screen.getByText(/Subagenți activi/)).toBeTruthy();
    // un card pe rând: trecem prin tot rândul și strângem acțiunile fiecăruia
    const actiuni = new Set<string>();
    let elicitari = 0;
    const total = Number(container.querySelector(".coada-poz")!.textContent!.split(" din ")[1]);
    for (let i = 0; i < total; i++) {
      const card = container.querySelector(".coada-card")!;
      card.querySelectorAll("button").forEach((b) => actiuni.add((b.textContent || "").trim()));
      elicitari += card.querySelectorAll(".vchip.aub").length;
      fireEvent.click(screen.getByRole("button", { name: /Următoarea/ }));
    }
    expect([...actiuni]).toEqual(expect.arrayContaining(["Permite o dată", "Proceed", "Aprobă acord"]));
    expect(elicitari).toBe(2); // formular + url, inline în card
  });
});

describe("Agenți ACP", () => {
  it("echipa într-un tabel; aplicații/modele în fila lor, nesondat cinstit", async () => {
    const ctx = await makeCtx();
    const { container } = render(<AgentsView ctx={ctx} />);
    expect(container.querySelectorAll(".tabel-echipa tbody tr").length).toBeGreaterThanOrEqual(ctx.snap.agents.length);
    fireEvent.click(screen.getByRole("tab", { name: "Aplicații" }));
    expect(screen.getByText(/Aplicații ACP descoperite/)).toBeTruthy();
    expect(screen.getAllByText(/Modele și capabilități necunoscute/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Sondează/).length).toBeGreaterThan(0);
  });
  it("invitarea pornește agentul în mock", async () => {
    const api = new MockApi();
    await api.inviteAgent("acp-complet", {
      preset: "opencode", model: "glm-5.3-flash", handle: "opencode-nou", role: "recenzează",
      cwd: "/tmp/proiect", task: "Recenzie", permissionMode: "intreaba",
    });
    const snap = await api.getSnapshot();
    expect(snap.agents.some((a) => a.handle === "opencode-nou")).toBe(true);
    expect(snap.messages.some((m) => m.from === "opencode-nou")).toBe(true);
  });
});

describe("Documente", () => {
  it("listă cu secțiuni, reader, plan banner, TOC, comentarii", async () => {
    const ctx = await makeCtx();
    render(<DocsView ctx={ctx} />);
    expect(screen.getByText(/^Planuri \(/)).toBeTruthy();
    expect(screen.getByText(/^Alte documente \(/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/În revizie/)).toBeTruthy());
    expect(screen.getByText("Cuprins")).toBeTruthy();
    expect(screen.getByText("Trimite review (2)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeTruthy();
    expect(screen.getByText(/Faze:/)).toBeTruthy();
  });
});

describe("Tablou", () => {
  it("procent, DoD, coloane, matrice", async () => {
    const ctx = await makeCtx();
    render(<BoardView ctx={ctx} />);
    expect(screen.getByText(/Gata înseamnă/)).toBeTruthy();
    expect(screen.getByText("Pe agenți")).toBeTruthy();
    expect(screen.getByText("Pe stări")).toBeTruthy();
    fireEvent.click(screen.getByText("Recenzii"));
    expect(screen.getByText(/Matrice & Recenzii încrucișate/)).toBeTruthy();
    fireEvent.click(screen.getByText("Pe stări"));
    await waitFor(() => expect(screen.getByText("în lucru", { selector: ".bcol-h .lbl" })).toBeTruthy());
  });
});

describe("Brainstorming", () => {
  it("faze, rundă oarbă sigilată, raport minoritar, predicții, calibrare", async () => {
    const ctx = await makeCtx();
    render(<BrainstormView ctx={ctx} />);
    expect(screen.getByText(/Rundă oarbă/)).toBeTruthy();
    expect(screen.getAllByText(/raport minoritar/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Predicții & calibrare/)).toBeTruthy();
    expect(screen.getByText("Brier ↓")).toBeTruthy();
    expect(screen.getByText(/Avansează la polenizare/)).toBeTruthy();
  });
});

describe("Activitate / Consum / Setări", () => {
  it("activitate cu filtre", async () => {
    const ctx = await makeCtx();
    render(<ActivitateView ctx={ctx} />);
    expect(screen.getByText("Rulări")).toBeTruthy();
    fireEvent.click(screen.getByText("Decizii"));
    await waitFor(() => expect(screen.queryByText(/Poarta serială e ocupată/)).toBeNull());
  });
  it("consum cu praguri 80/100%", async () => {
    const ctx = await makeCtx();
    render(<AgentsView ctx={ctx} />);
    expect(screen.getByRole("heading", { name: "Echipa" })).toBeTruthy();
    expect(screen.getAllByText(/87% din buget/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/pragul de 80% depășit/).length).toBeGreaterThan(0);
  });
  it("setări complete + doctor + registru ACP", async () => {
    const ctx = await makeCtx();
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    expect(screen.getByText(/Sesiune & Playbook/, { selector: ".lbl" })).toBeTruthy();
    expect(screen.getAllByText(/Fișiere rezervate/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Memorie proiect/)).toBeTruthy();
    expect(screen.getByText(/Skill-uri \(\.agents\/skills\/\)/)).toBeTruthy();
    expect(screen.getByText(/Extensie Chrome/)).toBeTruthy();
    expect(screen.getByText(/Doctor & registru ACP/)).toBeTruthy();
    expect(screen.getAllByText(/Regulile sesiunii/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Watchdog git/)).toBeTruthy();
  });
});

describe("shell desktop", () => {
  it("antet, meniu cu toate paginile, temă deschisă implicită", async () => {
    sessionStorage.setItem("canal-mock", "1");
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByText("AITalk")).toBeTruthy());
    expect([...container.querySelectorAll(".rail .ritem[data-v] .rtxt")].map((x) => x.textContent))
      .toEqual(["Lucru", "Plan", "Fișiere", "Istoric"]);
    // toate paginile rămân: cele înrudite stau sub aceeași intrare, cu file sus
    for (const [grupa, file] of [["lucru", ["lucru", "echipa", "terminal"]], ["plan", ["tablou", "brainstorm"]], ["fisiere", ["documente", "git"]]] as const) {
      fireEvent.click(container.querySelector(`.rail .ritem[data-g="${grupa}"]`)!);
      expect([...container.querySelectorAll(".file-grupa [data-fila]")].map((x) => x.getAttribute("data-fila"))).toEqual(file);
    }
    expect(screen.getByRole("button", { name: "Setări" })).toBeTruthy();
    expect(screen.getByRole("group", { name: /Echipa: \d+ agenți activi/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /De decis: \d+/ })).toBeTruthy();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(screen.getByText(/Date mock de demonstrație/)).toBeTruthy();
  });

  it("«Modificări» arată în meniu câte fișiere sunt schimbate, ca «Sarcini» și «Echipă»", async () => {
    sessionStorage.setItem("canal-mock", "1");
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector('.ritem[data-g="fisiere"] .rbadge')).toBeTruthy());
    const n = (await new MockApi().gitRezumat("x")).modificate;
    expect(container.querySelector('.ritem[data-g="fisiere"] .rbadge')!.textContent).toBe(String(n));
    fireEvent.click(container.querySelector('.ritem[data-g="fisiere"]')!);
    expect(container.querySelector('.file-grupa [data-fila="git"] .rbadge')!.textContent).toBe(String(n));
  });
});

describe("oprire și ștergere agent", () => {
  it("«Elimină» pe un agent ACP îl șterge complet, cu un singur buton", async () => {
    const ctx = await makeCtx();
    const sterge = vi.spyOn(ctx.api, "deleteAgent");
    const iesire = vi.spyOn(ctx.api, "removeParticipant");
    const handle = ctx.snap.agents[0].handle;
    const { RemoveParticipantDialog } = await import("../components/Dialogs");
    render(<RemoveParticipantDialog ctx={ctx} handle={handle} />);
    expect(screen.getByText(/Nu-l mai poți reinvita/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Elimină definitiv/ }));
    await waitFor(() => expect(sterge).toHaveBeenCalledWith(ctx.sid, handle, false));
    expect(iesire).not.toHaveBeenCalled();
  });

  it("refuzul «ocupat» (după cod, nu după text) oferă «Forțează»; alt refuz nu", async () => {
    const ctx = await makeCtx();
    const handle = ctx.snap.agents[0].handle;
    const sterge = vi.spyOn(ctx.api, "deleteAgent");
    sterge.mockImplementationOnce(async () => {
      throw Object.assign(new Error("agentul lucrează"), { cod: "ocupat" });  // textul nu conține «ocupat»
    });
    const { RemoveParticipantDialog } = await import("../components/Dialogs");
    render(<RemoveParticipantDialog ctx={ctx} handle={handle} />);
    fireEvent.click(screen.getByRole("button", { name: /Elimină definitiv/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Forțează" }));
    await waitFor(() => expect(sterge).toHaveBeenLastCalledWith(ctx.sid, handle, true));
  });

  it("un refuz fără cod, chiar dacă textul zice «ocupat», nu oferă forțarea", async () => {
    const ctx = await makeCtx();
    const handle = ctx.snap.agents[0].handle;
    vi.spyOn(ctx.api, "deleteAgent").mockRejectedValueOnce(new Error("portul e ocupat"));
    const { RemoveParticipantDialog } = await import("../components/Dialogs");
    render(<RemoveParticipantDialog ctx={ctx} handle={handle} />);
    fireEvent.click(screen.getByRole("button", { name: /Elimină definitiv/ }));
    await screen.findByText(/portul e ocupat/);
    expect(screen.queryByRole("button", { name: "Forțează" })).toBeNull();
  });

  it("un participant fără proces doar iese din sesiune", async () => {
    const ctx = await makeCtx();
    const sterge = vi.spyOn(ctx.api, "deleteAgent");
    const iesire = vi.spyOn(ctx.api, "removeParticipant");
    const { RemoveParticipantDialog } = await import("../components/Dialogs");
    render(<RemoveParticipantDialog ctx={ctx} handle="owner" />);
    fireEvent.click(screen.getByRole("button", { name: /Elimină definitiv/ }));
    await waitFor(() => expect(iesire).toHaveBeenCalled());
    expect(sterge).not.toHaveBeenCalled();
  });
});
