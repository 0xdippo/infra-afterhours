# Afterhours

Autonomous overnight task execution for OpenClaw agents.

---

## What It Does

Tell your agent what to build. Walk away. Come back to it finished.

**Works while you sleep. No babysitting. Just done.**

---

## Quick Start

### 1. Install the skill

Download `afterhours.skill` and install it in your OpenClaw setup.

### 2. Trigger it

Say one of these to your agent:
- "Use afterhours to build X"
- "Build X while I sleep"
- "Set this running overnight"
- "I want this done by the time I'm back"

### 3. Answer the prompts

The agent will ask:
- **Attended or unattended?** (around vs overnight)
- What's the end goal? What tools/paths are involved?
- If unattended: estimated runtime (1-24 hours)
- Personal use or distribution? (security scan if distribution)

### 4. Walk away (if unattended) or stay around (if attended)

The agent decomposes the task, runs each step autonomously, and sends you a report when done.

---

## Two Modes

### Attended Mode
**You stick around.** The agent works through the task step-by-step. If you close the laptop or stop chatting, it pauses. Great for tasks that take a few hours.

**Works immediately.** No setup needed.

---

### Unattended Mode
**You walk away.** Close the laptop, go to bed, come back to a finished task and a report.

**Requires one thing:** Your gateway needs the **keepAlive** feature (keeps the session alive while you're gone). If it's not set up yet, the agent will tell you and fall back to attended mode. See "What is KeepAlive?" below for what it is and how to enable it.

---

## What is KeepAlive?

**The problem:** Normally, when you stop chatting, the session goes idle. Tasks pause. That's fine for quick things, but it breaks overnight builds.

**The solution:** KeepAlive tells your gateway "keep this session running for X hours, even if I'm not here." The task keeps working while you're away.

**Safety built in:**
- Max 24 hours
- Auto-stops after your time estimate
- You can cancel anytime: "cancel afterhours"

**How to enable it:** Your gateway needs a small update (~200 lines of code). Full instructions: [references/gateway-keepalive.md](./references/gateway-keepalive.md). Once it's in, Afterhours will detect it automatically and offer unattended mode.

---

## Files in This Skill

| File | What it does |
|------|--------------|
| `SKILL.md` | Full usage guide for triggering agents — read this first |
| `scripts/afterhours.js` | CLI for task state management (init/status/update/report) |
| `references/task-patterns.md` | Task decomposition patterns (build module, refactor, research, pipeline) |
| `references/gateway-keepalive.md` | KeepAlive implementation spec for gateway developers |
| `afterhours.skill` | Packaged skill file for installation |

---

## Example

**You:** "Use afterhours to build a user authentication module"

**Agent:** "Overnight or while you're around?"

**You:** "Overnight."

**Agent:** "How long will this take? (1-24 hours)"

**You:** "6 hours."

**Agent:** "Got it. Unattended mode is active. Close the laptop — I'll handle it. You'll get a report when it's done."

*You close the laptop and go to bed.*

---

**6 hours later, you wake up and check your chat:**

```
🌙 Afterhours Report — Build User Auth Module
✅ 7/7 steps completed

What got done:
- User model + database schema
- Login, logout, register routes
- Password hashing + JWT tokens
- Tests written and passing
- Wired into the main app
- Docs updated

Ready to use.
```

**That's it.** Ship while you sleep.

---

## Emergency Stop

**Via agent:** "Cancel afterhours" → clears keepAlive, removes cron

**Via CLI:**
```bash
openclaw session <sessionKey> keepalive clear
```

---

## Token Usage

Unattended mode runs autonomously, which means tokens burn while you're away. The agent estimates usage upfront:

> "Estimated ~50k tokens over 8h (model: sonnet-4)"

Actual usage depends on task complexity. The skill surfaces this clearly before starting.

---

## Security: Distribution Builds

If you're building a skill or tool for others (not personal use), Afterhours adds a security scan step before packaging:

**Scans for:**
- Hardcoded paths (`/home/username/...`, `/Users/...`)
- API keys, tokens, secrets (long hex strings)
- Private key blocks (`BEGIN RSA/EC/PRIVATE`)
- Internal IPs or hostnames

**Auto-redacts:**
- Paths → `$WORKSPACE` placeholders or `process.env.VAR` references
- Keys → env var references
- Internal details → generic examples

This ensures you don't accidentally leak personal info when sharing your work.

---

## FAQ

**Q: Does Afterhours work without keepAlive?**  
A: Yes, in attended mode. You stay around while it runs. Great for tasks that take a few hours.

**Q: How do I know if my gateway has keepAlive?**  
A: The skill auto-detects. If you choose unattended mode and it's not available, you'll get a clear message with a link to the implementation spec.

**Q: Can I pause a task mid-run?**  
A: Yes. "Cancel afterhours" stops it immediately. The state file persists, so you can resume manually if needed.

**Q: What happens if a step fails?**  
A: The agent marks it failed, includes the error in the report, and moves to the next step. Nothing gets stuck.

**Q: Can I run multiple Afterhours tasks at once?**  
A: Yes. Each task has its own state file and cron. They don't interfere with each other.

---

## Learn More

- Full skill guide: [SKILL.md](./SKILL.md)
- Task decomposition patterns: [references/task-patterns.md](./references/task-patterns.md)
- KeepAlive implementation spec: [references/gateway-keepalive.md](./references/gateway-keepalive.md)

---

**Ship while you sleep.** 🌙
