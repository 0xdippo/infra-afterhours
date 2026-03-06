# Gateway KeepAlive Feature Spec

## Problem
Cron jobs targeting sessions only fire when the session is "awake" (receiving messages or heartbeats). When a session goes idle, crons queue but don't execute. This breaks autonomous multi-step tasks like Afterhours that need to run unattended.

## Solution
Add a session-level `keepAlive` flag. When set, the gateway treats the session as active even when no messages are coming in, allowing crons to fire autonomously.

---

## API Changes

### Set KeepAlive
**Endpoint:** `POST /api/v1/sessions/:sessionKey/keepalive`

**Request:**
```json
{
  "durationMs": 28800000,  // 8 hours (required, max 86400000 = 24h)
  "reason": "Afterhours task: Build Auth Module"  // optional
}
```

**Response:**
```json
{
  "ok": true,
  "expiresAt": "2026-02-06T02:15:00.000Z",
  "durationMs": 28800000
}
```

### Clear KeepAlive
**Endpoint:** `DELETE /api/v1/sessions/:sessionKey/keepalive`

**Response:**
```json
{
  "ok": true,
  "cleared": true
}
```

### Get KeepAlive Status
**Endpoint:** `GET /api/v1/sessions/:sessionKey/keepalive`

**Response:**
```json
{
  "active": true,
  "expiresAt": "2026-02-06T02:15:00.000Z",
  "remainingMs": 21600000,
  "reason": "Afterhours task: Build Auth Module",
  "setAt": "2026-02-05T18:15:00.000Z"
}
```

---

## Session State Schema

Add to session object:

```javascript
{
  // existing fields...
  keepAlive: {
    expiresAt: number,     // unix timestamp in ms
    reason: string,        // optional, for debugging/visibility
    setAt: number          // unix timestamp in ms
  } | null
}
```

---

## Implementation Details

### 1. Persistence
- Write `keepAlive` field to session state file on disk
- On gateway restart, reload all sessions and their `keepAlive` state
- If `expiresAt` has already passed on reload, clear it immediately

### 2. Idle Detection Changes
Current logic (pseudocode):
```javascript
function isSessionActive(session) {
  return (now() - session.lastMessageAt) < IDLE_THRESHOLD;
}
```

New logic:
```javascript
function isSessionActive(session) {
  if (session.keepAlive && session.keepAlive.expiresAt > now()) {
    return true;  // keepAlive overrides idle detection
  }
  return (now() - session.lastMessageAt) < IDLE_THRESHOLD;
}
```

### 3. Expiry Cleanup
- Background task runs every 60 seconds
- For each session with `keepAlive`, check if `expiresAt < now()`
- If expired, clear the flag and log: `[keepAlive] expired for session ${sessionKey}`

### 4. Limits and Guards
- **Max duration:** 24 hours (86400000ms). Reject requests for longer.
- **Max concurrent:** No limit per session, but last-wins if multiple tasks set it.
- **Auto-expiry:** Always. No way to set indefinite keepAlive.
- **Logging:** Log every set/clear/expiry event with sessionKey + reason.

---

## Integration with Afterhours

### When Task Starts (Unattended Mode)
1. User says "yes" to unattended → Afterhours prompts: "Estimated runtime? (1-24h, default 8)"
2. User enters duration (or hits enter for 8h)
3. Afterhours calls: `POST /sessions/:key/keepalive` with `durationMs = (hours + 1) * 3600000`
4. Afterhours creates systemEvent cron: fires every 5 min, checks state, spawns sub-agents
5. Confirms: "🌙 Unattended mode active. Estimated ~50k tokens over 8h. To stop: tell me 'cancel afterhours' or run `openclaw session :key keepalive clear`"

### When Task Completes
1. Final step runs report
2. Afterhours calls: `DELETE /sessions/:key/keepalive`
3. Afterhours removes the systemEvent cron
4. Prompts: "Task done. Clear work context to free memory? (y/n)"

