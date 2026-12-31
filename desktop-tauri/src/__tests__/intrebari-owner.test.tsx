import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { coadaDecizii } from "../lib/coada";
import { AcumView } from "../views/Acum";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({})), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

async function ctxCuIntrebari() {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  snap.permissions = [];
  snap.elicitations = [];
  snap.intrebariOwner = [
    {
      id: 7, de: "ag1", tip: "alegere", intrebare: "Ce format alegem pentru export?",
      detalii: "Se folosește pentru raportul zilnic.",
      optiuni: [{ id: "json", label: "JSON" }, { id: "csv", label: "CSV", descriere: "deschidere în Excel" }],
      permiteCustom: true, stare: "asteapta", at: new Date().toISOString(),
    },
    {
      id: 8, de: "ag1", tip: "da_nu", intrebare: "Publicăm acum?",
      optiuni: [{ id: "da", label: "Da" }, { id: "nu", label: "Nu" }],
      permiteCustom: true, stare: "asteapta", at: new Date().toISOString(),
    },
  ];
  const ctx = {
    snap, api, sid: snap.session.id, act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(),
    openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(),
    ctxMenu: vi.fn(), dismissed: new Set(), setDismissed: vi.fn(), unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(), wideRead: false, setWideRead: vi.fn(), inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
  } as unknown as ViewProps;
  return { api, ctx };
}

describe("întrebări interactive către owner în Acum", () => {
  it("coadaDecizii prioritizează intrebare_owner cu eticheta «întrebare rapidă»", async () => {
    const { ctx } = await ctxCuIntrebari();
    const { coada } = coadaDecizii(ctx.snap, new Set());
    expect(coada[0].fel).toBe("intrebare_owner");
    expect(coada[0].titlu).toContain("Ce format alegem");
  });

  it("permite alegerea unei variante sau trimiterea unui răspuns personalizat", async () => {
    const { api, ctx } = await ctxCuIntrebari();
    const spy = vi.spyOn(api, "answerOwnerQuestion").mockResolvedValue(undefined);
    render(<AcumView ctx={ctx} />);
    expect(screen.getByText("Ce format alegem pentru export?")).toBeTruthy();
    expect(screen.getByText("nu apare în chat · răspunsul merge direct la ag1")).toBeTruthy();

    fireEvent.click(screen.getByText("CSV"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid, 7, { selectate: ["csv"], custom: "", actiune: "raspunde" }));

    const inp = screen.getByLabelText("Răspuns personalizat");
    fireEvent.change(inp, { target: { value: "Parquet" } });
    fireEvent.click(screen.getByText("Trimite"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid, 7, { selectate: [], custom: "Parquet", actiune: "raspunde" }));
  });

  it("rezolvă punctual recenzia, sarcina blocată și blocajul din chat direct din Acum", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    snap.permissions = [];
    snap.elicitations = [];
    snap.intrebariOwner = [];
    snap.plans = [];
    snap.approvals = [];
    snap.agents = [];
    snap.messages = [{
      n: 55, from: "ag1", to: "owner", type: "blocaj", text: "Nu știu ce port să folosesc.",
      at: new Date().toISOString(), acks: [],
    }];
    snap.reviews = [{
      id: 9, by: "ag2", about: "T-1", task: "T-1", verdict: "obiecții",
      text: "Lipsește un test.", at: new Date().toISOString(), resolved: false,
    }];
    snap.tasks = [{
      id: "T-1", title: "API export", lane: "ag1", state: "blocaj",
      at: new Date().toISOString(), dependsOn: [], blockedBy: [], reviewNs: [], history: [], notes: [],
    }];
    const ctx = {
      snap, api, sid: snap.session.id, act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(),
      openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(),
      ctxMenu: vi.fn(), dismissed: new Set(), setDismissed: vi.fn(), unreadDocs: new Set(), markDocSeen: vi.fn(),
      docName: null, setDocName: vi.fn(), wideRead: false, setWideRead: vi.fn(), inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
    } as unknown as ViewProps;

    const postSpy = vi.spyOn(api, "postMessage").mockResolvedValue(undefined);
    const revSpy = vi.spyOn(api, "addReview").mockResolvedValue(undefined);
    const taskSpy = vi.spyOn(api, "setTaskState").mockResolvedValue(undefined);

    const { rerender } = render(<AcumView ctx={ctx} />);
    fireEvent.change(screen.getByLabelText("Răspuns de deblocare"), { target: { value: "Folosește 8766" } });
    fireEvent.click(screen.getByText("Deblochează"));
    await waitFor(() => expect(postSpy).toHaveBeenCalledWith(ctx.sid, "Folosește 8766", "decizie", "ag1", 55, "owner"));

    // Trecem la recenzie
    snap.messages = [];
    rerender(<AcumView ctx={{ ...ctx, snap: { ...snap } }} />);
    fireEvent.click(screen.getByText("Marchează rezolvat"));
    await waitFor(() => expect(revSpy).toHaveBeenCalledWith(ctx.sid, "T-1", "ok", "rezolvat și aprobat de owner din Acum", "T-1"));

    // Trecem la sarcina blocată
    snap.reviews = [];
    rerender(<AcumView ctx={{ ...ctx, snap: { ...snap } }} />);
    fireEvent.click(screen.getByText("Reia sarcina"));
    await waitFor(() => expect(taskSpy).toHaveBeenCalledWith(ctx.sid, "T-1", "reluat", "reluat de owner din Acum"));
  });
});
