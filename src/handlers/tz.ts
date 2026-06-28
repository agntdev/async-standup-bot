import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { registerMainMenuItem, inlineButton, inlineKeyboard } from "../toolkit/index.js";
import { setUserTimezone } from "../data.js";

registerMainMenuItem({ label: "🕐 Set Timezone", data: "tz:start", order: 10 });

const composer = new Composer<Ctx>();

const backBtn = inlineButton("⬅️ Back to menu", "menu:main");
const backRow = inlineKeyboard([[backBtn]]);

composer.command("settz", async (ctx) => {
  ctx.session.step = "awaiting_tz";
  await ctx.reply("Please send your timezone (e.g. America/New_York, Europe/London, Asia/Tokyo).", {
    reply_markup: backRow,
  });
});

composer.callbackQuery("tz:start", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = "awaiting_tz";
  await ctx.editMessageText("Please send your timezone (e.g. America/New_York, Europe/London, Asia/Tokyo).", {
    reply_markup: backRow,
  });
});

composer.on("message:text").filter((ctx) => ctx.session.step === "awaiting_tz", async (ctx) => {
  const raw = ctx.message.text.trim();
  if (!raw) {
    await ctx.reply("Please send a valid IANA timezone (e.g. America/New_York).");
    return;
  }
  const validZones = new Set(Intl.supportedValuesOf("timeZone"));
  if (!validZones.has(raw)) {
    await ctx.reply(
      `"${raw}" is not a recognized IANA timezone. Try e.g. America/New_York, Europe/London, Asia/Tokyo.`,
      { reply_markup: backRow },
    );
    return;
  }
  const userId = ctx.from!.id;
  await setUserTimezone(userId, raw);
  ctx.session.step = undefined;
  await ctx.reply(`Timezone set to ${raw}.`, {
    reply_markup: inlineKeyboard([[backBtn]]),
  });
});

export default composer;