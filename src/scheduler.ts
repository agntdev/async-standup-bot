import type { Bot } from "grammy";
import type { Ctx } from "./bot.js";
import {
  getTeam,
  listMembers,
  getTemplate,
  getRun,
  saveRun,
  listResponses,
  getResponse,
  saveDigest,
  getDigest,
  getUserTimezone,
  isBlocked,
  todayDateStr,
  type TeamData,
  type StandupRunData,
  type DigestData,
} from "./data.js";
import { getStore } from "./store.js";

let intervalId: ReturnType<typeof setInterval> | null = null;

function getRunDateStr(team: TeamData): string {
  const now = new Date();
  const day = now.getUTCDay();

  if (team.scheduleDays.includes(day)) {
    const [h, m] = team.runTime.split(":").map(Number);
    const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    const runMinutes = h * 60 + m;
    if (nowMinutes >= runMinutes) {
      return todayDateStr();
    }
  }

  return todayDateStr();
}

async function startStandupRun(bot: Bot<Ctx>, team: TeamData): Promise<StandupRunData | null> {
  const date = getRunDateStr(team);
  const existing = await getRun(team.id, date);
  if (existing) return existing;

  const runTime = team.runTime;
  const cutoffTime = Math.floor(Date.now() / 1000) + team.cutoffWindowMinutes * 60;

  const run: StandupRunData = {
    teamId: team.id,
    date,
    runTime,
    cutoffTime,
    nudgedMembers: [],
    digestPostId: null,
    status: "active",
  };
  await saveRun(run);

  const members = await listMembers(team.id);
  const template = await getTemplate(team.id);

  for (const member of members) {
    if (member.status !== "active") continue;
    const tz = member.timezone ?? (await getUserTimezone(member.telegramId));
    const tzLabel = tz ? ` (${tz})` : "";
    const qs = template.questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
    try {
      await bot.api.sendMessage(
        member.telegramId,
        `📋 Daily standup for ${team.name}${tzLabel}\n\n${qs}\n\nReply to each question in order. Use /skip or /off if you can't participate today.`,
      );
    } catch {
      // member may have blocked the bot
    }
  }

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

    const ownerTz = await getUserTimezone(team.ownerId);
    const now = new Date();
    let localDay: number;
    let localHour: number;
    let localMin: number;

    if (ownerTz) {
      try {
        const fmt = new Intl.DateTimeFormat("en-US", {
          timeZone: ownerTz,
          weekday: "short",
          hour: "numeric",
          minute: "numeric",
          hourCycle: "h23",
        });
        const parts = fmt.formatToParts(now);
        const partMap: Record<string, string> = {};
        for (const p of parts) {
          if (p.type !== "literal") partMap[p.type] = p.value;
        }
        const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        localDay = dayNames.indexOf(partMap["weekday"] ?? "");
        localHour = Number(partMap["hour"]) || 0;
        localMin = Number(partMap["minute"]) || 0;
      } catch {
        localDay = now.getUTCDay();
        localHour = now.getUTCHours();
        localMin = now.getUTCMinutes();
      }
    } else {
      localDay = now.getUTCDay();
      localHour = now.getUTCHours();
      localMin = now.getUTCMinutes();
    }

    if (localDay < 0 || !team.scheduleDays.includes(localDay)) continue;

    const [h, m] = team.runTime.split(":").map(Number);
    const nowTotal = localHour * 60 + localMin;
    const runTotal = h * 60 + m;

    if (nowTotal < runTotal) continue;

    const date = todayDateStr();
    let run = await getRun(team.id, date);

    if (!run) {
      const created = await startStandupRun(bot, team);
      if (!created) continue;
      run = created;
    }

    if (run.status !== "active") continue;

    const nowUnix = Math.floor(Date.now() / 1000);

    if (nowUnix >= run.cutoffTime) {
      await finalizeDigest(bot, team, run);
      continue;
    }

    const members = await listMembers(team.id);
    const activeMembers = members.filter((m) => m.status === "active");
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
  run.status = "completed";
  await saveRun(run);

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
      // channel post may fail
    }
  }

  await saveDigest(digest);
}

async function tick(bot: Bot<Ctx>): Promise<void> {
  try {
    await processActiveRuns(bot);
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