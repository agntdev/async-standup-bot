import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { mainMenuKeyboard, inlineButton, inlineKeyboard } from "../toolkit/index.js";
import {
  getTeam,
  saveTeam,
  listMembers,
  saveMember,
  type MemberData,
} from "../data.js";
import { getStore } from "../store.js";

const composer = new Composer<Ctx>();

const WELCOME = "👋 Welcome! Tap a button below to get started.";
const backBtn = inlineButton("⬅️ Back to menu", "menu:main");
const backRow = inlineKeyboard([[backBtn]]);

async function userIsMemberOfAnyTeam(userId: number): Promise<boolean> {
  const s = getStore();
  const teamKeys = await s.keys("team:*");
  for (const key of teamKeys) {
    const teamIdStr = key.slice("team:".length);
    const teamId = Number(teamIdStr);
    if (isNaN(teamId)) continue;
    const members = await listMembers(teamId);
    if (members.some((m) => m.telegramId === userId)) return true;
  }
  return false;
}

async function userOwnsTeam(userId: number): Promise<boolean> {
  const s = getStore();
  const teamKeys = await s.keys("team:*");
  for (const key of teamKeys) {
    const teamIdStr = key.slice("team:".length);
    const teamId = Number(teamIdStr);
    if (isNaN(teamId)) continue;
    const team = await getTeam(teamId);
    if (team && team.ownerId === userId) return true;
  }
  return false;
}

composer.command("start", async (ctx) => {
  const userId = ctx.from!.id;
  const chatId = ctx.chat!.id;

  if (await userOwnsTeam(userId)) {
    await ctx.reply(WELCOME, { reply_markup: mainMenuKeyboard() });
    return;
  }

  if (await userIsMemberOfAnyTeam(userId)) {
    await ctx.reply(
      "👋 Welcome! You're enrolled in a team standup.\n\nUse /settz to set your timezone and you'll receive daily prompts.",
      { reply_markup: mainMenuKeyboard() },
    );
    return;
  }

  const team = {
    id: chatId,
    name: `${ctx.from!.first_name}'s Team`,
    ownerId: userId,
    channelId: null as number | null,
    scheduleDays: [1, 2, 3, 4, 5],
    runTime: "09:00",
    cutoffWindowMinutes: 120,
    timezonePolicy: "per_member" as const,
  };
  await saveTeam(team);

  ctx.session.step = "onboarding_name";
  ctx.session.teamId = chatId;
  await ctx.reply(
    "👋 Welcome! Let's set up your async standup team.\n\nSend a name for your team:",
    { reply_markup: inlineKeyboard([[inlineButton("⏭️ Use default", "onboard:skip_name")]]) },
  );
});

composer.callbackQuery("onboard:skip_name", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = "onboarding_channel";
  await ctx.editMessageText(
    "Send the channel ID where standup digests will be posted (e.g. -1001234567890):\n\nMake sure the bot is an admin in the channel.",
    { reply_markup: inlineKeyboard([[inlineButton("⏭️ Skip for now", "onboard:skip_channel")]]) },
  );
});

composer.on("message:text").filter(
  (ctx) => ctx.session.step === "onboarding_name",
  async (ctx) => {
    const name = ctx.message.text.trim();
    const team = await getTeam(ctx.session.teamId!);
    if (!team) { ctx.session.step = undefined; return; }
    team.name = name;
    await saveTeam(team);
    ctx.session.step = "onboarding_channel";
    await ctx.reply(
      "Send the channel ID where standup digests will be posted (e.g. -1001234567890):\n\nMake sure the bot is an admin in the channel.",
      { reply_markup: inlineKeyboard([[inlineButton("⏭️ Skip for now", "onboard:skip_channel")]]) },
    );
  },
);

composer.callbackQuery("onboard:skip_channel", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = "onboarding_member";
  await ctx.editMessageText(
    "Send the Telegram user ID of the first team member to add:",
    { reply_markup: inlineKeyboard([[inlineButton("⏭️ Skip for now", "onboard:skip_member")]]) },
  );
});

composer.on("message:text").filter(
  (ctx) => ctx.session.step === "onboarding_channel",
  async (ctx) => {
    const raw = ctx.message.text.trim();
    const channelId = Number(raw);
    if (isNaN(channelId) || !raw.match(/^-?\d+$/)) {
      await ctx.reply("Please send a valid numeric channel ID (e.g. -1001234567890).");
      return;
    }
    const team = await getTeam(ctx.session.teamId!);
    if (!team) { ctx.session.step = undefined; return; }
    team.channelId = channelId;
    await saveTeam(team);
    ctx.session.step = "onboarding_member";
    await ctx.reply(
      "Send the Telegram user ID of the first team member to add:",
      { reply_markup: inlineKeyboard([[inlineButton("⏭️ Skip for now", "onboard:skip_member")]]) },
    );
  },
);

composer.callbackQuery("onboard:skip_member", async (ctx) => {
  await ctx.answerCallbackQuery();
  await finishOnboarding(ctx);
});

composer.on("message:text").filter(
  (ctx) => ctx.session.step === "onboarding_member",
  async (ctx) => {
    const raw = ctx.message.text.trim();
    const userId = Number(raw);
    if (isNaN(userId) || !raw.match(/^\d+$/)) {
      await ctx.reply("Please send a valid numeric Telegram user ID.");
      return;
    }
    const team = await getTeam(ctx.session.teamId!);
    if (!team) { ctx.session.step = undefined; return; }
    const member: MemberData = {
      telegramId: userId,
      displayName: `Member ${userId}`,
      timezone: null,
      autoEnrolled: true,
      status: "active",
    };
    await saveMember(team.id, member);

    try {
      await ctx.api.sendMessage(
        userId,
        `Welcome to the ${team.name} standup! The team does async standups here.\n\nUse /settz to set your timezone, and you'll get a daily prompt. Use /skip or /off if you can't participate on a given day.`,
      );
    } catch {
      // User may not have started the bot
    }

    await finishOnboarding(ctx);
  },
);

async function finishOnboarding(ctx: Ctx): Promise<void> {
  const team = await getTeam(ctx.session.teamId!);
  ctx.session.step = undefined;
  ctx.session.teamId = undefined;

  const channelStatus = team?.channelId ? `Channel set to ${team.channelId}.` : "No channel configured yet — set one in Team Config.";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const scheduleDesc = team?.scheduleDays?.length
    ? team.scheduleDays.map((d) => days[d]).join(", ")
    : "not set";

  const text = team
    ? `Team "${team.name}" is set up!\n\nSchedule: ${scheduleDesc} at ${team.runTime}\n${channelStatus}\n\nTap a button below to continue:`
    : "Setup complete. Tap a button below to continue:";

  await ctx.reply(text, { reply_markup: mainMenuKeyboard() });
}

composer.callbackQuery("menu:main", async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(WELCOME, { reply_markup: mainMenuKeyboard() });
});

export default composer;