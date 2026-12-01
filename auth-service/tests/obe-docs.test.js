// Keeps docs/obe/09-api-reference.md in step with the OBE routers: every OBE
// route must be documented and every documented route must exist.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

async function registeredRoutes() {
  const routes = new Set();
  for (const file of ["../src/obe-governance-router.js", "../src/academic-router.js"]) {
    const source = await read(file);
    for (const [, method, path] of source.matchAll(/router\.(get|post|put|delete)\(\s*"([^"]+)"/g))
      if (path.includes("/obe")) routes.add(`${method.toUpperCase()} ${path}`);
  }
  return routes;
}

async function documentedRoutes() {
  const doc = await read("../../docs/obe/09-api-reference.md");
  const routerPart = doc.split("## Agent service")[0];
  const routes = new Set();
  for (const [, method, path] of routerPart.matchAll(/^\| `(GET|POST|PUT|DELETE)` \| `([^`]+)` \|/gm))
    routes.add(`${method} ${path.replace(/\\\|/g, "|")}`);
  return routes;
}

test("OBE API reference documents exactly the registered OBE routes", async () => {
  const [registered, documented] = await Promise.all([registeredRoutes(), documentedRoutes()]);
  assert.ok(registered.size >= 38, `expected the OBE routers to be found, got ${registered.size}`);
  assert.deepEqual([...registered].filter((route) => !documented.has(route)).sort(), [], "routes missing from docs/obe/09-api-reference.md");
  assert.deepEqual([...documented].filter((route) => !registered.has(route)).sort(), [], "documented routes that do not exist");
});

test("OBE module docs reference source files that exist", async () => {
  const docs = ["README", "01-program-setup", "02-course-specification", "03-course-file", "04-attainment-calculation", "05-quality-records", "06-program-reports", "07-ai-review", "08-security-and-guardrails", "09-api-reference"];
  const missing = [];
  for (const name of docs) {
    const text = await read(`../../docs/obe/${name}.md`);
    for (const [, path] of text.matchAll(/`((?:auth-service|frontend|obe-agent-service)\/[A-Za-z0-9_./-]+\.(?:js|jsx|py))`/g)) {
      try { await read(`../../${path}`); } catch { missing.push(`${name}: ${path}`); }
    }
  }
  assert.deepEqual(missing, []);
});
