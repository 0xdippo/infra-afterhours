---
name: afterhours
description: >-
  Autonomous overnight (or while-away) task execution with checkpointing,
  progress monitoring, and a completion report.
  TRIGGER PHRASES — activate this skill on any of these (case-insensitive,
  typo-tolerant) — "use afterhours", "use after hours", "use AfterHours",
  "afterhours build", "afterhours to build", "run afterhours",
  "set up afterhours", "start afterhours", or any misspelling like
  "afterhous", "after-hours", "afterHour".
  Also trigger on — "build X while I sleep", "set this running overnight",
  "have the agent finish X in the background",
  "I want this done by the time I'm back", "do X overnight",
  "run this while I'm away".
  The skill handles task decomposition, persistent state, scheduled check-ins
  via cron, failure recovery, and delivers a detailed report on completion.
  Do NOT use for quick tasks that finish in one turn — only for multi-step
  work that benefits from autonomous progression.
---

# Afterhours

Lets an agent run a multi-step task autonomously while the human is away. The human triggers it, goes to sleep (or leaves), and comes back to a completion report.

## How it works

1. **You** (the triggering agent) prompt the user, decompose the task, and write rich state to disk
2. A **cron job** fires every few minutes, spawning an isolated agent turn
3. Each turn gets its step's instructions **baked directly into the cron message** — no bootstrapping, no guessing
4. When all steps finish → report is sent, cron is removed

> **Why baked-in messages?** Isolated cron sessions start with zero context. They don't know the workspace layout, can't infer file paths, and can't ask for clarification. The cron message IS the agent's entire world. Make it count.

---

## Step 1: Prompt the user

**Do this before anything else.** Isolated cron agents can't ask questions mid-run. Every detail they need must be baked into the step instructions. Don't guess — ask.

**First question: Attended or Unattended?**

"Will you be around while this runs, or do you want it to finish overnight/while you're away?"
- **Attended** → sub-agent chaining, user stays available
- **Unattended** → check keepAlive support, set it up if available

**Then gather task details:**
- What's the desired end state? What does "done" look like?
- What file paths, tools, or APIs are involved?
- Any constraints? (tech stack, style, preferences)
- What already exists that this builds on?
- **Is this for personal use or distribution?** If distribution → add security-scan step before packaging.

Gather all answers. You'll bake them into each step's `context` field in Step 3.

---

## Step 2: Decompose the task

Break the user's request into **5–15 discrete, checkpointable steps**. Each step must:
- Be completable in a single agent turn (~2–5 min)
- Have a clear done condition (file exists, test passes, output matches spec)
- Be ordered so dependencies flow top-down (step N+1 can assume step N succeeded or was skipped)

**If a step is too big** (e.g. "implement the full backend"), split it. If a step is too small (e.g. "create an empty file"), merge it with the next one.

See `references/task-patterns.md` for decomposition patterns.

---

## Step 3: Write the task state + enrich contexts

Scaffold with the CLI:

```bash
node skills/afterhours/scripts/afterhours.js init "<taskId>" "<title>" --steps "Step 1 title|Step 2 title|Step 3 title"
```

- `taskId`: short, url-safe identifier (e.g. `auth-module-build`)
- Steps are pipe-delimited. Keep titles under 80 chars.
- State file lands at: `data/afterhours/<taskId>/state.json`

**Then enrich each step's `context` field.** This is the most important part — the cron agent reads context as its instructions. Each context must be **self-contained**:

- ✅ Include exact file paths (absolute preferred)
- ✅ Include exact commands to run
- ✅ Include expected inputs and outputs
- ✅ Bake in the user's answers from Step 1
- ❌ Don't say "see step N" — repeat what's needed
- ❌ Don't leave context empty — the step will fail

---

## Step 4: Launch the task

### If user chose **Attended Mode:**

1. Generate the first step's message:
   ```bash
   node skills/afterhours/scripts/afterhours.js build-cron-message "<taskId>"
   ```

2. Spawn a sub-agent with that message as the task. When it completes, repeat with the next step until `ALL_DONE`.

3. Done. No special setup. Works immediately.

**Trade-off:** If the session goes idle, the chain pauses. Good for "while I'm working" tasks.

---

### If user chose **Unattended Mode:**

#### Step 4a: Check keepAlive support

Use the `cron` tool or direct API call to probe:

```javascript
// Probe the keepAlive API
const gatewayUrl = process.env.OPENCLAW_GATEWAY_URL || "http://localhost:18805";
const sessionKey = process.env.OPENCLAW_SESSION_KEY || "agent:main:main";

const probe = await fetch(`${gatewayUrl}/api/v1/sessions/${sessionKey}/keepalive`);
const supported = probe.status === 200;
```

- **If supported** → continue below
- **If not (404/501)** → gracefully fall back:
  > "KeepAlive isn't available on your gateway yet. Afterhours will work in attended mode (great while you're around), but not true overnight. To enable unattended mode, see `references/gateway-keepalive.md`."

#### Step 4b: Prompt for duration

"Estimated runtime? (1–24 hours, default 8)"

Convert to milliseconds with +1h buffer:
```javascript
const hours = userInput || 8;
const durationMs = (hours + 1) * 3600000;  // +1h buffer
```

#### Step 4c: Set keepAlive

```javascript
const setKeepAlive = await fetch(`${gatewayUrl}/api/v1/sessions/${sessionKey}/keepalive`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    durationMs: durationMs,
    reason: `Afterhours task: ${taskTitle}`
  })
});

if (!setKeepAlive.ok) {
  throw new Error("Failed to set keepAlive");
}

const { expiresAt } = await setKeepAlive.json();
```

#### Step 4d: Create the worker cron

This cron fires every 5 min, waking the main session to check Afterhours state:

