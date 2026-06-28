import { describe, it, expect } from "vitest";
import { buildBot } from "../src/bot.js";
import { runSpecs, parseBotSpec } from "../src/toolkit/index.js";
import {
  saveTeam,
  saveMember,
  saveRun,
  type TeamData,
  type StandupRunData,
} from "../src/data.js";

let teamCounter = 1000;

async function setupActiveRun(userId: number): Promise<number> {
  const teamId = ++teamCounter;
  const ACTIVE_DATE = `2024-06-${String(teamId % 28 + 1).padStart(2, "0")}`;

  const team: TeamData = {
    id: teamId,
    name: "Blocker Team",
    ownerId: userId,
    channelId: null,
    scheduleDays: [1, 2, 3, 4, 5],
    runTime: "09:00",
    cutoffWindowMinutes: 120,
    timezonePolicy: "per_member",
  };
  await saveTeam(team);

  await saveMember(teamId, {
    telegramId: userId,
    displayName: "Test User",
    timezone: "UTC",
    autoEnrolled: true,
    status: "active",
  });

  const run: StandupRunData = {
    teamId,
    date: ACTIVE_DATE,
    runTime: "09:00",
    cutoffTime: Math.floor(Date.now() / 1000) + 7200,
    nudgedMembers: [],
    promptedMembers: [userId],
    digestPostId: null,
    status: "active",
  };
  await saveRun(run);

  return teamId;
}

