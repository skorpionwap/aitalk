import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { InviteAgentDialog } from "../components/Dialogs";
import { Chat } from "../views/Chat";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

async function makeCtx(): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id,
    act: async (fn) => { await fn(); },
    toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(),
    unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Secretar de serviciu / dispecer (P4 + P5 UI)", () => {
  it("InviteAgentDialog oferă opțiunea «trece ceilalți pe chemat» și avertizează la acces deplin", async () => {
    const ctx = await makeCtx();
    const inviteSpy = vi.spyOn(ctx.api, "inviteAgent");
    render(<InviteAgentDialog ctx={ctx} preset0="claude" />);

    const cbSecretar = screen.getByLabelText(/secretar/i);
    fireEvent.click(cbSecretar);

    // Apare opțiunea de 1 click pentru ceilalți agenți
    const cbChemat = screen.getByLabelText(/trece ceilalți agenți/i);
    fireEvent.click(cbChemat);

    // Implicit pe secretar ACP avem Acces deplin -> indiciul despre «Întreabă» e deja vizibil
    expect(screen.getByText(/pentru limită reală/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /invită și pornește/i }));
    await waitFor(() => expect(inviteSpy).toHaveBeenCalled());
    expect(inviteSpy.mock.calls[0][1]).toMatchObject({
      secretar: true,
      treceCeilaltiChemat: true,
    });
  });

  it("Chat afișează ⭐ secretar în popover-ul Destinatar și avertisment de o linie când e oprit", async () => {
    const ctx = await makeCtx();
    ctx.snap = { ...ctx.snap, secretar: "claude-acp" };
    vi.spyOn(ctx.api, "previewDelivery").mockResolvedValue([
      { handle: "claude-acp", acum: false, motiv: "secretar oprit", context: "96k/200k", secretar: true },
      { handle: "codex-acp", acum: false, motiv: "doar chemat" },
    ]);

    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("avertisment-secretar").textContent).toMatch(/secretar.*oprit/i));
    expect(screen.queryByTestId("cui-trimit")).toBeNull();
    fireEvent.click(screen.getByLabelText("Destinatar"));
    expect((await screen.findByTestId("dest-opt-claude-acp")).textContent).toContain("⭐");
  });

  it("Chat arată avertisment «fără cotă» de o linie și păstrează secretarul disponibil în popover", async () => {
    const ctx = await makeCtx();
    ctx.snap = { ...ctx.snap, secretar: "claude-acp" };
    vi.spyOn(ctx.api, "previewDelivery").mockResolvedValue([
      { handle: "claude-acp", acum: true, motiv: "secretar", avertisment: "secretar fără cotă", secretar: true },
      { handle: "codex-acp", acum: false, motiv: "doar chemat" },
    ]);

    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("avertisment-secretar").textContent).toMatch(/fără cotă/i));
    fireEvent.click(screen.getByLabelText("Destinatar"));
    expect((await screen.findByTestId("dest-opt-claude-acp")).textContent).toContain("fără cotă");
  });

  it("HttpApi.setSecretar trimite trece_ceilalti_chemat și previewDelivery mapează secretar", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ secretar: "sec", trecuti_pe_chemat: ["dev"] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      }),
    ).mockResolvedValueOnce(
      new Response(JSON.stringify([{ handle: "sec", acum: true, motiv: "secretar", secretar: true }]), {
        status: 200, headers: { "Content-Type": "application/json" },
      }),
    );
    const http = new HttpApi();
    await http.setSecretar("s1", "sec", true);
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
      de: "owner", handle: "sec", trece_ceilalti_chemat: true,
    });
    const prev = await http.previewDelivery("s1", "toți", "salut");
    expect(prev[0]).toMatchObject({ handle: "sec", acum: true, motiv: "secretar", secretar: true });
  });
});
