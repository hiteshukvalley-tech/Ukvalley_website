// QA: Settings → "Your email (SMTP)", a user's own mail server (/admin/account#smtp).
// The company email (SMTP) moved to Connected services, as on GrowthValley
// (covered by 17-api-keys.mjs). Scratch database only; local SMTP allowed:
//   NEXT_DIST_DIR=.next-test MONGODB_DB=ukvalley_qa QA_ALLOW_LOCAL_SMTP=1 npx next start -p 3100
//   node scripts/qa/14-email-settings.mjs
// Runs its own fake SMTP server on :2525. The saved settings are removed at the end.
import net from "node:net";
import { MongoClient } from "mongodb";
import { ENV_TEXT, check, go, launch, login, newPage, pickOption, section, sleep, summary, text } from "./lib.mjs";

const QA_DB = process.env.QA_DB || "ukvalley_qa";
if (!QA_DB.endsWith("_qa")) throw new Error(`Refusing to run against "${QA_DB}" — use a scratch *_qa database.`);
const uri = ENV_TEXT.match(/^MONGODB_URI=(.*)$/m)?.[1].trim();

// --- fake SMTP server (accepts any login) -----------------------------------------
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
        if (line === ".") { inData = false; mails.push(msg); msg = { to: [], body: "" }; sock.write("250 OK\r\n"); }
        else msg.body += line + "\n";
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO") sock.write("250-qa\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n");
      else if (cmd === "AUTH") sock.write("235 OK\r\n");
      else if (cmd === "RCPT") { msg.to.push((line.match(/<(.*)>/)?.[1] ?? "").toLowerCase()); sock.write("250 OK\r\n"); }
      else if (cmd === "DATA") { inData = true; sock.write("354 go\r\n"); }
      else if (cmd === "QUIT") { sock.write("221 bye\r\n"); sock.end(); }
      else sock.write("250 OK\r\n");
    }
  });
});
await new Promise((r) => smtp.listen(2525, "127.0.0.1", r));

const mongo = new MongoClient(uri);
const db = mongo.db(QA_DB);
const PAGE = "/admin/account#smtp";
// The signed-in owner's own settings: one document per user in "userSmtp".
const own = () => db.collection("userSmtp").findOne({});
await db.collection("userSmtp").deleteMany({});

const PASSWORD = "qa-secret-password";
const TEST_TO = "qa.smtp.test@example.com";
const browser = await launch();
try {
  const admin = await newPage(browser);
  await login(admin);

  section("Page");
  await go(admin, PAGE);
  await admin.waitForSelector("#smtp #f-host", { timeout: 30000 }).catch(() => {});
  let t = await text(admin);
  check("Settings shows Your email (SMTP)", /Your email \(SMTP\)/.test(t));
  check("no own mail server yet", /no own mail server/.test(t), t.slice(0, 300));
  check("links to the company email under Connected services", !!(await admin.$('#smtp a[href="#integration-smtp"]')));

  section("Validation");
  await admin.$$eval("#smtp button[type=submit]", (bs) => bs.find((b) => /Save email settings/.test(b.textContent))?.click());
  await sleep(1500);
  t = await text(admin);
  check("required fields checked", /Enter the SMTP server/.test(t) && /Enter the username/.test(t) && /Enter the password/.test(t));

  section("Gmail preset");
  await admin.$$eval("#smtp button", (bs) => bs.find((b) => /Gmail/.test(b.textContent))?.click());
  await sleep(300);
  check("preset fills server and port",
    (await admin.$eval("#smtp #f-host", (e) => e.value)) === "smtp.gmail.com" && (await admin.$eval("#smtp #f-port", (e) => e.value)) === "465");

  section("Test email (not saved yet)");
  const fill = async (sel, v) => { await admin.$eval(sel, (e) => { e.value = ""; }); await admin.type(sel, v); };
  await fill("#smtp #f-host", "127.0.0.1");
  await pickOption(admin, "#smtp #f-security", "None (not recommended)");
  await admin.$eval("#smtp #f-port", (e) => { e.focus(); e.select(); });
  await admin.keyboard.type("2525");
  await fill("#smtp #f-user", "qa@example.com");
  await fill("#smtp #f-pass", PASSWORD);
  if (await admin.$("#smtp #f-fromName")) await fill("#smtp #f-fromName", "Ukvalley QA");
  await fill("#smtp #f-testTo", TEST_TO);
  await admin.$$eval("#smtp button[type=submit]", (bs) => bs.find((b) => /Send test email/.test(b.textContent))?.click());
  for (let i = 0; i < 20 && !mails.some((m) => m.to.includes(TEST_TO)); i++) await sleep(500);
  const test = mails.find((m) => m.to.includes(TEST_TO));
  check("test email delivered", !!test);
  check("nothing saved by a test", !(await own()));

  section("Save");
  await fill("#smtp #f-pass", PASSWORD);
  await admin.$$eval("#smtp button[type=submit]", (bs) => bs.find((b) => /Save email settings/.test(b.textContent))?.click());
  await sleep(2500);
  const doc = await own();
  check("settings saved", doc?.host === "127.0.0.1" && doc?.port === 2525 && doc?.security === "none" && doc?.user === "qa@example.com", JSON.stringify(doc && { ...doc, passEnc: "…" }));
  check("password stored encrypted (not plain text)", !!doc?.passEnc && !JSON.stringify(doc).includes(PASSWORD) && !("pass" in (doc ?? {})));
  await go(admin, PAGE);
  await admin.waitForFunction(() => /own mail server/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
  t = await text(admin);
  check("status shows your own mail server is used", /You send emails through your own mail server/.test(t), t.slice(0, 300));
  check("password never sent back to the page", !(await admin.content()).includes(PASSWORD));

  section("Saved settings send real emails");
  // Keep the saved password (blank field) and send another test.
  const before = mails.length;
  await admin.$$eval("#smtp button[type=submit]", (bs) => bs.find((b) => /Send test email/.test(b.textContent))?.click());
  for (let i = 0; i < 20 && mails.length === before; i++) await sleep(500);
  check("blank password keeps the saved one", mails.length === before + 1);

  section("Remove");
  await admin.$$eval("#smtp button", (bs) => bs.find((b) => /Remove saved settings/.test(b.textContent))?.click());
  await sleep(2500);
  check("settings removed", !(await own()));
  await go(admin, PAGE);
  await admin.waitForFunction(() => /own mail server/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
  t = await text(admin);
  check("back to no own mail server", /no own mail server/.test(t), t.replace(/\s+/g, " ").slice(0, 300));

  section("Access");
  const anon = await fetch(`${process.env.QA_BASE || "http://localhost:3100"}/admin/account`, { redirect: "manual" });
  check("signed-out visitors are sent to login", anon.status >= 300 && anon.status < 400);

  check("no browser errors", admin.problems.length === 0, admin.problems.join(" | "));
} finally {
  await browser.close();
  await db.collection("userSmtp").deleteMany({});
  await mongo.close();
  smtp.close();
  summary();
}
