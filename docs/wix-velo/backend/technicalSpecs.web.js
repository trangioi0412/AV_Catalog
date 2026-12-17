/**
 * Wix Studio > Code > Backend > technicalSpecs.web.js
 *
 * One-off: converts every Import1 item whose Technical Specifications is
 * still text into `[{ label, value }]`. 482 such items on 2026-12-15
 * (Hyn@net, HDCVT, Netgear, magewell, rocware, insta360, ...).
 *
 * Run it from the editor: open this file > click "Run" (play icon) next to
 * the function > arguments:
 *   [{ "dryRun": true }]    -> report only, writes nothing
 *   [{ "dryRun": false }]   -> converts
 * Re-running is safe: items that are already arrays are skipped.
 */
import { Permissions, webMethod } from "wix-web-module";
import wixData from "wix-data";
import { toSpecArray } from "public/technicalSpecs.js";

const COLLECTION = "Import1";
const SPEC_FIELD = "technicalSpecifications";
const PAGE_SIZE = 1000;
const WRITE_BATCH = 100;
// Admin call from the editor: no collection permission or hook gets in the way.
const OPTIONS = { suppressAuth: true, suppressHooks: true };

async function allItems() {
  const items = [];
  let page = await wixData.query(COLLECTION).limit(PAGE_SIZE).find(OPTIONS);
  items.push(...page.items);
  while (page.hasNext()) {
    page = await page.next();
    items.push(...page.items);
  }
  return items;
}

export const convertTextSpecs = webMethod(Permissions.Admin, async ({ dryRun = true } = {}) => {
  const items = await allItems();
  const toUpdate = [];
  const unparsed = [];

  for (const item of items) {
    const raw = item[SPEC_FIELD];
    if (typeof raw !== "string" || !raw.trim()) continue;
    const specs = toSpecArray(raw);
    if (!specs) {
      unparsed.push({ _id: item._id, title: item.title, sample: raw.slice(0, 120) });
      continue;
    }
    // bulkUpdate replaces whole items: send the full item with only the spec field changed.
    toUpdate.push({ ...item, [SPEC_FIELD]: specs });
  }

  let updated = 0;
  const errors = [];
  if (!dryRun) {
    for (let i = 0; i < toUpdate.length; i += WRITE_BATCH) {
      const res = await wixData.bulkUpdate(COLLECTION, toUpdate.slice(i, i + WRITE_BATCH), OPTIONS);
      updated += res.updated;
      errors.push(...(res.errors || []).map((e) => e.message || String(e)));
    }
  }

  return {
    dryRun,
    scanned: items.length,
    textItems: toUpdate.length + unparsed.length,
    convertible: toUpdate.length,
    updated,
    errors,
    unparsed,
    preview: toUpdate.slice(0, 3).map((it) => ({ title: it.title, specs: it[SPEC_FIELD].slice(0, 3) })),
  };
});
