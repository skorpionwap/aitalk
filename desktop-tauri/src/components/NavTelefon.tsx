import { Icon } from "./ui";
import type { TabId } from "./context";
import type { PanouMobil } from "../lib/telefon";

/* Bara de jos pe ecran îngust: un singur panou vizibil odată. Aceleași intrări ca meniul de pe desktop;
   «Meniu» = proiecte, sesiuni, Istoric și Setări. */
export function NavTelefon({ panou, onPick, necitite, deDecis = 0, tab, onPagina }: {
  panou: PanouMobil; onPick: (p: PanouMobil) => void; necitite: number;
  deDecis?: number; tab?: TabId; onPagina?: (t: TabId) => void;
}) {
  const pagina = panou === "lucru";
  const mergi = (t: TabId) => (onPagina ? onPagina(t) : onPick("lucru"));
  const b = (activ: boolean, icon: string, label: string, apasa: () => void, badge?: number) => (
    <button type="button" className={"mnav-b" + (activ ? " on" : "")}
      aria-current={activ ? "page" : undefined} onClick={apasa}>
      <Icon name={icon} className="s20" />
      <span>{label}{badge ? <i className="mnav-n">{badge > 99 ? "99+" : badge}</i> : null}</span>
    </button>
  );
  return (
    <nav className="mnav" aria-label="Navigare telefon">
      {b(panou === "chat", "chat", "Chat", () => onPick("chat"), necitite)}
      {b(pagina && (tab === "lucru" || tab === "echipa" || tab === "terminal"), "bolt", "Lucru", () => mergi("lucru"), deDecis)}
      {b(pagina && (tab === "tablou" || tab === "brainstorm"), "kanban", "Plan", () => mergi("tablou"))}
      {b(pagina && (tab === "documente" || tab === "git"), "file", "Fișiere", () => mergi("documente"))}
      {b(panou === "meniu", "dots", "Meniu", () => onPick("meniu"))}
    </nav>
  );
}
