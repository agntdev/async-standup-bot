# Async Standup Bot for Telegram — Bot specification

**Archetype:** workflow

Automates asynchronous daily standups for teams via Telegram. Sends private prompts with customizable questions to each member in their timezone, collects responses, compiles a single atomic digest with blockers highlighted, and posts it to a team channel. Supports skipping, marking unavailable, and reviewing history.

> This is the complete contract for the bot. Implement EVERY entry point, flow, feature, integration, and edge case below. The completeness review checks the bot against this document after each build pass.

## Primary audience

- Engineering teams
- Product teams
- Small-to-medium workgroups

## Success criteria

- Daily standup prompts sent to all members at configured local time
- Complete digests posted to team channel only after all responses or cutoff
- Blockers explicitly marked and surfaced in digest header
- History retention of 90+ days with filterable blocker views
- Single nudge sent to non-responders before cutoff

## Entry points

Every feature must be reachable from the bot's command/button surface (button-first; only /start and /help are slash commands).

- **/start** (command, actor: user, command: /start) — Open main menu or welcome message for new users
- **/skip** (command, actor: user, command: /skip) — Mark self as skipped for current day's standup
- **/off** (command, actor: user, command: /off) — Mark self as unavailable for current day
- **/history** (command, actor: user, command: /history) — View recent standup history with optional date range or blocker filter
- **/settz** (command, actor: user, command: /settz) — Set or confirm personal timezone
- **/teamconfig** (command, actor: owner, command: /teamconfig) — Configure team settings (schedule, questions, channel)
- **/addmember** (command, actor: owner, command: /addmember) — Add and auto-enroll a team member
- **/removemember** (command, actor: owner, command: /removemember) — Remove a team member
- **Mark as Blocker** (button, actor: user, callback: mark_blocker) — Quick reply option to flag a response as a blocker during standup

## Flows

### Daily Standup Run
_Trigger:_ scheduled local time

1. Send private prompt with questions to each member in their timezone
2. Collect responses with optional /skip or /off commands
3. Send single nudge to non-responders at halfway point to cutoff
4. Assemble digest when all responses received or cutoff reached
5. Post digest to team channel with blockers highlighted

_Data touched:_ Team, Member, StandupRun, Response, Digest

### Onboarding Setup
_Trigger:_ /start by owner

1. Create team configuration
2. Add members with auto-enrollment
3. Set team channel and schedule
4. Configure standup questions
5. Send welcome messages to members

_Data touched:_ Team, Member, StandupTemplate

### History Review
_Trigger:_ /history

1. Fetch recent standup runs (default 5)
2. Display digest with per-member responses
3. Filter by date range or blocker status

_Data touched:_ HistoryEntry, Digest

## Data entities

Durable data (must survive a restart) uses the toolkit's persistent store, never in-memory maps.

- **Team** _(retention: persistent)_ — Team configuration and metadata
  - fields: name, members, channel_id, schedule_days, run_time, cutoff_window, timezone_policy
- **Member** _(retention: persistent)_ — Team member profile and status
  - fields: telegram_id, display_name, timezone, auto_enrolled, status
- **StandupTemplate** _(retention: persistent)_ — Configurable standup questions
  - fields: questions, blocker_keywords
- **StandupRun** _(retention: persistent)_ — Daily standup session metadata
  - fields: date, run_time, cutoff_time, responses, nudged_members, digest_post_id
- **Response** _(retention: persistent)_ — Individual member responses
  - fields: member_id, answers, timestamp, skipped, off_status, blockers
- **Digest** _(retention: persistent)_ — Compiled daily digest content
  - fields: content, posted_time, pending_members, blocker_summary
- **HistoryEntry** _(retention: persistent)_ — Archived standup records
  - fields: digest_id, run_metadata, responses

## Integrations

- **Telegram Bot API** (required) — Private messaging, channel posting, and user interaction
- **Telegram SKILL** (required) — Standardized command/response patterns
Call external APIs against their real contract (correct endpoints, ids, params); credentials from env. Do not fake responses.

## Owner controls

- Create/edit teams
- Add/remove members
- Configure schedule and questions
- Set team channel
- View and filter history

## Notifications

- Private DM prompts with questions
- Nudge reminders to non-responders
- Digest posted to team channel
- Welcome messages to new members
- History access confirmation

## Permissions & privacy

- Stores minimal user data (Telegram ID, display name, timezone)
- Responses retained for 90 days by default
- No third-party data sharing
- Members can opt-out via /skip or /off

## Edge cases

- All members skip/off for a day
- Members without set timezone
- Digest cutoff before all responses
- Blocker detection with custom keywords
- Timezone daylight saving transitions

## Required tests

- Verify digest only posted once per run (complete or cutoff)
- Validate timezone-aware scheduling
- Test blocker detection and highlighting
- Confirm single nudge sent per non-responder
- Ensure history retention and filtering

## Assumptions

- Owners will manually add members via /addmember
- Default cutoff is 2 hours after scheduled time
- Blockers are either explicitly marked or match simple keywords
- Team channel is a supergroup with bot posting permissions
