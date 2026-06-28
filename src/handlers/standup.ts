import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  listMembers,
  getActiveRun,
  getResponse,
  saveResponse,
  getTemplate,
  isBlocked,
  type StandupResponseData,
} from "../data.js";
import { getStore } from "../store.js";

registerMainMenuItem({ label: "📋 Fill Standup", data: "standup:fill", order: 20 });
registerMainMenuItem({ label: "⏭️ Skip Today", data: "standup:skip", order: 21 });
registerMainMenuItem({ label: "🔕 Mark Off", data: "standup:off", order: 22 });

const composer = new Composer<Ctx>();

const backBtn = inlineButton("⬅️ Back to menu", "menu:main");
const backRow = inlineKeyboard([[backBtn]]);

async function findUserActiveRun(userId: number): Promise<{ teamId: number; date: string } | null> {
  const s = getStore();
  const teamKeys = await s.keys("team:*");
  for (const key of teamKeys) {
    const teamIdStr = key.slice("team:".length);
    const teamId = Number(teamIdStr);
    if (isNaN(teamId)) continue;
    const members = await listMembers(teamId);
    const isMember = members.some((m) => m.telegramId === userId);
    if (!isMember) continue;
    const run = await getActiveRun(teamId);
    if (run) return { teamId, date: run.date };
  }
  return null;
}

async function buildResponseForUser(
  teamId: number,
  date: string,
  userId: number,
): Promise<StandupResponseData> {
  const existing = await getResponse(teamId, date, userId);
  if (existing) return existing;
  const template = await getTemplate(teamId);
  const resp: StandupResponseData = {
    memberId: userId,
    teamId,
    date,
    answers: new Array(template.questions.length).fill(""),
    timestamp: Math.floor(Date.now() / 1000),
    skipped: false,
    offStatus: false,
    blockers: new Array(template.questions.length).fill(false),
  };
  await saveResponse(resp);
  return resp;
}

composer.command("skip", async (ctx) => {
  ctx.session.step = undefined;
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) {
    await ctx.reply("No active standup to skip. You're all caught up!", {
      reply_markup: backRow,
    });
    return;
  }
  const resp = await buildResponseForUser(run.teamId, run.date, userId);
  resp.skipped = true;
  resp.timestamp = Math.floor(Date.now() / 1000);
  await saveResponse(resp);
  await ctx.reply("You've been marked as skipped for today's standup.", {
    reply_markup: backRow,
  });
});

composer.command("off", async (ctx) => {
  ctx.session.step = undefined;
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) {
    await ctx.reply("No active standup to mark off. You're all caught up!", {
      reply_markup: backRow,
    });
    return;
  }
  const resp = await buildResponseForUser(run.teamId, run.date, userId);
  resp.offStatus = true;
  resp.timestamp = Math.floor(Date.now() / 1000);
  await saveResponse(resp);
  await ctx.reply("You've been marked as unavailable for today's standup.", {
    reply_markup: backRow,
  });
});

composer.callbackQuery("standup:skip", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = undefined;
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) {
    await ctx.editMessageText("No active standup to skip. You're all caught up!", {
      reply_markup: backRow,
    });
    return;
  }
  const resp = await buildResponseForUser(run.teamId, run.date, userId);
  resp.skipped = true;
  resp.timestamp = Math.floor(Date.now() / 1000);
  await saveResponse(resp);
  await ctx.editMessageText("You've been marked as skipped for today's standup.", {
    reply_markup: backRow,
  });
});

composer.callbackQuery("standup:off", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = undefined;
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) {
    await ctx.editMessageText("No active standup to mark off. You're all caught up!", {
      reply_markup: backRow,
    });
    return;
  }
  const resp = await buildResponseForUser(run.teamId, run.date, userId);
  resp.offStatus = true;
  resp.timestamp = Math.floor(Date.now() / 1000);
  await saveResponse(resp);
  await ctx.editMessageText("You've been marked as unavailable for today's standup.", {
    reply_markup: backRow,
  });
});

composer.callbackQuery("standup:fill", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) {
    await ctx.editMessageText("No active standup to fill. You're all caught up!", {
      reply_markup: backRow,
    });
    return;
  }
  const template = await getTemplate(run.teamId);
  if (template.questions.length === 0) {
    await ctx.editMessageText("No questions configured for this standup.", {
      reply_markup: backRow,
    });
    return;
  }
  const resp = await buildResponseForUser(run.teamId, run.date, userId);
  const firstEmptyIdx = resp.answers.findIndex((a) => a === "");
  ctx.session.step = "awaiting_standup_answer";
  ctx.session.teamId = run.teamId;
  ctx.session.newQuestions = template.questions;
  ctx.session.blockerKeywords = template.blockerKeywords;

  if (firstEmptyIdx < 0) {
    ctx.session.step = undefined;
    const summary = resp.answers
      .map((a, i) => `${i + 1}. ${template.questions[i]}: ${a}${resp.blockers[i] ? " 🚨" : ""}`)
      .join("\n\n");
    await ctx.editMessageText(
      `Your standup is complete:\n\n${summary}\n\nTap below if an answer should be marked as a blocker:`,
      {
        reply_markup: inlineKeyboard([
          ...resp.answers.map((_, i) =>
            resp.blockers[i]
              ? [inlineButton(`✅ Q${i + 1} is a blocker`, `standup:unblock:${i}`)]
              : [inlineButton(`🚨 Mark Q${i + 1} as blocker`, `standup:block:${i}`)],
          ),
          [backBtn],
        ]),
      },
    );
    return;
  }

  await ctx.editMessageText(
    `Standup — Question ${firstEmptyIdx + 1} of ${template.questions.length}:\n\n${template.questions[firstEmptyIdx]}`,
    { reply_markup: inlineKeyboard([[backBtn]]) },
  );
});

