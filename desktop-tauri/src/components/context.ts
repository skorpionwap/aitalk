import type { CanalApi, Snapshot } from "../api/types";

export interface ViewProps {
  snap: Snapshot;
  api: CanalApi;
  sid: string;
  /** Rulează o acțiune API, arată eroarea ca toast și reîmprospătează starea. */
  act: (fn: () => Promise<void>, success?: string) => Promise<void>;
  openDoc: (name: string) => void;
  goView: (view: string) => void;
}
