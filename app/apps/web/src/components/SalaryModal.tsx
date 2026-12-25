import { useState } from "react";
import { Check, X } from "lucide-react";
import type { Person } from "@kost/contracts";
import { calculateExpectedMonthlyNetPreview } from "@kost/domain";
import {
  Button,
  CurrencyInput,
  Field,
  PercentageInput,
  formatDecimalInputValue,
  formatMoneyInputValue,
  parseDecimalInput,
  parseMoneyInput,
  type UiLocale,
} from "@kost/ui";

export function SalaryModal({
  person,
  currency,
  locale,
  money,
  t,
  onSave,
  onClose,
}: {
  person: Person;
  currency: string;
  locale: UiLocale;
  money: (minor: number) => string;
  t: (nb: string, en: string) => string;
  onSave: (salaryMinor: number, taxPercent: number) => void;
  onClose: () => void;
}) {
  const [salaryRaw, setSalaryRaw] = useState(() =>
    person.salary > 0 ? formatMoneyInputValue(person.salary, locale) : "",
  );
  const [taxRaw, setTaxRaw] = useState(() =>
    person.tax > 0 || person.salary > 0
      ? formatDecimalInputValue(person.tax, locale, {
          maximumFractionDigits: 2,
          useGrouping: false,
        })
      : "",
  );
  const [error, setError] = useState("");

  const parsedSalary = salaryRaw.trim()
    ? parseMoneyInput(salaryRaw, locale)
    : 0;
  const parsedTax = taxRaw.trim() ? parseDecimalInput(taxRaw, locale) : 0;

  const salaryValid = Number.isSafeInteger(parsedSalary) && parsedSalary >= 0;
  const taxValid =
    Number.isFinite(parsedTax) && parsedTax >= 0 && parsedTax <= 100;

  const preview =
    salaryValid && taxValid
      ? calculateExpectedMonthlyNetPreview({
          grossAnnualMinor: parsedSalary,
          taxPercent: parsedTax,
          components: person.components,
        })
      : null;

  const totalComponentsMinor =
    (preview?.preTaxAdjustmentsMinor ?? 0) +
    (preview?.postTaxAdjustmentsMinor ?? 0);

  return (
    <form
      className="registration-form salary-modal-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!salaryRaw.trim() || !salaryValid) {
          setError(
            t(
              "Kontroller feltet: Brutto årslønn",
              "Check field: Gross annual salary",
            ),
          );
          return;
        }
        if (!taxRaw.trim() || !taxValid) {
          setError(
            t(
              "Skatteprosent må være mellom 0 og 100 %.",
              "Tax percentage must be between 0 and 100%.",
            ),
          );
          return;
        }
        setError("");
        onSave(parsedSalary, Math.round(parsedTax * 100) / 100);
      }}
    >
      <div className="registration-fields salary-modal-fields">
        <div className="salary-inputs-row form-wide">
          <Field label={t("Brutto årslønn", "Gross annual salary")}>
            <CurrencyInput
              aria-label={t("Brutto årslønn", "Gross annual salary")}
              value={salaryRaw}
              onChange={(next) => {
                setSalaryRaw(next);
                if (error) setError("");
              }}
              currency={currency}
              locale={locale}
              width="md"
              placeholder={formatMoneyInputValue(0, locale)}
            />
          </Field>
          <Field label={t("Skatteprosent", "Tax percentage")}>
            <PercentageInput
              aria-label={t("Skatteprosent", "Tax percentage")}
              value={taxRaw}
              onChange={(next) => {
                setTaxRaw(next);
                if (error) setError("");
              }}
              locale={locale}
              min={0}
              max={100}
              width="sm"
              placeholder="30"
            />
          </Field>
        </div>

        <div
          className="salary-preview-card form-wide"
          aria-live="polite"
          data-testid="salary-live-preview"
        >
          <div className="salary-preview-primary">
            <span className="muted">
              {t("Forventet netto per måned", "Expected monthly net")}
            </span>
            <strong className="salary-preview-net">
              {preview ? money(preview.expectedNetMonthlyMinor) : "—"}
            </strong>
          </div>
          {preview && (
            <dl className="salary-preview-breakdown">
              <div>
                <dt>{t("Brutto per måned", "Gross monthly")}</dt>
                <dd>{money(preview.grossMonthlyMinor)}</dd>
              </div>
              <div>
                <dt>{t("Estimert skatt", "Estimated tax")}</dt>
                <dd>{money(preview.estimatedTaxMinor)}</dd>
              </div>
              {person.components.length > 0 && (
                <div>
                  <dt>{t("Faste tillegg og trekk", "Recurring adjustments")}</dt>
                  <dd>{money(totalComponentsMinor)}</dd>
                </div>
              )}
            </dl>
          )}
        </div>

        {error && (
          <p role="alert" className="negative form-wide">
            {error}
          </p>
        )}
      </div>
      <div className="form-actions">
        <Button onClick={onClose}>
          <X size={17} />
          {t("Avbryt", "Cancel")}
        </Button>
        <Button tone="primary" type="submit">
          <Check size={17} />
          {t("Lagre", "Save")}
        </Button>
      </div>
    </form>
  );
}
