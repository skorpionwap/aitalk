import React from "react";

/** Prinde erorile de randare dintr-o singură vedere: restul aplicației rămâne utilizabil. */
export class VedereErrorBoundary extends React.Component<
  { nume: string; children: React.ReactNode },
  { error: Error | null; gen: number }
> {
  state: { error: Error | null; gen: number } = { error: null, gen: 0 };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`Eroare în vederea «${this.props.nume}»:`, error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="empty" role="alert" style={{ padding: 24, textAlign: "center" }}>
          <h3 style={{ margin: "0 0 6px" }}>Vederea «{this.props.nume}» a întâmpinat o eroare</h3>
          <p style={{ color: "var(--dim)", wordBreak: "break-word", margin: "0 0 12px" }}>{this.state.error.message}</p>
          <button className="btn pri" onClick={() => this.setState((s) => ({ error: null, gen: s.gen + 1 }))}>
            Reîncarcă vederea
          </button>
        </div>
      );
    }
    return <React.Fragment key={this.state.gen}>{this.props.children}</React.Fragment>;
  }
}
