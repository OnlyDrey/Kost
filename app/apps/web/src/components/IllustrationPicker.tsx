import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import * as Icons from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  Check,
  Image,
  Palette,
  Search,
  Shapes,
  SquareDashed,
  Trash2,
  Type,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import type { RegistryItem, RegistryType } from "@kost/contracts";
import { Button, Field, Input } from "@kost/ui";

const ICON_SEARCH_ALIASES: Record<string, string[]> = {
  house: ["hus", "bolig", "hjem", "home", "housing", "rent", "leie"],
  home: ["hus", "bolig", "hjem", "house", "housing"],
  car: ["bil", "transport", "bensin", "drivstoff", "auto", "vehicle", "fuel"],
  users: ["familie", "personer", "gruppe", "felles", "family", "people", "group"],
  shield: ["forsikring", "sikkerhet", "trygghet", "insurance", "security"],
  "shield-check": ["forsikring", "godkjent", "sikkerhet", "insurance", "verified"],
  "shopping-basket": ["mat", "dagligvare", "handel", "food", "grocery", "groceries"],
  "shopping-cart": ["handlekurv", "butikk", "dagligvare", "shopping", "store", "cart"],
  "shopping-bag": ["shopping", "klær", "handel", "bag", "retail", "clothes"],
  repeat: ["abonnement", "fast", "gjentakende", "subscription", "recurring"],
  landmark: ["bank", "lån", "skatt", "offentlig", "loan", "mortgage", "tax"],
  smartphone: ["mobil", "telefon", "app", "vipps", "mobile", "phone"],
  phone: ["telefon", "mobil", "call", "telecom"],
  sun: ["sol", "sommer", "ferie", "strøm", "summer", "vacation", "solar"],
  zap: ["strøm", "energi", "elektrisitet", "kraft", "power", "electricity", "energy"],
  wifi: ["internett", "bredbånd", "nett", "fiber", "internet", "broadband"],
  receipt: ["kvittering", "regning", "faktura", "utgift", "bill", "invoice", "expense"],
  "credit-card": ["kort", "kredittkort", "betaling", "visa", "mastercard", "card", "payment"],
  heart: ["helse", "lege", "medisin", "trening", "health", "medical", "fitness"],
  coffee: ["kaffe", "kafé", "restaurant", "spise", "cafe", "dining"],
  music: ["musikk", "spotify", "lyd", "konsert", "audio", "streaming"],
  plane: ["fly", "reise", "ferie", "travel", "flight", "holiday"],
  train: ["tog", "kollektiv", "buss", "pendling", "transit", "commute"],
  gift: ["gave", "bursdag", "jul", "present", "birthday"],
  book: ["bok", "bøker", "lesing", "utdanning", "books", "reading", "study"],
  globe: ["verden", "nett", "reise", "internasjonal", "world", "web"],
  bike: ["sykkel", "trening", "transport", "bicycle", "cycling"],
  briefcase: ["jobb", "arbeid", "lønn", "kontor", "work", "salary", "office"],
  wallet: ["lommebok", "penger", "konto", "betaling", "money", "account", "cash"],
  plug: ["lading", "elbil", "strøm", "charging", "ev", "electric"],
  droplet: ["vann", "avløp", "kommunal", "water", "utilities"],
  star: ["favoritt", "stjerne", "viktig", "favorite", "featured"],
  building: ["bygg", "borettslag", "sameie", "kontor", "apartment", "condo", "hoa"],
  circle: ["sirkel", "standard", "nøytral", "neutral", "dot"],
  film: ["film", "kino", "strømming", "tv", "netflix", "movie", "cinema", "streaming"],
  gamepad: ["spill", "gaming", "underholdning", "games", "entertainment"],
  truck: ["frakt", "levering", "flytting", "delivery", "shipping", "moving"],
  laptop: ["pc", "data", "elektronikk", "teknologi", "computer", "tech"],
  leaf: ["miljø", "hage", "planter", "grønn", "garden", "nature", "eco"],
  "paw-print": ["kjæledyr", "hund", "katt", "dyr", "pet", "dog", "cat", "vet"],
  "graduation-cap": ["skole", "studie", "barnehage", "utdanning", "school", "education", "tuition"],
};

function isHexColor(color: string) {
  return /^#[0-9a-f]{6}$/i.test(color);
}

