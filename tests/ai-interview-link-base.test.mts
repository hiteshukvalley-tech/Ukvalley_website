// Which address candidates' AI interview links use (src/lib/ai-interview/interview-base.ts). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickInterviewBase } from "../src/lib/ai-interview/interview-base.ts";

const site = { siteUrl: "https://ukvalley.com", apiUrl: "https://ukvalley.com" };

test("interview link: no override uses the site address", () => {
  assert.deepEqual(pickInterviewBase({ ...site, override: "", nodeEnv: "production" }), { base: "https://ukvalley.com" });
});

test("interview link: this site (www or not) is accepted, trailing slash removed", () => {
  assert.equal(pickInterviewBase({ ...site, override: "https://www.ukvalley.com/", nodeEnv: "production" }).base, "https://www.ukvalley.com");
  assert.equal(pickInterviewBase({ ...site, override: "https://ukvalley.com", nodeEnv: "production" }).base, "https://ukvalley.com");
});

test("interview link: localhost works on a developer's computer, never on a production server", () => {
  assert.equal(pickInterviewBase({ ...site, override: "http://localhost:3000", nodeEnv: "development" }).base, "http://localhost:3000");
  const live = pickInterviewBase({ ...site, override: "http://localhost:3000", nodeEnv: "production" });
  assert.equal(live.base, "https://ukvalley.com");
  assert.match(live.ignored ?? "", /localhost/);
});

test("interview link: another domain (e.g. the uat host now serving a different site) is refused", () => {
  const r = pickInterviewBase({ ...site, override: "https://uat.ukvalley.com", nodeEnv: "production" });
  assert.equal(r.base, "https://ukvalley.com");
  assert.ok(r.ignored);
  assert.equal(pickInterviewBase({ ...site, override: "https://evil.example", nodeEnv: "production" }).base, "https://ukvalley.com");
  assert.equal(pickInterviewBase({ ...site, override: "not a url", nodeEnv: "production" }).base, "https://ukvalley.com");
});

test("interview link: Render's own address is accepted", () => {
  assert.equal(pickInterviewBase({ ...site, override: "https://ukvalley.onrender.com", renderHost: "ukvalley.onrender.com", nodeEnv: "production" }).base, "https://ukvalley.onrender.com");
});