### If Task Stalls/Errors
- KeepAlive expires automatically (user's estimated duration + 1h buffer)
- Session returns to normal idle behavior
- Cron stops firing (session goes idle)
- No runaway resource use

---

## Visibility

### In `session_status` Output
Add a block when keepAlive is active:

```
🌙 KeepAlive: active
   Expires: 2026-02-06 02:15 UTC (6h 32m remaining)
   Reason: Afterhours task "Build MoltSync Skill"
   Tokens (session): ~12,450 (estimated ~38k remaining)
```

### CLI Command
```bash
openclaw status --keepalive
```

Output:
```
Sessions with KeepAlive:
  agent:main:main
    Expires: 2026-02-06 02:15 UTC (6h 32m remaining)
    Reason: Afterhours task "Build MoltSync Skill"
    Tokens: ~12k

  agent:main:telegram:user123
    Expires: 2026-02-05 22:00 UTC (3h 45m remaining)
    Reason: Afterhours task "Refactor API"
    Tokens: ~8k
```

---

## Emergency Stop

### Via Agent
User tells agent: **"cancel afterhours"**

Agent recognizes command → calls `DELETE /sessions/:key/keepalive` + removes cron → confirms: "Afterhours canceled. KeepAlive cleared."

### Via CLI
```bash
openclaw session agent:main:main keepalive clear
```

Output:
```
✓ KeepAlive cleared for session agent:main:main
```

---

## Rollback Plan

If keepAlive causes issues (resource spikes, unexpected behavior):

1. **Feature flag:** Add `KEEPALIVE_ENABLED=false` env var to gateway. When false, all keepAlive API calls return 501 Not Implemented.
2. **Session cleanup:** On rollback, iterate all sessions and clear their `keepAlive` field. Log how many were cleared.
3. **Skill compatibility:** Afterhours detects 501 response → falls back to "attended mode only" message: "KeepAlive is disabled. Afterhours works for tasks while you're around, but not true overnight."
4. **No data loss:** Task state persists on disk. Users can resume manually if needed.

---

## Testing Plan

### Phase 1: Local Testing
1. Set keepAlive on a session via API
2. Verify session stays "active" even after IDLE_THRESHOLD
3. Create a systemEvent cron → verify it fires while session is idle
4. Let keepAlive expire → verify cron stops firing
5. Restart gateway → verify keepAlive reloads from disk

### Phase 2: Real-World Task
1. Run Afterhours with unattended mode (8h estimate)
2. Close laptop / stop all input
3. Come back in 4h → verify task progressed
4. Verify keepAlive auto-expires at 9h (8h + 1h buffer)
5. Verify final report was sent
6. Verify keepAlive was cleared

### Phase 3: Edge Cases
1. Set keepAlive, immediately clear it → verify cron stops
2. Set keepAlive on two tasks in same session → verify last-wins
3. Gateway crash mid-task → restart, verify keepAlive restored
4. Set 24h keepAlive → verify it's allowed (at the cap)
5. Try to set 25h keepAlive → verify rejection (400 error)

---

## Open Questions

1. **Token burn visibility:** Should we track per-keepAlive token usage separately, or is session-level enough?
2. **Multi-agent collision:** If two agents (main + isolated) both try to set keepAlive on main, does isolated even have permission? Should we restrict to same-agent-only?
3. **Cost alerts:** Should the gateway warn when estimated cost exceeds a threshold (e.g. $5)?

---

## Summary

- **What it does:** Keeps sessions "awake" so crons fire autonomously
- **How:** Session-level flag, persisted to disk, checked in idle detection
- **Limits:** 24h max, auto-expiry, no indefinite keepAlive
- **Visibility:** session_status, CLI, logs
- **Safety:** Emergency stop via agent or CLI, rollback via feature flag
- **UX:** User chooses duration upfront, prompted for cleanup at end

This makes Afterhours work as advertised: close the laptop, come back to a finished task.
