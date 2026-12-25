import type { NumericInputWidth } from "@kost/ui";

export type FormField = {
  key: string;
  label: string;
  type?:
    | "number"
    | "percent"
    | "amount"
    | "date"
    | "select"
    | "textarea"
    | "checkbox";
  options?: { value: string; label: string }[];
  pair?: string;
  placeholder?: string;
  helper?: string;
  pairHelper?: string;
  min?: number;
  max?: number;
  integerOnly?: boolean;
  width?: NumericInputWidth;
};
