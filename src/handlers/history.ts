import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  getTeam,
  listMembers,
  listDigests,
  listResponses,
  listHistoryEntries,
  type DigestData,
  type HistoryEntryData,
} from "../data.js";
import { getStore } from "../store.js";

registerMainMenuItem({ label: "📜 History", data: "history:show", order: 60 });

const composer = new Composer<Ctx>();

const backBtn = inlineButton("⬅️ Back to menu", "menu:main");
const backRow = inlineKeyboard([[backBtn]]);

async function findUserTeams(userId: number): Promise<number[]> {
  const s = getStore();
  const teamKeys = await s.keys("team:*");
  const teamIds: number[] = [];
  for (const key of teamKeys) {
    const teamIdStr = key.slice("team:".length);
    const teamId = Number(teamIdStr);
    if (isNaN(teamId)) continue;
    const members = await listMembers(teamId);
    if (members.some((m) => m.telegramId === userId)) {
      teamIds.push(teamId);
      continue;
    }
    const team = await getTeam(teamId);
    if (team && team.ownerId === userId) {
      teamIds.push(teamId);
    }
  }
  return teamIds;
}

async function formatDigestEntry(digest: DigestData): Promise<string> {
  if (digest.content) return digest.content;

  const responses = await listResponses(digest.teamId, digest.date);
  const members = await listMembers(digest.teamId);
  const memberMap = new Map(members.map((m) => [m.telegramId, m.displayName]));
  let text = `📅 ${digest.date}`;
  if (digest.blockerSummary.length > 0) {
    text += `\n🚨 Blockers: ${digest.blockerSummary.length}`;
  }
  if (digest.pendingMembers.length > 0) {
    text += `\n⏳ Pending: ${digest.pendingMembers.length}`;
  }
  for (const r of responses) {
    const name = memberMap.get(r.memberId) ?? "Member";
    if (r.skipped) {
      text += `\n• ${name}: Skipped`;
    } else if (r.offStatus) {
      text += `\n• ${name}: Off`;
    } else {
      text += `\n• ${name}:`;
      for (let i = 0; i < r.answers.length; i++) {
        if (r.answers[i]) {
          text += `\n  Q${i + 1}: ${r.answers[i]}${r.blockers[i] ? " 🚨" : ""}`;
        }
      }
    }
  }
  return text;
}

async function getAllDigests(userId: number): Promise<DigestData[]> {
  const teamIds = await findUserTeams(userId);
  const allDigests: DigestData[] = [];
  const seen = new Set<string>();
  for (const tid of teamIds) {
    const digests = await listDigests(tid);
    for (const d of digests) {
      const key = `${tid}:${d.date}`;
      if (!seen.has(key)) {
        seen.add(key);
        allDigests.push(d);
      }
    }
    const history = await listHistoryEntries(tid);
    const members = await listMembers(tid);
    const memberMap = new Map(members.map((m) => [m.telegramId, m.displayName]));
    for (const h of history) {
      const key = `${tid}:${h.date}`;
      if (!seen.has(key)) {
        seen.add(key);
        allDigests.push(historyEntryToDigest(h, memberMap));
      }
    }
  }
  allDigests.sort((a, b) => b.date.localeCompare(a.date));
  return allDigests;
}

function historyEntryToDigest(h: HistoryEntryData, memberMap: Map<number, string>): DigestData {
  const blockerLines: string[] = [];
  const pendingNames: string[] = [];
  let content = `📋 Standup — ${h.date}\n\n`;
  for (const r of h.responses) {
    const name = memberMap.get(r.memberId) ?? "Member";
    if (r.skipped) {
      content += `⏭️ ${name}: Skipped\n`;
    } else if (r.offStatus) {
      content += `🔕 ${name}: Unavailable\n`;
    } else if (r.answers.every((a) => a === "")) {
      pendingNames.push(name);
    } else {
      content += `👤 ${name}:\n`;
      for (let i = 0; i < r.answers.length; i++) {
        const a = r.answers[i];
        if (!a) continue;
        const isBlocker = r.blockers[i];
        content += `  Q${i + 1}: ${a}${isBlocker ? " 🚨 BLOCKER" : ""}\n`;
        if (isBlocker) blockerLines.push(`${name}: "${a}"`);
      }
    }
  }
  if (pendingNames.length > 0) {
    content += `\n⏳ No response: ${pendingNames.length} member(s)\n`;
  }
  if (blockerLines.length > 0) {
    content += `\n🚨 Blockers flagged:\n`;
    for (const bl of blockerLines) {
      content += `  • ${bl}\n`;
    }
  }
  return {
    teamId: h.teamId,
    date: h.date,
    content,
    postedTime: null,
    pendingMembers: [],
    blockerSummary: blockerLines,
  };
}

