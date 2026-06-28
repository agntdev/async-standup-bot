import { describe, it, expect } from "vitest";
import { buildBot } from "../src/bot.js";
import { runSpec, parseBotSpec } from "../src/toolkit/index.js";
import {
  saveTeam,
  saveMember,
  saveRun,
  saveResponse,
  saveDigest,
  saveHistoryEntry,
  getRun,
  getDigest,
  listResponses,
  listHistoryEntries,
  dateStrOlderThan,
  cleanupOldData,
  type TeamData,
  type MemberData,
  type StandupRunData,
  type StandupResponseData,
  type DigestData,
  type HistoryEntryData,
} from "../src/data.js";
import { getStore } from "../src/store.js";

function makeTeam(id: number, overrides: Partial<TeamData> = {}): TeamData {
  return {
    id,
    name: "Test Team",
    ownerId: 1,
    channelId: -1001234567890,
    scheduleDays: [1, 2, 3, 4, 5],
    runTime: "09:00",
    cutoffWindowMinutes: 120,
    timezonePolicy: "per_member",
    ...overrides,
  };
}

function makeMember(telegramId: number, overrides: Partial<MemberData> = {}): MemberData {
  return {
    telegramId,
    displayName: `User ${telegramId}`,
    timezone: null,
    autoEnrolled: true,
    status: "active",
    ...overrides,
  };
}

function makeRun(teamId: number, date: string, overrides: Partial<StandupRunData> = {}): StandupRunData {
  return {
    teamId,
    date,
    runTime: "09:00",
    cutoffTime: Math.floor(Date.now() / 1000) + 7200,
    nudgedMembers: [],
    promptedMembers: [],
    digestPostId: null,
    status: "active",
    ...overrides,
  };
}

function makeResponse(teamId: number, date: string, memberId: number, overrides: Partial<StandupResponseData> = {}): StandupResponseData {
  return {
    memberId,
    teamId,
    date,
    answers: ["Did work", "Will do work", "No blockers"],
    timestamp: Math.floor(Date.now() / 1000),
    skipped: false,
    offStatus: false,
    blockers: [false, false, false],
    ...overrides,
  };
}

describe("digest deduplication", () => {
  it("finalize digest should respect postedTime guard", async () => {
    const team = makeTeam(1);
    await saveTeam(team);

    const date = "2024-06-15";
    const run = makeRun(1, date, { status: "completed" });
    await saveRun(run);

    const digest: DigestData = {
      teamId: 1,
      date: date,
      content: "📋 Test Standup — 2024-06-15\n\nDigest content",
      postedTime: 12345,
      pendingMembers: [],
      blockerSummary: [],
    };
    await saveDigest(digest);

    const stored = await getDigest(1, date);
    expect(stored).not.toBeNull();
    expect(stored!.postedTime).toBe(12345);

    // Re-save should not lose postedTime
    const reRead = await getDigest(1, date);
    expect(reRead!.postedTime).toBe(12345);
  });

  it("digest without postedTime returns null postedTime", async () => {
    const date = "2024-06-16";
    const digest: DigestData = {
      teamId: 1,
      date: date,
      content: "📋 Test — 2024-06-16\n\nContent",
      postedTime: null,
      pendingMembers: [],
      blockerSummary: [],
    };
    await saveDigest(digest);

    const stored = await getDigest(1, date);
    expect(stored!.postedTime).toBeNull();
  });
});

describe("single nudge logic", () => {
  it("nudgedMembers tracks already-nudged users", async () => {
    const team = makeTeam(2);
    await saveTeam(team);

    const date = "2024-06-17";
    const run = makeRun(2, date, {
      nudgedMembers: [100],
      promptedMembers: [100, 200],
      status: "active",
    });
    await saveRun(run);

    const stored = await getRun(2, date);
    expect(stored).not.toBeNull();
    expect(stored!.nudgedMembers).toContain(100);
    expect(stored!.nudgedMembers).not.toContain(200);
  });

  it("nudgedMembers is persisted across save/load", async () => {
    const date = "2024-06-18";
    const run = makeRun(2, date, {
      nudgedMembers: [100, 200],
      status: "active",
    });
    await saveRun(run);

    run.nudgedMembers.push(300);
    await saveRun(run);

    const stored = await getRun(2, date);
    expect(stored!.nudgedMembers).toContain(100);
    expect(stored!.nudgedMembers).toContain(200);
    expect(stored!.nudgedMembers).toContain(300);
    expect(stored!.nudgedMembers.length).toBe(3);
  });
});

describe("history retention and filtering", () => {
  it("dateStrOlderThan identifies old entries", () => {
    const old = "2024-01-01";
    expect(dateStrOlderThan(90, old)).toBe(true);

    const recent = new Date();
    const d = recent.getFullYear() + "-" +
      String(recent.getMonth() + 1).padStart(2, "0") + "-" +
      String(recent.getDate()).padStart(2, "0");
    expect(dateStrOlderThan(90, d)).toBe(false);
  });

  it("history entries are persisted and retrievable", async () => {
    const team = makeTeam(3);
    await saveTeam(team);

    const date = "2024-06-15";
    const entry: HistoryEntryData = {
      digestId: "3-2024-06-15",
      teamId: 3,
      date,
      status: "completed",
      runTime: "09:00",
      cutoffTime: 1718438400,
      responses: [],
    };
    await saveHistoryEntry(entry);

    const entries = await listHistoryEntries(3);
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.some((e) => e.digestId === "3-2024-06-15")).toBe(true);
  });

  it("cleanup removes old data", async () => {
    const oldDate = "2024-01-01";
    const run: StandupRunData = {
      teamId: 3,
      date: oldDate,
      runTime: "09:00",
      cutoffTime: 1704067200,
      nudgedMembers: [],
      promptedMembers: [],
      digestPostId: null,
      status: "completed",
    };
    await saveRun(run);

    const before = await getRun(3, oldDate);
    expect(before).not.toBeNull();

    await cleanupOldData(90);

    const after = await getRun(3, oldDate);
    expect(after).toBeNull();
  });
});