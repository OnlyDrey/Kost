import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button, Card } from "@kost/ui";

type Translate = (nb: string, en: string) => string;

/**
 * Contains a failure to the page content: navigation, the header and any open
 * form stay usable. Nothing is resubmitted and nothing stored is cleared.
 */
export class FeatureBoundary extends Component<
  { children: ReactNode; t: Translate },
  { reference?: string }
> {
  state: { reference?: string } = {};

  static getDerivedStateFromError() {
    // Short, meaningless outside this session, and safe to read out or copy.
    return { reference: Math.random().toString(36).slice(2, 8).toUpperCase() };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[kost] view failed (${this.state.reference ?? "?"})`, error.name, info.componentStack);
  }

  render() {
    const { reference } = this.state;
    if (!reference) return this.props.children;
    const { t } = this.props;
    return (
      <Card>
        <div className="stack" role="alert">
          <h2>{t("Denne visningen kunne ikke vises", "This view could not be shown")}</h2>
          <p>{t("Resten av appen virker, og lagrede data er ikke endret.",
            "The rest of the app works, and saved data is unchanged.")}</p>
          <p className="muted">{t("Feilreferanse", "Error reference")}: {reference}</p>
          <div className="user-account-inline-actions">
            <Button tone="ghost" type="button" onClick={() => window.location.reload()}>
              {t("Last inn på nytt", "Reload")}
            </Button>
            <Button tone="primary" type="button" onClick={() => this.setState({ reference: undefined })}>
              {t("Prøv igjen", "Try again")}
            </Button>
          </div>
        </div>
      </Card>
    );
  }
}

/** Builds the page inside the boundary, so that a failure while building it is caught too. */
export function PageContent({ render }: { render: () => ReactNode }) {
  return <>{render()}</>;
}
