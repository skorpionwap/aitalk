import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { pendingAttention, attKey } from "../components/ui";
import type { Snapshot } from "../api/types";
import type { ViewProps } from "../components/context";
import { AcumView } from "../views/Acum";

/* Lot 4 — regresia reparată: întrebările/blocajele mai vechi decât fereastra de
 * 200 de mesaje NU dispar din „Cere atenția ta” (vin din `snap.atentieVechi`). */

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const invokeMock = vi.mocked(invoke);
const isTauriMock = vi.mocked(isTauri);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  isTauriMock.mockReturnValue(false);
  invokeMock.mockResolvedValue({ mock: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const vechi = [
  { n: 12, ts: "acum mult", de: "claude-agent", catre: "owner", tip: "întrebare",
    text: "Întrebare veche fără răspuns", pentruOwner: true },
  { n: 31, ts: "acum mai mult", de: "zcode-agent", catre: "toți", tip: "blocaj",
    text: "Blocaj vechi", pentruOwner: false },
];

function snapWithAtentie(): Snapshot {
  // construim minimal: pendingAttention folosește messages, plans, approvals, tasks, reviews, atentieVechi
  return {
    messages: [
      { n: 250, from: "owner", to: "toți", type: "info", text: "mesaj recent în fereastră", at: "acum", acks: [] },
    ],
    atentieVechi: vechi,
    plans: [], approvals: [], tasks: [], reviews: [],
    participants: [
      { handle: "claude-agent", kind: "agent", role: "", status: "activ", color: "#123456", joined_at: "" },
      { handle: "zcode-agent", kind: "agent", role: "", status: "activ", color: "#654321", joined_at: "" },
      { handle: "owner", kind: "owner", role: "", status: "activ", color: "#000000", joined_at: "" },
    ],
  } as unknown as Snapshot;
}

describe("Lot 4: atentieVechi nu lasă întrebările vechi să dispară", () => {
  it("pendingAttention include întrebarea veche către owner și blocajul vechi", () => {
    const att = pendingAttention(snapWithAtentie(), new Set());
    expect(att.questions.map((q) => q.n)).toContain(12);
    expect(att.blocks.map((b) => b.n)).toContain(31);
    expect(att.total).toBeGreaterThanOrEqual(2);
  });
  it("întrebările vechi nu le scot din listă pe cele noi", () => {
    const snap = snapWithAtentie();
    snap.messages.push({ n: 251, from: "claude-agent", to: "owner", type: "întrebare", text: "nouă", at: "acum", acks: [] });
    snap.atentieVechi = Array.from({ length: 10 }, (_, i) => ({ ...vechi[0], n: i + 1 }));
    expect(pendingAttention(snap, new Set()).questions[0].n).toBe(251);
  });
  it("cheia de ascundere e msg:n (contractul din #114) și ✕ funcționează", async () => {
    const snap = snapWithAtentie();
    const dismissed = new Set([attKey("msg", 12)]);
    const att = pendingAttention(snap, dismissed);
    expect(att.questions.map((q) => q.n)).not.toContain(12);
    expect(att.blocks.map((b) => b.n)).toContain(31);
  });
  it("Acum are întrebarea veche în rând și «Mai târziu» o pune deoparte", async () => {
    const api = new (await import("../api/mock")).MockApi();
    const full = await api.getSnapshot();
    const snap = { ...full, atentieVechi: vechi } as Snapshot;
    const ctx: ViewProps = {
      snap, api, sid: snap.session.id,
      act: async (fn) => { await fn(); },
      toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
      openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
      dismissed: new Set(), setDismissed: vi.fn((s: Set<string>) => { ctx.dismissed = s; }),
      unreadDocs: new Set(), markDocSeen: vi.fn(),
      docName: null, setDocName: vi.fn(),
      wideRead: false, setWideRead: vi.fn(),
      inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
    };
    const view = render(<AcumView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText(/Întrebare veche fără răspuns/)).toBeTruthy());
    // dacă nu e cardul curent, stă în lista de sub el: clic o aduce sus
    const linie = screen.getByText(/Întrebare veche fără răspuns/).closest(".coada-linie");
    if (linie) fireEvent.click(linie);
    expect(screen.getByText(/Întrebare veche fără răspuns/).closest(".coada-card")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Mai târziu/ }));
    // setDismissed e apelat cu noul set; re-randăm cu starea respectată (ca în App)
    expect(vi.mocked(ctx.setDismissed).mock.calls.length).toBeGreaterThan(0);
    ctx.dismissed = vi.mocked(ctx.setDismissed).mock.calls[0][0] as Set<string>;
    view.rerender(<AcumView ctx={ctx} />);
    await waitFor(() => expect(screen.queryByText(/Întrebare veche fără răspuns/)).toBeNull());
  });
});
