// QA: the HR panel as an HR user sees it, crawled page by page (senior-tester sweep).
//
//   seed: a job opening, two applicants (one with an AI interview) → an HR-only account signs in
//   at /hr → every sidebar link, then every /admin link found on those pages (one level deep),
//   on desktop and phone width. For each page: HTTP status, console/page errors, failed
//   requests, a single <h1>, horizontal overflow, text cut off at the right edge, slow loads
//   and "no access" pages reached from the HR panel's own links (a dead end for HR).
//   Also: the sidebar order matches the hiring flow, and admin-only pages are refused.
//
// Same server setup as 16-ai-interviews.mjs (scratch database ukvalley_ai_qa).
// Screenshots go to QA_SHOTS (default ./qa-shots/hr-crawl). Test data is removed at the end.
import { mkdirSync } from "node:fs";
import { randomBytes, scrypt } from "node:crypto";
import { MongoClient } from "mongodb";
import { BASE, check, launch, login, newPage, section, sleep, summary } from "./lib.mjs";

const QA_URI = process.env.QA_MONGODB_URI || "mongodb://127.0.0.1:27099";
const QA_DB = process.env.QA_DB || "ukvalley_ai_qa";
if (!QA_DB.endsWith("_qa")) throw new Error(`Refusing to run against "${QA_DB}": use a scratch *_qa database.`);
const SHOTS = process.env.QA_SHOTS || "qa-shots/hr-crawl";
mkdirSync(SHOTS, { recursive: true });
const SLOW_MS = Number(process.env.QA_SLOW_MS || 4000);

const hashPassword = (pw) =>
  new Promise((resolve, reject) => {
    const salt = randomBytes(16);
    scrypt(pw.normalize("NFKC"), salt, 64, { N: 16384, r: 8, p: 1 }, (e, key) =>
      e ? reject(e) : resolve(["scrypt", 16384, 8, 1, salt.toString("base64"), key.toString("base64")].join("$"))
    );
  });

const client = await MongoClient.connect(QA_URI);
const db = client.db(QA_DB);
const stamp = Date.now();
const hrUser = { email: `hr-crawl-${stamp}@example.com`, password: "Hr-crawl-passphrase-2026!" };
const slug = `qa-crawl-role-${stamp}`;
const appIds = [];
const report = [];
let browser;

/** Opens a page and measures what a tester would look at. */
async function inspect(page, path, { phone = false } = {}) {
  page.problems.length = 0;
  if (phone) await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  else await page.setViewport({ width: 1366, height: 900 });
  const t0 = Date.now();
  const r = await page.goto(BASE + path, { waitUntil: "networkidle2", timeout: 60_000 }).catch((e) => ({ status: () => 0, err: e.message }));
  const ms = Date.now() - t0;
  await sleep(250);
  const info = await page.evaluate(() => {
    const main = document.querySelector("main") ?? document.body;
    return {
      url: location.pathname + location.search,
      h1s: [...document.querySelectorAll("h1")].map((h) => h.textContent.trim()).filter(Boolean),
      title: document.title,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      clipped: [...main.querySelectorAll("h1, h2, h3, p, li, dd, label, button, a")]
        .filter((e) => {
          const b = e.getBoundingClientRect();
          if (!b.width || !b.height || b.right <= window.innerWidth + 1) return false;
          for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            const s = getComputedStyle(p);
            if ((s.overflowX === "auto" || s.overflowX === "scroll" || s.overflowX === "hidden") && p.getBoundingClientRect().right <= window.innerWidth + 1) return false;
          }
          return true;
        })
        .slice(0, 3)
        .map((e) => e.textContent.trim().slice(0, 40)),
      noAccess: /you don.t have access|no access to this|not allowed to open/i.test(main.innerText) || location.pathname.startsWith("/admin/no-access"),
      notFound: /404|page not found|could not be found/i.test(document.title + " " + (document.querySelector("h1")?.textContent ?? "")),
      links: [...main.querySelectorAll("a[href^='/admin']")].map((a) => a.getAttribute("href")),
      empty: main.innerText.trim().length < 40,
      // buttons/links with no readable name (icon-only without aria-label): screen readers say "button"
      unnamed: [...main.querySelectorAll("button, a[href]")].filter((e) => !(e.textContent.trim() || e.getAttribute("aria-label") || e.getAttribute("title") || e.querySelector("img[alt]:not([alt=''])"))).length,
    };
  });
  const errors = page.problems.filter((p) => !/favicon|\/_next\/image|DevTools|\/_next\/static.*\.map|\/media\/[a-f0-9]{24}|Failed to load resource/.test(p));
  return { path, phone, status: r?.status?.() ?? 0, ms, errors, ...info };
}

const shotName = (p, phone) => `${phone ? "phone" : "desk"}-${p.replace(/^\/admin\/?/, "dash").replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}.png`;

