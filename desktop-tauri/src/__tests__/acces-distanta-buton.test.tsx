import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { AccesDistantaButon } from "../components/AccesDistantaButon";

describe("Butonul «Acces la distanță» din antet (în locul vechiului «Telefon»)", () => {
  it("pornește accesul, arată adresa și contul, apoi îl oprește", async () => {
    render(<AccesDistantaButon api={new MockApi()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Acces la distanță: oprit" }));
    expect(screen.getByText(/același acces ca pe acest calculator/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pornește" }));
    expect(await screen.findByText("https://calculator.exemplu.ts.net")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Acces la distanță: pornit" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Oprește" }));
    expect(await screen.findByRole("button", { name: "Acces la distanță: oprit" })).toBeTruthy();
  });

  it("eroarea (ex. Tailscale cere drepturi) se vede, iar starea rămâne «oprit»", async () => {
    const api = new MockApi();
    api.setAccesDistanta = vi.fn(async () => { throw new Error("rulează sudo tailscale set --operator=$USER"); });
    render(<AccesDistantaButon api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Acces la distanță: oprit" }));
    fireEvent.click(screen.getByRole("button", { name: "Pornește" }));
    expect((await screen.findByRole("alert")).textContent).toContain("set --operator");
    expect(screen.getByRole("button", { name: "Acces la distanță: oprit" })).toBeTruthy();
  });

  it("de la distanță nu se poate opri accesul din interfață (ți-ai tăia ramura pe care stai)", async () => {
    const api = new MockApi();
    await api.setAccesDistanta(true);
    render(<AccesDistantaButon api={api} remote />);
    fireEvent.click(await screen.findByRole("button", { name: "Acces la distanță: pornit" }));
    expect((screen.getByRole("button", { name: "Oprește" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/de pe acest calculator/i)).toBeTruthy();
  });

  it("se închide cu Esc", async () => {
    render(<AccesDistantaButon api={new MockApi()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Acces la distanță: oprit" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
