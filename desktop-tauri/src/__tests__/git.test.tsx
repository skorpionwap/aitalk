import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { GitView } from "../views/Git";

async function pregateste() {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  const dialoguri: React.ReactNode[] = [];
  const ctx = {
    snap, api, sid: snap.session.id, refresh: vi.fn(), toast: vi.fn(),
    openDialog: (n: React.ReactNode) => dialoguri.push(n), closeDialog: vi.fn(),
    act: async (fn: () => Promise<void>) => { await fn(); },
  } as unknown as ViewProps;
  return { api, ctx, dialoguri };
}

describe("zona Modificări", () => {
  it("arată fișierele, cu cel suspect debifat și cu cine l-a rezervat", async () => {
    const { ctx } = await pregateste();
    render(<GitView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText("canal_acp.py")).toBeTruthy());
    expect(screen.getByText("claude-acp")).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText("Include .env") as HTMLInputElement).checked).toBe(false));
    expect((screen.getByLabelText("Include lib/canal_acp.py") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/2 din 3 în commit/)).toBeTruthy();
  });

  it("generează mesajul cu agentul ales și comite doar fișierele bifate", async () => {
    const { api, ctx } = await pregateste();
    const commit = vi.spyOn(api, "gitCommit");
    render(<GitView ctx={ctx} />);
    await waitFor(() => screen.getByText("canal_acp.py"));
    expect(screen.getByRole("button", { name: /^Commit/ }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByText("Generează"));
    await waitFor(() => expect((screen.getByLabelText("Mesaj de commit") as HTMLTextAreaElement).value).toContain("feat: zona Modificări"), { timeout: 5000 });
    fireEvent.click(screen.getByRole("button", { name: /^Commit \(2/ }));
    await waitFor(() => expect(commit).toHaveBeenCalled());
    expect(commit.mock.calls[0][1]).toEqual(["lib/canal_acp.py", "desktop-tauri/src/views/Git.tsx"]);
  });
});