try {
  section("Seed");
  await db.collection("adminUsers").deleteMany({ email: hrUser.email });
  await db.collection("adminUsers").insertOne({
    _id: `qa-hr-crawl-${stamp}`, email: hrUser.email, name: "HR Crawl (QA)", passwordHash: await hashPassword(hrUser.password), role: "editor",
    access: ["careers", "applications", "ai-interviews"], title: "HR", active: true, sessionVersion: 1, createdAt: new Date(), updatedAt: new Date(),
  });
  await db.collection("careers").insertOne({
    _id: slug, role: "QA Crawl Engineer", department: "Engineering", location: "Remote", type: "Full-time", mode: "Remote",
    experienceMin: 2, postedAt: new Date().toISOString().slice(0, 10), summary: "Crawl test role", short: "Crawl test role",
    responsibilities: ["Test"], requirements: ["2+ years"], published: true, order: 999, updatedAt: new Date(),
  });
  for (const n of [1, 2]) {
    const _id = `qa-crawl-app-${n}-${stamp}`;
    await db.collection("applications").insertOne({
      _id, name: `Crawl Applicant ${n}`, email: `crawl-${n}-${stamp}@example.com`, phone: "+919800000000", location: "Pune",
      position: "QA Crawl Engineer", careerSlug: slug, experience: "3 years", joiningDate: "", portfolio: "", coverLetter: "Hello",
      source: "LinkedIn", resume: { fileId: "", name: "cv.pdf", size: 0 }, status: "new", note: "", createdAt: new Date(), updatedAt: new Date(),
    });
    appIds.push(_id);
  }
  check("seeded an HR user, a role and two applicants", appIds.length === 2);

  browser = await launch();
  const page = await newPage(browser);

  section("Sign in at /hr as an HR-only user");
  await page.goto(BASE + "/hr", { waitUntil: "networkidle2" });
  check("/hr opens the HR sign-in", /panel=hr/.test(page.url()) || /HR/i.test(await page.evaluate(() => document.body.innerText)), page.url());
  await page.type("#email", hrUser.email);
  await page.type("#password", hrUser.password);
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle2" }).catch(() => {}), page.click("button[type=submit]")]);
  check("signed in to the HR dashboard", new URL(page.url()).pathname === "/admin", page.url());

  section("Sidebar = hiring flow");
  const nav = await page.evaluate(() =>
    [...document.querySelectorAll("aside nav[aria-label='Admin'] a[href^='/admin']")].map((a) => ({ href: a.getAttribute("href"), text: a.textContent.trim().replace(/\s+/g, " ") }))
  );
  const hrefs = [...new Set(nav.map((n) => n.href))];
  console.log("   sidebar:", hrefs.join("  "));
  const order = ["/admin/careers", "/admin/applications", "/admin/ai-interviews/schedule", "/admin/bookings", "/admin/email-logs"].map((h) => hrefs.indexOf(h));
  check("sidebar follows the hiring steps (openings → applications → AI → round 2 → emails)", order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), JSON.stringify(order));
  for (const bad of ["/admin/leads", "/admin/users", "/admin/settings", "/admin/blog", "/admin/home"]) {
    check(`sidebar hides ${bad}`, !hrefs.includes(bad));
  }

  section("Every sidebar page, desktop and phone");
  const seen = new Set();
  const queue = hrefs.map((h) => ({ path: h, from: "sidebar" }));
  queue.push({ path: `/admin/applications/${appIds[0]}`, from: "seed" });
  const toVisit = [];
  for (const q of queue) if (!seen.has(q.path)) (seen.add(q.path), toVisit.push(q));

  for (const q of toVisit) {
    for (const phone of [false, true]) {
      const r = await inspect(page, q.path, { phone });
      r.from = q.from;
      report.push(r);
      await page.screenshot({ path: `${SHOTS}/${shotName(q.path, phone)}`, fullPage: true }).catch(() => {});
      const tag = `${phone ? "[phone]" : "[desk] "} ${q.path}`;
      check(`${tag} loads (200)`, r.status === 200, `status ${r.status}`);
      check(`${tag} no console/request errors`, r.errors.length === 0, r.errors.slice(0, 3).join(" | "));
      check(`${tag} has one heading`, r.h1s.length === 1, JSON.stringify(r.h1s));
      check(`${tag} no sideways scroll`, r.overflow <= 1, `${r.overflow}px`);
      check(`${tag} nothing cut off`, r.clipped.length === 0, r.clipped.join(" | "));
      check(`${tag} reachable by HR (no "no access")`, !r.noAccess, r.url);
      if (r.ms > SLOW_MS) console.log(`   ! slow: ${q.path} ${r.ms}ms`);
      if (!phone) for (const l of r.links) {
        const p = l.split("#")[0];
        if (!seen.has(p) && !/\/(export|resume|report\.pdf|recording|excel)(\/|$|\?)|\/api\//.test(p)) {
          seen.add(p);
          toVisit.push({ path: p, from: q.path });
        }
      }
    }
    if (toVisit.length > 90) break;
  }

  section("Admin-only pages are refused to HR");
  for (const p of ["/admin/users", "/admin/settings", "/admin/settings/api-keys", "/admin/leads", "/admin/blog", "/admin/migration"]) {
    await page.goto(BASE + p, { waitUntil: "networkidle2" });
    const u = new URL(page.url());
    const t = await page.evaluate(() => document.body.innerText);
    check(`${p} refused`, u.pathname !== p || /access/i.test(t), u.pathname);
  }
} catch (e) {
  check("suite ran without throwing", false, e.stack?.split("\n").slice(0, 3).join(" "));
} finally {
  // Report: slowest pages and every distinct problem.
  const slow = [...report].filter((r) => !r.phone).sort((a, b) => b.ms - a.ms).slice(0, 8);
  console.log("\n## Slowest pages (desktop)");
  for (const r of slow) console.log(`   ${String(r.ms).padStart(6)}ms  ${r.path}`);
  const unnamed = report.filter((r) => !r.phone && r.unnamed > 0);
  if (unnamed.length) {
    console.log("\n## Buttons/links without a readable name");
    for (const r of unnamed) console.log(`   ${r.unnamed}  ${r.path}`);
  }
  await browser?.close().catch(() => {});
  await db.collection("adminUsers").deleteMany({ email: hrUser.email }).catch(() => {});
  await db.collection("careers").deleteMany({ _id: slug }).catch(() => {});
  await db.collection("applications").deleteMany({ _id: { $in: appIds } }).catch(() => {});
  await client.close();
  summary();
}