describe("blocker detection in standup fill", () => {
  it("auto-detects blocker keyword in answer", async () => {
    const userId = 101;
    await setupActiveRun(userId);

    const spec = parseBotSpec({
      name: "standup fill with blocker keyword auto-detect",
      steps: [
        {
          send: { callback: "standup:fill", chatId: userId, userId },
          expect: [
            {
              method: "editMessageText",
              payload: { text: "Standup — Question 1 of 3:\n\nWhat did you accomplish yesterday?" },
            },
          ],
        },
        {
          send: { text: "I am blocked on the database migration", chatId: userId, userId },
          expect: [
            {
              method: "sendMessage",
              payload: { text: "Standup — Question 2 of 3:\n\nWhat are you working on today?" },
            },
          ],
        },
        {
          send: { text: "Continuing the API work", chatId: userId, userId },
          expect: [
            {
              method: "sendMessage",
              payload: { text: "Standup — Question 3 of 3:\n\nAny blockers or challenges?" },
            },
          ],
        },
        {
          send: { text: "No issues here", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
      ],
    });

    const suite = await runSpecs(() => buildBot("test-token"), [spec]);
    expect(suite.failed).toBe(0);

    const completionStep = suite.results[0].steps[3];
    expect(completionStep.ok).toBe(true);
    const completionCall = completionStep.captured.find(
      (c) => c.method === "sendMessage" && typeof c.payload.text === "string",
    );
    expect(completionCall).toBeDefined();
    expect(completionCall!.payload.text).toContain("🚨");
    expect(completionCall!.payload.text).toContain("I am blocked on the database migration");
  });

  it("manually mark a non-blocker answer as blocker via button", async () => {
    const userId = 102;
    await setupActiveRun(userId);

    const spec = parseBotSpec({
      name: "standup fill manual blocker marking",
      steps: [
        {
          send: { callback: "standup:fill", chatId: userId, userId },
          expect: [{ method: "editMessageText" }],
        },
        {
          send: { text: "Finished the login page", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { text: "Working on dashboard", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { text: "All good", chatId: userId, userId },
          expect: [
            {
              method: "sendMessage",
              payload: {
                text: "Your standup is complete:\n\n1. What did you accomplish yesterday?: Finished the login page\n\n2. What are you working on today?: Working on dashboard\n\n3. Any blockers or challenges?: All good\n\nTap below if an answer should be marked as a blocker:",
              },
            },
          ],
        },
        {
          send: { callback: "standup:block:1", chatId: userId, userId },
          expect: [{ method: "editMessageText" }],
        },
      ],
    });

    const suite = await runSpecs(() => buildBot("test-token"), [spec]);
    expect(suite.failed).toBe(0);

    const blockStep = suite.results[0].steps[4];
    expect(blockStep.ok).toBe(true);
    const blockCall = blockStep.captured.find(
      (c) => c.method === "editMessageText",
    );
    expect(blockCall).toBeDefined();
    expect(blockCall!.payload.text).toContain("🚨");
  });

  it("manual unblock removes blocker flag", async () => {
    const userId = 103;
    await setupActiveRun(userId);

    const spec = parseBotSpec({
      name: "standup fill manual unblock",
      steps: [
        {
          send: { callback: "standup:fill", chatId: userId, userId },
          expect: [{ method: "editMessageText" }],
        },
        {
          send: { text: "Did stuff", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { text: "More stuff", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { text: "I'm stuck on a config issue", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { callback: "standup:unblock:2", chatId: userId, userId },
          expect: [{ method: "editMessageText" }],
        },
      ],
    });

    const suite = await runSpecs(() => buildBot("test-token"), [spec]);
    expect(suite.failed).toBe(0);

    const unblockStep = suite.results[0].steps[4];
    expect(unblockStep.ok).toBe(true);
    const unblockCall = unblockStep.captured.find(
      (c) => c.method === "editMessageText",
    );
    expect(unblockCall).toBeDefined();
    const replyMarkup = unblockCall!.payload.reply_markup as { inline_keyboard: Array<Array<{ text: string }>> } | undefined;
    expect(replyMarkup).toBeDefined();
    const flatButtons = replyMarkup!.inline_keyboard.flat().map((b) => b.text);
    expect(flatButtons).toContain("🚨 Mark Q3 as blocker");
    expect(flatButtons).not.toContain("✅ Q3 is a blocker");
  });
});

describe("mark_blocker callback", () => {
  it("shows blocker toggle UI when active run exists", async () => {
    const userId = 200;
    await setupActiveRun(userId);

    const spec = parseBotSpec({
      name: "mark_blocker with answered standup",
      steps: [
        {
          send: { callback: "standup:fill", chatId: userId, userId },
          expect: [{ method: "editMessageText" }],
        },
        {
          send: { text: "Built login page", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { text: "Working on API", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { text: "Database migration is blocked by ops", chatId: userId, userId },
          expect: [{ method: "sendMessage" }],
        },
        {
          send: { callback: "mark_blocker", chatId: userId, userId },
          expect: [{ method: "editMessageText" }],
        },
      ],
    });

    const suite = await runSpecs(() => buildBot("test-token"), [spec]);
    expect(suite.failed).toBe(0);

    const markBlockerStep = suite.results[0].steps[4];
    expect(markBlockerStep.ok).toBe(true);
    const call = markBlockerStep.captured.find(
      (c) => c.method === "editMessageText",
    );
    expect(call).toBeDefined();
    expect(call!.payload.text).toContain("Your standup");
    expect(call!.payload.text).toContain("🚨");
    const replyMarkup = call!.payload.reply_markup as { inline_keyboard: Array<Array<{ text: string }>> } | undefined;
    expect(replyMarkup).toBeDefined();
    const flatButtons = replyMarkup!.inline_keyboard.flat().map((b) => b.text);
    expect(flatButtons.some((b) => b.includes("Q3") && b.includes("blocker"))).toBe(true);
  });

  it("shows prompt to fill standup first when no answers yet", async () => {
    const userId = 201;
    await setupActiveRun(userId);

    const spec = parseBotSpec({
      name: "mark_blocker without answers",
      steps: [
        {
          send: { callback: "mark_blocker", chatId: userId, userId },
          expect: [
            {
              method: "editMessageText",
              payload: { text: "Fill your standup first, then tap a question below to mark it as a blocker." },
            },
          ],
        },
      ],
    });

    const suite = await runSpecs(() => buildBot("test-token"), [spec]);
    expect(suite.failed).toBe(0);
  });
});