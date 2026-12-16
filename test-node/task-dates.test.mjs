import test from "node:test";
import assert from "node:assert/strict";
import { parseTaskDateTime } from "../lib/tasks.ts";

test("a nonexistent calendar day is rejected, not rolled into the next month", () => {
  // new Date("2026-02-30T10:00") silently becomes 2 March in JS, which would
  // move a raffle deadline two days later than the creator set.
  assert.equal(parseTaskDateTime("2026-02-30T10:00"), null);
  assert.equal(parseTaskDateTime("2026-04-31T10:00"), null);
  assert.equal(parseTaskDateTime("2026-02-29T10:00"), null); // 2026 is not a leap year
});

test("out-of-range time components are rejected, not rolled over", () => {
  assert.equal(parseTaskDateTime("2026-03-01T24:00"), null);
  assert.equal(parseTaskDateTime("2026-03-01T10:60"), null);
});

test("valid datetime-local values still parse", () => {
  assert.equal(
    parseTaskDateTime("2028-02-29T10:30"),
    new Date("2028-02-29T10:30").toISOString(),
  );
  assert.equal(
    parseTaskDateTime("2026-03-01T10:00:00.000Z"),
    "2026-03-01T10:00:00.000Z",
  );
  assert.equal(parseTaskDateTime("not a date"), null);
  assert.equal(parseTaskDateTime(""), null);
});
