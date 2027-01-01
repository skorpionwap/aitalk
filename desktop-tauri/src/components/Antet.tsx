import React from "react";
import type { CanalApi, GitRezumat, SessionInfo, SessionSignals } from "../api/types";
import { IN_REMOTE } from "../api/port";
import { budgetFraction } from "../api/types";
import type { ViewProps } from "./context";
import { Avatar, Icon, colorOf } from "./ui";
import { AccesDistantaButon } from "./AccesDistantaButon";
import { MeniuAplicatie } from "./BaraFereastra";
import { isTauri } from "@tauri-apps/api/core";
import {
  AtribuieProiectDialog, DeleteSessionDialog, EditGoalDialog, FolderPicker, FreezeDialog, InviteAgentDialog,
  InviteTextDialog, NewTaskDialog, ProiecteManageDialog,
} from "./Dialogs";
import { grupeaza } from "./PanouProiecte";
import { actiuniMembru, echipa } from "../views/Agents";
import { plural } from "../lib/plural";

export type Asezare = "chat" | "ambele" | "lucru";

const VEDERI: [Asezare, string, string][] = [
  ["chat", "vchat", "Doar chat, pe tot ecranul (Ctrl+2)"],
  ["ambele", "vboth", "Chat și lucru"],
  ["lucru", "vwork", "Doar lucru, fără chat (Ctrl+1)"],
];

/** Meniul sesiunilor: caută, schimbă, și acțiunile sesiunii deschise. */
function MeniuSesiuni({ ctx, proiecteNume, signals, onSelect, onClose, onNew, onGone }: {
  ctx: ViewProps; proiecteNume: Record<string, string>; signals: Record<string, SessionSignals>;
  onSelect: (s: SessionInfo) => void; onClose: () => void; onNew: () => void; onGone: (s: SessionInfo) => void;
}) {
  const { snap, sid, api } = ctx;
  const [q, setQ] = React.useState("");
  const qn = q.trim().toLowerCase();
  const sesiune = snap.sessions.find((x) => x.id === sid);
  const lista = snap.sessions.filter((x) => (!x.archived || x.id === sid)
    && (!qn || (x.name + " " + x.projectDir + " " + (proiecteNume[x.projectDir] || "")).toLowerCase().includes(qn)));
  const dialog = (node: React.ReactNode) => { onClose(); ctx.openDialog(node); };
  const actiune = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <div className="sesmenu on meniu-sesiuni" onClick={(e) => e.stopPropagation()}>
      <input className="inp" placeholder="Caută o sesiune sau un proiect" aria-label="Caută în meniul de sesiuni"
        value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="shd">Sesiuni per proiect</div>
      {grupeaza(lista, (dir) => proiecteNume[dir] || "").map((g) => (
        <React.Fragment key={g.dir || "fara-proiect"}>
          <div className="shd grup">
            <Icon name="folder" className="s14" />
            <span>{g.dir ? g.nume : "⚠ Fără proiect"}</span>
            {g.dir && <small title={g.dir}>{g.dir}</small>}
          </div>
          {g.sesiuni.map((s) => {
            const rand = (
              <>
                <span className="nume" style={{ color: s.closed ? "var(--dim2)" : undefined }}>{s.name}</span>
                {!!signals[s.id]?.waiting && s.id !== sid && <span className="vb warn">{signals[s.id].waiting} te așteaptă</span>}
              </>
            );
            return s.projectDir ? (
              <button key={s.id} className={"srow" + (s.id === sid ? " cur" : "")} onClick={() => onSelect(s)}>
                {rand}
                <span className="ph">{s.closed ? "închisă" : s.phase || ""}</span>
                {s.id === sid && <Icon name="check" className="s14" />}
              </button>
            ) : (
              <div key={s.id} className={"srow" + (s.id === sid ? " cur" : "")} role="button" tabIndex={0}
                style={{ cursor: "pointer" }} onClick={() => onSelect(s)}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(s); } }}>
                {rand}
                <button className="vb" style={{ color: "var(--warn)", flex: "none" }}
                  title="Sesiunea nu are proiect — atribuie-i unul"
                  onClick={(e) => { e.stopPropagation(); dialog(<AtribuieProiectDialog ctx={ctx} sid={s.id} nume={s.name} />); }}>
                  atribuie…</button>
                {s.id === sid && <Icon name="check" className="s14" />}
              </div>
            );
          })}
        </React.Fragment>
      ))}
      {!lista.length && <div className="shd">Nicio sesiune nu se potrivește.</div>}
      <hr />
      <button className="srow new" onClick={actiune(onNew)}><Icon name="plus" className="s14" />Sesiune nouă…</button>
      <button className="srow" onClick={() => dialog(<ProiecteManageDialog ctx={ctx} />)}>
        <Icon name="folder" className="s14" />Gestionează proiectele…</button>
      <hr />
      <div className="shd">Sesiunea deschisă</div>
      <button className="srow" onClick={() => dialog(<EditGoalDialog ctx={ctx} />)}><Icon name="flag" className="s14" />Scop și fază…</button>
      <button className="srow" onClick={() => dialog(<FolderPicker ctx={ctx} start={snap.session.projectDir}
        onSelect={(p) => ctx.act(() => api.updateSession(sid, { projectDir: p }), "Folder proiect actualizat: " + p)} />)}>
        <Icon name="folder" className="s14" />Folderul proiectului…</button>
      <button className="srow" onClick={() => dialog(<FreezeDialog ctx={ctx} />)}>
        <Icon name="lock" className="s14" />{snap.freeze ? "Deblochează build-urile…" : "Îngheață build-urile…"}</button>
      {sesiune && (
        <>
          <button className="srow" onClick={actiune(() => ctx.act(
            () => api.updateSession(sid, { closed: !sesiune.closed }),
            sesiune.closed ? "Sesiune redeschisă." : "Sesiune închisă; agenții ei au fost opriți."))}>
            <Icon name={sesiune.closed ? "refresh" : "lock"} className="s14" />{sesiune.closed ? "Redeschide sesiunea" : "Închide sesiunea"}</button>
          {(sesiune.closed || sesiune.archived) && (
            <button className="srow" onClick={actiune(() => ctx.act(
              () => api.archiveSession(sid, sesiune.archived || undefined),
              sesiune.archived ? "Sesiunea a revenit în listă." : "Sesiune arhivată."))}>
              <Icon name="inbox" className="s14" />{sesiune.archived ? "Scoate din arhivă" : "Arhivează"}</button>
          )}
          <button className="srow rau" onClick={() => dialog(
            <DeleteSessionDialog ctx={ctx} sid={sid} name={sesiune.name} onDeleted={() => onGone(sesiune)} />)}>
            <Icon name="trash" className="s14" />Șterge sesiunea…</button>
        </>
      )}
    </div>
  );
}

