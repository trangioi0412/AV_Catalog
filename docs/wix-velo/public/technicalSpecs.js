/**
 * Wix Studio (Velo): Technical Specifications text -> array of rows.
 *
 * The CMS field `technicalSpecifications` (collection Import1) is stored as
 * text: "HDMI Compliance: HDMI 2.1\nHDCP Compliance: HDCP 2.3", sometimes as
 * rich text (<p>, <br>, <li>), sometimes as JSON. A repeater or table needs
 * an array, so the page converts the text when it renders. The CMS keeps the
 * text, so the AV_Catalog upload pipeline needs no change.
 *
 * Same rules as the Next site (src/components/product/ProductSpecifications.tsx),
 * plus: values that span several lines stay one row instead of becoming
 * "Details" rows, and headings like "Technical Specifications:" are dropped.
 *
 * Install (Wix Studio > Code):
 *   1. Public > `technicalSpecs.js`: this file.
 *   2. Backend > `data.js`: hooks, new/edited products are stored as arrays.
 *   3. Backend > `technicalSpecs.web.js`: one-off conversion of existing text items.
 *   4. Product dynamic page code: see the example at the bottom.
 */

const MAX_LABEL_LENGTH = 100;
const HEADING_LABELS = /^(technical\s+)?spec(ification)?s?$|^thông số( kỹ thuật)?$/i;

const ENTITIES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };

function decodeEntities(s) {
  return s
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/gi, (m) => ENTITIES[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

/** Rich text -> plain lines: block tags and <br> become line breaks. */
function toLines(raw) {
  return decodeEntities(
    raw
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, "\n")
      .replace(/<\s*\/?\s*(td|th)\b[^>]*>/gi, " ")
      .replace(/<[^>]*>/g, "")
  )
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** "Label: value" -> [label, value]; null when the line is not a label line. Accepts ":" and full-width "：". */
function splitLabel(line) {
  const m = line.match(/^([^:：]+)[:：](.*)$/);
  if (!m) return null;
  const label = m[1].trim();
  const value = m[2].trim();
  if (!label || label.length > MAX_LABEL_LENGTH) return null;
  if (value.startsWith("//")) return null; // "https://..." is a value, not a label
  if (/^\d+$/.test(label)) return null; // "12:00", "16:9"
  return [label, value];
}

function fromPairs(pairs) {
  return pairs
    .map(([label, value]) => ({ label: String(label ?? "").trim(), value: String(value ?? "").trim() }))
    .filter((r) => r.label && r.value);
}

function fromArray(arr) {
  return fromPairs(
    arr.map((item) =>
      item && typeof item === "object"
        ? [item.label ?? item.key ?? item.name ?? item.title, item.value ?? item.desc ?? item.description]
        : ["Details", item]
    )
  );
}

/**
 * "A.: 1 GB; B.: 8 GB.; C: x" on one line -> one line per spec. Splits only
 * at a ";" followed by another "Label:", so "Formats: PCM 2.0; Dolby 5.1" stays whole.
 */
function splitInlineList(line) {
  const parts = line.split(/;\s+(?=[^;:：]{1,100}[:：])/);
  // Parts that are not "Label: value" become continuation lines of the previous spec.
  return parts.filter((p) => splitLabel(p)).length >= 2 ? parts : [line];
}

function fromText(raw) {
  const rows = [];
  let current = null;
  for (const line of toLines(raw).flatMap(splitInlineList)) {
    const pair = splitLabel(line);
    if (pair && HEADING_LABELS.test(pair[0])) {
      // "Technical Specifications:" / "Technical Specifications: Technical" -- a heading, not a row.
      current = null;
      continue;
    }
    if (pair) {
      current = { label: pair[0], value: pair[1] };
      rows.push(current);
    } else if (current) {
      // Value continues on the next line ("Input:\n1x HDMI\n1x USB-C").
      current.value = current.value ? `${current.value}\n${line}` : line;
    } else {
      rows.push({ label: "Details", value: line });
    }
  }
  return rows.filter((r) => r.label && r.value);
}

/**
 * Any stored shape -> [{ _id, label, value }].
 * `_id` is required by repeaters (unique, letters/digits/dashes only).
 */
export function toSpecRows(technicalSpecifications) {
  const src = technicalSpecifications;
  let rows = [];
  if (Array.isArray(src)) rows = fromArray(src);
  else if (src && typeof src === "object") rows = fromPairs(Object.entries(src));
  else if (typeof src === "string" && src.trim()) {
    const raw = src.trim();
    let parsed;
    if (/^[[{]/.test(raw)) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = undefined;
      }
    }
    if (Array.isArray(parsed)) rows = fromArray(parsed);
    else if (parsed && typeof parsed === "object") rows = fromPairs(Object.entries(parsed));
    else rows = fromText(raw);
  }
  return rows.map((r, i) => ({ _id: `spec-${i + 1}`, label: r.label, value: r.value }));
}

/**
 * Value to store in the CMS: `[{ label, value }]`, the shape the 1,251
 * converted products already use. Returns null when nothing parses, so the
 * caller keeps the original text instead of wiping it.
 */
export function toSpecArray(technicalSpecifications) {
  const rows = toSpecRows(technicalSpecifications);
  return rows.length ? rows.map(({ label, value }) => ({ label, value })) : null;
}

/*
 * ─── Example: product dynamic page code ────────────────────────────────────
 * Rename the element IDs to the ones on your page (Properties panel).
 *
 * import { toSpecRows } from "public/technicalSpecs.js";
 *
 * $w.onReady(async () => {
 *   await $w("#dynamicDataset").onReadyAsync();
 *   const product = $w("#dynamicDataset").getCurrentItem();
 *   const rows = toSpecRows(product?.technicalSpecifications);
 *
 *   if (rows.length === 0) {
 *     $w("#specsSection").collapse();
 *     return;
 *   }
 *
 *   // Option A: repeater with two text elements #specLabel and #specValue
 *   $w("#specsRepeater").onItemReady(($item, row) => {
 *     $item("#specLabel").text = row.label;
 *     $item("#specValue").text = row.value;
 *   });
 *   $w("#specsRepeater").data = rows;
 *
 *   // Option B: table -- add two columns with Field key "label" and "value"
 *   // $w("#specsTable").rows = rows;
 * });
 */