composer.on("message:text").filter(
  (ctx) => ctx.session.step === "awaiting_standup_answer",
  async (ctx) => {
    const userId = ctx.from!.id;
    const teamId = ctx.session.teamId!;
    const questions = ctx.session.newQuestions!;
    const run = await getActiveRun(teamId);
    if (!run) {
      ctx.session.step = undefined;
      await ctx.reply("The standup has ended.", { reply_markup: backRow });
      return;
    }

    const resp = await buildResponseForUser(teamId, run.date, userId);
    const { answers, blockers } = resp;

    const answeredIdx = answers.findIndex((a) => a === "");
    if (answeredIdx < 0) {
      ctx.session.step = undefined;
      await ctx.reply("You've already answered all questions!", {
        reply_markup: backRow,
      });
      return;
    }

    answers[answeredIdx] = ctx.message.text.trim();
    const bKeywords = ctx.session.blockerKeywords ?? [];
    const isBlocker = isBlocked(answers[answeredIdx], bKeywords);
    if (isBlocker) blockers[answeredIdx] = true;

    const nextIdx = answers.findIndex((a) => a === "");

    if (nextIdx < 0) {
      resp.answers = answers;
      resp.blockers = blockers;
      resp.timestamp = Math.floor(Date.now() / 1000);
      await saveResponse(resp);
      ctx.session.step = undefined;
      const summary = answers
        .map((a, i) => `${i + 1}. ${questions[i]}: ${a}${blockers[i] ? " 🚨" : ""}`)
        .join("\n\n");
      await ctx.reply(
        `Your standup is complete:\n\n${summary}\n\nTap below if an answer should be marked as a blocker:`,
        {
          reply_markup: inlineKeyboard([
            ...answers.map((_, i) =>
              blockers[i]
                ? [inlineButton(`✅ Q${i + 1} is a blocker`, `standup:unblock:${i}`)]
                : [inlineButton(`🚨 Mark Q${i + 1} as blocker`, `standup:block:${i}`)],
            ),
            [backBtn],
          ]),
        },
      );
      return;
    }

    resp.answers = answers;
    resp.blockers = blockers;
    await saveResponse(resp);
    await ctx.reply(
      `Standup — Question ${nextIdx + 1} of ${questions.length}:\n\n${questions[nextIdx]}`,
    );
  },
);

composer.callbackQuery(/^standup:block:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const idx = Number(ctx.match[1]);
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) return;
  const resp = await getResponse(run.teamId, run.date, userId);
  if (!resp) return;
  resp.blockers[idx] = true;
  await saveResponse(resp);
  const template = await getTemplate(run.teamId);
  const summary = resp.answers
    .map((a, i) => `${i + 1}. ${template.questions[i]}: ${a}${resp.blockers[i] ? " 🚨" : ""}`)
    .join("\n\n");
  await ctx.editMessageText(
    `Your standup is complete:\n\n${summary}\n\nTap below if an answer should be marked as a blocker:`,
    {
      reply_markup: inlineKeyboard([
        ...resp.answers.map((_, i) =>
          resp.blockers[i]
            ? [inlineButton(`✅ Q${i + 1} is a blocker`, `standup:unblock:${i}`)]
            : [inlineButton(`🚨 Mark Q${i + 1} as blocker`, `standup:block:${i}`)],
        ),
        [backBtn],
      ]),
    },
  );
});

composer.callbackQuery(/^standup:unblock:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const idx = Number(ctx.match[1]);
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) return;
  const resp = await getResponse(run.teamId, run.date, userId);
  if (!resp) return;
  resp.blockers[idx] = false;
  await saveResponse(resp);
  const template = await getTemplate(run.teamId);
  const summary = resp.answers
    .map((a, i) => `${i + 1}. ${template.questions[i]}: ${a}${resp.blockers[i] ? " 🚨" : ""}`)
    .join("\n\n");
  await ctx.editMessageText(
    `Your standup is complete:\n\n${summary}\n\nTap below if an answer should be marked as a blocker:`,
    {
      reply_markup: inlineKeyboard([
        ...resp.answers.map((_, i) =>
          resp.blockers[i]
            ? [inlineButton(`✅ Q${i + 1} is a blocker`, `standup:unblock:${i}`)]
            : [inlineButton(`🚨 Mark Q${i + 1} as blocker`, `standup:block:${i}`)],
        ),
        [backBtn],
      ]),
    },
  );
});

composer.callbackQuery("mark_blocker", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from!.id;
  const run = await findUserActiveRun(userId);
  if (!run) {
    await ctx.editMessageText("No active standup to mark blockers for.", {
      reply_markup: backRow,
    });
    return;
  }
  const template = await getTemplate(run.teamId);
  const resp = await buildResponseForUser(run.teamId, run.date, userId);
  const answered = resp.answers.some((a) => a !== "");
  if (!answered) {
    await ctx.editMessageText(
      "Fill your standup first, then tap a question below to mark it as a blocker.",
      { reply_markup: backRow },
    );
    return;
  }
  const summary = resp.answers
    .map((a, i) => `${i + 1}. ${template.questions[i]}: ${a}${resp.blockers[i] ? " 🚨" : ""}`)
    .join("\n\n");
  await ctx.editMessageText(
    `Your standup:\n\n${summary}\n\nTap a question to mark it as a blocker:`,
    {
      reply_markup: inlineKeyboard([
        ...resp.answers.map((_, i) =>
          resp.blockers[i]
            ? [inlineButton(`✅ Q${i + 1} is a blocker`, `standup:unblock:${i}`)]
            : [inlineButton(`🚨 Mark Q${i + 1} as blocker`, `standup:block:${i}`)],
        ),
        [backBtn],
      ]),
    },
  );
});

export default composer;