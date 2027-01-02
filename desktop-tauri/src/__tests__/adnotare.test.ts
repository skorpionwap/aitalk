import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import {
  deseneazaAdnotari,
  extrageNoteText,
  punctInImagine,
  urmatorulNumarNota,
  type Adnotare,
} from "../lib/adnotare";
import {
  deschideVizualizator,
  inchideVizualizator,
  inregistreazaTrimitereAdnotare,
} from "../lib/vizualizator";

function mockCtx2d() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    closePath: vi.fn(),
    strokeRect: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    ellipse: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((t: string) => ({ width: t.length * 8 })),
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    font: "",
    textBaseline: "alphabetic",
    textAlign: "start",
  } as unknown as CanvasRenderingContext2D;
}

describe("lib/adnotare", () => {
  it("extrageNoteText returnează comentariile text numerotate în ordine", () => {
    const adn: Adnotare[] = [
      { tip: "creion", culoare: "#ff3b30", grosime: 2, puncte: [{ x: 1, y: 1 }, { x: 10, y: 10 }] },
      { tip: "text", culoare: "#ff3b30", grosime: 2, x: 20, y: 20, text: "Mută butonul", nr: 1 },
      { tip: "cerc", culoare: "#ffcc00", grosime: 2, x1: 5, y1: 5, x2: 50, y2: 50 },
      { tip: "text", culoare: "#34c759", grosime: 2, x: 80, y: 90, text: "Lipit de margine", nr: 2 },
    ];
    expect(extrageNoteText(adn)).toEqual(["1. Mută butonul", "2. Lipit de margine"]);
    expect(urmatorulNumarNota(adn)).toBe(3);
  });

  it("punctInImagine mapează corect coordonatele fără rotire și cu rotire 90°", () => {
    const rect = { left: 100, top: 50, width: 200, height: 100 } as DOMRect;
    const centru = punctInImagine(200, 100, rect, 400, 200, 0);
    expect(centru).toEqual({ x: 200, y: 100 });

    const colt = punctInImagine(100, 50, rect, 400, 200, 0);
    expect(colt).toEqual({ x: 0, y: 0 });

    const rectRot = { left: 0, top: 0, width: 100, height: 200 } as DOMRect;
    const centruRot = punctInImagine(50, 100, rectRot, 400, 200, 90);
    expect(centruRot?.x).toBeCloseTo(200, 5);
    expect(centruRot?.y).toBeCloseTo(100, 5);
  });

  it("deseneazaAdnotari apelează metodele 2D pentru fiecare tip de unealtă", () => {
    const ctx = mockCtx2d();
    const lista: Adnotare[] = [
      { tip: "creion", culoare: "#ff3b30", grosime: 2, puncte: [{ x: 1, y: 2 }, { x: 10, y: 20 }] },
      { tip: "marker", culoare: "#ffcc00", grosime: 2, puncte: [{ x: 5, y: 5 }, { x: 30, y: 5 }] },
      { tip: "dreptunghi", culoare: "#0a84ff", grosime: 2, x1: 10, y1: 10, x2: 40, y2: 50 },
      { tip: "cerc", culoare: "#34c759", grosime: 2, x1: 0, y1: 0, x2: 40, y2: 40 },
      { tip: "sageata", culoare: "#ff3b30", grosime: 2, x1: 0, y1: 0, x2: 50, y2: 50 },
      { tip: "text", culoare: "#ff3b30", grosime: 2, x: 10, y: 10, text: "Aici", nr: 1 },
    ];
    deseneazaAdnotari(ctx, lista, 400, 300);
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 400, 300);
    expect(ctx.strokeRect).toHaveBeenCalledTimes(1);
    expect(ctx.ellipse).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).toHaveBeenCalledWith("1. Aici", expect.any(Number), expect.any(Number));
  });
});

describe("vizualizator — mod editare și trimitere înapoi către agent", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => mockCtx2d());
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => 400 });
    Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => 300 });
    Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => true });
  });

  afterEach(() => {
    inchideVizualizator();
    inregistreazaTrimitereAdnotare(null);
    vi.restoreAllMocks();
  });

  it("deschide bara de editare, adaugă un comentariu pe imagine și trimite înapoi agentului autor", async () => {
    const trimiteMock = vi.fn().mockResolvedValue(undefined);
    inregistreazaTrimitereAdnotare(trimiteMock);

    deschideVizualizator([{
      src: "data:image/png;base64,iVBORw0KGgo=",
      alt: "captura.png",
      nume: "captura.png",
      autor: "claude",
      msgN: 42,
    }]);

    const dlg = document.querySelector(".imgv-overlay") as HTMLElement;
    expect(dlg).not.toBeNull();
    expect(dlg.querySelector(".imgv-meta")?.textContent).toContain("de la @claude");

    const editBar = dlg.querySelector('[data-testid="imgv-edit-bar"]') as HTMLElement;
    expect(editBar.hidden).toBe(true);

    fireEvent.click(dlg.querySelector('[data-testid="imgv-edit"]') as HTMLButtonElement);
    expect(editBar.hidden).toBe(false);

    const bSend = dlg.querySelector('[data-testid="imgv-send"]') as HTMLButtonElement;
    expect(bSend.textContent).toBe("Trimite lui @claude");

    // Pregătim geometria imaginii pentru pointerdown cu unealta Text
    const img = dlg.querySelector(".imgv-img") as HTMLImageElement;
    const canvas = dlg.querySelector('[data-testid="imgv-canvas"]') as HTMLCanvasElement;
    vi.spyOn(img, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}),
    });

    fireEvent.click(dlg.querySelector('[data-testid="imgv-tool-text"]') as HTMLButtonElement);
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 120, clientY: 80 }));
    const textInp = dlg.querySelector('[data-testid="imgv-text-input"]') as HTMLInputElement;
    expect(textInp).not.toBeNull();
    fireEvent.change(textInp, { target: { value: "Schimbă culoarea aici" } });
    fireEvent.keyDown(textInp, { key: "Enter" });

    // Adăugăm și comentariul scurt de răspuns și trimitem
    const replyInp = dlg.querySelector('[data-testid="imgv-reply-input"]') as HTMLInputElement;
    fireEvent.change(replyInp, { target: { value: "Vezi zona marcată" } });
    fireEvent.click(bSend);

    await waitFor(() => expect(trimiteMock).toHaveBeenCalledTimes(1));
    const payload = trimiteMock.mock.calls[0][0];
    expect(payload.autor).toBe("claude");
    expect(payload.msgN).toBe(42);
    expect(payload.mesaj).toBe("Vezi zona marcată");
    expect(payload.note).toEqual(["1. Schimbă culoarea aici"]);
    expect(payload.file.name).toBe("adnotat-captura.png");
    expect(payload.file.type).toBe("image/png");

    await waitFor(() => expect(document.querySelector(".imgv-overlay")).toBeNull());
  });
});
