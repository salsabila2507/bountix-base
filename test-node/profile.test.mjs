import test from "node:test";
import assert from "node:assert/strict";
import { parseSkills } from "../lib/profile.ts";

test("parseSkills drops duplicate skills, case-insensitively, keeping first spelling", () => {
  assert.deepEqual(parseSkills("React, react, React, TypeScript"), [
    "React",
    "TypeScript",
  ]);
});

test("duplicates do not eat the 12-skill cap", () => {
  const input = `${Array(12).fill("React").join(",")}, TypeScript, Go`;
  assert.deepEqual(parseSkills(input), ["React", "TypeScript", "Go"]);
});

test("parseSkills still trims, drops empties, and caps at 12 distinct skills", () => {
  assert.deepEqual(parseSkills("  , Go ,, Rust "), ["Go", "Rust"]);
  const many = Array.from({ length: 15 }, (_, i) => `skill${i}`).join(",");
  assert.equal(parseSkills(many).length, 12);
});
