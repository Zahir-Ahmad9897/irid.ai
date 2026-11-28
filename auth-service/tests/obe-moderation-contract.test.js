import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("moderation derives the preparer from the saved revision and enforces distinct roles", async () => {
  const source = await readFile(new URL("../src/obe-governance-router.js", import.meta.url), "utf8");
  assert.match(source, /SELECT revision,updated_by FROM obe_course_files/);
  assert.match(source, /req\.actor\.user\.id===file\.updated_by/);
  assert.match(source, /One person cannot fill multiple moderation roles/);
  assert.doesNotMatch(source, /req\.actor\.user\.id===req\.body\?\.preparedBy/);
});

test("course approval requires two approved moderation roles and reviewers", async () => {
  const source = await readFile(new URL("../src/academic-router.js", import.meta.url), "utf8");
  assert.match(source, /COUNT\(DISTINCT reviewer_role\)::int roles/);
  assert.match(source, /COUNT\(DISTINCT moderated_by\)::int reviewers/);
  assert.match(source, /moderation\.rows\[0\]\.roles < 2/);
});
