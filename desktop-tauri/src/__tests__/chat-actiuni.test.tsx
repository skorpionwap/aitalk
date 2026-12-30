import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import type { Snapshot } from "../api/types";
import { Chat, type ChatHandle } from "../views/Chat";

/* Chat (#67): acțiuni pe fiecare mesaj, ack cu notă, separator pentru notificările de prezență. */

async function makeCtx(mutare?: (snap: Snapshot) => void): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  mutare?.(snap);
  return {
    snap, api, sid: snap.session.id,
    act: async (fn, _success) => { await fn(); },
    toast: vi.fn(),
    openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(),
    unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(),
    refresh: vi.fn(),
  };
}

/** Două mesaje de prezență înaintea salutului #114: trei la rând, de strâns într-un separator. */
const cuPrezenta = (s: Snapshot) => {
  const at = s.messages[0].at;
  s.messages.unshift(
    { n: 112, from: "owner", to: "toți", type: "info", at, acks: [],
      text: "👋 `gemma` a fost eliminat din sesiune (rezervări eliberate: 0 · sarcini deschise: 0)." },
    { n: 113, from: "gemma", to: "toți", type: "info", at, acks: [],
      text: "Salut! Sunt gemma și am intrat în sesiune." },
  );
};

const raf = () => vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => { cb(0); return 0; });

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Chat: acțiuni pe fiecare mesaj (#67)", () => {
  it("un mesaj info obișnuit al altcuiva are Răspunde, ack și Copiază; cel al owner-ului are Răspunde și Copiază, dar nu ack", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    // #120: muse, info, fără răspuns, scurt — înainte nu avea niciun buton la hover
    const m120 = container.querySelector<HTMLElement>("#m120")!;
    expect(within(m120).getByRole("button", { name: /Răspunde/ })).toBeTruthy();
    expect(within(m120).getByRole("button", { name: /ack/ })).toBeTruthy();
    expect(within(m120).getByRole("button", { name: /Copiază/ })).toBeTruthy();
    // #119 e propunere deja confirmată de owner: nici «de acord», nici al doilea ack
    const m119 = container.querySelector<HTMLElement>("#m119")!;
    expect(within(m119).queryByRole("button", { name: /ack|de acord/ })).toBeNull();
    expect(within(m119).getByRole("button", { name: /Copiază/ })).toBeTruthy();
    // #115 e decizia owner-ului: păstrează «Memorie», fără ack, dar se poate copia ca orice mesaj
    const m115 = container.querySelector<HTMLElement>("#m115")!;
    expect(within(m115).getByRole("button", { name: /Memorie/ })).toBeTruthy();
    expect(within(m115).queryByRole("button", { name: /ack/ })).toBeNull();
    expect(within(m115).getByRole("button", { name: /Copiază/ })).toBeTruthy();
  });

  it("ack fără notă confirmă mesajul; cu notă, nota pleacă cu confirmarea", async () => {
    const ctx = await makeCtx();
    const ack = vi.spyOn(ctx.api, "ack").mockResolvedValue(undefined);
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);

    const m120 = container.querySelector<HTMLElement>("#m120")!;
    fireEvent.click(within(m120).getByRole("button", { name: /ack/ }));
    expect(within(m120).getByLabelText("Notă la confirmare")).toBeTruthy();
    expect(ack).not.toHaveBeenCalled();
    fireEvent.click(within(m120).getByRole("button", { name: "Trimite" }));
    await waitFor(() => expect(ack).toHaveBeenCalledWith(ctx.sid, 120, undefined, "owner"));

    const m121 = container.querySelector<HTMLElement>("#m121")!;
    fireEvent.click(within(m121).getByRole("button", { name: /ack/ }));
    fireEvent.change(within(m121).getByLabelText("Notă la confirmare"), { target: { value: "văzut" } });
    fireEvent.keyDown(within(m121).getByLabelText("Notă la confirmare"), { key: "Enter" });
    await waitFor(() => expect(ack).toHaveBeenCalledWith(ctx.sid, 121, "văzut", "owner"));
    await waitFor(() => expect(screen.queryByLabelText("Notă la confirmare")).toBeNull());
  });

  it("«Copiază» ia textul mesajului", async () => {
    const ctx = await makeCtx();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.click(within(container.querySelector("#m120")!).getByRole("button", { name: /Copiază/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Am reconstruit frontendul")));
  });
});

describe("Chat: notificările de prezență (#67)", () => {
  it("saluturile și ieșirile consecutive se strâng într-un separator pliabil", async () => {
    raf();
    const ctx = await makeCtx(cuPrezenta);
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const separator = container.querySelector<HTMLButtonElement>(".prez-grup")!;
    expect(separator).toBeTruthy();
    expect(separator.textContent).toContain("3 notificări de prezență");
    expect(container.querySelector("#m112")).toBeNull();
    expect(container.querySelector("#m114")).toBeNull();
    // mesajul de după rămâne la vedere
    expect(container.querySelector("#m115")).toBeTruthy();
    // un singur tick în șina de navigare pentru toate trei
    expect(screen.getByLabelText("Arată 3 notificări de prezență")).toBeTruthy();

    fireEvent.click(separator);
    expect(container.querySelector("#m112")).toBeTruthy();
    expect(container.querySelector("#m113")).toBeTruthy();
    expect(container.querySelector("#m114")).toBeTruthy();
    expect(container.querySelector(".prez-grup")).toBeNull();
  });

  it("cu «fără zgomot» notificările de prezență dispar de tot", async () => {
    localStorage.setItem("canal.hideOps", "1");
    const ctx = await makeCtx(cuPrezenta);
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    expect(container.querySelector(".prez-grup")).toBeNull();
    expect(container.querySelector("#m112")).toBeNull();
    expect(container.querySelector("#m114")).toBeNull();
    expect(container.querySelector("#m115")).toBeTruthy();
  });

  it("un salt la un mesaj strâns deschide mai întâi separatorul lui", async () => {
    raf();
    const ctx = await makeCtx(cuPrezenta);
    const ref = React.createRef<ChatHandle>();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} ref={ref} />);
    expect(container.querySelector("#m113")).toBeNull();
    await act(async () => { await ref.current!.jump(113); });
    expect(container.querySelector("#m113")).toBeTruthy();
    expect(container.querySelector("#m112")).toBeTruthy();
  });
});

