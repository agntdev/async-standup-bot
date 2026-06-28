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
  getDigest,
  type DigestData,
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
  let text = `📅 ${digest.date}`;
  if (digest.blockerSummary.length > 0) {
    text += `\n🚨 Blockers: ${digest.blockerSummary.length}`;
  }
  if (digest.pendingMembers.length > 0) {
    text += `\n⏳ Pending: ${digest.pendingMembers.length}`;
  }
  for (const r of responses) {
    if (r.skipped) {
      text += `\n• ID ${r.memberId}: Skipped`;
    } else if (r.offStatus) {
      text += `\n• ID ${r.memberId}: Off`;
    } else {
      text += `\n• ID ${r.memberId}:`;
      for (let i = 0; i < r.answers.length; i++) {
        if (r.answers[i]) {
          text += `\n  Q${i + 1}: ${r.answers[i]}${r.blockers[i] ? " 🚨" : ""}`;
        }
      }
    }
  }
  return text;
}

composer.command("history", async (ctx) => {
  const userId = ctx.from!.id;
  const teamIds = await findUserTeams(userId);
  if (teamIds.length === 0) {
    await ctx.reply("You're not a member of any team yet.", {
      reply_markup: backRow,
    });
    return;
  }

  const allDigests: DigestData[] = [];
  for (const tid of teamIds) {
    const digests = await listDigests(tid);
    allDigests.push(...digests);
  }
  allDigests.sort((a, b) => b.date.localeCompare(a.date));

  const recent = allDigests.slice(0, 5);
  if (recent.length === 0) {
    await ctx.reply("No standup history yet. Standups that complete or reach cutoff appear here.", {
      reply_markup: backRow,
    });
    return;
  }

  const lines: string[] = [];
  for (const d of recent) {
    const entry = await formatDigestEntry(d);
    lines.push(entry);
  }

  await ctx.reply(lines.join("\n\n---\n\n"), {
    reply_markup: inlineKeyboard([
      [inlineButton("🚨 Blockers Only", "history:blockers")],
      [backBtn],
    ]),
  });
});

composer.callbackQuery("history:show", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from!.id;
  const teamIds = await findUserTeams(userId);
  if (teamIds.length === 0) {
    await ctx.editMessageText("You're not a member of any team yet.", {
      reply_markup: backRow,
    });
    return;
  }

  const allDigests: DigestData[] = [];
  for (const tid of teamIds) {
    const digests = await listDigests(tid);
    allDigests.push(...digests);
  }
  allDigests.sort((a, b) => b.date.localeCompare(a.date));

  const recent = allDigests.slice(0, 5);
  if (recent.length === 0) {
    await ctx.editMessageText("No standup history yet. Standups that complete or reach cutoff appear here.", {
      reply_markup: backRow,
    });
    return;
  }

  const lines: string[] = [];
  for (const d of recent) {
    const entry = await formatDigestEntry(d);
    lines.push(entry);
  }

  await ctx.editMessageText(lines.join("\n\n---\n\n"), {
    reply_markup: inlineKeyboard([
      [inlineButton("🚨 Blockers Only", "history:blockers")],
      [backBtn],
    ]),
  });
});

composer.callbackQuery("history:blockers", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from!.id;
  const teamIds = await findUserTeams(userId);
  if (teamIds.length === 0) {
    await ctx.editMessageText("You're not a member of any team yet.", {
      reply_markup: backRow,
    });
    return;
  }

  const allDigests: DigestData[] = [];
  for (const tid of teamIds) {
    const digests = await listDigests(tid);
    allDigests.push(...digests);
  }
  allDigests.sort((a, b) => b.date.localeCompare(a.date));

  const blockers = allDigests.filter((d) => d.blockerSummary.length > 0).slice(0, 5);

  if (blockers.length === 0) {
    await ctx.editMessageText("No blocker reports in recent history.", {
      reply_markup: inlineKeyboard([
        [inlineButton("📋 All History", "history:show")],
        [backBtn],
      ]),
    });
    return;
  }

  const lines: string[] = [];
  for (const d of blockers) {
    const entry = await formatDigestEntry(d);
    lines.push(entry);
  }

  await ctx.editMessageText(lines.join("\n\n---\n\n"), {
    reply_markup: inlineKeyboard([
      [inlineButton("📋 All History", "history:show")],
      [backBtn],
    ]),
  });
});

export default composer;