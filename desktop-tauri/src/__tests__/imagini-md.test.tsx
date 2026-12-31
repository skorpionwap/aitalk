import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { md } from "../lib/md";
import { Md } from "../components/ui";
import { MockApi } from "../api/mock";
import { hidrateazaImagini, pornesteImagini, setContextImagini } from "../lib/imagini";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("sintaxa ![alt](…) în markdown", () => {
  it("atașament și cale din proiect devin <img> fără src", () => {
    const h = md("Vezi ![schema](atasament:12) și ![arh](docs/img/arh.png)");
    expect(h).toContain('<img class="md-img" alt="schema" data-atas-img="12">');
    expect(h).toContain('data-img-cale="docs/img/arh.png"');
    expect(h).not.toContain("src=");
  });
  it("./ de la început se ignoră", () => {
    expect(md("![a](./x/y.png)")).toContain('data-img-cale="x/y.png"');
  });
  it("imaginile de pe internet nu se încarcă: devin legătură", () => {
    const h = md("![sigla](https://exemplu.test/p.png)");
    expect(h).not.toContain("<img");
    expect(h).toContain('<a href="https://exemplu.test/p.png"');
  });
  it("scheme periculoase, căi absolute sau cu .. nu produc <img> nici legătură", () => {
    for (const t of ["javascript:alert(1)", "data:image/png;base64,AAAA", "file:///etc/passwd", "/etc/x.png", "../x.png", "a/../../x.png", "atasament:1x"]) {
      const h = md(`![x](${t})`);
      expect(h, t).not.toContain("<img");
      expect(h, t).not.toContain("<a ");
    }
  });
  it("alt-ul cu HTML e escapat", () => {
    const h = md('![<script>alert(1)</script>"onerror="x](atasament:3)');
    expect(h).not.toContain("<script");
    expect(h).not.toMatch(/alt="[^"]*"onerror=/);
  });
  it("în cod rămâne text", () => {
    expect(md("`![a](atasament:1)`")).not.toContain("<img");
  });
  it("legăturile obișnuite merg ca înainte", () => {
    expect(md("[doc](https://x.test)")).toContain('<a href="https://x.test"');
  });
});

describe("încărcarea imaginilor", () => {
  let api: MockApi;
  beforeEach(() => { cleanup(); api = new MockApi(); setContextImagini(api, "s1"); });

  it("imaginea din proiect primește src data:", async () => {
    const spy = vi.spyOn(api, "imagineProiect");
    const { container } = render(<Md text="![arh](img/a.png)" />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png;base64,/));
    expect(spy).toHaveBeenCalledWith("s1", "img/a.png");
  });
  it("atașamentul de imagine se încarcă prin api.atasament", async () => {
    vi.spyOn(api, "atasament").mockResolvedValue({ id: 5, name: "p.png", mime: "image/png", data: PNG, size: 10, kind: "imagine" });
    const { container } = render(<Md text="![p](atasament:5)" />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toContain(PNG));
  });
  it("un fișier text sau un tip neafișabil nu devine imagine", async () => {
    vi.spyOn(api, "atasament").mockResolvedValue({ id: 6, name: "n.txt", mime: "text/plain", data: "eA==", size: 1, kind: "fisier" });
    const { container } = render(<Md text="![n](atasament:6)" />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelector(".md-img-eroare")).not.toBeNull());
    expect(container.querySelector("img")).toBeNull();
  });
  it("eroarea API-ului se vede în loc de imagine", async () => {
    vi.spyOn(api, "imagineProiect").mockRejectedValue(new Error("imaginea «x.png» nu există"));
    const { container } = render(<Md text="![x](x.png)" />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelector(".md-img-eroare")?.textContent).toContain("nu există"));
  });
  it("aceeași imagine se cere o singură dată (cache)", async () => {
    const spy = vi.spyOn(api, "imagineProiect");
    const { container } = render(<Md text={"![a](c/d.png)\n\n![a](c/d.png)"} />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelectorAll("img[src]").length).toBe(2));
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it("click pe imagine deschide vizualizatorul interactiv cu instrumente (zoom, rotire, fundal, închidere)", async () => {
    const { container } = render(<Md text="![z](z/z.png)" />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelector("img[src]")).not.toBeNull());
    const img = container.querySelector("img") as HTMLImageElement;
    fireEvent.click(img);
    const dlg = document.querySelector(".imgv-overlay") as HTMLElement;
    expect(dlg).not.toBeNull();
    expect(dlg.getAttribute("role")).toBe("dialog");
    const pct = dlg.querySelector('[data-testid="imgv-zoom-pct"]') as HTMLButtonElement;
    expect(pct.textContent).toBe("100%");
    fireEvent.click(dlg.querySelector('[data-testid="imgv-zoom-in"]') as HTMLButtonElement);
    expect(pct.textContent).toBe("125%");
    fireEvent.click(dlg.querySelector('[data-testid="imgv-1to1"]') as HTMLButtonElement);
    expect(pct.textContent).toBe("100%");
    fireEvent.wheel(dlg.querySelector(".imgv-stage") as HTMLElement, { deltaY: -120 });
    expect(Number.parseInt(pct.textContent || "0", 10)).toBeGreaterThan(100);
    fireEvent.click(dlg.querySelector('[data-testid="imgv-rot-r"]') as HTMLButtonElement);
    expect(dlg.querySelector(".imgv-meta")?.textContent).toContain("90°");
    fireEvent.click(dlg.querySelector('[data-testid="imgv-bg"]') as HTMLButtonElement);
    expect(dlg.dataset.fundal).toBe("checker");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".imgv-overlay")).toBeNull();
  });
  it("galerie: prev/next navighează între mai multe imagini din același container", async () => {
    const { container } = render(<Md text={"![prima](a.png)\n\n![adoua](b.png)"} />);
    hidrateazaImagini(container);
    await waitFor(() => expect(container.querySelectorAll("img[src]").length).toBe(2));
    fireEvent.click(container.querySelectorAll("img")[0]);
    const dlg = document.querySelector(".imgv-overlay") as HTMLElement;
    expect(dlg.querySelector(".imgv-meta")?.textContent).toContain("1 / 2");
    fireEvent.click(dlg.querySelector('[data-testid="imgv-next"]') as HTMLButtonElement);
    expect(dlg.querySelector(".imgv-meta")?.textContent).toContain("2 / 2");
    fireEvent.click(dlg.querySelector('[data-testid="imgv-close"]') as HTMLButtonElement);
    expect(document.querySelector(".imgv-overlay")).toBeNull();
  });
  it("observatorul încarcă imaginile apărute ulterior, oriunde în pagină", async () => {
    const oprire = pornesteImagini();
    const div = document.createElement("div");
    div.innerHTML = md("![t](t/t.png)");
    document.body.appendChild(div);
    await waitFor(() => expect(div.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png/));
    oprire(); div.remove();
  });
});