describe("Chat: antet și composer (#67)", () => {
  it("antetul arată câte mesaje sunt, nu un număr care pare de canal", async () => {
    const ctx = await makeCtx();
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const antet = screen.getByTitle("Canalul sesiunii").textContent || "";
    expect(antet).toMatch(/12 mesaje/);
    expect(antet).not.toMatch(/#\d+/);
  });

  it("compozitorul nu mai are selectorul «Cine scrie» și folosește dropdownuri unificate", async () => {
    const ctx = await makeCtx();
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    expect(screen.queryByLabelText("Cine scrie")).toBeNull();
    expect(screen.queryByText(/Scrii ca:/)).toBeNull();
    const destBtn = screen.getByLabelText("Destinatar");
    const tipBtn = screen.getByLabelText("Tipul mesajului");
    expect(destBtn.className).toContain("cdrop-btn");
    expect(tipBtn.className).toContain("cdrop-btn");
    fireEvent.click(tipBtn);
    expect(await screen.findByTestId("tip-mesaj-popover")).toBeTruthy();
    fireEvent.click(screen.getByTestId("tip-opt-decizie"));
    expect(tipBtn.textContent).toContain("decizie");
  });

  it("«către» nu mai oferă participanți eliminați", async () => {
    const ctx = await makeCtx((s) => {
      s.participants.find((p) => p.handle === "opencode-verifier")!.status = "eliminat";
    });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Destinatar"));
    expect(screen.queryByTestId("dest-opt-opencode-verifier")).toBeNull();
    expect(screen.getByTestId("dest-opt-claude-acp")).toBeTruthy();
  });
});
