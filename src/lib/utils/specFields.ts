/**
 * Import1 fields that hold Technical Specifications. Both are stored either as
 * "Label: Value" text or as a `{label, value}[]` array.
 */
export const SPEC_FIELDS = [
  { key: "technicalSpecifications", label: "Technical Specifications (VI)" },
  { key: "specEN", label: "Technical Specifications (EN)" },
] as const;

export type SpecFieldKey = (typeof SPEC_FIELDS)[number]["key"];

export const DEFAULT_SPEC_FIELD: SpecFieldKey = "technicalSpecifications";

export function isSpecFieldKey(value: unknown): value is SpecFieldKey {
  return SPEC_FIELDS.some((f) => f.key === value);
}

export function specFieldLabel(key: SpecFieldKey): string {
  return SPEC_FIELDS.find((f) => f.key === key)?.label ?? key;
}
