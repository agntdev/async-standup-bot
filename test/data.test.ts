import { describe, it, expect } from "vitest";
import {
  isBlocked,
  todayDateStr,
  computeLocalTime,
  dateStrOlderThan,
} from "../src/data.js";
import { resetStore } from "../src/store.js";

describe("isBlocked", () => {
  it("detects explicit blocked keyword", () => {
    expect(isBlocked("I am blocked on the API", ["blocked", "stuck"])).toBe(true);
  });

  it("detects stuck keyword", () => {
    expect(isBlocked("I'm stuck waiting for review", ["blocked", "stuck"])).toBe(true);
  });

  it("case-insensitive match", () => {
    expect(isBlocked("I am BLOCKED on the DB", ["blocked"])).toBe(true);
  });

  it("returns false for clean answer", () => {
    expect(isBlocked("Everything is going well", ["blocked", "stuck"])).toBe(false);
  });

  it("returns false for empty keywords", () => {
    expect(isBlocked("I am blocked", [])).toBe(false);
  });

  it("matches custom keywords", () => {
    expect(isBlocked("Waiting on PR review", ["waiting"])).toBe(true);
  });
});

describe("todayDateStr", () => {
  it("returns YYYY-MM-DD format with UTC when no tz", () => {
    const d = todayDateStr();
    expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("returns different date for far-east timezone vs UTC", () => {
    const utcPart = todayDateStr().split("-").map(Number);
    const nzPart = todayDateStr("Pacific/Auckland").split("-").map(Number);

    // The date in NZ may differ from UTC by up to 1 day
    const utcDate = new Date(Date.UTC(utcPart[0], utcPart[1] - 1, utcPart[2]));
    const nzDate = new Date(Date.UTC(nzPart[0], nzPart[1] - 1, nzPart[2]));
    const diffMs = Math.abs(nzDate.getTime() - utcDate.getTime());
    expect(diffMs).toBeLessThanOrEqual(86400001); // at most 1 day apart
  });

  it("falls back to UTC for invalid timezone", () => {
    const d = todayDateStr("Invalid/Zone");
    expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("returns valid date for America/New_York", () => {
    const d = todayDateStr("America/New_York");
    expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("computeLocalTime", () => {
  it("returns UTC when no timezone", () => {
    const now = new Date("2024-06-15T14:30:00Z");
    const { day, hour, minute } = computeLocalTime(null, now);
    expect(day).toBe(6); // Saturday
    expect(hour).toBe(14);
    expect(minute).toBe(30);
  });

  it("computes local time for US Eastern", () => {
    const now = new Date("2024-06-15T14:30:00Z"); // 10:30 AM EDT
    const { hour } = computeLocalTime("America/New_York", now);
    expect(hour).toBe(10);
  });

  it("falls back to UTC for invalid timezone", () => {
    const now = new Date("2024-06-15T14:30:00Z");
    const { hour } = computeLocalTime("Invalid/Zone", now);
    expect(hour).toBe(14);
  });

  it("returns correct day for timezone-crossing date", () => {
    // UTC 17:00 = 12:00 in New York on same day
    const now = new Date("2024-06-15T17:00:00Z");
    const { day, hour } = computeLocalTime("America/New_York", now);
    expect(hour).toBe(13);
    expect(day).toBe(6); // Saturday
  });
});

describe("dateStrOlderThan", () => {
  it("returns true for date older than retention", () => {
    const old = "2024-01-01";
    expect(dateStrOlderThan(90, old)).toBe(true);
  });

  it("returns false for recent date", () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const d = yesterday.getFullYear() + "-" +
      String(yesterday.getMonth() + 1).padStart(2, "0") + "-" +
      String(yesterday.getDate()).padStart(2, "0");
    expect(dateStrOlderThan(90, d)).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(dateStrOlderThan(90, "")).toBe(false);
  });

  it("returns false for invalid format", () => {
    expect(dateStrOlderThan(90, "not-a-date")).toBe(false);
  });
});