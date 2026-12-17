process.loadEnvFile(".env.local");
const BRAND_ID = "7a3d4f88-bcfc-41b4-8fe2-ce76cfbbece0";
(async () => {
  const { listNewProducts } = await import("../src/lib/services/newProductUpload");
  const { uploadNewProductRow } = await import("../src/lib/services/newProductUpload");
  const { getBrandRowsByNumber } = await import("../src/lib/services/brandSheets");
  const { updateProductImages } = await import("../src/lib/services/wixCms");

  // 1. S3012R-8T was created earlier with the 3 site banners in its gallery: keep only its product photo.
  const main = "wix:image://v1/72f935_12bbe882a1d24a4b921cd8ea7d6cc1ce~mv2.jpg/s3012r-8t.jpg#originWidth=3456&originHeight=2304";
  const fix = await updateProductImages("5eec21a5-2bf2-4b65-82cb-722ef2a77af2", "Import1", main, [main]);
  console.log("FIX S3012R-8T", fix.success ? "ok" : fix.error);

  // 2. Every new row that has a model code (category pages have none).
  const list = await listNewProducts("hyn-net");
  const targets = list.rows.filter((r) => r.item);
  console.log(`NEW ${list.rows.length}, uploading ${targets.length}, skipped (no model code): ${list.rows.filter((r) => !r.item).map((r) => r.title).join(" | ")}`);
  const tally: Record<string, number> = {};
  for (const [i, t] of targets.entries()) {
    try {
      const [row] = await getBrandRowsByNumber("hyn-net", [{ rowNumber: t.rowNumber, key: t.key }]);
      const res = await uploadNewProductRow(row, BRAND_ID, "Hyn@net");
      tally[res.status] = (tally[res.status] || 0) + 1;
      console.log(`ROW ${i + 1}/${targets.length} #${t.rowNumber} ${res.status} img=${res.imagesUploaded} ${t.item}${res.errors.length ? " ERR " + res.errors.join("; ") : ""}`);
    } catch (e) {
      tally.failed = (tally.failed || 0) + 1;
      console.log(`ROW ${i + 1}/${targets.length} #${t.rowNumber} failed ${t.item} ERR ${(e as Error).message}`);
    }
  }
  console.log("DONE", JSON.stringify(tally));
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