function filterByDateRange(digests: DigestData[], startDate: string, endDate: string): DigestData[] {
  return digests.filter((d) => d.date >= startDate && d.date <= endDate);
}

const historyMenu = inlineKeyboard([
  [inlineButton("🚨 Blockers Only", "history:blockers")],
  [inlineButton("📅 Date Range", "history:daterange")],
  [backBtn],
]);

const blockersMenu = inlineKeyboard([
  [inlineButton("📋 All History", "history:show")],
  [inlineButton("📅 Date Range", "history:daterange")],
  [backBtn],
]);

async function displayHistory(ctx: Ctx, digests: DigestData[], filterDesc: string): Promise<void> {
  const recent = digests.slice(0, 5);
  if (recent.length === 0) {
    const msg = filterDesc
      ? `No standup history found for ${filterDesc}.`
      : "No standup history yet. Standups that complete or reach cutoff appear here.";
    if (ctx.callbackQuery) {
      await ctx.editMessageText(msg, {
        reply_markup: backRow,
      });
    } else {
      await ctx.reply(msg, {
        reply_markup: backRow,
      });
    }
    return;
  }
  const lines: string[] = [];
  for (const d of recent) {
    const entry = await formatDigestEntry(d);
    lines.push(entry);
  }
  const text = filterDesc
    ? `📜 History (${filterDesc})\n\n${lines.join("\n\n---\n\n")}`
    : lines.join("\n\n---\n\n");
  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, { reply_markup: historyMenu });
  } else {
    await ctx.reply(text, { reply_markup: historyMenu });
  }
}

composer.command("history", async (ctx) => {
  const userId = ctx.from!.id;
  const allDigests = await getAllDigests(userId);
  if (allDigests.length === 0) {
    await ctx.reply("No standup history yet. Standups that complete or reach cutoff appear here.", {
      reply_markup: backRow,
    });
    return;
  }
  await displayHistory(ctx, allDigests, "");
});

composer.callbackQuery("history:show", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from!.id;
  const allDigests = await getAllDigests(userId);
  if (allDigests.length === 0) {
    await ctx.editMessageText("No standup history yet. Standups that complete or reach cutoff appear here.", {
      reply_markup: backRow,
    });
    return;
  }
  await displayHistory(ctx, allDigests, "");
});

composer.callbackQuery("history:blockers", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from!.id;
  const allDigests = await getAllDigests(userId);
  const blockers = allDigests.filter((d) => d.blockerSummary.length > 0);

  if (blockers.length === 0) {
    await ctx.editMessageText("No blocker reports in recent history.", {
      reply_markup: blockersMenu,
    });
    return;
  }
  await displayHistory(ctx, blockers, "blockers only");
});

composer.callbackQuery("history:daterange", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = "awaiting_date_start";
  await ctx.editMessageText(
    "Send the start date in YYYY-MM-DD format (e.g. 2024-01-01):",
    { reply_markup: backRow },
  );
});

composer.on("message:text").filter(
  (ctx) => ctx.session.step === "awaiting_date_start",
  async (ctx) => {
    const raw = ctx.message.text.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      await ctx.reply("Please send a valid date in YYYY-MM-DD format (e.g. 2024-01-01).");
      return;
    }
    ctx.session.historyDateStart = raw;
    ctx.session.step = "awaiting_date_end";
    await ctx.reply("Send the end date in YYYY-MM-DD format (e.g. 2024-12-31):", {
      reply_markup: backRow,
    });
  },
);

composer.on("message:text").filter(
  (ctx) => ctx.session.step === "awaiting_date_end",
  async (ctx) => {
    const raw = ctx.message.text.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      await ctx.reply("Please send a valid date in YYYY-MM-DD format (e.g. 2024-12-31).");
      return;
    }
    const startDate = ctx.session.historyDateStart!;
    const endDate = raw;
    if (endDate < startDate) {
      await ctx.reply("End date must be after start date. Please try again:", {
        reply_markup: backRow,
      });
      return;
    }
    ctx.session.step = undefined;
    ctx.session.historyDateStart = undefined;

    const userId = ctx.from!.id;
    const allDigests = await getAllDigests(userId);
    const filtered = filterByDateRange(allDigests, startDate, endDate);

    if (filtered.length === 0) {
      await ctx.reply(`No standup history found between ${startDate} and ${endDate}.`, {
        reply_markup: backRow,
      });
      return;
    }
    await displayHistory(ctx, filtered, `${startDate} to ${endDate}`);
  },
);

export default composer;