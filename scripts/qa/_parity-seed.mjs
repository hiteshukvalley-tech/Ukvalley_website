// Seeds the scratch parity database (ukvalley_parity_qa) through the app, for the HR parity crawl.
// Local only: refuses any base that is not localhost.
//   node scripts/qa/_parity-seed.mjs http://localhost:3100 <owner email> <owner password>
import puppeteer from "puppeteer-core";
import { MongoClient } from "mongodb";
const [base, email, pass] = process.argv.slice(2);
if (!/^http:\/\/localhost(:\d+)?$/.test(base)) throw new Error("local only");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = await MongoClient.connect("mongodb://127.0.0.1:27099");
const db = client.db("ukvalley_parity_qa");
const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"] });
const p = await b.newPage();
p.on("dialog", (d) => d.accept().catch(() => {}));
await p.goto(base + "/hr", { waitUntil: "networkidle2", timeout: 180000 });
await p.type("#email", email);
await p.type("#password", pass);
await Promise.all([p.waitForNavigation({ waitUntil: "networkidle2" }).catch(() => {}), p.click("button[type=submit]")]);
await sleep(1500);
if (!(await db.collection("careers").countDocuments())) {
  await p.goto(base + "/admin/careers", { waitUntil: "networkidle2", timeout: 180000 });
  for (const x of await p.$$("button")) if ((await x.evaluate((e) => e.innerText)).includes("Import current roles")) { await x.click(); break; }
  await sleep(5000);
}
const roles = (await db.collection("careers").find().toArray()).map((c) => c.role);
console.log("roles:", roles.join(" | "));
await db.collection("aiInterviewSettings").updateOne(
  { _id: "global" },
  { $set: { "settings.enabled": true, "settings.autoSchedule": true, "settings.startRightAway": true, "settings.inviteDelayMinutes": 0, "settings.channels": { email: true, whatsapp: false, calendar: false } } },
  { upsert: true },
);
await sleep(31000); // the server caches the AI settings for 30 s
const people = [["Asha Rao", "4–6 years"], ["Rohan Patil", "Fresher (0–1 year)"], ["Meera Shah", "2–4 years"], ["Kunal Joshi", "6–10 years"], ["Priya Nair", "1–2 years"]];
for (const [i, [name, exp]] of people.entries()) {
  const fd = new FormData();
  const f = { name, email: `parity${i}b@example.com`, phone: `+91 98000 0000${i}`, location: "Pune", position: roles[i % roles.length], experience: exp, source: "LinkedIn", noticePeriod: "30 days", expectedSalary: "50000", currentCompany: "Acme", skills: "React, Node", education: "B.E.", timeZone: "Asia/Kolkata", coverLetter: "" };
  for (const [k, v] of Object.entries(f)) fd.append(k, v);
  fd.append("resume", new Blob(["%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"], { type: "application/pdf" }), "resume.pdf");
  const enc = new Response(fd);
  const body = Buffer.from(await enc.arrayBuffer());
  const r = await fetch(`${base}/careers/apply`, { method: "POST", headers: { "Content-Type": enc.headers.get("content-type"), Origin: base }, body });
  console.log(name, r.status, (await r.text()).slice(0, 120));
  await sleep(1500);
}
await sleep(15000);
console.log("applications:", await db.collection("applications").countDocuments(), "interviews:", await db.collection("aiInterviews").countDocuments());
await b.close();
await client.close();
