import { Icon } from "./ui";
import type { PanouMobil } from "../lib/telefon";

/* Bara de jos pe ecran îngust: un singur panou vizibil odată. «Meniu» = proiecte, sesiuni și vederi. */
export function NavTelefon({ panou, onPick, necitite }: { panou: PanouMobil; onPick: (p: PanouMobil) => void; necitite: number }) {
  const b = (id: PanouMobil, icon: string, label: string, badge?: number) => (
    <button type="button" className={"mnav-b" + (panou === id ? " on" : "")}
      aria-current={panou === id ? "page" : undefined} onClick={() => onPick(id)}>
      <Icon name={icon} className="s20" />
      <span>{label}{badge ? <i className="mnav-n">{badge > 99 ? "99+" : badge}</i> : null}</span>
    </button>
  );
  return (
    <nav className="mnav" aria-label="Navigare telefon">
      {b("chat", "chat", "Chat", necitite)}
      {b("lucru", "kanban", "Lucru")}
      {b("meniu", "dots", "Meniu")}
    </nav>
  );
}
