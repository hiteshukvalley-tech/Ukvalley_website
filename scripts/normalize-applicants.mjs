// Tidies applications saved before the Apply form tidied them (QA 1 Dec 2026), with the same rules the
// app uses on save and on screen (src/lib/applications-validation.ts):
//   - names and locations: "sakshi bhansali" → "Sakshi Bhansali", "AnshikaOjha" → "Anshika Ojha", "NASHIK" → "Nashik"
//   - Indian mobiles in one format: "9265438214", "+919265438214", "+91 92654-38214" … → "+91 9265438214"
//     (numbers from other countries keep their own grouping)
//   - résumé names said twice: "Resume.pdf.pdf" → "Resume.pdf"
// It also lists applications whose status skips the hiring order (e.g. "Did Not Join" though never
// Selected) for HR to check by hand (nothing is changed for those), and with --apply creates the
// indexes the applicant lists use.
//
// DRY RUN by default (reads only, prints what would change):
//   node scripts/normalize-applicants.mjs
// Write the changes (and create the indexes):
//   node scripts/normalize-applicants.mjs --apply
//
// Reads MONGODB_URI / MONGODB_DB from .env.local (or .env), or from the environment. Sends no emails.
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { applicationStatusLabel, oneExtension, tidyName, tidyPhone } from "../src/lib/applications-validation.ts";
import { reachedStatuses, statusOrderError } from "../src/lib/hiring-rules.ts";

const { MongoClient } = createRequire(import.meta.url)("mongodb");
const APPLY = process.argv.includes("--apply");

const envText = [".env.local", ".env"].map((f) => (existsSync(f) ? readFileSync(f, "utf8") : "")).find((t) => /^MONGODB_URI=/m.test(t)) ?? "";
const fileEnv = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
);
const uri = process.env.MONGODB_URI || fileEnv.MONGODB_URI;
const dbName = process.env.MONGODB_DB || fileEnv.MONGODB_DB || undefined;
if (!uri) {
  console.error("MONGODB_URI is not set (.env.local, .env or the environment).");
  process.exit(1);
}

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
await client.connect();
try {
  const db = client.db(dbName);
  const col = db.collection("applications");
  console.log(`${APPLY ? "APPLYING changes to" : "DRY RUN (nothing is written) on"} database "${db.databaseName}"\n`);

  const docs = await col
    .find({}, { projection: { name: 1, location: 1, phone: 1, "resume.name": 1, status: 1, statusHistory: 1, email: 1, position: 1 } })
    .toArray();
  const changes = [];
  const orderProblems = [];
  for (const d of docs) {
    const set = {};
    if (typeof d.name === "string" && tidyName(d.name) !== d.name) set.name = tidyName(d.name);
    if (typeof d.location === "string" && tidyName(d.location) !== d.location) set.location = tidyName(d.location);
    if (typeof d.phone === "string" && tidyPhone(d.phone) !== d.phone) set.phone = tidyPhone(d.phone);
    if (typeof d.resume?.name === "string" && oneExtension(d.resume.name) !== d.resume.name) set["resume.name"] = oneExtension(d.resume.name);
    if (Object.keys(set).length) changes.push({ d, set });
    // reachedStatuses without the current status: was it reached through the proper steps?
    const before = reachedStatuses({ status: "", statusHistory: d.statusHistory }).filter((s) => s && s !== d.status);
    const problem = statusOrderError(d.status, before, (s) => applicationStatusLabel[s] ?? s);
    if (problem) orderProblems.push({ d, problem });
  }

  const show = (v) => JSON.stringify(v);
  for (const { d, set } of changes) {
    console.log(`UKV-${String(d._id).slice(0, 8).toUpperCase()}  ${d.email}`);
    for (const [k, v] of Object.entries(set)) {
      const old = k === "resume.name" ? d.resume?.name : d[k];
      console.log(`   ${k.padEnd(12)} ${show(old)}  →  ${show(v)}`);
    }
  }
  console.log(`\n${changes.length} of ${docs.length} applications ${APPLY ? "to update" : "would change"}.`);

  if (orderProblems.length) {
    console.log(`\n${orderProblems.length} application(s) whose status skips the hiring order (NOT changed; HR should check them):`);
    for (const { d, problem } of orderProblems) {
      const noHistory = !d.statusHistory?.length ? " (no status history: set before 30 Nov 2026, when history started)" : "";
      console.log(`   UKV-${String(d._id).slice(0, 8).toUpperCase()}  ${d.name} (${d.position})  status "${d.status}": ${problem}${noHistory}`);
      console.log(`      open: /admin/applications/${d._id}`);
    }
  }

  if (!APPLY) {
    console.log("\nDry run only. Run with --apply to write these changes and create the list indexes.");
  } else {
    let n = 0;
    for (const { d, set } of changes) {
      const r = await col.updateOne({ _id: d._id }, { $set: set });
      n += r.modifiedCount;
    }
    console.log(`\nUpdated ${n} application(s).`);
    // Indexes for the applicant lists (newest first, by status, by email for repeat applicants, by role).
    const made = await Promise.all([
      col.createIndex({ createdAt: -1 }),
      col.createIndex({ status: 1, createdAt: -1 }),
      col.createIndex({ email: 1, createdAt: -1 }),
      col.createIndex({ position: 1, createdAt: -1 }),
    ]);
    console.log(`Indexes ready: ${made.join(", ")}`);
  }
} finally {
  await client.close();
}
