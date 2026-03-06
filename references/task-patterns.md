# Task Decomposition Patterns for Afterhours

Use these patterns when breaking a user's request into steps. Each step should be completable in one agent turn (~2–5 min) and produce a checkable artifact.

---

## Pattern A: Build a module / feature

Good for: "build a login system", "add a search endpoint", "create a dashboard"

```
1. Scaffold directory structure + empty files
2. Write the data layer (models / schema / migrations)
3. Write the business logic / service layer
4. Write the API / route handlers
5. Write unit tests for the service layer
6. Write integration tests (hit the endpoint)
7. Wire into the main app (imports, routes, config)
8. Smoke test: run the app, hit the endpoint manually
9. Write a README / usage note
```

**Key:** each step assumes the previous one's output exists on disk. Step N reads files from step N-1.

---

## Pattern B: Refactor / migrate existing code

Good for: "migrate from X to Y", "refactor the auth module", "upgrade dependencies"

```
1. Audit current code — list what needs to change (write findings to a notes file)
2. Set up the new dependency / tooling
3. Migrate component 1 (smallest / most isolated first)
4. Test component 1 in isolation
5. Migrate component 2
6. Test component 2
7. ... (repeat per component)
N. Run full test suite
N+1. Fix any regressions
N+2. Clean up old code / dead imports
```

**Key:** migrate smallest/most-isolated first. Each migration step is self-contained. Test after each one — don't batch tests at the end.

---

## Pattern C: Research + implement

Good for: "find the best approach for X and build it", "evaluate options and pick one"

```
1. Research: search for approaches / libraries / patterns. Write findings to notes file.
2. Decision: pick the best approach based on findings. Document why.
3. Scaffold with chosen approach
4. Implement core functionality
5. Add error handling / edge cases
6. Test
7. Document
```

**Key:** steps 1–2 produce a *decision artifact* (a file). Steps 3+ read that file. This way if step 1 or 2 fails, the human can review and correct before implementation starts.

---

## Pattern D: Data pipeline / script

Good for: "write a script that does X", "set up a cron that processes Y"

```
1. Understand the input: fetch/inspect the data source, document the schema
2. Write the parser / input handler
3. Write the transform / processing logic
4. Write the output / sink
5. Test with sample data (create a fixture file)
6. Test with real data (if available)
7. Add error handling + logging
8. Write a usage README
```

---

## Anti-patterns to avoid

- **Steps that depend on external actors** — don't make a step "wait for API key from user". If something is missing, fail fast with a clear error.
- **Steps that are too vague** — "implement the feature" is not a step. "Write the UserService class with login/logout methods" is.
- **Steps that can't be verified** — every step should produce something checkable (a file, a passing test, a CLI output).
- **Too many steps** — 5–10 is the sweet spot. 15+ means you probably have a Pattern A module that should be its own sub-task.

---

## Writing good `context` fields

The `context` field is **baked directly into the cron message** via `build-cron-message`. The isolated agent has NO other context — no workspace knowledge, no memory of prior steps. Everything it needs must be here.

```json
{
  "index": 2,
  "title": "Write the UserService class",
  "context": "Create $WORKSPACE/src/services/UserService.js. It should export a class with: login(email, password) → { token, user } and logout(token) → void. Use the DB helper from $WORKSPACE/src/db/index.js (already created in step 1 — it exports connectDB and query). Passwords are bcrypt hashed (use bcrypt.compare). Tokens are JWT with 24h expiry — the secret is in $WORKSPACE/config/.env as JWT_SECRET (read the file, don't hardcode). After writing, run: node -e \"require('./src/services/UserService.js')\" to confirm it loads without errors.",
  "status": "pending"
}
```

### ✅ Good context checklist
- **Absolute file paths** — don't assume the agent knows where things are
- **Exact commands** to run, with expected output
- **What already exists** — mention files from prior steps and what they export
- **How to verify** — a command or check the agent can run to confirm it worked
- **User preferences** baked in from the initial prompt

### ❌ Bad context
- `""` (empty) — the step will fail, the agent has nothing to go on
- `"implement login"` — too vague, agent guesses wrong
- `"see step 1 for the DB setup"` — step 1's context isn't available, this is a dead reference
- `"use the usual config"` — there is no "usual" for an isolated agent with zero memory
