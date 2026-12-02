import { launch, login, newPage, BASE, sleep } from "./lib.mjs";
const b = await launch(); const p = await newPage(b); await login(p);
const reqs = new Map();
p.on("request", (r) => reqs.set(r, Date.now())); p.on("requestfinished", (r) => reqs.delete(r)); p.on("requestfailed", (r) => reqs.delete(r));
for (const path of ["/admin/pages/nope-123", "/admin/site/nope-123", "/admin/texts/nope-123", "/blog/nope-123", "/careers/nope-123", "/admin/home/hero"]) {
  const t0 = Date.now();
  const r = await p.goto(BASE + path, { waitUntil: "load", timeout: 20000 }).catch((e) => ({ status: () => "ERR " + e.message.slice(0, 60) }));
  await sleep(4000);
  const txt = await p.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 160));
  console.log(path, r.status(), Date.now() - t0, "ms | pending:", [...reqs.keys()].map((q) => q.url().replace(BASE, "")).slice(0, 5), "|", txt);
}
console.log("problems:", p.problems.slice(0, 8));
await b.close();