function artworkInk(background: string) {
  if (!isHexColor(background)) return "var(--text)";
  const channels = [1, 3, 5].map((offset) => {
    const srgb = parseInt(background.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  return luminance > 0.1791287847 ? "#000000" : "#ffffff";
}

export function IllustrationPicker({
  registryType,
  initial,
  iconMap,
  palette,
  renderPreview,
  t,
  onClose,
  onSave,
}: {
  registryType: RegistryType;
  initial: RegistryItem;
  iconMap: Record<string, LucideIcon>;
  palette: readonly string[];
  renderPreview: (item: RegistryItem, theme: "light" | "dark") => ReactNode;
  t: (nb: string, en: string) => string;
  onClose: () => void;
  onSave: (item: RegistryItem) => void;
}) {
  const [item, setItem] = useState<RegistryItem>(initial);
  const [hex, setHex] = useState(() =>
    isHexColor(initial.artwork.color)
      ? initial.artwork.color.toUpperCase()
      : (palette[0] ?? "#356953").toUpperCase(),
  );
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  const customColor = isHexColor(item.artwork.color);
  const validHex = isHexColor(hex);
  const invalidColor =
    item.artwork.kind !== "auto" && customColor && !validHex;

  const art = (change: Partial<RegistryItem["artwork"]>) =>
    setItem((prev) => ({ ...prev, artwork: { ...prev.artwork, ...change } }));

  const filteredIcons = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const entries = Object.entries(iconMap);
    if (!q) return entries;
    return entries.filter(([key]) => {
      if (key.toLocaleLowerCase().includes(q)) return true;
      const aliases = ICON_SEARCH_ALIASES[key] ?? [];
      return aliases.some((alias) => alias.toLocaleLowerCase().includes(q));
    });
  }, [iconMap, query]);

  const bgMode = customColor
    ? "custom"
    : item.artwork.color === "transparent"
      ? "transparent"
      : "auto";

  const previewItem: RegistryItem = useMemo(
    () => ({
      ...item,
      name:
        item.name.trim() ||
        (registryType === "categories"
          ? t("Kategori", "Category")
          : registryType === "vendors"
            ? t("Leverandør", "Vendor")
            : t("Betalingsmetode", "Payment method")),
    }),
    [item, registryType, t],
  );

  const bgDisabled = item.artwork.kind === "auto";

  return (
    <form
      className="registration-form illustration-picker-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!item.name.trim()) return;
        if (!invalidColor) onSave({ ...item, name: item.name.trim() });
      }}
    >
      <div className="illustration-picker-body">
        <div className="illustration-picker-left">
          <Field label={t("Navn", "Name")}>
            <Input
              required
              aria-label={t("Navn", "Name")}
              placeholder={
                registryType === "categories"
                  ? t("F.eks. Bolig", "e.g. Housing")
                  : registryType === "vendors"
                    ? t("F.eks. Tibber", "e.g. Tibber")
                    : t("F.eks. Felleskort", "e.g. Shared card")
              }
              value={item.name}
              onChange={(event) =>
                setItem((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </Field>

          <Field
            label={t("Beskrivelse (valgfritt)", "Description (optional)")}
          >
            <textarea
              className="illustration-description-input"
              aria-label={t("Beskrivelse", "Description")}
              rows={3}
              value={item.description}
              onChange={(event) =>
                setItem((prev) => ({
                  ...prev,
                  description: event.target.value,
                }))
              }
            />
          </Field>

          <div className="field illustration-preview-section">
            <span>{t("Forhåndsvisning", "Preview")}</span>
            <div className="artwork-previews illustration-previews">
              {(["light", "dark"] as const).map((theme) => (
                <div
                  className="preview-art illustration-preview-tile"
                  data-artwork-preview-theme={theme}
                  key={theme}
                >
                  <small className="illustration-preview-caption">
                    {theme === "light"
                      ? t("Lyst tema", "Light theme")
                      : t("Mørkt tema", "Dark theme")}
                  </small>
                  {renderPreview(previewItem, theme)}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="illustration-picker-right">
          <div className="field">
            <span>{t("Illustrasjon", "Illustration")}</span>
            <div
              className="segmented artwork-options"
              role="group"
              aria-label={t("Illustrasjon", "Illustration")}
            >
              {(
                [
                  ["auto", WandSparkles, t("Auto", "Auto")],
                  ["icon", Shapes, t("Ikon", "Icon")],
                  ["text", Type, t("Initialer", "Initials")],
                  ["image", Image, t("Bilde", "Image")],
                ] as const
              ).map(([kind, Icon, label]) => (
                <button
                  type="button"
                  key={kind}
                  aria-pressed={item.artwork.kind === kind}
                  onClick={() =>
                    item.artwork.kind !== kind &&
                    art({ kind, value: kind === "icon" ? "house" : "" })
                  }
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="illustration-mode-stage" data-mode={item.artwork.kind}>
            {item.artwork.kind === "auto" && (
              <div className="illustration-auto-panel">
                <span className="illustration-auto-icon" aria-hidden="true">
                  <Icons.Sparkles size={20} />
                </span>
                <strong>
                  {t("Automatisk illustrasjon", "Automatic illustration")}
                </strong>
                <p className="muted">
                  {t(
                    "Velger automatisk passende ikon eller initialer basert på navn og kategori.",
                    "Automatically selects a fitting icon or initials based on name and category.",
                  )}
                </p>
              </div>
            )}

            {item.artwork.kind === "icon" && (
              <div className="illustration-icon-panel">
                <div className="illustration-icon-search">
                  <Search
                    size={15}
                    className="illustration-icon-search-glyph"
                    aria-hidden="true"
                  />
                  <Input
                    className="illustration-icon-search-input"
                    placeholder={t(
                      "Søk ikoner (f.eks. hus, strøm, bil)…",
                      "Search icons (e.g. house, power, car)…",
                    )}
                    aria-label={t("Søk Lucide-ikoner…", "Search Lucide icons…")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                {filteredIcons.length > 0 ? (
                  <div
                    className="icon-picker illustration-icon-grid"
                    role="group"
                    aria-label={t("Ikonvalg", "Icon selection")}
                  >
                    {filteredIcons.map(([key, Icon]) => (
                      <button
                        type="button"
                        title={key}
                        aria-label={key}
                        aria-pressed={item.artwork.value === key}
                        key={key}
                        onClick={() => art({ value: key })}
                      >
                        <Icon size={20} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="illustration-icon-empty muted" role="status">
                    {t(
                      "Ingen ikoner samsvarer med søket.",
                      "No icons match your search.",
                    )}
                  </div>
                )}
              </div>
            )}

            {item.artwork.kind === "text" && (
              <div className="illustration-initials-panel">
                <Field
                  label={t("Initialer (maks 2 tegn)", "Initials (max 2 characters)")}
                  helper={t(
                    "Vises sentrert inne i merket.",
                    "Displayed centered inside the badge.",
                  )}
                >
                  <Input
                    maxLength={2}
                    placeholder="AB"
                    aria-label={t("Initialer", "Initials")}
                    className="illustration-initials-input"
                    value={item.artwork.value}
                    onChange={(event) =>
                      art({ value: event.target.value.toUpperCase() })
                    }
                  />
                </Field>
              </div>
            )}

            {item.artwork.kind === "image" && (
              <div className="illustration-image-panel">
                <p className="muted">
                  {t(
                    "Last opp et lite ikon eller logo (PNG, JPEG eller WebP, maks 500 kB).",
                    "Upload a small icon or logo (PNG, JPEG or WebP, max 500 kB).",
                  )}
                </p>
                <div className="illustration-image-actions">
                  <label className="btn btn-secondary">
                    <Upload size={16} aria-hidden="true" />
                    {t("Velg bilde", "Choose image")}
                    <input
                      hidden
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        if (file.size > 500000) {
                          setError(t("Maks 500 kB i demo", "Max 500 kB in demo"));
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          art({ value: String(reader.result) });
                          setError("");
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                  {item.artwork.value && (
                    <Button
                      tone="danger"
                      onClick={() => art({ value: "" })}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      {t("Fjern bilde", "Remove image")}
                    </Button>
                  )}
                </div>
                {error && (
                  <p className="negative" role="alert">
                    {error}
                  </p>
                )}
              </div>
            )}
          </div>

          <div
            className={`illustration-bg-stage${bgDisabled ? " is-disabled" : ""}`}
          >
            <div className="field">
              <span>{t("Bakgrunnsfarge", "Background color")}</span>
              <div
                className="segmented artwork-background-options"
                role="group"
                aria-label={t("Bakgrunnsfarge", "Background color")}
              >
                {(
                  [
                    {
                      mode: "auto",
                      label: t("Auto", "Auto"),
                      name: t("Automatisk bakgrunn", "Automatic background"),
                      Icon: WandSparkles,
                    },
                    {
                      mode: "transparent",
                      label: t("Transparent", "Transparent"),
                      name: t("Transparent bakgrunn", "Transparent background"),
                      Icon: SquareDashed,
                    },
                    {
                      mode: "custom",
                      label: t("Egendefinert", "Custom"),
                      name: t("Egendefinert bakgrunn", "Custom background"),
                      Icon: Palette,
                    },
                  ] as const
                ).map(({ mode: id, label, name, Icon }) => (
                  <button
                    type="button"
                    key={id}
                    disabled={bgDisabled}
                    aria-label={name}
                    aria-pressed={!bgDisabled && bgMode === id}
                    onClick={() => {
                      if (id === "custom") {
                        const next = validHex
                          ? hex
                          : (palette[0] ?? "#356953");
                        setHex(next.toUpperCase());
                        art({ color: next.toUpperCase() });
                      } else {
                        art({ color: id });
                      }
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="illustration-bg-custom-slot">
              {!bgDisabled && customColor ? (
                <div className="illustration-bg-custom-inner">
                  <div
                    className="swatches artwork-swatches illustration-swatches"
                    role="group"
                    aria-label={t("Fargepalett", "Color palette")}
                  >
                    {[...palette, "#FFFFFF", "#000000"].map((swatch) => {
                      const selected =
                        item.artwork.color.toLowerCase() ===
                        swatch.toLowerCase();
                      return (
                        <button
                          type="button"
                          key={swatch}
                          aria-label={swatch.toUpperCase()}
                          aria-pressed={selected}
                          style={{
                            background: swatch,
                            color: artworkInk(swatch),
                          }}
                          onClick={() => {
                            setHex(swatch.toUpperCase());
                            art({ color: swatch.toUpperCase() });
                          }}
                        >
                          {selected && <Check size={14} />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="artwork-hex-row illustration-hex-row">
                    <Field label={t("Fargevelger", "Color picker")}>
                      <Input
                        type="color"
                        className="artwork-native-color"
                        value={validHex ? hex : item.artwork.color}
                        onChange={(event) => {
                          const next = event.target.value.toUpperCase();
                          setHex(next);
                          art({ color: next });
                        }}
                      />
                    </Field>
                    <Field label={t("HEX-farge", "HEX color")}>
                      <Input
                        value={hex}
                        maxLength={7}
                        autoCapitalize="characters"
                        spellCheck={false}
                        aria-invalid={!validHex}
                        placeholder="#356953"
                        onChange={(event) => {
                          const next = event.target.value.toUpperCase();
                          setHex(next);
                          if (isHexColor(next)) art({ color: next });
                        }}
                      />
                    </Field>
                  </div>
                  {!validHex && (
                    <small className="negative" role="alert">
                      {t(
                        "Angi en gyldig HEX-farge, f.eks. #356953.",
                        "Enter a valid HEX color, e.g. #356953.",
                      )}
                    </small>
                  )}
                </div>
              ) : (
                <p className="muted illustration-bg-hint">
                  {bgDisabled
                    ? t(
                        "Velg Ikon, Initialer eller Bilde for å tilpasse bakgrunnsfargen.",
                        "Choose Icon, Initials or Image to customize the background color.",
                      )
                    : bgMode === "transparent"
                      ? t(
                          "Ingen bakgrunnsfyll vises bak illustrasjonen.",
                          "No background fill is rendered behind the illustration.",
                        )
                      : t(
                          "Bruker temaets standard overflatefarge automatisk.",
                          "Uses the active theme surface color automatically.",
                        )}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="form-actions">
        <Button onClick={onClose}>
          <X size={17} />
          {t("Avbryt", "Cancel")}
        </Button>
        <Button tone="primary" type="submit" disabled={invalidColor}>
          <Check size={17} />
          {t("Lagre", "Save")}
        </Button>
      </div>
    </form>
  );
}
