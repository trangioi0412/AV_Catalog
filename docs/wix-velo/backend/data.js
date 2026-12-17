/**
 * Wix Studio > Code > Backend > data.js
 *
 * Stores Technical Specifications of Import1 as `[{ label, value }]` whatever
 * shape it arrives in: AV_Catalog uploads (newProductUpload, Excel upload)
 * send "Label: Value" text, editors may paste text in the CMS.
 *
 * Text that yields no "Label: value" line is kept as it is (never wiped).
 * If data.js already exists, add the two functions to it; Wix allows only one
 * Import1_beforeInsert / Import1_beforeUpdate per site.
 */
import { toSpecArray } from "public/technicalSpecs.js";

const SPEC_FIELD = "technicalSpecifications";

function withSpecArray(item) {
  const raw = item[SPEC_FIELD];
  if (typeof raw === "string" && raw.trim()) {
    const specs = toSpecArray(raw);
    if (specs) item[SPEC_FIELD] = specs;
  }
  return item;
}

export function Import1_beforeInsert(item, context) {
  return withSpecArray(item);
}

export function Import1_beforeUpdate(item, context) {
  return withSpecArray(item);
}
