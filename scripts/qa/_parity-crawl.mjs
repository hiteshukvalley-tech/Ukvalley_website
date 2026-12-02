// Crawls an HR panel: signs in, opens every sidebar page, records what is on it.
// node _parity-crawl.mjs gv|uk <out.json>
import puppeteer from "puppeteer-core";
import { writeFileSync } from "node:fs";
import { OWNER } from "./lib.mjs";
const [which, out] = process.argv.slice(2);
const CFG = which === "gv"
  ? { base: "http://localhost:5300", login: "/hr/login", email: process.env.GV_EMAIL ?? "", pass: process.env.GV_PASSWORD ?? "" }
  : { base: "http://localhost:3100", login: "/hr", email: OWNER.email, pass: OWNER.password };
// The GrowthValley login comes from GV_EMAIL / GV_PASSWORD (never written in this file).
if (which === "gv" && (!CFG.email || !CFG.pass)) {
  console.error("Set GV_EMAIL and GV_PASSWORD for the GrowthValley HR login.");
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"], defaultViewport: { width: 1440, height: 1000 } });
const p = await b.newPage();
await p.goto(CFG.base + CFG.login, { waitUntil: "networkidle2", timeout: 60000 });
await p.type("#email", CFG.email); await p.type("#password", CFG.pass);
await Promise.all([p.waitForNavigation({ waitUntil: "networkidle2", timeout: 60000 }).catch(() => {}), p.click("button[type=submit]")]);
await sleep(2500);
const nav = await p.$$eval("aside a, nav a", (as) => {
  const seen = new Set(); const out = [];
  for (const a of as) { const h = a.getAttribute("href"); const t = a.textContent.trim().replace(/\s+/g, " "); if (!h || !h.startsWith("/") || seen.has(h)) continue; seen.add(h); out.push({ label: t, href: h }); }
  return out;
});
const snap = () => p.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const main = document.querySelector("main") || document.body;
  const t = (e) => (e.innerText || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  return {
    url: location.pathname + location.search,
    headings: uniq([...main.querySelectorAll("h1,h2,h3")].filter(vis).map(t)),
    buttons: uniq([...main.querySelectorAll("button, a[role=button], [role=button]")].filter(vis).map((e) => t(e) || e.getAttribute("aria-label") || e.title)),
    tabs: uniq([...main.querySelectorAll("[role=tab]")].filter(vis).map(t)),
    fields: uniq([...main.querySelectorAll("label")].filter(vis).map(t).concat([...main.querySelectorAll("input,select,textarea")].filter(vis).map((e) => e.placeholder ? "ph:" + e.placeholder : ""))),
    columns: uniq([...main.querySelectorAll("th")].filter(vis).map(t)),
    links: uniq([...main.querySelectorAll("a[href]")].filter(vis).map((a) => t(a))).slice(0, 60),
    text: (main.innerText || "").replace(/\s+/g, " ").slice(0, 2500),
  };
});
const pages = [];
pages.push({ label: "(after login)", ...(await snap()) });
for (const n of nav) {
  try {
    await p.goto(CFG.base + n.href, { waitUntil: "networkidle2", timeout: 60000 });
    await sleep(1500);
    pages.push({ label: n.label, href: n.href, ...(await snap()) });
  } catch (e) { pages.push({ label: n.label, href: n.href, error: e.message }); }
}
writeFileSync(out, JSON.stringify({ which, loginUrl: CFG.base + CFG.login, nav, pages }, null, 1));
console.log(which, "pages:", pages.length, "nav:", nav.map((n) => n.label).join(" | "));
await b.close();
