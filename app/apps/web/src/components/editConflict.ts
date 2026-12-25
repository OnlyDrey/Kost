/**
 * Three-way comparison for a save that was refused because the record changed:
 * the values the form started from, the user's draft, and the latest version.
 */
export type ConflictSource = "mine" | "theirs" | "both";

export interface ConflictField {
  key: string;
  label: string;
  format?: (value: unknown) => string;
}

export interface ConflictRow {
  key: string;
  label: string;
  /** Who changed the field since the form was opened. */
  source: ConflictSource;
  mine: string;
  theirs: string;
}

export type ConflictChoices = Record<string, "mine" | "theirs">;

type Item = object;

const read = (item: Item, key: string): unknown => (item as Record<string, unknown>)[key];

/** Absent, null and empty are one value; list and object order carry no meaning. */
function comparable(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) return JSON.stringify([...value].map(String).sort());
  if (typeof value === "object") return JSON.stringify(value, Object.keys(value).sort());
  return String(value);
}

/** Fields where the draft and the latest version differ. */
export function conflictRows(base: Item, mine: Item, theirs: Item, fields: ConflictField[]): ConflictRow[] {
  return fields.flatMap((field) => {
    const [before, draft, latest] = [base, mine, theirs].map((item) => comparable(read(item, field.key)));
    if (draft === latest) return [];
    const show = (item: Item) => {
      const value = read(item, field.key);
      const text = field.format ? field.format(value) : String(value ?? "");
      return text || "—";
    };
    return [{
      key: field.key,
      label: field.label,
      source: draft === before ? "theirs" as const : latest === before ? "mine" as const : "both" as const,
      mine: show(mine),
      theirs: show(theirs),
    }];
  });
}

/**
 * The latest version with the user's own changes put back. A field changed on
 * both sides stays as latest unless the user chose their own value.
 */
export function reapplyDraft<T extends Item>(theirs: T, mine: T, rows: ConflictRow[], choices: ConflictChoices): T {
  const merged = { ...theirs } as Record<string, unknown>;
  for (const row of rows) {
    if (row.source === "mine" || (row.source === "both" && choices[row.key] === "mine")) {
      merged[row.key] = read(mine, row.key);
    }
  }
  return merged as T;
}
