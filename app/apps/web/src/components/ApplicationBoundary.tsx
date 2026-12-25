import { Component, type ReactNode } from "react";
import { Button, Card } from "@kost/ui";
import { readStoredLanguage } from "../auth/ui-preferences";

export class ApplicationBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const english = readStoredLanguage() === "en";
    return (
      <main>
        <Card>
          <div className="stack" role="alert">
            <h1>{english ? "Kost could not open this view" : "Kost kunne ikke åpne denne visningen"}</h1>
            <p>{english ? "Reload to try again. Saved data is not cleared." : "Last inn på nytt for å prøve igjen. Lagrede data slettes ikke."}</p>
            <div><Button tone="primary" onClick={() => window.location.reload()}>{english ? "Reload" : "Last inn på nytt"}</Button></div>
          </div>
        </Card>
      </main>
    );
  }
}
