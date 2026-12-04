/**
 * One-shot migration: CockroachDB (DATABASE_URL) → Neon (NEON_DATABASE_URL).
 *
 *   1. Applies src/db/schema.pg.sql to the Neon database (idempotent)
 *   2. Discovers all public tables in the source database
 *   3. Topologically sorts them by foreign-key dependencies
 *   4. Copies every row in batches with parameterized inserts
 *   5. Verifies per-table row counts match
 *
 * Usage:
 *   NEON_DATABASE_URL=postgresql://... node scripts/migrate-to-neon.js
 *
 * Safe to re-run: existing rows are skipped (ON CONFLICT DO NOTHING).
 * The source database is never modified.
 */
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const SOURCE_URL = process.env.DATABASE_URL;
const TARGET_URL = process.env.NEON_DATABASE_URL;

if (!SOURCE_URL || !TARGET_URL) {
  console.error("Need DATABASE_URL (source) and NEON_DATABASE_URL (target) in backend/.env");
  process.exit(1);
}

const BATCH = 200;

function makePool(url) {
  return new Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 3 });
}

/** Serialize a row value for insertion — objects must be JSON-stringified. */
function ser(v) {
  if (v !== null && typeof v === "object" && !(v instanceof Date) && !Buffer.isBuffer(v)) {
    return JSON.stringify(v);
  }
  return v;
}

async function main() {
  const source = makePool(SOURCE_URL);
  const target = makePool(TARGET_URL);

  // 1. Apply schema to target
  console.log("Applying schema to Neon…");
  const schema = fs.readFileSync(path.join(__dirname, "..", "src", "db", "schema.pg.sql"), "utf8");
  await target.query(schema);
  console.log("Schema applied.");

  // 2. Discover tables in source
  const { rows: tableRows } = await source.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
  );
  const tables = tableRows.map((r) => r.table_name);
  console.log(`Found ${tables.length} tables in source.`);

  // 3. Topological sort by FK dependencies (parent before child)
  const { rows: fkRows } = await source.query(
    `SELECT tc.table_name AS child, ccu.table_name AS parent
     FROM information_schema.table_constraints tc
     JOIN information_schema.constraint_column_usage ccu
       ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`
  );
  const deps = new Map(tables.map((t) => [t, new Set()]));
  for (const fk of fkRows) {
    if (fk.child !== fk.parent && deps.has(fk.child) && deps.has(fk.parent)) {
      deps.get(fk.child).add(fk.parent);
    }
  }
  const ordered = [];
  const placed = new Set();
  let progress = true;
  while (placed.size < tables.length && progress) {
    progress = false;
    for (const t of tables) {
      if (placed.has(t)) continue;
      const missing = [...deps.get(t)].filter((d) => !placed.has(d));
      if (missing.length === 0) {
        ordered.push(t);
        placed.add(t);
        progress = true;
      }
    }
  }
  // Cycles (shouldn't happen) — append leftovers in original order
  for (const t of tables) if (!placed.has(t)) ordered.push(t);
  console.log("Copy order:", ordered.join(" → "));

  // 4. Copy each table
  const report = [];
  for (const table of ordered) {
    const { rows: cols } = await source.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position",
      [table]
    );
    const colNames = cols.map((c) => c.column_name);
    const colList = colNames.map((c) => `"${c}"`).join(", ");

    // GENERATED ALWAYS AS IDENTITY columns reject explicit values unless
    // OVERRIDING SYSTEM VALUE is given — detect them on the target.
    const { rows: identCols } = await target.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_identity = 'YES'",
      [table]
    );
    const overriding = identCols.length > 0 ? " OVERRIDING SYSTEM VALUE" : "";

    const { rows: countRows } = await source.query(`SELECT COUNT(*)::int AS n FROM "${table}"`);
    const total = countRows[0].n;
    let copied = 0;

    if (total > 0) {
      for (let offset = 0; offset < total; offset += BATCH) {
        const { rows } = await source.query(`SELECT ${colList} FROM "${table}" LIMIT ${BATCH} OFFSET ${offset}`);
        for (const row of rows) {
          const values = colNames.map((c) => ser(row[c]));
          const placeholders = colNames.map((_, i) => `$${i + 1}`).join(", ");
          await target.query(
            `INSERT INTO "${table}" (${colList})${overriding} VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
            values
          );
          copied++;
        }
      }
    }

    for (const ic of identCols) {
      await target.query(
        `SELECT setval(pg_get_serial_sequence('"${table}"', '${ic.column_name}'), COALESCE((SELECT MAX("${ic.column_name}") FROM "${table}"), 1))`
      );
    }

    const { rows: verifyRows } = await target.query(`SELECT COUNT(*)::int AS n FROM "${table}"`);
    const targetCount = verifyRows[0].n;
    const ok = targetCount >= total;
    report.push({ table, source: total, target: targetCount, ok });
    console.log(`${ok ? "✓" : "✗"} ${table}: source=${total} target=${targetCount}`);
  }

  // 5. Summary
  const failed = report.filter((r) => !r.ok);
  console.log("\n=== Migration summary ===");
  console.log(`Tables: ${report.length}, rows copied: ${report.reduce((s, r) => s + r.source, 0)}`);
  if (failed.length) {
    console.error("MISMATCHED TABLES:", failed.map((f) => `${f.table} (${f.source}→${f.target})`).join(", "));
    process.exit(1);
  }
  console.log("All row counts verified. ✓");

  await source.end();
  await target.end();
}

main().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
