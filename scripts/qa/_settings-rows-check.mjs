import puppeteer from "puppeteer-core";
const [base, email, pass] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"], defaultViewport: { width: 1440, height: 1000 } });
const p = await b.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.accept().catch(() => {}));
await p.goto(base + "/hr", { waitUntil: "networkidle2" }); await p.type("#email", email); await p.type("#password", pass);
await Promise.all([p.waitForNavigation({ waitUntil: "networkidle2" }).catch(() => {}), p.click("button[type=submit]")]); await sleep(1500);
await p.goto(base + "/admin/ai-interviews/settings", { waitUntil: "networkidle2" }); await sleep(1500);
const setVal = async (sel, v) => { await p.focus(sel); await p.keyboard.down("Control"); await p.keyboard.press("KeyA"); await p.keyboard.up("Control"); await p.keyboard.press("Backspace"); await p.type(sel, String(v)); };
const clickText = async (txt, nth = 0) => { const els = await p.$$("button"); const m = []; for (const e of els) if ((await e.evaluate((x) => x.innerText.trim())) === txt) m.push(e); await m[nth].click(); await sleep(200); };
const h2s = await p.$$eval("main h2", (x) => x.map((e) => e.innerText));
console.log("H2:", h2s.join(" | "));
// sections: rename row 0, lower technical (row1) by 10, add AI mindset 10
await setVal("#sections-label-0", "Introduction and Communication");
const w1 = await p.$eval("#sections-weight-1", (e) => Number(e.value)); await setVal("#sections-weight-1", w1 - 10);
await clickText("Add row", 0); const n = await p.$$eval("[id^=sections-label-]", (x) => x.length);
await setVal(`#sections-label-${n - 1}`, "AI mindset"); await setVal(`#sections-weight-${n - 1}`, 10);
const c0 = await p.$eval("#criteria-weight-0", (e) => Number(e.value)); await setVal("#criteria-weight-0", c0 - 10);
await clickText("Add row", 1); const m = await p.$$eval("[id^=criteria-label-]", (x) => x.length);
await setVal(`#criteria-label-${m - 1}`, "AI mindset"); await setVal(`#criteria-weight-${m - 1}`, 10);
// HR question in AI mindset
await clickText("Add a question"); await p.type("#hrq-q-0", "How do you use AI tools in your daily work?");
await p.select("#hrq-s-0", "ai_mindset");
// reminders: add one = 6h
await clickText("Add a reminder"); const rn = await p.$$eval("[id^=rem-h-]", (x) => x.length); await setVal(`#rem-h-${rn - 1}`, 6);
await p.select("select[name=digestHour]", "7");
const totals = await p.$$eval("main span", (x) => x.map((e) => e.innerText).filter((t) => /^Total/.test(t)));
console.log("totals:", totals.join(", "), "| bar:", await p.$eval("[aria-live=polite]", (e) => e.innerText));
await clickText("Save settings"); await sleep(2500);
console.log("after save:", await p.$eval("[aria-live=polite]", (e) => e.innerText));
await p.reload({ waitUntil: "networkidle2" }); await sleep(1500);
const secs = await p.$$eval("[id^=sections-label-]", (x) => x.map((e) => e.value));
const crit = await p.$$eval("[id^=criteria-label-]", (x) => x.map((e) => e.value));
const rem = await p.$$eval("[id^=rem-h-]", (x) => x.map((e) => e.value));
const hrq = await p.$eval("#hrq-s-0", (e) => e.options[e.selectedIndex].text).catch(() => "none");
const dh = await p.$eval("select[name=digestHour]", (e) => e.value);
console.log("sections:", secs.join(" / ")); console.log("criteria:", crit.join(" / ")); console.log("reminders:", rem.join(","), "| hrq section:", hrq, "| digest:", dh);
// error check: break total
await setVal("#sections-weight-0", 99); await clickText("Save settings"); await sleep(2000);
console.log("bad total:", await p.$eval("[aria-live=polite]", (e) => e.innerText), "|", await p.$$eval("[role=alert]", (x) => x.map((e) => e.innerText).join(" ; ")));
await p.screenshot({ path: process.env.SHOT || "settings.png", fullPage: true });
console.log("page errors:", errs.length ? errs.join(" ; ") : "none");
await b.close();
