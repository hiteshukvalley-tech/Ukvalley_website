// Read-only: dumps full main text + form controls of given pages. node _parity-text.mjs base login email pass outdir path...
import puppeteer from "puppeteer-core"; import { writeFileSync } from "node:fs";
const [base, login, email, pass, outdir, ...paths] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"], defaultViewport: { width: 1440, height: 1000 } });
const p = await b.newPage(); p.on("dialog", (d) => d.dismiss().catch(() => {}));
await p.goto(base + login, { waitUntil: "networkidle2", timeout: 60000 });
await p.type("#email", email); await p.type("#password", pass);
await Promise.all([p.waitForNavigation({ waitUntil: "networkidle2", timeout: 60000 }).catch(() => {}), p.click("button[type=submit]")]); await sleep(2500);
for (const path of paths) {
  await p.goto(base + path, { waitUntil: "networkidle2", timeout: 60000 }); await sleep(2000);
  const t = await p.evaluate(() => { const m = document.querySelector("main") || document.body;
    const ctl = [...m.querySelectorAll("input,select,textarea,button")].map(e => { const lab = e.labels?.[0]?.innerText?.trim().replace(/\s+/g," ").slice(0,90) || e.getAttribute("aria-label") || e.innerText?.trim().slice(0,60) || e.placeholder || e.name; return `${e.tagName.toLowerCase()}${e.type?":"+e.type:""} | ${lab}${e.tagName==="SELECT"?" | "+[...e.options].map(o=>o.text).join("/"):""}`; });
    return m.innerText + "\n\n===CONTROLS===\n" + ctl.join("\n"); });
  writeFileSync(`${outdir}/${path.replace(/[^a-z0-9]+/gi, "_")}.txt`, t); console.log(path, t.length);
}
await b.close();
