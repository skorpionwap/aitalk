import type React from "react";
import type { CanalApi, Snapshot } from "../api/types";

export type TabId = "lucru" | "documente" | "aplicatii" | "acum" | "agenti" | "docs" | "tablou" | "brainstorm" | "activitate" | "consum" | "git" | "control" | "echipa" | "terminal";

export interface CtxMenuItem { label: string; icon?: string; danger?: boolean; hint?: string; fn?: () => void }

/** Tot ce primesc view-urile de la shell: stare, acțiuni, navigare, dialoguri, meniuri. */
export interface ViewProps {
  snap: Snapshot;
  api: CanalApi;
  sid: string;
  /** Rulează o acțiune API, arată eroarea ca toast și reîmprospătează starea. */
  act: (fn: () => Promise<void>, success?: string) => Promise<void>;
  toast: (msg: string, actionLabel?: string, actionFn?: () => void) => void;
  openDoc: (name: string) => void;
  goTab: (tab: TabId) => void;
  /** Deschide sertarul agentului (tot ce ține de el). */
  openAgent?: (handle: string) => void;
  /** Deschide sertarul sarcinii (stare, dovadă, verificare, recenzie, istoric). */
  openTask?: (id: string) => void;
  jumpMsg: (n: number) => void;
  replyTo: (n: number) => void;
  /** Deschide un dialog (conținut React); închiderea o face shell-ul (Esc/backdrop). */
  openDialog: (node: React.ReactNode, wide?: boolean) => void;
  closeDialog: () => void;
  /** Meniu contextual click-dreapta pe obiecte (sesiune/agent/sarcină/document/mesaj). */
  ctxMenu: (e: React.MouseEvent, title: string, items: (CtxMenuItem | "---")[]) => void;
  dismissed: Set<string>;
  setDismissed: (next: Set<string>) => void;
  unreadDocs: Set<string>;
  markDocSeen: (name: string) => void;
  /** Documentul selectat în tab-ul Documente (persistat, nu se pierde la navigare). */
  docName: string | null;
  setDocName: (name: string | null) => void;
  wideRead: boolean;
  setWideRead: (v: boolean) => void;
  /** Vechiul inspector din dreapta; detaliile stau acum în sertare (openAgent/openTask). */
  inspector?: React.ReactNode | null;
  setInspector?: (node: React.ReactNode | null) => void;
  refresh: () => void;
}
