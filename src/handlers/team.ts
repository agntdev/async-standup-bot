import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
  menuKeyboard,
} from "../toolkit/index.js";
import {
  getTeam,
  saveTeam,
  listMembers,
  getMember,
  saveMember,
  deleteMember,
  getTemplate,
  saveTemplate,
  type TeamData,
  type MemberData,
} from "../data.js";

registerMainMenuItem({ label: "⚙️ Team Config", data: "team:config", order: 30 });
registerMainMenuItem({ label: "➕ Add Member", data: "team:add", order: 40 });
registerMainMenuItem({ label: "➖ Remove Member", data: "team:remove", order: 50 });

const composer = new Composer<Ctx>();

const backBtn = inlineButton("⬅️ Back to menu", "menu:main");
const backRow = inlineKeyboard([[backBtn]]);

function backToConfigRow() {
  return inlineKeyboard([
    [inlineButton("⬅️ Back to config", "team:config")],
  ]);
}

function daysLabel(days: number[]): string {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return days.length === 0 ? "None" : days.map((d) => names[d] ?? String(d)).join(", ");
}

async function requireOwnerTeam(ctx: Ctx): Promise<{ team: TeamData; ok: true } | { ok: false }> {
  const chatId = ctx.chat!.id;
  const userId = ctx.from!.id;
  let team = await getTeam(chatId);
  if (!team) {
    team = {
      id: chatId,
      name: `${ctx.from!.first_name}'s Team`,
      ownerId: userId,
      channelId: null,
      scheduleDays: [1, 2, 3, 4, 5],
      runTime: "09:00",
      cutoffWindowMinutes: 120,
      timezonePolicy: "per_member",
    };
    await saveTeam(team);
  }
  if (team.ownerId !== userId) {
    await ctx.reply("Only the team owner can manage team settings.");
    return { ok: false };
  }
  return { team, ok: true };
}

async function verifyOwner(teamId: number, userId: number): Promise<TeamData | null> {
  const team = await getTeam(teamId);
  if (!team || team.ownerId !== userId) return null;
  return team;
}

async function teamConfigSummary(team: TeamData): Promise<string> {
  const template = await getTemplate(team.id);
  const qs = template.questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
  const bks = template.blockerKeywords.join(", ");
  const members = await listMembers(team.id);
  const memberList = members.map((m) => `  • ${m.displayName} (${m.telegramId})`).join("\n") || "  None";
  return (
    `Team: ${team.name}\n` +
    `Channel: ${team.channelId ? `#${team.channelId}` : "Not set"}\n` +
    `Schedule: ${daysLabel(team.scheduleDays)} at ${team.runTime}\n` +
    `Cutoff: ${team.cutoffWindowMinutes} min\n` +
    `Timezone: ${team.timezonePolicy.replace("_", " ")}\n` +
    `Blocker keywords: ${bks}\n` +
    `Questions:\n${qs}\n` +
    `Members:\n${memberList}`
  );
}

function configMenuKeyboard(): ReturnType<typeof inlineKeyboard> {
  return inlineKeyboard([
    [inlineButton("✏️ Name", "team:cfg:name")],
    [inlineButton("📢 Channel", "team:cfg:channel")],
    [inlineButton("📅 Schedule", "team:cfg:schedule")],
    [inlineButton("❓ Questions", "team:cfg:questions")],
    [inlineButton("🔑 Blockers", "team:cfg:blockers")],
    [inlineButton("🌍 Timezone", "team:cfg:timezone")],
    [backBtn],
  ]);
}

composer.command("teamconfig", async (ctx) => {
  const r = await requireOwnerTeam(ctx);
  if (!r.ok) return;
  const summary = await teamConfigSummary(r.team);
  await ctx.reply(summary, {
    reply_markup: configMenuKeyboard(),
  });
});

composer.callbackQuery("team:config", async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await requireOwnerTeam(ctx);
  if (!r.ok) return;
  const summary = await teamConfigSummary(r.team);
  await ctx.editMessageText(summary, {
    reply_markup: configMenuKeyboard(),
  });
});

