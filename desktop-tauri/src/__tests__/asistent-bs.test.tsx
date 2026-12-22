import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { AsistentBs } from "../views/AsistentBs";

describe("asistentul din dezbatere", () => {
  it("arată harta și pune proiectul de decizie în formular, cu dezacordul separat", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    const ctx = { snap, api, sid: snap.session.id, toast: vi.fn() } as unknown as ViewProps;
    const onDecizie = vi.fn();
    render(<AsistentBs ctx={ctx} bid={1} onDecizie={onDecizie} />);
    fireEvent.click(screen.getByText("Harta ideilor"));
    await waitFor(() => expect(screen.getByText(/FAMILIA: Pagină proprie/)).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(screen.getByText("Schițează decizia"));
    await waitFor(() => expect(onDecizie).toHaveBeenCalledWith("Mergem cu pagina nouă.\n\nMotiv: Cere cel mai puțin (#1)."), { timeout: 5000 });
    await waitFor(() => expect(screen.getByText(/Dezacord rămas/)).toBeTruthy());
  });
});
