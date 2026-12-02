// QA #6 and #12: fixes two job openings that live only in the database.
//
//   #6  "Business Development Associated-LinkedIn, Upwork"
//       -> "Business Development Associate – LinkedIn, Upwork"
//       in the job opening (title and the "Associated" in its description) and in the
//       copies of the title stored elsewhere: applications.position, aiInterviews.position
//       and emailLogs.position (the role filters match on it). Sent emails' subject and
//       body are a record of what was sent, so they are left as they are. The slug
//       (the job's web address) is not changed: shared apply links keep working.
//
//   #12 "Executive Assistant": the post asks for experience as an assistant to an MD but
//       listed 0–2 years and opened with an ungrammatical line. Sets 2–5 years, rewrites
//       the first sentence and the experience line, and drops "Freshers ... may be
//       considered", which contradicted the requirement.
//
// Dry run by default (prints before/after, writes nothing):
//   node scripts/fix-job-titles.mjs
// Write the changes:
//   node scripts/fix-job-titles.mjs --apply
//
// Safe to run again: every change checks the current value first and skips records
// that are already fixed or were edited by hand since.
import { MongoClient } from "mongodb";
import { existsSync, readFileSync } from "node:fs";

const APPLY = process.argv.includes("--apply");

// .env.local when it has values, else .env (like scripts/db-check.mjs)
const envText = [".env.local", ".env"].map((f) => (existsSync(f) ? readFileSync(f, "utf8") : "")).find((t) => /^MONGODB_URI=/m.test(t)) ?? "";
const env = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
);
const uri = process.env.MONGODB_URI || env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || env.MONGODB_DB || undefined;
if (!uri) {
  console.error("MONGODB_URI is not set (.env.local / .env).");
  process.exit(1);
}

const OLD_TITLE = "Business Development Associated-LinkedIn, Upwork";
const NEW_TITLE = "Business Development Associate – LinkedIn, Upwork";

const EA_SLUG = "executive-assistant";
const EA_OLD_FIRST = "We are looking for experience as an assistant or secretary to the MD of a company. A highly organized, proactive, and professional Executive Assistant to provide administrative and operational support to senior management.";
const EA_NEW_FIRST = "We are looking for a highly organized, proactive and professional Executive Assistant with experience as an assistant or secretary to the Managing Director (MD) of a company, to provide administrative and operational support to senior management.";
const EA_MIN = 2;
const EA_MAX = 5;
const EA_EXPERIENCE_LINE = /^0\s*[–-]\s*2\s*years? of experience as an Executive Assistant/i;
const EA_NEW_EXPERIENCE_LINE = "2–5 years of experience as an Executive Assistant, Personal Assistant or secretary to a Managing Director, or in a similar role.";
const EA_FRESHERS_LINE = /^Freshers with exceptional communication/i;

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
let changes = 0;

function show(label, before, after) {
  changes++;
  console.log(`\n${label}`);
  console.log(`  before: ${JSON.stringify(before)}`);
  console.log(`  after:  ${JSON.stringify(after)}`);
}

try {
  await client.connect();
  const db = client.db(dbName);
  console.log(`${APPLY ? "APPLYING changes to" : "DRY RUN (no writes) on"} database "${db.databaseName}"`);

  // ---- #6: the Business Development Associate title ----
  const careers = db.collection("careers");
  const bd = await careers.find({ role: OLD_TITLE }).toArray();
  if (!bd.length) console.log(`\n#6: no job opening titled "${OLD_TITLE}" (already fixed?).`);
  for (const job of bd) {
    const set = { role: NEW_TITLE, updatedAt: new Date() };
    show(`#6 careers/${job._id} role`, job.role, NEW_TITLE);
    if (typeof job.summary === "string" && job.summary.includes("Business Development Associated")) {
      set.summary = job.summary.replaceAll("Business Development Associated", "Business Development Associate");
      show(`#6 careers/${job._id} summary`, job.summary, set.summary);
    }
    if (APPLY) await careers.updateOne({ _id: job._id, role: OLD_TITLE }, { $set: set });
  }
  // The recycle bin keeps deleted roles; fix a copy there too, if any.
  const recycled = await db.collection("careersRecycle").countDocuments({ role: OLD_TITLE });
  if (recycled) {
    show(`#6 careersRecycle: ${recycled} record(s) role`, OLD_TITLE, NEW_TITLE);
    if (APPLY) await db.collection("careersRecycle").updateMany({ role: OLD_TITLE }, { $set: { role: NEW_TITLE } });
  }
  // Copies of the title (the applicants table, role filters and AI interviews match on it).
  for (const name of ["applications", "aiInterviews", "emailLogs"]) {
    const n = await db.collection(name).countDocuments({ position: OLD_TITLE });
    if (!n) continue;
    show(`#6 ${name}: ${n} record(s) position`, OLD_TITLE, NEW_TITLE);
    if (APPLY) await db.collection(name).updateMany({ position: OLD_TITLE }, { $set: { position: NEW_TITLE } });
  }

  // ---- #12: the Executive Assistant post ----
  const ea = await careers.findOne({ _id: EA_SLUG });
  if (!ea) console.log(`\n#12: no job opening "${EA_SLUG}".`);
  else {
    const set = {};
    if (typeof ea.summary === "string" && ea.summary.startsWith(EA_OLD_FIRST)) {
      set.summary = EA_NEW_FIRST + ea.summary.slice(EA_OLD_FIRST.length);
      show(`#12 careers/${EA_SLUG} summary`, ea.summary, set.summary);
    } else console.log(`\n#12: the summary does not start with the old first line (already fixed or edited); left as it is.`);
    if (ea.experienceMin !== EA_MIN || ea.experienceMax !== EA_MAX) {
      if ((ea.experienceMin ?? 0) === 0 && (ea.experienceMax === 2 || ea.experienceMax === undefined)) {
        set.experienceMin = EA_MIN;
        set.experienceMax = EA_MAX;
        show(`#12 careers/${EA_SLUG} experience (years)`, `${ea.experienceMin ?? 0}–${ea.experienceMax ?? ""}`, `${EA_MIN}–${EA_MAX}`);
      } else console.log(`\n#12: experience is ${ea.experienceMin}–${ea.experienceMax} (edited by hand?); left as it is.`);
    }
    if (Array.isArray(ea.qualifications)) {
      const q = ea.qualifications
        .filter((line) => !(typeof line === "string" && EA_FRESHERS_LINE.test(line.trim())))
        .map((line) => (typeof line === "string" && EA_EXPERIENCE_LINE.test(line.trim()) ? EA_NEW_EXPERIENCE_LINE : line));
      if (JSON.stringify(q) !== JSON.stringify(ea.qualifications)) {
        set.qualifications = q;
        show(`#12 careers/${EA_SLUG} qualifications`, ea.qualifications, q);
      }
    }
    if (Object.keys(set).length) {
      set.updatedAt = new Date();
      if (APPLY) await careers.updateOne({ _id: EA_SLUG }, { $set: set });
    }
  }

  console.log(
    `\n${changes ? `${changes} change(s) ${APPLY ? "written" : "found"}.` : "Nothing to change."}` +
      (APPLY || !changes ? "" : " Run again with --apply to write them.") +
      (APPLY && changes ? " The live site shows them within a minute (careers cache)." : "")
  );
} catch (e) {
  console.error("Failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.close();
}
