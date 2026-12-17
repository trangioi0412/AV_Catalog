process.loadEnvFile(".env.local");
(async () => {
  const { listNewProducts } = await import("../src/lib/services/newProductUpload");
  const r = await listNewProducts("hyn-net");
  console.log("RESULT", JSON.stringify({ ...r, rows: r.rows.length, sample: r.rows.slice(0, 3).map((x) => ({ n: x.rowNumber, key: x.key, title: x.title })) }));
})().catch((e) => { console.error("ERR", e); process.exit(1); });
