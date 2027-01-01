import { useOcupat } from "../lib/ciorne";
import React from "react";
import type { Brainstorm, BrainstormItem } from "../api/types";
import type { ViewProps } from "../components/context";
import { Icon, colorOf, numeAfisat } from "../components/ui";

const VII = ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"];

interface ComentariuSelectie {
  id: number;
  citat: string;
  nota: string;
}

interface SintezaSalvata {
  decizie: string;
  motiv: string;
  alegeri: string;
  intrebari: string;
  minoritate: string;
  necunoscute: number[];
}

function liniiUtile(text: string): string[] {
  return (text || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((l) => l && !/^niciun[ao]?$/i.test(l) && !/^niciun dezacord$/i.test(l));
}

function citesteJson<T>(cheie: string, implicit: T): T {
  try {
    const raw = localStorage.getItem(cheie);
    return raw ? (JSON.parse(raw) as T) : implicit;
  } catch {
    return implicit;
  }
}

function scrieJson(cheie: string, val: unknown) {
  try {
    localStorage.setItem(cheie, JSON.stringify(val));
  } catch {
    // localStorage indisponibil / plin
  }
}

/** Ecran amplu (modal) de sinteză și decizie:
 *  - cere unui agent pornit sinteza în limbaj natural (folosește `brainstormAsistentCere`/`Raspuns`);
 *  - permite comentarii pe text selectat, răspunsuri directe la întrebări deschise, editarea deciziei și notelor;
 *  - trimite totul structurat agentului ales pentru scrierea planului de implementare (opțional decide & închide). */
export function BrainstormDecizieModal({
  ctx, bs, initialDecision, cuContra, piedicaDecizie, onDecisionChange,
}: {
  ctx: ViewProps;
  bs: Brainstorm;
  initialDecision: string;
  cuContra: boolean;
  piedicaDecizie: string;
  onDecisionChange: (text: string) => void;
}) {
  const { api, sid, snap } = ctx;
  const cheieBaza = `canal.bs.decizie_modal.${sid}.${bs.id}`;
  const agentiVii = snap.agents.filter((a) => VII.includes(a.status));
  const agentiPlan = snap.participants.filter((p) => p.kind !== "owner" && p.status !== "eliminat");

  const [sintetizator, setSintetizator] = React.useState("");
  const [agentPlan, setAgentPlan] = React.useState(() => {
    const pref = agentiVii.find((a) => a.handle === snap.secretar)?.handle
      || agentiVii[0]?.handle
      || agentiPlan[0]?.handle
      || "";
    return pref;
  });
  const [seGenereaza, setSeGenereaza] = React.useState(false);
  const rulare = React.useRef(0); // un număr nou oprește bucla veche

  const [sinteza, setSinteza] = React.useState<SintezaSalvata | null>(() => citesteJson(`${cheieBaza}.sinteza`, null));
  const [decizie, setDecizie] = React.useState(initialDecision);
  const [note, setNote] = React.useState<string>(() => citesteJson(`${cheieBaza}.note`, ""));
  const [raspunsuri, setRaspunsuri] = React.useState<Record<string, string>>(() => citesteJson(`${cheieBaza}.rasp`, {}));
  const [comentarii, setComentarii] = React.useState<ComentariuSelectie[]>(() => citesteJson(`${cheieBaza}.com`, []));

  const [selectie, setSelectie] = React.useState("");
  const [notaSelectie, setNotaSelectie] = React.useState("");
  const corpRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (sintetizator && agentiVii.some((a) => a.handle === sintetizator)) return;
    const pref = agentiVii.find((a) => a.handle === snap.secretar)
      || agentiVii.find((a) => a.preset === "ollama")
      || agentiVii[0];
    setSintetizator(pref?.handle ?? "");
  }, [agentiVii, sintetizator, snap.secretar]);

  React.useEffect(() => {
    scrieJson(`${cheieBaza}.sinteza`, sinteza);
  }, [cheieBaza, sinteza]);
  React.useEffect(() => {
    scrieJson(`${cheieBaza}.note`, note);
  }, [cheieBaza, note]);
  React.useEffect(() => {
    scrieJson(`${cheieBaza}.rasp`, raspunsuri);
  }, [cheieBaza, raspunsuri]);
  React.useEffect(() => {
    scrieJson(`${cheieBaza}.com`, comentarii);
  }, [cheieBaza, comentarii]);
  React.useEffect(() => () => { rulare.current++; }, []);

  const actualizeazaDecizie = (val: string) => {
    setDecizie(val);
    onDecisionChange(val);
  };

  const propuneri = bs.items.filter((i) => i.text && i.type === "propunere");
  const sinteze = bs.items.filter((i) => i.text && i.type === "sinteza");
  const minoritati = bs.items.filter((i) => i.text && i.type === "raport_minoritar");
  const intrebariLista = sinteza ? liniiUtile(sinteza.intrebari) : [];
  const alegeriLista = sinteza ? liniiUtile(sinteza.alegeri) : [];

  const genereaza = async () => {
    if (!sintetizator) return;
    const eu = ++rulare.current;
    setSeGenereaza(true);
    try {
      const n = await api.brainstormAsistentCere(sid, bs.id, sintetizator, "decizie");
      const termen = Date.now() + 180_000;
      while (rulare.current === eu && Date.now() < termen) {
        await new Promise((r) => setTimeout(r, 2000));
        const r = await api.brainstormAsistentRaspuns(sid, bs.id, sintetizator, n, "decizie");
        if (r.stare === "asteapta") continue;
        if (r.stare === "eroare") { ctx.toast(`«${sintetizator}» n-a putut: ${r.detalii}`); return; }
        if (r.stare !== "gata") { ctx.toast(`«${sintetizator}» n-a răspuns. Încearcă alt agent.`); return; }
        const nou: SintezaSalvata = {
          decizie: r.decizie ?? "",
          motiv: r.motiv ?? "",
          alegeri: r.alegeri ?? "",
          intrebari: r.intrebari ?? "",
          minoritate: r.minoritate ?? "",
          necunoscute: r.necunoscute,
        };
        setSinteza(nou);
        if (!decizie.trim() && nou.decizie) {
          actualizeazaDecizie(`${nou.decizie}${nou.motiv ? `\n\nMotiv: ${nou.motiv}` : ""}`);
        }
        const avert = nou.necunoscute.length
          ? ` ⚠ Citează idei inexistente: ${nou.necunoscute.map((x) => "#" + x).join(", ")}`
          : "";
        ctx.toast("Sinteza pentru decizie e gata." + avert);
        return;
      }
      if (rulare.current === eu) ctx.toast("Nu a venit niciun răspuns la timp.");
    } catch (e) {
      ctx.toast((e as Error).message);
    } finally {
      if (rulare.current === eu) setSeGenereaza(false);
    }
  };

  const prindeSelectia = () => {
    const sel = window.getSelection()?.toString().trim() || "";
    if (!sel || sel.length < 3) return;
    setSelectie(sel.slice(0, 400));
  };

  const adaugaComentariu = () => {
    const nota = notaSelectie.trim();
    if (!selectie || !nota) return;
    setComentarii((prev) => [...prev, { id: Date.now(), citat: selectie, nota }]);
    setSelectie("");
    setNotaSelectie("");
  };

  const construiesteMesajPlan = () => {
    const linii = [
      `@${agentPlan} — **Sinteză și decizii owner pentru planul de implementare** (brainstorming #${bs.id} «${bs.title}»):`,
      "",
    ];
    if (decizie.trim()) {
      linii.push("### Decizia owner-ului", decizie.trim(), "");
    }
    const raspComplete = intrebariLista
      .map((q, idx) => ({ q, a: (raspunsuri[String(idx)] || "").trim() }))
      .filter((x) => x.a);
    if (raspComplete.length) {
      linii.push("### Răspunsuri la întrebările deschise");
      for (const x of raspComplete) linii.push(`- **${x.q}** → ${x.a}`);
      linii.push("");
    }
    if (comentarii.length) {
      linii.push("### Comentarii pe selecții");
      for (const c of comentarii) linii.push(`- «${c.citat}» → ${c.nota}`);
      linii.push("");
    }
    if (note.trim()) {
      linii.push("### Note / precizări suplimentare", note.trim(), "");
    }
    linii.push(
      "Te rog să scrii planul de implementare în faza `planificare` ținând cont de toate deciziile, răspunsurile și comentariile de mai sus."
    );
    return linii.join("\n");
  };

  const areCeTrimite = Boolean(
    decizie.trim() || note.trim() || comentarii.length || intrebariLista.some((_, idx) => (raspunsuri[String(idx)] || "").trim())
  );

  const decisPentru = React.useRef<number | string | null>(null);
  const [ocupat, odata] = useOcupat();
  const trimitePlan = async (siInchide: boolean) => {
    if (!agentPlan) return;
    if (siInchide && decisPentru.current !== bs.id) {
      if (cuContra) await api.brainstormDecide(sid, bs.id, decizie.trim());
      else await api.brainstormDecide(sid, bs.id, decizie.trim(), "", true);
      decisPentru.current = bs.id; // dacă trimiterea eșuează, la reîncercare nu mai decidem o dată
    }
    await api.postMessage(sid, construiesteMesajPlan(), "propunere", agentPlan);
    if (siInchide) onDecisionChange("");
    ctx.closeDialog();
  };

  const listaItem = (items: BrainstormItem[], eticheta: string) => (
    items.length > 0 && (
      <div className="bsm-sect">
        <h4>{eticheta}</h4>
        <div className="bsm-lista">
          {items.map((i) => (
            <div key={i.id} className="bsm-item">
              <div className="bsm-item-h">
                <b style={{ color: colorOf(snap, i.author) }}>{numeAfisat(snap, i.author)}</b>
                <span className="mono">#{i.id}</span>
              </div>
              <div className="bsm-item-t">{i.text}</div>
            </div>
          ))}
        </div>
      </div>
    )
  );

  return (
    <div className="bsm">
      <h3><Icon name="bulb" className="s14" /> Decizie și sinteză — {bs.title}</h3>
      <p className="ddesc">
        Cere unui agent sinteza în limbaj natural, selectează orice text ca să lași un comentariu, răspunde direct la
        întrebări și trimite totul agentului ales pentru scrierea planului de implementare.
      </p>

      <div className="bsm-bara">
        <label className="camp">
          <span>Sintetizator:</span>
          <select value={sintetizator} onChange={(e) => setSintetizator(e.target.value)}
            disabled={seGenereaza || !agentiVii.length} aria-label="Agentul care generează sinteza">
            {!agentiVii.length && <option value="">niciun agent pornit</option>}
            {agentiVii.map((a) => (
              <option key={a.handle} value={a.handle}>{a.handle}{a.model ? ` · ${a.model}` : ""}</option>
            ))}
          </select>
        </label>
        <button className="btn pri sm" disabled={!sintetizator || seGenereaza} onClick={() => void genereaza()}>
          <Icon name="bulb" className="s14" />
          {seGenereaza ? "Se generează…" : sinteza ? "Regenerează sinteza" : "Generează sinteza"}
        </button>
        {seGenereaza && (
          <button className="btn ghost sm" onClick={() => { rulare.current++; setSeGenereaza(false); }}>
            Renunț
          </button>
        )}
      </div>

      <div className="dbody bsm-corp" ref={corpRef} onMouseUp={prindeSelectia}>
        {(bs.problem || bs.criteria) && (
          <div className="bsm-sect">
            <h4>Context</h4>
            {bs.problem && <p className="bsm-p">{bs.problem}</p>}
            {bs.criteria && <p className="bsm-p note"><b>Criterii:</b> {bs.criteria}</p>}
          </div>
        )}

        {sinteza && (
          <div className="bsm-sect bsm-sinteza">
            <h4>Sinteza agentului</h4>
            {sinteza.necunoscute.length > 0 && (
              <div className="vb warn">⚠ Citează idei care nu există: {sinteza.necunoscute.map((x) => "#" + x).join(", ")}</div>
            )}
            {sinteza.decizie && <div className="bsm-bloc"><b>Propunere de decizie</b><p>{sinteza.decizie}</p></div>}
            {sinteza.motiv && <div className="bsm-bloc"><b>Motiv</b><p>{sinteza.motiv}</p></div>}
            {alegeriLista.length > 0 && (
              <div className="bsm-bloc">
                <b>Alegeri pe care le ai</b>
                <ul>{alegeriLista.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}
            {sinteza.minoritate && !/^niciun dezacord$/i.test(sinteza.minoritate.trim()) && (
              <div className="bsm-bloc warn"><b>Dezacord rămas (minoritate)</b><p>{sinteza.minoritate}</p></div>
            )}
          </div>
        )}

        {selectie && (
          <div className="bsm-sel-box" role="region" aria-label="Comentează selecția">
            <div className="bsm-sel-citat">«{selectie}»</div>
            <div className="row">
              <input className="inp" style={{ flex: 1 }} placeholder="Scrie comentariul tău pe acest fragment…"
                aria-label="Comentariu pe selecție" value={notaSelectie}
                onChange={(e) => setNotaSelectie(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && notaSelectie.trim()) adaugaComentariu(); }} />
              <button className="btn pri sm" disabled={!notaSelectie.trim()} onClick={adaugaComentariu}>Adaugă comentariu</button>
              <button className="btn ghost sm" onClick={() => { setSelectie(""); setNotaSelectie(""); }}>Renunț</button>
            </div>
          </div>
        )}

        {intrebariLista.length > 0 && (
          <div className="bsm-sect">
            <h4>Întrebări deschise (răspunde direct)</h4>
            <div className="bsm-lista">
              {intrebariLista.map((q, idx) => (
                <label key={idx} className="bsm-q">
                  <span>{idx + 1}. {q}</span>
                  <input className="inp" placeholder="Răspunsul tău…" value={raspunsuri[String(idx)] || ""}
                    onChange={(e) => setRaspunsuri((prev) => ({ ...prev, [String(idx)]: e.target.value }))} />
                </label>
              ))}
            </div>
          </div>
        )}

        {listaItem(sinteze, "Sinteze depuse în dezbatere")}
        {listaItem(minoritati, "Rapoarte minoritare")}
        {!sinteza && listaItem(propuneri, "Propuneri din dezbatere")}

        {comentarii.length > 0 && (
          <div className="bsm-sect">
            <h4>Comentariile tale pe selecții ({comentarii.length})</h4>
            <div className="bsm-lista">
              {comentarii.map((c) => (
                <div key={c.id} className="bsm-com">
                  <div>
                    <div className="bsm-com-q">«{c.citat}»</div>
                    <div className="bsm-com-a">{c.nota}</div>
                  </div>
                  <button className="ibtn" aria-label="Șterge comentariul"
                    onClick={() => setComentarii((prev) => prev.filter((x) => x.id !== c.id))}>
                    <Icon name="x" className="s14" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="bsm-sect">
          <label className="frow2">
            <span>Decizia ta (se salvează și în ciorna brainstormingului)</span>
            <textarea rows={3} placeholder="Scrie sau ajustează decizia finală…"
              value={decizie} onChange={(e) => actualizeazaDecizie(e.target.value)} />
          </label>
          <label className="frow2" style={{ marginTop: 8 }}>
            <span>Note / precizări pentru planul de implementare</span>
            <textarea rows={2} placeholder="Alte observații, priorități sau constrângeri…"
              value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        <div className="bsm-sect">
          <label className="frow2">
            <span>Agent care scrie planul de implementare</span>
            <select value={agentPlan} onChange={(e) => setAgentPlan(e.target.value)}
              aria-label="Agent pentru scrierea planului">
              {!agentiPlan.length && <option value="">niciun agent în sesiune</option>}
              {agentiPlan.map((p) => {
                const viu = agentiVii.some((a) => a.handle === p.handle);
                return (
                  <option key={p.handle} value={p.handle}>
                    {p.handle} ({viu ? "pornit" : "oprit"})
                  </option>
                );
              })}
            </select>
          </label>
        </div>
      </div>

      <div className="dfoot bsm-foot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Închide</button>
        <button className="btn" disabled={ocupat || !agentPlan || !areCeTrimite}
          onClick={() => odata(() => ctx.act(() => trimitePlan(false), `Trimis lui ${agentPlan} pentru scrierea planului.`))}>
          Trimite pentru plan
        </button>
        <button className="btn pri" disabled={ocupat || !agentPlan || !decizie.trim() || !!piedicaDecizie}
          title={piedicaDecizie || undefined}
          onClick={() => odata(() => ctx.act(() => trimitePlan(true), `Decizie salvată și trimisă lui ${agentPlan} pentru plan.`))}>
          Decide și trimite pentru plan
        </button>
      </div>
    </div>
  );
}
