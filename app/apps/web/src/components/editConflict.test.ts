import { describe, expect, it } from "vitest";
import { conflictRows, reapplyDraft } from "./editConflict";

const fields = [
  { key: "name", label: "Name" },
  { key: "members", label: "Members" },
  { key: "category", label: "Category" },
  { key: "note", label: "Note" },
];
const base = { name: "A", members: ["x", "y"], category: null as string | null, note: "", balance: 100 };

describe("edit conflict comparison", () => {
  it("ignores list order and empty forms of the same value", () => {
    const draft = { ...base, members: ["y", "x"], category: "" };
    expect(conflictRows(base, draft, { ...base, category: null }, fields)).toEqual([]);
  });

  it("keeps the latest value unless the user changed only theirs or chose it", () => {
    const draft = { ...base, name: "Mine", note: "my note", balance: 100 };
    const latest = { ...base, name: "Theirs", members: ["x"], balance: 40 };
    const rows = conflictRows(base, draft, latest, fields);
    expect(rows.map((row) => [row.key, row.source])).toEqual([["name", "both"], ["members", "theirs"], ["note", "mine"]]);
    expect(reapplyDraft(latest, draft, rows, {})).toEqual({ ...latest, note: "my note" });
    expect(reapplyDraft(latest, draft, rows, { name: "mine", members: "mine" }))
      .toEqual({ ...latest, name: "Mine", note: "my note" });
  });
});
