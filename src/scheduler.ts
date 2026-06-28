import type { Bot } from "grammy";
import type { Ctx } from "./bot.js";
import {
  getTeam,
  listMembers,
  getTemplate,
  getRun,
  saveRun,
  listRuns,
  listResponses,
  getResponse,
  saveDigest,
  getDigest,
  getUserTimezone,
  isBlocked,
  todayDateStr,
  computeLocalTime,
  computeLatestRunEpoch,
  cleanupOldData,
  saveHistoryEntry,
  type TeamData,
  type StandupRunData,
  type DigestData,
  type HistoryEntryData,
} from "./data.js";
import { getStore } from "./store.js";

let intervalId: ReturnType<typeof setInterval> | null = null;

async function sendPromptToMember(
  bot: Bot<Ctx>,
  team: TeamData,
  member: { telegramId: number; timezone: string | null },
  template: { questions: string[] },
  precomputedTz?: string | null,
): Promise<boolean> {
  const tz = precomputedTz !== undefined ? precomputedTz : (member.timezone ?? (await getUserTimezone(member.telegramId)));
  const tzLabel = tz ? ` (${tz})` : "";
  const qs = template.questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
  try {
    await bot.api.sendMessage(
      member.telegramId,
      `📋 Daily standup for ${team.name}${tzLabel}\n\n${qs}\n\nReply to each question in order. Use /skip or /off if you can't participate today.`,
      {
        reply_markup: {
          inline_keyboard: [[{ text: "🚨 Mark as Blocker", callback_data: "mark_blocker" }]],
        },
      },
    );
    return true;
  } catch {
    return false;
  }
}

async function startStandupRun(bot: Bot<Ctx>, team: TeamData, date: string): Promise<StandupRunData | null> {
  const existing = await getRun(team.id, date);
  if (existing) return existing;

  const runTime = team.runTime;
  const latestEpoch = await computeLatestRunEpoch(
    team.id,
    runTime,
    date,
    team.timezonePolicy,
    team.ownerId,
  );
  const cutoffTime = latestEpoch > 0
    ? latestEpoch + team.cutoffWindowMinutes * 60
    : Math.floor(Date.now() / 1000) + team.cutoffWindowMinutes * 60;

  const run: StandupRunData = {
    teamId: team.id,
    date,
    runTime,
    cutoffTime,
    nudgedMembers: [],
    promptedMembers: [],
    digestPostId: null,
    status: "active",
  };
  await saveRun(run);
  return run;
}

async function processActiveRuns(bot: Bot<Ctx>): Promise<void> {
  const s = getStore();
  const teamKeys = await s.keys("team:*");

  for (const key of teamKeys) {
    const teamIdStr = key.slice("team:".length);
    const teamId = Number(teamIdStr);
    if (isNaN(teamId)) continue;

    const team = await getTeam(teamId);
    if (!team || team.scheduleDays.length === 0) continue;

    const members = await listMembers(team.id);
    const activeMembers = members.filter((m) => m.status === "active");

    const now = new Date();
    let anyMemberDue = false;
    const teamWideTz = team.timezonePolicy === "team_wide"
      ? (await getUserTimezone(team.ownerId)) ?? null
      : null;

    let refTz: string | null = teamWideTz;
    if (!refTz) {
      for (const member of activeMembers) {
        const tz = member.timezone ?? (await getUserTimezone(member.telegramId));
        if (tz) { refTz = tz; break; }
      }
    }

    const date = todayDateStr(refTz);
    const [h, m] = team.runTime.split(":").map(Number);
    const runTotal = h * 60 + m;

    let run = await getRun(team.id, date);

    for (const member of activeMembers) {
      const tz = teamWideTz ?? member.timezone ?? (await getUserTimezone(member.telegramId));
      const { day, hour, minute } = computeLocalTime(tz, now);

      if (!team.scheduleDays.includes(day)) continue;

      const localTotal = hour * 60 + minute;
      if (localTotal < runTotal) continue;

      anyMemberDue = true;

      if (!run) {
        run = await startStandupRun(bot, team, date);
        if (!run) continue;
      }

      if (run.status !== "active") continue;

      if (!run.promptedMembers.includes(member.telegramId)) {
        const template = await getTemplate(team.id);
        const sent = await sendPromptToMember(bot, team, member, template, tz);
        run.promptedMembers.push(member.telegramId);
        await saveRun(run);
      }
    }

    if (!run || !anyMemberDue || run.promptedMembers.length === 0) continue;

    if (run.status !== "active") continue;

    const nowUnix = Math.floor(Date.now() / 1000);

    if (nowUnix >= run.cutoffTime) {
      run.status = "cutoff";
      await saveRun(run);
      await finalizeDigest(bot, team, run);
      continue;
    }

    const allResponded = await checkAllResponded(team.id, date, activeMembers);

    if (allResponded) {
      await finalizeDigest(bot, team, run);
      continue;
    }

    const nudgeTime = run.cutoffTime - team.cutoffWindowMinutes * 60 * 0.5;
    if (nowUnix >= nudgeTime) {
      for (const member of activeMembers) {
        if (run.nudgedMembers.includes(member.telegramId)) continue;
        const resp = await getResponse(team.id, date, member.telegramId);
        if (resp && (resp.skipped || resp.offStatus || resp.answers.every((a) => a !== ""))) continue;
        try {
          await bot.api.sendMessage(
            member.telegramId,
            `⏰ Reminder: the ${team.name} standup is still open. Please submit your answers or use /skip or /off.`,
          );
        } catch {
          // ignore
        }
        run.nudgedMembers.push(member.telegramId);
      }
      await saveRun(run);
    }
  }
}

