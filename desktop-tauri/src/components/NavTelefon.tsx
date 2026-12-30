import { Icon } from "./ui";
import type { TabId } from "./context";
import type { PanouMobil } from "../lib/telefon";

/* Bara de jos pe ecran îngust: un singur panou vizibil odată. «Acum» e rândul de decizii, «Lucru» restul
   paginilor, «Meniu» = proiecte, sesiuni și vederi. */
export function NavTelefon({ panou, onPick, necitite, deDecis = 0, tab, onPagina }: {
  panou: PanouMobil; onPick: (p: PanouMobil) => void; necitite: number;
  deDecis?: number; tab?: TabId; onPagina?: (t: TabId) => void;
}) {
  const pagina = panou === "lucru";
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
      {b(pagina && tab === "lucru", "bolt", "Acum", () => (onPagina ? onPagina("lucru") : onPick("lucru")), deDecis)}
      {b(pagina && tab !== "lucru", "kanban", "Lucru",
        () => (onPagina && tab === "lucru" ? onPagina("tablou") : onPick("lucru")))}
      {b(panou === "meniu", "dots", "Meniu", () => onPick("meniu"))}
    </nav>
  );
}
