/* Programator de refresh anti-furtună (review 5a1acfb9 #10):
 * - evenimentele SSE se coalescează (debounce cu maxWait), nu fiecare
 *   declanșează un getSnapshot complet;
 * - un singur refresh în zbor; ce vine în timpul lui marchează „pending”
 *   și se rulează o singură dată după;
 * - gardă de generație: rezultatul unui refresh vechi nu suprascrie unul nou
 *   (ex. schimbare de sesiune în timpul zborului). */

export interface RefreshScheduler {
  /** Cere un refresh coalescat (SSE). */
  schedule: () => void;
  /** Refresh imediat (buton manual, după acțiune); anulează debounce-ul. */
  flush: () => Promise<void>;
  dispose: () => void;
}

export function createRefreshScheduler(
  run: () => Promise<void>,
  delayMs = 300,
  maxWaitMs = 1200,
): RefreshScheduler {
  let timer: number | undefined;
  let firstAt = 0;
  let inFlight = false;
  let pending = false;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    firstAt = 0;
  };

  const execute = async (): Promise<void> => {
    if (disposed) return;
    if (inFlight) { pending = true; return; }
    inFlight = true;
    try {
      await run();
    } finally {
      inFlight = false;
      if (pending && !disposed) {
        pending = false;
        void execute();
      }
    }
  };

  return {
    schedule() {
      if (disposed) return;
      if (inFlight) { pending = true; return; }
      const now = Date.now();
      if (!firstAt) firstAt = now;
      if (timer !== undefined) window.clearTimeout(timer);
      const wait = Math.max(0, Math.min(delayMs, firstAt + maxWaitMs - now));
      timer = window.setTimeout(() => { clearTimer(); void execute(); }, wait);
    },
    async flush() {
      clearTimer();
      await execute();
    },
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}

/** Gardă de secvență: doar ultima generație începută are voie să aplice rezultatul. */
export class GenerationGuard {
  private gen = 0;
  next(): number { return ++this.gen; }
  isCurrent(gen: number): boolean { return gen === this.gen; }
  invalidate(): void { this.gen++; }
}
