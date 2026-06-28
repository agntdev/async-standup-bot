import { getStore } from "./store.js";

export interface TeamData {
  id: number;
  name: string;
  ownerId: number;
  channelId: number | null;
  scheduleDays: number[];
  runTime: string;
  cutoffWindowMinutes: number;
}

export interface MemberData {
  telegramId: number;
  displayName: string;
  timezone: string | null;
  autoEnrolled: boolean;
  status: "active" | "inactive";
}

export interface StandupTemplateData {
  teamId: number;
  questions: string[];
  blockerKeywords: string[];
}

export interface StandupRunData {
  teamId: number;
  date: string;
  runTime: string;
  cutoffTime: number;
  nudgedMembers: number[];
  digestPostId: number | null;
  status: "active" | "completed" | "cutoff";
}

export interface StandupResponseData {
  memberId: number;
  teamId: number;
  date: string;
  answers: string[];
  timestamp: number;
  skipped: boolean;
  offStatus: boolean;
  blockers: boolean[];
}

export interface DigestData {
  teamId: number;
  date: string;
  content: string;
  postedTime: number | null;
  pendingMembers: number[];
  blockerSummary: string[];
}

const DEFAULT_TEMPLATE: Omit<StandupTemplateData, "teamId"> = {
  questions: ["What did you accomplish yesterday?", "What are you working on today?", "Any blockers or challenges?"],
  blockerKeywords: ["blocked", "blocker", "stuck", "waiting", "can't", "cannot"],
};

const KEY_TEAM = (id: number) => `team:${id}`;
const KEY_MEMBER = (teamId: number, userId: number) => `member:${teamId}:${userId}`;
const KEY_MEMBER_PREFIX = (teamId: number) => `member:${teamId}:`;
const KEY_TEMPLATE = (teamId: number) => `template:${teamId}`;
const KEY_RUN = (teamId: number, date: string) => `run:${teamId}:${date}`;
const KEY_RUN_PREFIX = (teamId: number) => `run:${teamId}:`;
const KEY_RESPONSE = (teamId: number, date: string, userId: number) => `resp:${teamId}:${date}:${userId}`;
const KEY_RESPONSE_PREFIX = (teamId: number, date: string) => `resp:${teamId}:${date}:`;
const KEY_DIGEST = (teamId: number, date: string) => `digest:${teamId}:${date}`;
const KEY_DIGEST_PREFIX = (teamId: number) => `digest:${teamId}:`;
const KEY_TZ = (userId: number) => `tz:${userId}`;

const store = getStore();

async function readJson<T>(key: string): Promise<T | null> {
  const raw = await store.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await store.set(key, JSON.stringify(value));
}

export async function getTeam(id: number): Promise<TeamData | null> {
  return readJson<TeamData>(KEY_TEAM(id));
}

export async function saveTeam(team: TeamData): Promise<void> {
  await writeJson(KEY_TEAM(team.id), team);
}

export async function getMember(teamId: number, userId: number): Promise<MemberData | null> {
  return readJson<MemberData>(KEY_MEMBER(teamId, userId));
}

export async function saveMember(teamId: number, member: MemberData): Promise<void> {
  await writeJson(KEY_MEMBER(teamId, member.telegramId), member);
}

export async function deleteMember(teamId: number, userId: number): Promise<void> {
  await store.del(KEY_MEMBER(teamId, userId));
}

export async function listMembers(teamId: number): Promise<MemberData[]> {
  const keys = await store.keys(KEY_MEMBER_PREFIX(teamId) + "*");
  const members: MemberData[] = [];
  for (const key of keys) {
    const m = await readJson<MemberData>(key);
    if (m) members.push(m);
  }
  return members;
}

export async function getTemplate(teamId: number): Promise<StandupTemplateData> {
  const t = await readJson<StandupTemplateData>(KEY_TEMPLATE(teamId));
  if (t) return t;
  const def: StandupTemplateData = { teamId, ...DEFAULT_TEMPLATE };
  await saveTemplate(def);
  return def;
}

export async function saveTemplate(template: StandupTemplateData): Promise<void> {
  await writeJson(KEY_TEMPLATE(template.teamId), template);
}

export async function getRun(teamId: number, date: string): Promise<StandupRunData | null> {
  return readJson<StandupRunData>(KEY_RUN(teamId, date));
}

export async function saveRun(run: StandupRunData): Promise<void> {
  await writeJson(KEY_RUN(run.teamId, run.date), run);
}

export async function listRuns(teamId: number): Promise<StandupRunData[]> {
  const keys = await store.keys(KEY_RUN_PREFIX(teamId) + "*");
  const runs: StandupRunData[] = [];
  for (const key of keys) {
    const r = await readJson<StandupRunData>(key);
    if (r) runs.push(r);
  }
  runs.sort((a, b) => b.date.localeCompare(a.date));
  return runs;
}

export async function getActiveRun(teamId: number): Promise<StandupRunData | null> {
  const runs = await listRuns(teamId);
  return runs.find((r) => r.status === "active") ?? null;
}

export async function getResponse(teamId: number, date: string, userId: number): Promise<StandupResponseData | null> {
  return readJson<StandupResponseData>(KEY_RESPONSE(teamId, date, userId));
}

export async function saveResponse(resp: StandupResponseData): Promise<void> {
  await writeJson(KEY_RESPONSE(resp.teamId, resp.date, resp.memberId), resp);
}

export async function listResponses(teamId: number, date: string): Promise<StandupResponseData[]> {
  const keys = await store.keys(KEY_RESPONSE_PREFIX(teamId, date) + "*");
  const responses: StandupResponseData[] = [];
  for (const key of keys) {
    const r = await readJson<StandupResponseData>(key);
    if (r) responses.push(r);
  }
  return responses;
}

export async function getDigest(teamId: number, date: string): Promise<DigestData | null> {
  return readJson<DigestData>(KEY_DIGEST(teamId, date));
}

export async function saveDigest(digest: DigestData): Promise<void> {
  await writeJson(KEY_DIGEST(digest.teamId, digest.date), digest);
}

export async function listDigests(teamId: number): Promise<DigestData[]> {
  const keys = await store.keys(KEY_DIGEST_PREFIX(teamId) + "*");
  const digests: DigestData[] = [];
  for (const key of keys) {
    const d = await readJson<DigestData>(key);
    if (d) digests.push(d);
  }
  digests.sort((a, b) => b.date.localeCompare(a.date));
  return digests;
}

export async function getUserTimezone(userId: number): Promise<string | null> {
  const raw = await store.get(KEY_TZ(userId));
  return raw ?? null;
}

export async function setUserTimezone(userId: number, tz: string): Promise<void> {
  await store.set(KEY_TZ(userId), tz);
}

export function detectBlockers(
  answer: string,
  keywords: string[],
): boolean {
  const lower = answer.toLowerCase();
  return keywords.some((kw) => lower.includes(kw.toLowerCase()));
}

export function todayDateStr(): string {
  const d = new Date();
  return d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

export function isBlocked(answer: string, keywords: string[]): boolean {
  const lower = answer.toLowerCase();
  return keywords.some((kw) => lower.includes(kw.toLowerCase()));
}