```javascript
const cronJob = {
  name: `afterhours-${taskId}`,
  schedule: { kind: "every", everyMs: 300000 },  // 5 min
  sessionTarget: "main",
  payload: {
    kind: "systemEvent",
    text: `🌙 [Afterhours check] Read state from data/afterhours/${taskId}/state.json. If pending work → spawn next sub-agent via build-cron-message + sessions_spawn. If ALL_DONE → run report, send to user, clear keepAlive, remove this cron.`
  }
};

// Create via cron tool (preferred) or direct API
const createCron = await cron.add(cronJob);
const cronJobId = createCron.id;
```

Store the cronJobId in state:
```bash
node skills/afterhours/scripts/afterhours.js set-cron "<taskId>" "<cronJobId>"
```

#### Step 4e: What the cron does (automatically)

Every 5 min, the gateway injects the systemEvent into the main session. The agent:

1. Reads `data/afterhours/<taskId>/state.json`
2. If pending work exists:
   - Runs `build-cron-message <taskId>` to get the next step's message
   - Spawns a sub-agent with that message
   - Waits for completion
   - Marks the step done
3. If `ALL_DONE`:
   - Generates the report
   - Sends it to the user
   - Clears keepAlive: `DELETE ${gatewayUrl}/api/v1/sessions/${sessionKey}/keepalive`
   - Removes the cron: `cron.remove(cronJobId)`
4. Goes idle again, waits for next tick

#### Step 4f: Confirm to user

> 🌙 **Unattended mode active.** Task: **[title]** — [N] steps. Estimated ~50k tokens over 8h. Close the laptop if you want.  
> **To stop early:** tell me "cancel afterhours" or run `openclaw session ${sessionKey} keepalive clear`  
> I'll send a report when it's done.

---

### Emergency Stop (Unattended Mode)

**Via agent:** User says "cancel afterhours" → agent:
1. Clears keepAlive: `DELETE /api/v1/sessions/:sessionKey/keepalive`
2. Removes cron: `cron.remove(cronJobId)`
3. Confirms: "Afterhours canceled. KeepAlive cleared."

**Via CLI:**
```bash
openclaw session <sessionKey> keepalive clear
```

---

## Step 5: Monitor and complete

The task runs autonomously from here. The agent doesn't need to do anything else unless the user asks for status or wants to cancel.

**To check status:**
```bash
node skills/afterhours/scripts/afterhours.js status <taskId>
```

**On completion** (automatic in both modes):
- Report is generated and sent to user
- (Unattended only) keepAlive is cleared, cron is removed
- Optional: prompt user to clear work context if they want to free memory

---

## CLI reference (`scripts/afterhours.js`)

| Command | What it does |
|---------|-------------|
| `init <taskId> <title> --steps "a\|b\|c"` | Creates state file with step skeleton |
| `status <taskId>` | Prints current state (pretty) |
| `update <taskId> <stepIndex> <done\|failed\|skipped> "<note>"` | Updates one step |
| `set-cron <taskId> <cronJobId>` | Stores cronJobId in state |
| `build-cron-message <taskId>` | Outputs self-contained cron message for next pending step, or `ALL_DONE` if finished |
| `report <taskId>` | Generates completion report |

---

## Recovery

If something goes wrong mid-run (cron stops, agent errors), the state file persists. To resume:
1. Read `data/afterhours/<taskId>/state.json` to see where it stopped
2. Run `build-cron-message <taskId>` to get the right message for the next step
3. Re-create the cron job with that message — it picks up exactly where it left off

---

## Security scan step (distribution builds only)

If the user said this is for **distribution**, insert a step right before validate+package. The step does:

1. **Scan** all source files for sensitive patterns:
   - Hardcoded absolute paths (e.g. `/home/username/...`, `/Users/...`)
   - API keys, tokens, secrets (long hex strings, `Bearer ...` values)
   - Private key blocks (`BEGIN RSA/EC/PRIVATE`)
   - Internal IPs or hostnames
   - `.env` file contents or references to specific env files with values

2. **Redact or replace** anything found:
   - Hardcoded paths → dynamic resolution (e.g. `process.env.WORKSPACE || process.cwd()`, or `$WORKSPACE` placeholders in docs)
   - Keys/tokens → placeholder comments like `// set via env var: MY_TOKEN`
   - Internal paths in examples/docs → generic placeholders like `$WORKSPACE`, `/your/project/`

3. **Re-verify** after redaction — grep again to confirm zero hits.

**Context for the step:**
> "Scan all files in skills/<name>/ for sensitive info before packaging for public distribution. Check for: hardcoded paths (/home/, /Users/), API keys or tokens (long hex/base64 strings), private keys, internal IPs. Replace any found: paths → dynamic resolution or $WORKSPACE placeholder, keys → env var references, internal details → generic examples. Re-scan after fixes to confirm clean. Do NOT modify runtime logic — only how paths/secrets are referenced."

This is the same kind of scan used for the Afterhours skill itself before distribution. It catches hardcoded user paths (e.g. `/home/username/project`) that need to become dynamic (e.g. `process.env.CLAWD_WORKSPACE || process.cwd()`).

---

## What NOT to do

- **Don't skip prompting the user.** The best decomposition is useless if the cron agents don't know what to actually do. Ask first.
- **Don't leave step contexts empty.** The cron agent's instructions ARE the context field. Empty = the step fails.
- **Don't say "see step N" in a context.** Each step must be self-contained. Repeat what's needed.
- **Don't try to run all steps in the setup turn.** The whole point is cron does it one at a time.
- **Don't set `everyMs` below 120000 (2 min).** Wastes tokens.
- **Don't put secrets in context fields.** Reference files on disk (e.g. `.env`) — don't inline them in the cron message.