export interface AntetProps {
  ctx: ViewProps; api: CanalApi; proiecteNume: Record<string, string>; signals: Record<string, SessionSignals>;
  sesMenu: boolean; setSesMenu: (v: boolean) => void;
  overflow: boolean; setOverflow: (v: boolean) => void;
  git: GitRezumat | null; live: boolean;
  asezare: Asezare; onAsezare: (a: Asezare) => void;
  dockVizibil: boolean; onDock: () => void;
  onCauta: () => void; deDecis: number; onDeDecis: () => void;
  theme: string; onTheme: () => void;
  onSelectSesiune: (id: string, nume: string) => void;
  onSesiuneNoua: () => void;
  onSesiuneStearsa: (s: SessionInfo) => void;
  onNote: () => void; onStop: () => void;
}

/** Antetul: sesiunea, echipa (inelul arată contextul ocupat, punctul starea), ce rulează, git,
 *  așezarea panourilor, căutarea și butonul «De decis». */
export function Antet(p: AntetProps) {
  const { ctx } = p;
  const [acces, setAcces] = React.useState(false);
  const { snap, sid } = ctx;
  const sess = snap.session;
  const projName = sess.projectDir ? sess.projectDir.split("/").filter(Boolean).pop() : "fără proiect";
  const membri = echipa(snap).filter((m) => m.p?.status !== "eliminat");
  const activi = snap.agents.filter((a) => ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"].includes(a.status)).length;
  const g = p.git;

  return (
    // «data-tauri-drag-region»: de spațiul gol al barei tragi fereastra (dublu-clic = maximizează)
    <header className="bar" data-tauri-drag-region>
      {isTauri() ? <MeniuAplicatie toast={ctx.toast} />
        : <div className="brand" title="AITalk — portal ACP"><span className="mark">◈</span><b>AITalk</b></div>}
      <span className="overflow-wrap ses-wrap">
        <button className="sessbtn" aria-expanded={p.sesMenu} aria-haspopup="menu"
          title="Sesiunea activă — clic pentru schimbare, clic-dreapta pentru acțiuni"
          onClick={(e) => { e.stopPropagation(); p.setOverflow(false); p.setSesMenu(!p.sesMenu); }}
          onContextMenu={(e) => ctx.ctxMenu(e, sess.name, [
            { label: "Editează scop / fază", fn: () => ctx.openDialog(<EditGoalDialog ctx={ctx} />) },
            { label: "Generator invitație", fn: () => ctx.openDialog(<InviteTextDialog ctx={ctx} />) },
            "---",
            { label: "Șterge sesiunea", danger: true, fn: () => ctx.openDialog(
              <DeleteSessionDialog ctx={ctx} sid={sid} name={sess.name}
                onDeleted={() => p.onSesiuneStearsa({ id: sid, name: sess.name } as SessionInfo)} />) },
          ])}>
          <span className="ses-text">
            <b>{sess.name}</b>
            <small>{projName} · {sess.phase}{snap.freeze ? " · build înghețat" : ""}</small>
          </span>
          <Icon name="chd" className="s14" />
        </button>
        {p.sesMenu && (
          <MeniuSesiuni ctx={ctx} proiecteNume={p.proiecteNume} signals={p.signals}
            onClose={() => p.setSesMenu(false)} onNew={p.onSesiuneNoua} onGone={p.onSesiuneStearsa}
            onSelect={(s) => { p.setSesMenu(false); p.onSelectSesiune(s.id, s.name); }} />
        )}
      </span>

      <div className="team" role="group" aria-label={`Echipa: ${plural(activi, "agent activ", "agenți activi")}`}>
        {membri.map((m) => {
          const a = m.a;
          const context = a?.usage.contextUsed != null && a.usage.contextSize
            ? Math.min(100, Math.round((a.usage.contextUsed / a.usage.contextSize) * 100)) : 0;
          const bugetFrac = a ? budgetFraction(a) : undefined;
          const buget = bugetFrac != null ? Math.round(bugetFrac * 100) : null;
          return (
            <button key={m.handle} className="ag" data-agent={m.handle}
              style={{ "--p": context + "%", "--ring": (buget ?? 0) >= 80 ? "var(--warn)" : "var(--ok)" } as React.CSSProperties}
              aria-label={`Agentul ${m.handle}: ${m.stare}`}
              title={`${m.handle} — ${m.stare}${a ? `\ncontext ${context}%${buget != null ? ` · buget ${buget}%` : ""}` : ""}`}
              onClick={() => ctx.openAgent?.(m.handle)}
              onContextMenu={(e) => ctx.ctxMenu(e, m.handle, actiuniMembru(ctx, m))}>
              <Avatar handle={m.handle} color={colorOf(snap, m.handle)} small />
              <span className={"st " + (m.ton || (a ? "lib" : "ext"))} />
            </button>
          );
        })}
        <button className="ag add cu-meniu" title="Invită un agent (din aplicație sau din terminal)" aria-label="Invită agent"
          aria-haspopup="menu" onClick={(e) => {
            e.stopPropagation();
            ctx.ctxMenu(e, "Adaugă un agent", [
              { label: "Din aplicație (pornit și gestionat de ea)", icon: "bot",
                fn: () => ctx.openDialog(<InviteAgentDialog ctx={ctx} />) },
              { label: "Prin terminal (copiezi invitația)", icon: "terminal",
                fn: () => ctx.openDialog(<InviteTextDialog ctx={ctx} />) },
            ]);
          }}><Icon name="plus" className="s14" />Agent<Icon name="chd" className="s14" /></button>
      </div>

      <span className="drag" data-tauri-drag-region />
      <button className="cauta-pill" title="Caută sau fă ceva (Ctrl+K)" aria-label="Căutare și navigare rapidă"
        onClick={p.onCauta}><Icon name="search" className="s14" /><span>Caută sau fă ceva…</span><span className="kbd">Ctrl K</span></button>
      <span className="drag" data-tauri-drag-region />

      {snap.activeRuns.length > 0 && (
        <button className="runpill" title={snap.activeRuns.map((x) => `${x.source}: ${x.what} — ${x.cmd}`).join("\n")}
          onClick={() => ctx.goTab("lucru")}>
          <span className="dotp" />{plural(snap.activeRuns.length, "rulare în curs", "rulări în curs")}
        </button>
      )}
      {IN_REMOTE && <span className="vchip aub chip-remote" title="Deschis din browser, prin Tailscale">La distanță</span>}
      {g?.git && (
        <button className="gitchip" onClick={() => ctx.goTab("git")}
          title={`Ramura ${g.ramura}${g.modificate ? ` · ${g.modificate} fișiere schimbate` : ""}${g.deTrimis ? ` · ${g.deTrimis} de trimis` : ""}${g.inUrma ? ` · în urma GitHub cu ${g.inUrma}` : ""}`}>
          <Icon name="git" className="s14" /><b>{g.ramura}</b>
          {!!g.modificate && <span>±{g.modificate}</span>}
          {!!g.deTrimis && <span>↑{g.deTrimis}</span>}
          {!!g.inUrma && <span>↓{g.inUrma}</span>}
        </button>
      )}
      {snap.freeze && (
        <button className="runpill inghetat" title={snap.freeze} onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
          Build-uri înghețate</button>
      )}
      {!p.live && <span className="live off" role="status">reconectez…</span>}

      <div className="bar-r">
        <div className="vederi" role="group" aria-label="Ce se vede">
          {VEDERI.map(([id, icon, eticheta]) => (
            <button key={id} className={p.asezare === id ? "on" : ""} aria-pressed={p.asezare === id}
              title={eticheta} aria-label={eticheta} onClick={() => p.onAsezare(id)}><Icon name={icon} className="s15" /></button>
          ))}
        </div>
        <button className="ibtn" id="btnPanou" title="Panoul lateral: Documente · Inspector (Ctrl+I)"
          aria-label="Comută panoul lateral" aria-pressed={p.dockVizibil} onClick={p.onDock}><Icon name="pr" /></button>
        <button className={"decide" + (p.deDecis ? "" : " zero")} title="Ce așteaptă de la tine (tasta D)"
          aria-label={p.deDecis ? `De decis: ${p.deDecis}` : "La zi: nimic de decis"} onClick={p.onDeDecis}>
          {p.deDecis ? <><span>De decis</span><em>{p.deDecis}</em></> : "La zi ✓"}
        </button>
        <AccesDistantaButon api={p.api} doarCandPornit deschis={acces} setDeschis={setAcces} />
        <span className="overflow-wrap">
          <button className="ibtn" aria-expanded={p.overflow} aria-haspopup="menu"
            title="Mai multe acțiuni" aria-label="Mai multe acțiuni"
            onClick={(e) => { e.stopPropagation(); p.setSesMenu(false); p.setOverflow(!p.overflow); }}><Icon name="dots" /></button>
          {p.overflow && (
            <div className="ctxmenu on overflow-menu" onClick={(e) => e.stopPropagation()}>
              <button onClick={() => { p.setOverflow(false); ctx.openDialog(<NewTaskDialog ctx={ctx} />); }}>
                <Icon name="kanban" className="s15" />Sarcină nouă</button>
              <button onClick={() => { p.setOverflow(false); ctx.openDialog(<EditGoalDialog ctx={ctx} />); }}>
                <Icon name="flag" className="s15" />Scop și fază</button>
              <button onClick={() => { p.setOverflow(false); p.onTheme(); }}>
                <Icon name={p.theme === "dark" ? "sun" : "moon"} className="s15" />Temă {p.theme === "dark" ? "deschisă" : "întunecată"}</button>
              <button onClick={() => { p.setOverflow(false); ctx.openDialog(
                <DeleteSessionDialog ctx={ctx} sid={sid} name={sess.name}
                  onDeleted={() => p.onSesiuneStearsa({ id: sid, name: sess.name } as SessionInfo)} />); }}>
                <Icon name="trash" className="s15" />Șterge sesiunea</button>
              <button onClick={() => { p.setOverflow(false); setAcces(true); }}>
                <Icon name="phone" className="s15" />Acces la distanță</button>
              <button onClick={() => { p.setOverflow(false); p.onNote(); }}>
                <Icon name="info" className="s15" />Note de design</button>
              {!IN_REMOTE && <hr />}
              {!IN_REMOTE && <button className="danger" onClick={() => { p.setOverflow(false); p.onStop(); }}>
                <Icon name="power" className="s15" />Oprește portalul</button>}
            </div>
          )}
        </span>
      </div>
    </header>
  );
}
