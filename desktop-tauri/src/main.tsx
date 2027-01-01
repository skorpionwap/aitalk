import React from "react";
import { createRoot } from "react-dom/client";
import { IN_REMOTE } from "./api/port";
import { inregistreazaSw } from "./lib/pwa";
import "./styles.css";
import App from "./App";
import { ButoaneFereastra } from "./components/BaraFereastra";
import "./prototip.css";
import "./finisaj.css";
import "./redesign.css";

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="app" style={{ display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
          <div style={{ maxWidth: 460 }}>
            <h2>Eroare neașteptată în interfață</h2>
            <p style={{ color: "var(--dim)", wordBreak: "break-word" }}>{this.state.error.message}</p>
            <button className="btn pri" onClick={() => location.reload()}>↻ Reîncarcă interfața</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ButoaneFereastra />
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

inregistreazaSw(IN_REMOTE);
