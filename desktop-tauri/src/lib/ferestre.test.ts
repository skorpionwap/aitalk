import { unresolvedReviews } from "../components/ui";
import { describe, expect, it } from "vitest";
import type { AgentInstance, ToolCall } from "../api/types";
import { avertisment, liniiFereastra } from "./ferestre";

const acum = Date.parse("2026-12-31T12:00:00Z");
const la = (min: number) => new Date(acum - min * 60_000).toISOString();
const agent = (x: Partial<AgentInstance>) => ({ handle: "a", status: "lucreaza", turDe: la(10), ultimContact: la(0), ...x }) as AgentInstance;
const unealta = (id: string, status: ToolCall["status"], min: number): ToolCall => ({ id, title: "npm test", kind: "execute", status, at: la(min) });

describe("avertismentul ferestrei", () => {
  it("aceeași unealtă eșuată de 3 ori în tur", () => {
    expect(avertisment(agent({}), [1, 2, 3].map((i) => unealta("t" + i, "failed", i)), acum)).toContain("de 3 ori");
  });
  it("eșecurile din tururi vechi nu se numără", () => {
    expect(avertisment(agent({}), [1, 2, 3].map((i) => unealta("t" + i, "failed", 20 + i)), acum)).toBe("");
  });
  it("tur deschis fără niciun semn; nu și când te așteaptă pe tine", () => {
    expect(avertisment(agent({ ultimContact: la(6) }), [], acum)).toContain("6 min");
    expect(avertisment(agent({ ultimContact: la(6), status: "asteapta-permisiune" }), [], acum)).toBe("");
  });
  it("cine scrie în direct nu e «fără semn»", () => {
    expect(avertisment(agent({ ultimContact: la(6) }), [], acum, la(0))).toBe("");
  });
  it("agent oprit sau liber: nimic", () => {
    expect(avertisment(agent({ status: "oprit" }), [], acum)).toBe("");
    expect(avertisment(agent({ turDe: "" }), [], acum)).toBe("");
  });
});

describe("liniile ferestrei", () => {
  it("în ordine cronologică, fără zgomot, cu eșecul marcat", () => {
    const l = liniiFereastra([unealta("t1", "failed", 1)],
      [{ id: 1, type: "consum", text: "context", at: la(0) }, { id: 2, type: "gandire", text: "mă gândesc", at: la(5) }], []);
    expect(l.map((x) => x.fel)).toEqual(["gand", "rau"]);
    expect(l[1].text).toContain("(eșuat)");
  });
});

describe("recenzii fără sarcină", () => {
  it("un «ok» ulterior de la owner pe aceeași țintă o închide; al altcuiva nu", () => {
    const rev = (id: number, by: string, verdict: string) => ({ id, by, about: "dev1", verdict, text: "x", at: "", resolved: false });
    const snap = (reviews: unknown[]) => ({ reviews }) as never;
    expect(unresolvedReviews(snap([rev(1, "rev", "obiecții"), rev(2, "altul", "ok")]))).toHaveLength(1);
    expect(unresolvedReviews(snap([rev(1, "rev", "obiecții"), rev(2, "owner", "ok")]))).toHaveLength(0);
  });
});
