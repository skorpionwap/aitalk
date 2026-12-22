import React from "react";
import type { AgentTerminal } from "../api/types";
import type { ViewProps } from "../components/context";
import { Icon } from "../components/ui";
import { rel } from "../lib/md";

const ETICHETA: Record<string, string> = { ruleaza: "rulează", incheiat: "încheiat", ucis: "oprit", eliberat: "eliberat", eroare: "eroare" };

function Stare({ t }: { t: AgentTerminal }) {
  const ok = (t.status === "incheiat" || t.status === "eliberat") && (t.exitCode === 0 || t.exitCode === null);
  const rau = t.status === "eroare" || t.status === "ucis" || (t.exitCode != null && t.exitCode !== 0);
  return (
    <span className={"vb " + (t.status === "ruleaza" ? "warn" : rau ? "bad" : ok ? "ok" : "")}>
      {t.status === "ruleaza" ? "⏳ " : ""}{ETICHETA[t.status] ?? t.status}
      {t.exitCode != null && t.status !== "ruleaza" ? ` · cod ${t.exitCode}` : ""}{t.signal ? ` · ${t.signal}` : ""}
    </span>
  );
}

function Iesire({ text, viu }: { text: string; viu: boolean }) {
  const ref = React.useRef<HTMLPreElement>(null);
  React.useEffect(() => { if (viu && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [text, viu]);
  return <pre ref={ref} className="term-out">{text || "(nicio ieșire încă)"}</pre>;
}

/** Terminalele cerute de agent prin ACP: comanda, starea și coada ieșirii, la zi cât rulează. Doar de citit. */
export function TerminaleAgent({ ctx, handle, initial }: { ctx: ViewProps; handle: string; initial: AgentTerminal[] }) {
  const [lista, setLista] = React.useState<AgentTerminal[]>(initial);
  React.useEffect(() => { setLista(initial); }, [initial]);
  const ruleaza = lista.some((t) => t.status === "ruleaza");
  React.useEffect(() => {
    if (!ruleaza) return;
    let viu = true;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      ctx.api.agentTerminals(ctx.sid, handle).then((l) => { if (viu) setLista(l); }).catch(() => {});
    }, 2000);
    return () => { viu = false; window.clearInterval(t); };
  }, [ruleaza, ctx.api, ctx.sid, handle]);
  if (!lista.length) return null;
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="lbl" style={{ marginBottom: 4 }}><Icon name="terminal" className="s14" /> Terminale cerute de agent</div>
      {lista.slice(0, 6).map((t, i) => (
        <details key={t.id} className="term" open={t.status === "ruleaza" || i === 0}>
          <summary>
            <Stare t={t} /> <code className="cmd">{t.command}</code>
            <time style={{ fontSize: 12, color: "var(--dim2)" }}> {rel(t.at)}</time>
          </summary>
          <div className="term-cwd">în <code>{t.cwd}</code>{t.pid ? ` · pid ${t.pid}` : ""}</div>
          <Iesire text={t.output} viu={t.status === "ruleaza"} />
        </details>
      ))}
    </div>
  );
}

const SEV: Record<string, string> = { error: "bad", critical: "bad", warning: "warn", warn: "warn", info: "" };

/** Anunțurile agentului (notice) și compactările de context, scoase din lista generală de evenimente. */
export function AnunturiAgent({ events }: { events: { id: number; type: string; text: string; at: string }[] }) {
  const lista = events.filter((e) => e.type === "notificare" || e.type === "compactare").slice(0, 6);
  if (!lista.length) return null;
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="lbl" style={{ marginBottom: 4 }}>Anunțuri de la agent</div>
      {lista.map((e) => {
        const m = /^\[(\w+)\]\s*(.*)$/s.exec(e.text);
        const compactare = e.type === "compactare";
        const sev = compactare ? "" : (SEV[(m?.[1] ?? "info").toLowerCase()] ?? "");
        const text = compactare
          ? (/completed|done|finish/i.test(e.text) ? "Contextul a fost compactat." : /fail|error/i.test(e.text) ? "Compactarea contextului a eșuat." : "Se compactează contextul…")
          : (m?.[2] ?? e.text);
        return (
          <div key={e.id} className="anunt">
            <span className={"vb " + sev}>{compactare ? "compactare" : (m?.[1] ?? "info")}</span> {text}
            <time style={{ color: "var(--dim2)", fontSize: 12 }}> {rel(e.at)}</time>
          </div>
        );
      })}
    </div>
  );
}
