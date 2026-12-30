import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { InviteAgentDialog } from "../components/Dialogs";
import type { ViewProps } from "../components/context";
import type { AppInfo, Preset } from "../api/types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

async function makeCtx(apps: AppInfo[]): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  snap.apps = apps;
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

function appInfo(preset: Preset, opts: Partial<AppInfo> = {}): AppInfo {
  return {
    preset, name: preset, command: preset, description: preset,
    installed: true, auth: "conectat", authMethods: [], capabilities: [],
    probed: true, models: [], slashCommands: [], configOptions: [],
    ...opts,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("P4 UI: preflight model la invitare (Dialogs.tsx)", () => {
  it("blochează «Invită și pornește» și arată lista acceptată când modelul nu e în opțiunile proaspete", async () => {
    const codex = appInfo("codex", {
      probed: true,
      models: [
        { id: "gpt-6-luna", label: "GPT-6 Luna", current: true },
        { id: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
      ],
    });
    const ctx = await makeCtx([codex]);
    const spyInvite = vi.spyOn(ctx.api, "inviteAgent").mockResolvedValue();

    render(<InviteAgentDialog ctx={ctx} preset0="codex" model0="gpt-6.3-astra" />);

    const err = screen.getByTestId("preflight-model-eroare");
    expect(err.textContent).toContain("gpt-6.3-astra");
    expect(err.textContent).toContain("gpt-6-luna");
    expect(err.textContent).toContain("gpt-5.6-luna");

    const btn = screen.getByRole("button", { name: /Invită și pornește/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);

    // alegerea unui model valid deblochează pornirea
    const [, modelSel] = screen.getAllByRole("combobox");
    fireEvent.change(modelSel, { target: { value: "gpt-6-luna" } });
    await waitFor(() => expect(btn.disabled).toBe(false));
    expect(screen.queryByTestId("preflight-model-eroare")).toBeNull();

    fireEvent.click(btn);
    await waitFor(() => expect(spyInvite).toHaveBeenCalledWith(
      ctx.sid, expect.objectContaining({ preset: "codex", model: "gpt-6-luna" })));
  });

  it("NU blochează pornirea când aplicația (ex. custom / nesondată) nu anunță o listă proaspătă de modele", async () => {
    const custom = appInfo("custom", { probed: false, models: [] });
    const ctx = await makeCtx([custom]);
    const spyInvite = vi.spyOn(ctx.api, "inviteAgent").mockResolvedValue();

    render(<InviteAgentDialog ctx={ctx} preset0="custom" model0="oricine" />);

    expect(screen.queryByTestId("preflight-model-eroare")).toBeNull();
    const btn = screen.getByRole("button", { name: /Invită și pornește/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);

    fireEvent.click(btn);
    await waitFor(() => expect(spyInvite).toHaveBeenCalled());
  });
});