composer.callbackQuery("team:cfg:name", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  ctx.session.step = "awaiting_team_name";
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText("Send the new team name:", {
    reply_markup: backToConfigRow(),
  });
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_team_name", async (ctx) => {
  const name = ctx.message.text.trim();
  const team = await verifyOwner(ctx.session.teamId!, ctx.from!.id);
  if (!team) { ctx.session.step = undefined; return; }
  team.name = name;
  await saveTeam(team);
  ctx.session.step = undefined;
  const summary = await teamConfigSummary(team);
  await ctx.reply(`Team name set to "${name}".\n\n${summary}`, {
    reply_markup: configMenuKeyboard(),
  });
});

composer.callbackQuery("team:cfg:channel", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  ctx.session.step = "awaiting_team_channel";
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText(
    "Send the channel ID where digests should be posted.\n\nMake sure the bot is an admin in the channel with posting permissions.",
    { reply_markup: backToConfigRow() },
  );
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_team_channel", async (ctx) => {
  const raw = ctx.message.text.trim();
  const channelId = Number(raw);
  if (isNaN(channelId) || !raw.match(/^-?\d+$/)) {
    await ctx.reply("Please send a valid numeric channel ID (e.g. -1001234567890).");
    return;
  }
  const team = await verifyOwner(ctx.session.teamId!, ctx.from!.id);
  if (!team) { ctx.session.step = undefined; return; }
  team.channelId = channelId;
  await saveTeam(team);
  ctx.session.step = undefined;
  const summary = await teamConfigSummary(team);
  await ctx.reply(`Channel set to ${channelId}.\n\n${summary}`, {
    reply_markup: configMenuKeyboard(),
  });
});

composer.callbackQuery("team:cfg:schedule", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await getTeam(ctx.chat!.id);
  if (!team) return;
  const days = [0, 1, 2, 3, 4, 5, 6];
  const dayButtons = days.map((d) => {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const active = team.scheduleDays.includes(d);
    return inlineButton(
      (active ? "✅ " : "⬜ ") + names[d],
      `team:sch:toggle:${d}`,
    );
  });
  await ctx.editMessageText(
    `Current schedule: ${daysLabel(team.scheduleDays)} at ${team.runTime}\nCutoff: ${team.cutoffWindowMinutes} min\n\nTap a day to toggle it:`,
    {
      reply_markup: inlineKeyboard([
        dayButtons.slice(0, 4),
        dayButtons.slice(4, 7),
        [
          inlineButton("🕘 Set Time", "team:sch:time"),
          inlineButton("⏱️ Cutoff", "team:sch:cutoff"),
        ],
        [inlineButton("⬅️ Back to config", "team:config")],
      ]),
    },
  );
});

composer.callbackQuery(/^team:sch:toggle:(\d)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const day = Number(ctx.match[1]);
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  const idx = team.scheduleDays.indexOf(day);
  if (idx >= 0) {
    team.scheduleDays.splice(idx, 1);
  } else {
    team.scheduleDays.push(day);
    team.scheduleDays.sort();
  }
  await saveTeam(team);
  const days = [0, 1, 2, 3, 4, 5, 6];
  const dayButtons = days.map((d) => {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const active = team.scheduleDays.includes(d);
    return inlineButton(
      (active ? "✅ " : "⬜ ") + names[d],
      `team:sch:toggle:${d}`,
    );
  });
  await ctx.editMessageText(
    `Current schedule: ${daysLabel(team.scheduleDays)} at ${team.runTime}\nCutoff: ${team.cutoffWindowMinutes} min\n\nTap a day to toggle it:`,
    {
      reply_markup: inlineKeyboard([
        dayButtons.slice(0, 4),
        dayButtons.slice(4, 7),
        [
          inlineButton("🕘 Set Time", "team:sch:time"),
          inlineButton("⏱️ Cutoff", "team:sch:cutoff"),
        ],
        [inlineButton("⬅️ Back to config", "team:config")],
      ]),
    },
  );
});

