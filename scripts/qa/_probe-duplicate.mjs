// Local probe: does the careers apply popup freeze after "already applied"? Local only.
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";
const base = "http://localhost:3100";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pdf = "C:/Users/hites/AppData/Local/Temp/claude/e9a8f075084be24f/5b23d334-2f1c-445b-92ea-47c19295fe6e/scratchpad/probe.pdf";
writeFileSync(pdf, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"], protocolTimeout: 20000 });
const p = await b.newPage();
p.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 200)));
p.on("pageerror", (e) => console.log("pageerror:", e.message.slice(0, 200)));
p.on("dialog", async (d) => { console.log("NATIVE DIALOG:", d.type(), JSON.stringify(d.message())); await d.dismiss(); });
await p.goto(base + "/careers", { waitUntil: "networkidle2" });
const href = await p.$$eval("a[href^='/careers/']", (as) => as.map((a) => a.getAttribute("href")).find((h) => h.split("/").length === 3));
console.log("role:", href);
async function apply() {
  await p.goto(base + href, { waitUntil: "networkidle2" });
  await p.$$eval("main button", (bs) => bs.find((x) => /Apply now/i.test(x.textContent))?.click());
  await p.waitForSelector("#apply-name");
  await p.type("#apply-name", "Probe Person");
  await p.type("#apply-email", "probe-dup@example.com");
  await p.type("#apply-phone", "98765 43210");
  await p.type("#apply-location", "Pune");
  await p.select("#apply-experience", "2–4 years");
  await p.select("#apply-source", "LinkedIn");
  // fill any other required fields with something
  await p.$$eval('[role="dialog"] input[required], [role="dialog"] textarea[required]', (els) => els.forEach((e) => { if (!e.value && e.type !== "file" && e.type !== "checkbox") { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set; set.call(e, e.type === "number" ? "30000" : "Something"); e.dispatchEvent(new Event("input", { bubbles: true })); } }));
  await p.$$eval('[role="dialog"] input[type=checkbox][required]', (els) => els.forEach((e) => !e.checked && e.click()));
  await (await p.$("#apply-resume")).uploadFile(pdf);
  await p.click('[role="dialog"] button[type=submit]');
  await sleep(3000);
  return (await p.evaluate(() => document.querySelector('[role="dialog"]')?.innerText ?? document.body.innerText)).replace(/\s+/g, " ").slice(0, 300);
}
await apply();
console.log("2nd:", await apply());
const t0 = Date.now();
try {
  console.log("evaluate:", await p.evaluate(() => 1), Date.now() - t0, "ms");
  await p.keyboard.press("Escape");
  console.log("escape ok, dialog still open:", !!(await p.$('[role="dialog"]')));
} catch (e) {
  console.log("STUCK:", e.message.slice(0, 120), Date.now() - t0, "ms");
}
await b.close().catch(() => {});
process.exit(0);
