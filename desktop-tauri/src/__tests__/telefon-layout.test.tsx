import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../App";
import { NavTelefon } from "../components/NavTelefon";

function telefon(matches: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("700px") ? matches : false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    dispatchEvent: () => false,
  }));
}
beforeEach(() => { sessionStorage.setItem("canal-mock", "1"); localStorage.clear(); });
afterEach(() => { sessionStorage.removeItem("canal-mock"); sessionStorage.removeItem("canal.mp"); vi.unstubAllGlobals(); });

describe("bara de jos a telefonului", () => {
  it("cinci butoane; cel activ are aria-current; apăsarea schimbă panoul", () => {
    const onPick = vi.fn();
    render(<NavTelefon panou="chat" onPick={onPick} necitite={0} />);
    const nav = screen.getByRole("navigation", { name: /telefon/i });
    expect(nav.querySelectorAll("button")).toHaveLength(5);
    expect(screen.getByRole("button", { name: /Chat/ }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: /Lucru/ }));
    expect(onPick).toHaveBeenCalledWith("lucru");
    fireEvent.click(screen.getByRole("button", { name: /Meniu/ }));
    expect(onPick).toHaveBeenCalledWith("meniu");
  });
  it("«Lucru» duce la decizii (cu numărul lor), «Plan» și «Fișiere» la paginile lor", () => {
    const onPagina = vi.fn();
    const onPick = vi.fn();
    const v = render(<NavTelefon panou="chat" onPick={onPick} necitite={0} deDecis={5} tab="git" onPagina={onPagina} />);
    expect(screen.getByRole("button", { name: /Lucru/ }).textContent).toContain("5");
    fireEvent.click(screen.getByRole("button", { name: /Lucru/ }));
    expect(onPagina).toHaveBeenCalledWith("lucru");
    fireEvent.click(screen.getByRole("button", { name: /Plan/ }));
    expect(onPagina).toHaveBeenCalledWith("tablou");
    v.rerender(<NavTelefon panou="lucru" onPick={onPick} necitite={0} tab="lucru" onPagina={onPagina} />);
    expect(screen.getByRole("button", { name: /Lucru/ }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: /Fișiere/ }));
    expect(onPagina).toHaveBeenCalledWith("documente");
  });
  it("arată numărul de mesaje necitite pe butonul Chat", () => {
    render(<NavTelefon panou="lucru" onPick={() => {}} necitite={3} />);
    expect(screen.getByRole("button", { name: /Chat/ }).textContent).toContain("3");
  });
});

describe("aplicația pe ecran de telefon", () => {
  it("fără ecran îngust nu există bara de jos și nu se pune nicio clasă de telefon", async () => {
    telefon(false);
    render(<App />);
    await screen.findByLabelText("Ascunde coloana de chat");
    expect(screen.queryByRole("navigation", { name: /telefon/i })).toBeNull();
    expect(document.body.classList.contains("telefon")).toBe(false);
  });
  it("pe ecran îngust pornește pe Chat; «Lucru» și «Meniu» schimbă panoul vizibil", async () => {
    telefon(true);
    render(<App />);
    const bara = await screen.findByRole("navigation", { name: /telefon/i });
    expect(document.body.classList.contains("telefon")).toBe(true);
    expect(document.body.classList.contains("mp-chat")).toBe(true);
    fireEvent.click(within(bara).getByRole("button", { name: /Lucru/ }));
    expect(document.body.classList.contains("mp-lucru")).toBe(true);
    expect(document.body.classList.contains("mp-chat")).toBe(false);
    fireEvent.click(within(bara).getByRole("button", { name: /Meniu/ }));
    expect(document.body.classList.contains("mp-meniu")).toBe(true);
    // meniul arată etichetele (rail deschis) chiar dacă pe desktop e restrâns
    expect(document.body.classList.contains("rail-open")).toBe(true);
  });
  it("alegerea unei vederi din meniu deschide zona de lucru", async () => {
    telefon(true);
    render(<App />);
    await screen.findByRole("navigation", { name: /telefon/i });
    fireEvent.click(screen.getByRole("button", { name: /Meniu/ }));
    const vedere = document.querySelector<HTMLButtonElement>(".rail .ritem");
    expect(vedere).toBeTruthy();
    fireEvent.click(vedere!);
    await waitFor(() => expect(document.body.classList.contains("mp-lucru")).toBe(true));
    expect(sessionStorage.getItem("canal.mp")).toBe("lucru");
  });
});

describe("CSS de telefon", () => {
  it("antetul nu taie meniurile: fără overflow pe .bar în blocul ≤700px", async () => {
    // @ts-expect-error — tipurile Node nu sunt în proiect; testul rulează sub Node (vitest)
    const { readFileSync } = await import("node:fs");
    const css: string = readFileSync("src/styles.css", "utf-8");
    const bloc = css.slice(css.indexOf("/* ── telefon (≤700px)"));
    const reguliBar = bloc.split("\n").filter((l: string) => /^\s*\.bar\s*\{/.test(l));
    expect(reguliBar.length).toBeGreaterThan(0);
    for (const l of reguliBar) expect(l).not.toMatch(/overflow/);
  });
});