composer.callbackQuery("team:sch:time", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  ctx.session.step = "awaiting_team_time";
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText("Send the daily standup time in HH:MM format (24-hour, e.g. 09:00):", {
    reply_markup: backToConfigRow(),
  });
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_team_time", async (ctx) => {
  const raw = ctx.message.text.trim();
  if (!/^\d{1,2}:\d{2}$/.test(raw)) {
    await ctx.reply("Please send a valid time in HH:MM format (e.g. 09:00).");
    return;
  }
  const team = await verifyOwner(ctx.session.teamId!, ctx.from!.id);
  if (!team) { ctx.session.step = undefined; return; }
  team.runTime = raw;
  await saveTeam(team);
  ctx.session.step = undefined;
  await ctx.reply(`Daily standup time set to ${raw}.`, {
    reply_markup: inlineKeyboard([[inlineButton("⬅️ Back to config", "team:config")]]),
  });
});

composer.callbackQuery("team:sch:cutoff", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  ctx.session.step = "awaiting_cutoff";
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText("Send the cutoff window in minutes (default: 120):", {
    reply_markup: backToConfigRow(),
  });
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_cutoff", async (ctx) => {
  const raw = ctx.message.text.trim();
  const mins = Number(raw);
  if (isNaN(mins) || mins < 1 || mins > 1440) {
    await ctx.reply("Please send a number of minutes between 1 and 1440.");
    return;
  }
  const team = await verifyOwner(ctx.session.teamId!, ctx.from!.id);
  if (!team) { ctx.session.step = undefined; return; }
  team.cutoffWindowMinutes = mins;
  await saveTeam(team);
  ctx.session.step = undefined;
  await ctx.reply(`Cutoff window set to ${mins} minutes.`, {
    reply_markup: inlineKeyboard([[inlineButton("⬅️ Back to config", "team:config")]]),
  });
});

composer.callbackQuery("team:cfg:questions", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  const template = await getTemplate(ctx.chat!.id);
  const qs = template.questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText(
    `Current questions:\n${qs}\n\nSend new questions, one per line, to replace the current set:`,
    { reply_markup: backToConfigRow() },
  );
  ctx.session.step = "awaiting_questions";
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_questions", async (ctx) => {
  const raw = ctx.message.text.trim();
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    await ctx.reply("Please send at least one question.");
    return;
  }
  const team = await verifyOwner(ctx.session.teamId!, ctx.from!.id);
  if (!team) { ctx.session.step = undefined; return; }
  const template = await getTemplate(ctx.session.teamId!);
  template.questions = lines;
  await saveTemplate(template);
  ctx.session.step = undefined;
  const qs = template.questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
  await ctx.reply(`Questions updated:\n${qs}`, {
    reply_markup: inlineKeyboard([[inlineButton("⬅️ Back to config", "team:config")]]),
  });
});

composer.callbackQuery("team:cfg:blockers", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  const template = await getTemplate(ctx.chat!.id);
  const bks = template.blockerKeywords.join(", ");
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText(
    `Current blocker keywords: ${bks || "(none)"}\n\nSend new keywords, separated by commas, to replace the current set:`,
    { reply_markup: backToConfigRow() },
  );
  ctx.session.step = "awaiting_blocker_keywords";
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_blocker_keywords", async (ctx) => {
  const raw = ctx.message.text.trim();
  const keywords = raw.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (keywords.length === 0) {
    await ctx.reply("Please send at least one keyword, separated by commas.");
    return;
  }
  const team = await verifyOwner(ctx.session.teamId!, ctx.from!.id);
  if (!team) { ctx.session.step = undefined; return; }
  const template = await getTemplate(ctx.session.teamId!);
  template.blockerKeywords = keywords;
  await saveTemplate(template);
  ctx.session.step = undefined;
  await ctx.reply(`Blocker keywords updated: ${keywords.join(", ")}`, {
    reply_markup: inlineKeyboard([[inlineButton("⬅️ Back to config", "team:config")]]),
  });
});

