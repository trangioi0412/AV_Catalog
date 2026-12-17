process.loadEnvFile(".env.local");
(async () => {
  const { getBrandRowsByNumber } = await import("../src/lib/services/brandSheets");
  const { uploadNewProductRow } = await import("../src/lib/services/newProductUpload");
  const rows = await getBrandRowsByNumber("hyn-net", [{ rowNumber: 6, key: "item:s3012r-8t" }]);
  const res = await uploadNewProductRow(rows[0], "7a3d4f88-bcfc-41b4-8fe2-ce76cfbbece0", "Hyn@net");
  console.log("RES", JSON.stringify(res, null, 1));
})().catch((e) => { console.error("ERR", e); process.exit(1); });
