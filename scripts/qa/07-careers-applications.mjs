// QA: Careers "Apply" popup → saved application → HR + applicant emails → admin.
// Runs its own fake SMTP server on :2525 that captures the emails, so start
// the app pointed at it and at a scratch database:
//   NEXT_DIST_DIR=.next-test MONGODB_DB=ukvalley_qa SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_SECURITY=none \
//     SMTP_USER=qa@example.com SMTP_PASS=qa npx next start -p 3100
//   node scripts/qa/07-careers-applications.mjs
// Applications and resumes created here are removed at the end.
import net from "node:net";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import { ENV_TEXT, BASE, check, go, launch, login, newPage, pickOption, section, sleep, summary, text } from "./lib.mjs";

const QA_DB = process.env.QA_DB || "ukvalley_qa";
if (!QA_DB.endsWith("_qa")) throw new Error(`Refusing to run against "${QA_DB}" — use a scratch *_qa database.`);
const uri = ENV_TEXT.match(/^MONGODB_URI=(.*)$/m)?.[1];

// --- fake SMTP server -------------------------------------------------------
const mails = [];
const smtp = net.createServer((sock) => {
  sock.write("220 qa ESMTP\r\n");
  let buf = "";
  let inData = false;
  let msg = { to: [], body: "" };
  sock.on("data", (chunk) => {
    buf += chunk.toString();
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (inData) {
        if (line === ".") {
          inData = false;
          mails.push(msg);
          msg = { to: [], body: "" };
          sock.write("250 OK\r\n");
        } else msg.body += line + "\n";
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO") sock.write("250-qa\r\n250-AUTH PLAIN\r\n250 OK\r\n");
      else if (cmd === "AUTH") sock.write("235 OK\r\n");
      else if (cmd === "RCPT") { msg.to.push((line.match(/<(.*)>/)?.[1] ?? "").toLowerCase()); sock.write("250 OK\r\n"); }
      else if (cmd === "DATA") { inData = true; sock.write("354 go\r\n"); }
      else if (cmd === "QUIT") { sock.write("221 bye\r\n"); sock.end(); }
      else sock.write("250 OK\r\n");
    }
  });
});
await new Promise((r) => smtp.listen(2525, "127.0.0.1", r));
const mailTo = (addr) => mails.filter((m) => m.to.includes(addr.toLowerCase()));
/** The Subject header, with MIME encoded-words (=?UTF-8?Q?…?=) decoded. */
const subjectOf = (m) => {
  const raw = m.body.match(/^Subject: (.*(?:\n[ \t].*)*)/m)?.[1].replace(/\n[ \t]/g, " ") ?? "";
  return raw.replace(/=\?UTF-8\?([QB])\?([^?]*)\?=\s*/gi, (_, enc, s) =>
    enc.toUpperCase() === "B"
      ? Buffer.from(s, "base64").toString("utf8")
      : Buffer.from(s.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8")
  );
};

// --- test files ---------------------------------------------------------------
const pdfPath = join(tmpdir(), "qa-resume.pdf");
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
writeFileSync(pdfPath, PDF);
const fakePdfPath = join(tmpdir(), "qa-not-really.pdf");
writeFileSync(fakePdfPath, "This is plain text pretending to be a PDF.");

const mongo = new MongoClient(uri);
const db = mongo.db(QA_DB);
const cleanup = async () => {
  await db.collection("applications").deleteMany({});
  await db.collection("resumes.files").deleteMany({});
  await db.collection("resumes.chunks").deleteMany({});
};
await cleanup();

// Notice period and expected salary are required (as on GrowthValley): pick the first
// notice option and a salary below any role cap.
const fillJobDetails = async (page) => {
  const notice = await page.$eval("#apply-notice", (s) => [...s.options].find((o) => o.value)?.value ?? "");
  if (notice) await page.select("#apply-notice", notice);
  await page.$eval("#apply-expected-salary", (e) => { e.value = ""; });
  await page.type("#apply-expected-salary", "10000");
};

const APPLICANT = `qa.applicant.${Date.now()}@example.com`;
const browser = await launch();
try {
  const page = await newPage(browser);
  // Closing the popup after typing asks "Close the application? What you entered will be lost." (a
  // native confirm, so a half-filled form is never lost by accident): answer Yes, as a user closing it would.
  page.on("dialog", (d) => d.accept().catch(() => {}));

  section("Careers page");
  await go(page, "/careers");
  // Job cards (li) link to each role's own page, which has the "Apply now" button.
  const roleName = await page.$eval("#open-roles li h3", (e) => e.textContent.trim());
  const roleHref = await page.$eval("#open-roles li h3 a", (a) => a.getAttribute("href"));
  check("Apply buttons are buttons (no mailto)", !(await page.$('#open-roles a[href^="mailto:"][href*="Application"]')));
  await go(page, roleHref);
  await page.$$eval("main button", (bs) => bs.find((b) => /Apply now/i.test(b.textContent))?.click());
  await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
  check("popup opens with the form title", /Apply to join Ukvalley/.test(await text(page)));
  check("position prefilled with the clicked role", (await page.$eval("#apply-position", (e) => e.value)) === roleName, roleName);
  const labels = await page.$$eval('[role="dialog"] label', (ls) => ls.map((l) => l.textContent.replace(/\s+/g, " ").trim()));
  for (const want of ["Full Name", "Email Address", "Phone Number", "Current Location", "Position Applied For", "Years Of Experience", "Portfolio / LinkedIn (Optional)", "Upload Resume (PDF, DOC or DOCX)", "Cover Letter (Optional)"]) {
    check(`field: ${want}`, labels.some((l) => l.startsWith(want)), labels.join(" | "));
  }
  check("portfolio placeholder https://", (await page.$eval("#apply-portfolio", (e) => e.placeholder)) === "https://");
  check("cover letter placeholder", (await page.$eval("#apply-cover", (e) => e.placeholder)) === "Write your cover letter...");
  check('"No file chosen" shown', /No file chosen/.test(await text(page)));

  section("Validation");
  let posts = 0;
  page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/careers/apply")) posts++; });
  await page.$eval("#apply-position", (e) => { e.value = ""; });
  await page.click('[role="dialog"] button[type=submit]');
  await sleep(400);
  const t = await text(page);
  check("required-field messages", /Please enter your full name/.test(t) && /valid email/.test(t) && /phone number/.test(t) &&
    /current location/.test(t) && /position you're applying for/.test(t) && /years of experience/.test(t) && /upload your resume/.test(t), t.slice(0, 400));
  check("nothing sent while invalid", posts === 0);

  await page.type("#apply-name", "Qa Applicant");
  await page.type("#apply-email", APPLICANT);
  await page.type("#apply-phone", "98765 43210");
  await page.type("#apply-location", "Pune, Maharashtra");
  await page.select("#apply-position", roleName);
  await page.select("#apply-experience", "2–4 years");
  await page.select("#apply-source", "LinkedIn");
  await fillJobDetails(page);
  await page.type("#apply-portfolio", "not a link");
  await page.type("#apply-cover", "I build things that ship.\nSecond line.");
  await (await page.$("#apply-resume")).uploadFile(fakePdfPath);
  await page.click('[role="dialog"] button[type=submit]');
  await sleep(400);
  check("bad portfolio link rejected", /full link starting with https/.test(await text(page)));

  await page.$eval("#apply-portfolio", (e) => { e.value = ""; });
  await page.type("#apply-portfolio", "https://www.linkedin.com/in/qa-applicant");
  await page.click('[role="dialog"] button[type=submit]');
  await sleep(2500);
  check("fake PDF rejected by the server", /isn't a valid PDF/.test(await text(page)));
  check("no application saved for the fake PDF", (await db.collection("applications").countDocuments()) === 0);

  section("Submit");
  await (await page.$("#apply-resume")).uploadFile(pdfPath);
  await sleep(200);
  check("chosen file name shown", /qa-resume\.pdf/.test(await text(page)));
  await page.click('[role="dialog"] button[type=submit]');
  await page.waitForFunction(() => /Your application is in/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
  check("success message", /Thank you, Qa! Your application is in/.test(await text(page)));

  const saved = await db.collection("applications").findOne({ email: APPLICANT });
  check("application saved", !!saved);
  check("all fields stored", saved && saved.name === "Qa Applicant" && saved.phone === "98765 43210" && saved.location === "Pune, Maharashtra" &&
    saved.position === roleName && saved.experience === "2–4 years" && saved.portfolio.includes("linkedin") && saved.coverLetter.includes("Second line") && saved.status === "new");
  check("linked to the open role", !!saved?.careerSlug, String(saved?.careerSlug));
  check("resume stored privately", (await db.collection("resumes.files").countDocuments()) === 1);

  section("Emails");
  for (let i = 0; i < 20 && mails.length < 2; i++) await sleep(500);
  const hrDefault = await (async () => {
    const s = await db.collection("settings").findOne({ _id: "site" });
    return (s?.hr?.email ?? "hr@ukvalley.com").toLowerCase();
  })();
  const toHr = mailTo(hrDefault)[0];
  const toApplicant = mailTo(APPLICANT)[0];
  check(`HR email sent to ${hrDefault}`, !!toHr);
  check("HR email: subject has role and name", !!toHr && subjectOf(toHr) === `New application: ${roleName}, Qa Applicant`, toHr && subjectOf(toHr));
  check("thank-you subject", !!toApplicant && subjectOf(toApplicant) === `Application Received: ${roleName} | Ukvalley Technologies`, toApplicant && subjectOf(toApplicant));
  check("thank-you uses the branded layout", !!toApplicant && /Dear Qa Applicant/.test(toApplicant.body) && /Application Details/.test(toApplicant.body) && /All rights reserved/.test(toApplicant.body));
  check("HR email: resume attached", !!toHr && /Content-Type: application\/pdf/i.test(toHr.body) && /qa-resume\.pdf/.test(toHr.body));
  check("HR email: reply goes to the applicant", !!toHr && new RegExp(`Reply-To: ${APPLICANT.replace(/\./g, "\\.")}`, "i").test(toHr.body));
  check("thank-you email sent to the applicant", !!toApplicant);
  check('thank-you is from "Ukvalley HR Team"', !!toApplicant && /From: "?Ukvalley HR Team"? </i.test(toApplicant.body));
  check("thank-you: reply goes to HR", !!toApplicant && new RegExp(`Reply-To: ${hrDefault.replace(/\./g, "\\.")}`, "i").test(toApplicant.body));
  await sleep(500);
  const marked = await db.collection("applications").findOne({ email: APPLICANT });
  check("email status recorded", marked?.emails?.hr === true && marked?.emails?.applicant === true, JSON.stringify(marked?.emails));

  section("Duplicate");
  await page.goto(BASE + "/careers", { waitUntil: "networkidle2" });
  await page.goto(BASE + roleHref, { waitUntil: "networkidle2" });
  await page.$$eval("main button", (bs) => bs.find((b) => /Apply now/i.test(b.textContent))?.click());
  await page.waitForSelector("#apply-name");
  await page.type("#apply-name", "Qa Applicant");
  await page.type("#apply-email", APPLICANT);
  await page.type("#apply-phone", "98765 43210");
  await page.type("#apply-location", "Pune");
  await page.select("#apply-experience", "2–4 years");
  await page.select("#apply-source", "LinkedIn");
  await fillJobDetails(page);
  await (await page.$("#apply-resume")).uploadFile(pdfPath);
  await page.click('[role="dialog"] button[type=submit]');
  await sleep(2500);
  check("same role twice is refused", /already applied for this position/.test(await text(page)));
  await page.keyboard.press("Escape");
  await sleep(300);
  check("Escape closes the popup", !(await page.$('[role="dialog"]')));

  section("Resume is private");
  const anon = await fetch(`${BASE}/admin/applications/${saved._id}/resume`, { redirect: "manual" });
  check("signed-out request refused", anon.status === 307 || anon.status === 401, String(anon.status));

  section("Admin");
  const admin = await newPage(browser);
  await login(admin);
  await go(admin, "/admin/applications");
  const at = await text(admin);
  // The overview only counts per role; applicants are listed on the Applicants page.
  check("overview shows counts, not applicant details", !at.includes("Qa Applicant") && /Applications by role/.test(at));
  const row = await admin.$$eval("table tbody tr", (rows) => rows.map((r) => [...r.querySelectorAll("td")].map((td) => td.textContent.trim())));
  const roleRow = row.find((r) => r[0].startsWith(roleName));
  check("per-role count = 1 (1 new)", !!roleRow && roleRow[1] === "1" && roleRow[2] === "1", JSON.stringify(roleRow));
  check("open roles listed with 0 too", row.some((r) => r[1] === "0"));
  await go(admin, "/admin/applications/applicants");
  check("listed on the Applicants page", (await text(admin)).includes("Qa Applicant"));
  await go(admin, `/admin/applications?role=${encodeURIComponent(roleName)}`);
  check("role link opens that role's applicants", admin.url().includes("/admin/applications/applicants?role=") && (await text(admin)).includes("Qa Applicant"));

  await go(admin, `/admin/applications/${saved._id}`);
  const dt = await text(admin);
  check("detail shows every field", ["Qa Applicant", APPLICANT, "98765 43210", "Pune, Maharashtra", roleName, "2–4 years", "linkedin.com/in/qa-applicant", "Second line", "qa-resume.pdf"].every((s) => dt.includes(s)));
  check("email status shown", /To HR: sent/.test(dt) && /Thank-you to applicant: sent/.test(dt));

  const cookies = (await admin.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const res = await fetch(`${BASE}/admin/applications/${saved._id}/resume?download=1`, { headers: { cookie: cookies } });
  const body = Buffer.from(await res.arrayBuffer()).toString();
  check("resume downloads as PDF for admins", res.status === 200 && res.headers.get("content-type") === "application/pdf" && body === PDF);
  check("download has the file name", /attachment; filename="qa-resume\.pdf"/.test(res.headers.get("content-disposition") ?? ""));

  section("Status email");
  const mailsBefore = mailTo(APPLICANT).length;
  // The Status field is the themed dropdown (no native <select> list).
  check("status uses the themed dropdown", !(await admin.$('select[name="status"]')) && !!(await admin.$('#f-status[role="combobox"]')));
  // "Interview Scheduled" is the status whose email carries the interview details.
  await pickOption(admin, "#f-status", "Interview Scheduled");
  await sleep(300);
  check("changing the status offers an email", !!(await admin.$("#f-emailSubject")));
  check("default Interview Scheduled subject filled in",
    (await admin.$eval("#f-emailSubject", (e) => e.value).catch(() => "")) === `Interview Scheduled: ${roleName} | Ukvalley Technologies`);
  check("default message addresses the applicant", /^Dear Qa Applicant,/.test(await admin.$eval("#f-emailMessage", (e) => e.value).catch(() => "")));
  check("live preview shown", !!(await admin.$('iframe[title="Email preview"]')));
  await admin.type('textarea[name="note"]', "Strong portfolio.");

  // Interview details are optional (no checks); fill them in so the email carries them.
  await admin.evaluate(() => {
    // React-controlled inputs: set the value the way a user's input would.
    const set = (sel, v) => {
      const el = document.querySelector(sel);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    set("#f-extra-interviewDate", "2026-10-20");
    set("#f-extra-interviewTime", "13:00");
    set("#f-extra-interviewVenue", "https://meet.google.com/abc-defg-hij");
  });
  await pickOption(admin, "#f-extra-interviewMode", "Online");
  await sleep(300);
  // Not just any submit button: the admin header's "Sign out" is one too.
  // Sending the unedited default asks to confirm (newPage answers the dialog with its confirm button).
  await admin.evaluate(() => {
    window.__asked = "";
    new MutationObserver(() => {
      const d = document.querySelector("[data-confirm-dialog]");
      if (d && !window.__asked) window.__asked = d.textContent;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await admin.$$eval("button[type=submit]", (bs) => bs.find((b) => /Save and send email/.test(b.textContent))?.click());
  await sleep(1000);
  const asked = await admin.evaluate(() => window.__asked);
  check("unedited default email asks to confirm", /Send the default .Interview Scheduled. email/.test(asked), asked.slice(0, 120));
  for (let i = 0; i < 20 && mailTo(APPLICANT).length === mailsBefore; i++) await sleep(500);
  const statusMail = mailTo(APPLICANT).at(-1);
  check("status email sent to the applicant", mailTo(APPLICANT).length === mailsBefore + 1);
  check("status email subject", !!statusMail && subjectOf(statusMail) === `Interview Scheduled: ${roleName} | Ukvalley Technologies`, statusMail && subjectOf(statusMail));
  // Quoted-printable soft breaks ("=\n") can split long lines; join them before matching.
  const statusBody = (statusMail?.body ?? "").replace(/=\n/g, "");
  check("interview details in the email",
    /Interview Date: 20 Oct 2026/.test(statusBody) && /Interview Time: 01:00 PM/.test(statusBody) && /Join Interview/.test(statusBody) && /Ummehani Jinwala/.test(statusBody));
  const updated = await db.collection("applications").findOne({ _id: saved._id });
  check("status + note saved", updated?.status === "interview-scheduled" && updated?.note === "Strong portfolio.");
  check("status email recorded", updated?.statusEmails?.length === 1 && updated.statusEmails[0].status === "interview-scheduled" && updated.statusEmails[0].edited === false);

  // An edited email is sent as written, without the confirmation.
  await go(admin, `/admin/applications/${saved._id}`);
  check("sent email listed on the application", /Status emails sent[\s\S]*Interview Scheduled:/.test(await text(admin)));
  await pickOption(admin, "#f-status", "On Hold");
  await sleep(300);
  await admin.$eval("#f-emailSubject", (e) => { e.focus(); e.select(); });
  await admin.keyboard.type("Custom subject from HR");
  await admin.$$eval("button[type=submit]", (bs) => bs.find((b) => /Save and send email/.test(b.textContent))?.click());
  for (let i = 0; i < 20 && mailTo(APPLICANT).length === mailsBefore + 1; i++) await sleep(500);
  check("edited email sent as written", subjectOf(mailTo(APPLICANT).at(-1) ?? { body: "" }) === "Custom subject from HR");
  const updated2 = await db.collection("applications").findOne({ _id: saved._id });
  check("edited email recorded", updated2?.status === "on-hold" && updated2?.statusEmails?.at(-1)?.edited === true);

  await go(admin, "/admin");
  // The hiring dashboard: all / today's applications cards.
  check("dashboard shows the applications cards", /All applications/i.test(await text(admin)) && /Today.s applications/i.test(await text(admin)));

  admin.on("dialog", (d) => d.accept());
  await go(admin, `/admin/applications/${saved._id}`);
  await Promise.all([
    admin.waitForNavigation({ waitUntil: "networkidle2", timeout: 30000 }).catch(() => {}),
    admin.$$eval("button", (bs) => bs.find((b) => /Delete application/.test(b.textContent))?.click()),
  ]);
  check("delete removes application and resume",
    (await db.collection("applications").countDocuments({ _id: saved._id })) === 0 && (await db.collection("resumes.files").countDocuments()) === 0);

  check("no browser errors (site)", page.problems.length === 0, page.problems.join(" | "));
  // The email preview is a sandboxed iframe with no scripts; Chrome reports the
  // test's own injected helper being blocked there, which isn't an app error.
  const adminProblems = admin.problems.filter((p) => !/about:srcdoc/.test(p));
  check("no browser errors (admin)", adminProblems.length === 0, adminProblems.join(" | "));
} finally {
  await browser.close();
  await cleanup();
  await mongo.close();
  smtp.close();
  console.log(`\n(base ${BASE}, database ${QA_DB})`);
  summary();
}