composer.callbackQuery("team:cfg:timezone", async (ctx) => {
  await ctx.answerCallbackQuery();
  const team = await verifyOwner(ctx.chat!.id, ctx.from!.id);
  if (!team) return;
  team.timezonePolicy = team.timezonePolicy === "per_member" ? "team_wide" : "per_member";
  await saveTeam(team);
  const summary = await teamConfigSummary(team);
  await ctx.editMessageText(summary, { reply_markup: configMenuKeyboard() });
});

composer.command("addmember", async (ctx) => {
  const r = await requireOwnerTeam(ctx);
  if (!r.ok) return;
  ctx.session.step = "awaiting_member_id";
  ctx.session.teamId = ctx.chat!.id;
  await ctx.reply(
    "Send the Telegram user ID of the member to add.\n\nThe bot will send them a welcome message.",
    { reply_markup: backRow },
  );
});

composer.callbackQuery("team:add", async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await requireOwnerTeam(ctx);
  if (!r.ok) return;
  ctx.session.step = "awaiting_member_id";
  ctx.session.teamId = ctx.chat!.id;
  await ctx.editMessageText(
    "Send the Telegram user ID of the member to add.\n\nThe bot will send them a welcome message.",
    { reply_markup: backRow },
  );
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_member_id", async (ctx) => {
  const raw = ctx.message.text.trim();
  const userId = Number(raw);
  if (isNaN(userId) || !raw.match(/^\d+$/)) {
    await ctx.reply("Please send a valid numeric Telegram user ID.");
    return;
  }
  const team = await getTeam(ctx.session.teamId!);
  if (!team) return;
  const displayName = `${ctx.from!.first_name}'s member`;
  const member: MemberData = {
    telegramId: userId,
    displayName: displayName,
    timezone: null,
    autoEnrolled: true,
    status: "active",
  };
  await saveMember(team.id, member);
  ctx.session.step = undefined;

  try {
    await ctx.api.sendMessage(
      userId,
      `Welcome to the ${team.name} standup! The team does async standups here.\n\nUse /settz to set your timezone, and you'll get a daily prompt. Use /skip or /off if you can't participate on a given day.`,
    );
  } catch {
    // User may not have started the bot
  }

  await ctx.reply(`Member ${displayName} (ID: ${userId}) added to ${team.name}.`, {
    reply_markup: inlineKeyboard([[backBtn]]),
  });
});

composer.command("removemember", async (ctx) => {
  const r = await requireOwnerTeam(ctx);
  if (!r.ok) return;
  const members = await listMembers(r.team.id);
  if (members.length === 0) {
    await ctx.reply("No members to remove.", {
      reply_markup: inlineKeyboard([[backBtn]]),
    });
    return;
  }
  const items = members.map((m) => ({
    text: `❌ ${m.displayName}`,
    data: `team:rm:${m.telegramId}`,
  }));
  await ctx.reply("Tap a member to remove them:", {
    reply_markup: menuKeyboard(items, 1),
  });
});

composer.callbackQuery("team:remove", async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await requireOwnerTeam(ctx);
  if (!r.ok) return;
  const members = await listMembers(r.team.id);
  if (members.length === 0) {
    await ctx.editMessageText("No members to remove.", {
      reply_markup: inlineKeyboard([[backBtn]]),
    });
    return;
  }
  const items = members.map((m) => ({
    text: `❌ ${m.displayName}`,
    data: `team:rm:${m.telegramId}`,
  }));
  await ctx.editMessageText("Tap a member to remove them:", {
    reply_markup: menuKeyboard(items, 1),
  });
});

composer.callbackQuery(/^team:rm:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = Number(ctx.match[1]);
  const team = await getTeam(ctx.chat!.id);
  if (!team || team.ownerId !== ctx.from!.id) return;
  const member = await getMember(team.id, userId);
  if (!member) {
    await ctx.editMessageText("Member not found.", {
      reply_markup: inlineKeyboard([[backBtn]]),
    });
    return;
  }
  await deleteMember(team.id, userId);
  const summary = await teamConfigSummary(team);
  await ctx.editMessageText(`Member ${member.displayName} removed.\n\n${summary}`, {
    reply_markup: configMenuKeyboard(),
  });
});

export default composer;