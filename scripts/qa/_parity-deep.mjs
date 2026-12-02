// Read-only deep crawl of an HR panel for parity checks.
// Signs in, opens every sidebar page, clicks tabs (only role=tab), opens the
// first detail link of list pages, and records headings/buttons/fields/columns.
// Never clicks anything else, so it does not change data.
//   node scripts/qa/_parity-deep.mjs <base> <loginPath> <email> <password> <out.json> [shotsDir]
import puppeteer from "puppeteer-core";
import { writeFileSync, mkdirSync } from "node:fs";
const [base, loginPath, email, pass, out, shots] = process.argv.slice(2);
if (shots) mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"], defaultViewport: { width: 1440, height: 1000 } });
const p = await b.newPage();
p.on("dialog", (d) => d.dismiss().catch(() => {}));
await p.goto(base + loginPath, { waitUntil: "networkidle2", timeout: 60000 });
await p.type("#email", email); await p.type("#password", pass);
await Promise.all([p.waitForNavigation({ waitUntil: "networkidle2", timeout: 60000 }).catch(() => {}), p.click("button[type=submit]")]);
await sleep(3000);
const nav = await p.$$eval("aside a, nav a, header a", (as) => {
  const seen = new Set(); const out = [];
  for (const a of as) { const h = a.getAttribute("href"); const t = (a.innerText || a.textContent).trim().replace(/\s+/g, " "); if (!h || !h.startsWith("/") || seen.has(h)) continue; seen.add(h); out.push({ label: t, href: h }); }
  return out;
});
const snap = () => p.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const main = document.querySelector("main") || document.body;
  const t = (e) => (e.innerText || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80);
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  return {
    url: location.pathname + location.search,
    headings: uniq([...main.querySelectorAll("h1,h2,h3,h4")].filter(vis).map(t)),
    buttons: uniq([...main.querySelectorAll("button, a[role=button], [role=button], a.btn, a[class*=btn]")].filter(vis).map((e) => t(e) || e.getAttribute("aria-label") || e.title)),
    tabs: uniq([...main.querySelectorAll("[role=tab]")].filter(vis).map(t)),
    fields: uniq([...main.querySelectorAll("label")].filter(vis).map(t).concat([...main.querySelectorAll("input,select,textarea")].filter(vis).map((e) => e.placeholder ? "ph:" + e.placeholder : (e.tagName === "SELECT" ? "select:" + [...e.options].map((o) => o.text).slice(0, 12).join("/") : "")))),
    columns: uniq([...main.querySelectorAll("th")].filter(vis).map(t)),
    links: uniq([...main.querySelectorAll("a[href]")].filter(vis).map((a) => t(a) + " -> " + a.getAttribute("href"))).slice(0, 80),
    text: (main.innerText || "").replace(/\s+/g, " ").slice(0, 4000),
  };
});
const pages = [];
let n = 0;
const shot = async (name) => { if (shots) await p.screenshot({ path: `${shots}/${String(++n).padStart(3, "0")}-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 50)}.png`, fullPage: true }).catch(() => {}); };
pages.push({ label: "(after login)", ...(await snap()) }); await shot("after-login");
const visited = new Set();
async function visit(label, href, depth) {
  if (visited.has(href)) return; visited.add(href);
  try {
    await p.goto(base + href, { waitUntil: "networkidle2", timeout: 60000 });
    await sleep(1800);
    const s = await snap();
    const tabSnaps = [];
    const tabCount = await p.$$eval("main [role=tab]", (x) => x.length).catch(() => 0);
    for (let i = 0; i < Math.min(tabCount, 12); i++) {
      const tabs = await p.$$("main [role=tab]");
      if (!tabs[i]) break;
      await tabs[i].click().catch(() => {}); await sleep(900);
      const ts = await snap(); tabSnaps.push({ tab: i, headings: ts.headings, buttons: ts.buttons, fields: ts.fields, columns: ts.columns, text: ts.text.slice(0, 1500) });
    }
    pages.push({ label, href, depth, ...s, tabSnaps });
    await shot(label || href);
    if (depth === 0) {
      // follow up to 3 in-panel links that look like detail/sub pages
      const prefix = href.split("?")[0];
      const subs = s.links.map((l) => l.split(" -> ")[1]).filter((h) => h && h.startsWith(prefix + "/") && !visited.has(h)).slice(0, 3);
      for (const h of subs) await visit(label + " > " + h, h, 1);
    }
  } catch (e) { pages.push({ label, href, error: e.message }); }
}
for (const x of nav) await visit(x.label, x.href, 0);
writeFileSync(out, JSON.stringify({ base, nav, pages }, null, 1));
console.log("pages:", pages.length, "\nnav:", nav.map((x) => `${x.label} (${x.href})`).join("\n"));
await b.close();