async function checkAllResponded(teamId: number, date: string, members: { telegramId: number; status: string }[]): Promise<boolean> {
  for (const member of members) {
    if (member.status !== "active") continue;
    const resp = await getResponse(teamId, date, member.telegramId);
    if (!resp) return false;
    if (!resp.skipped && !resp.offStatus) {
      if (resp.answers.some((a) => a === "")) return false;
    }
  }
  return true;
}

async function finalizeDigest(bot: Bot<Ctx>, team: TeamData, run: StandupRunData): Promise<void> {
  if (run.status === "active") {
    run.status = "completed";
    await saveRun(run);
  }

  const existingDigest = await getDigest(team.id, run.date);
  if (existingDigest && existingDigest.postedTime) return;

  const members = await listMembers(team.id);
  const responses = await listResponses(team.id, run.date);
  const template = await getTemplate(team.id);

  const blockerKeywords = template.blockerKeywords;

  let text = `📋 ${team.name} Standup — ${run.date}\n\n`;
  const blockerLines: string[] = [];
  const pending: number[] = [];

  for (const member of members) {
    if (member.status !== "active") continue;
    const resp = responses.find((r) => r.memberId === member.telegramId);
    if (!resp || (resp.answers.every((a) => a === "") && !resp.skipped && !resp.offStatus)) {
      pending.push(member.telegramId);
      continue;
    }
    const name = member.displayName;
    if (resp.skipped) {
      text += `⏭️ ${name}: Skipped\n`;
    } else if (resp.offStatus) {
      text += `🔕 ${name}: Unavailable\n`;
    } else {
      text += `👤 ${name}:\n`;
      for (let i = 0; i < resp.answers.length; i++) {
        const a = resp.answers[i];
        if (!a) continue;
        const q = template.questions[i] ?? `Q${i + 1}`;
        const isBlocker = resp.blockers[i] || isBlocked(a, blockerKeywords);
        text += `  ${i + 1}. ${q}: ${a}${isBlocker ? " 🚨 BLOCKER" : ""}\n`;
        if (isBlocker) {
          blockerLines.push(`${name}: "${a}"`);
        }
      }
    }
  }

  if (blockerLines.length > 0) {
    text = text.replace("📋", "🚨");
    text += `\n🚨 Blockers flagged:\n`;
    for (const bl of blockerLines) {
      text += `  • ${bl}\n`;
    }
  }

  if (pending.length > 0) {
    text += `\n⏳ No response: ${pending.length} member(s)\n`;
  }

  const digest: DigestData = {
    teamId: team.id,
    date: run.date,
    content: text,
    postedTime: null,
    pendingMembers: pending,
    blockerSummary: blockerLines,
  };

  if (team.channelId && team.channelId !== 0) {
    try {
      const msg = await bot.api.sendMessage(team.channelId, text);
      digest.postedTime = Math.floor(Date.now() / 1000);
      run.digestPostId = msg.message_id;
      await saveRun(run);
    } catch {
      run.digestPostId = null;
      await saveRun(run);
    }
  }

  await saveDigest(digest);

  const historyEntry: HistoryEntryData = {
    digestId: `${team.id}-${run.date}`,
    teamId: team.id,
    date: run.date,
    status: run.status,
    runTime: run.runTime,
    cutoffTime: run.cutoffTime,
    responses,
  };
  await saveHistoryEntry(historyEntry);
}

let lastCleanupDay = 0;

async function runCleanup(): Promise<void> {
  const now = new Date();
  const today = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  if (today === lastCleanupDay) return;
  lastCleanupDay = today;
  try {
    await cleanupOldData(90);
  } catch {
    // cleanup should never kill the interval
  }
}

async function retryPendingDigests(bot: Bot<Ctx>): Promise<void> {
  const s = getStore();
  const teamKeys = await s.keys("team:*");

  for (const key of teamKeys) {
    const teamIdStr = key.slice("team:".length);
    const teamId = Number(teamIdStr);
    if (isNaN(teamId)) continue;

    const team = await getTeam(teamId);
    if (!team || !team.channelId) continue;

    const runs = await listRuns(teamId);
    for (const run of runs) {
      if (run.digestPostId !== null) continue;
      if (run.status !== "completed" && run.status !== "cutoff") continue;

      const digest = await getDigest(teamId, run.date);
      if (!digest || digest.postedTime) continue;

      try {
        const msg = await bot.api.sendMessage(team.channelId, digest.content);
        digest.postedTime = Math.floor(Date.now() / 1000);
        run.digestPostId = msg.message_id;
        await saveRun(run);
        await saveDigest(digest);
      } catch {
        // Retry on next tick
      }
    }
  }
}

async function tick(bot: Bot<Ctx>): Promise<void> {
  try {
    await runCleanup();
    await processActiveRuns(bot);
    await retryPendingDigests(bot);
  } catch {
    // scheduler errors should never kill the interval
  }
}

export function startScheduler(bot: Bot<Ctx>): void {
  if (intervalId) return;
  intervalId = setInterval(() => {
    void tick(bot);
  }, 60_000);
  void tick(bot);
}

export function stopScheduler(): void {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}