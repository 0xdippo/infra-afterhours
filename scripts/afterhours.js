#!/usr/bin/env node
/**
 * afterhours.js — CLI for Afterhours task state management.
 *
 * Subcommands:
 *   init    <taskId> <title> --steps "step1|step2|..."   Create task state
 *   status  <taskId>                                     Print current state
 *   update  <taskId> <stepIndex> <done|failed> "<note>"  Update one step
 *   set-cron <taskId> <cronJobId>                        Store cron job ID
 *   report  <taskId>                                     Generate completion report
 *
 * State lives at: data/afterhours/<taskId>/state.json
 */

"use strict";

import fs   from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ── paths ──────────────────────────────────────────────────────────────────
const WORKSPACE = process.env.CLAWD_WORKSPACE || process.cwd();
const SELF       = fileURLToPath(import.meta.url);           // absolute path to this script
const DATA_ROOT  = path.resolve(WORKSPACE, "data", "afterhours");

function stateDir(taskId)  { return path.join(DATA_ROOT, taskId); }
function stateFile(taskId) { return path.join(stateDir(taskId), "state.json"); }

// ── helpers ────────────────────────────────────────────────────────────────
function readState(taskId) {
  const f = stateFile(taskId);
  if (!fs.existsSync(f)) {
    console.error(`[afterhours] state not found: ${f}`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

function writeState(taskId, state) {
  const dir = stateDir(taskId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFile(taskId), JSON.stringify(state, null, 2));
}

function now() { return new Date().toISOString(); }

// ── subcommands ────────────────────────────────────────────────────────────

function cmdInit(taskId, title, stepsRaw) {
  if (!taskId || !title || !stepsRaw) {
    console.error("Usage: afterhours.js init <taskId> <title> --steps \"step1|step2|...\"");
    process.exit(1);
  }

  const steps = stepsRaw.split("|").map((s, i) => ({
    index:       i,
    title:       s.trim(),
    status:      "pending",       // pending | done | failed | skipped
    context:     "",              // fill this in manually after init
    result:      null,
    completedAt: null,
  }));

  const state = {
    v:           1,
    taskId,
    title,
    createdAt:   now(),
    updatedAt:   now(),
    cronJobId:   null,
    steps,
    summary:     { total: steps.length, done: 0, failed: 0, pending: steps.length },
  };

  writeState(taskId, state);
  console.log(`[afterhours] init OK — ${steps.length} steps written to ${stateFile(taskId)}`);
  console.log(`  Next: open the state file and fill in "context" for each step.`);
}

function cmdStatus(taskId) {
  const s = readState(taskId);
  console.log(`\n── Afterhours: ${s.title} (${s.taskId}) ──`);
  console.log(`   Created: ${s.createdAt} | Updated: ${s.updatedAt}`);
  console.log(`   Cron: ${s.cronJobId ?? "not set"}`);
  console.log(`   Progress: ${s.summary.done}/${s.summary.total} done, ${s.summary.failed} failed, ${s.summary.pending} pending\n`);

  for (const step of s.steps) {
    const icon = step.status === "done" ? "✅" : step.status === "failed" ? "❌" : step.status === "skipped" ? "⏭️" : "⏳";
    console.log(`  ${icon} [${step.index}] ${step.title}  (${step.status})`);
    if (step.result)      console.log(`        → ${step.result}`);
    if (step.completedAt) console.log(`        @ ${step.completedAt}`);
  }
  console.log();
}

function cmdUpdate(taskId, stepIndexRaw, statusRaw, note) {
  const stepIndex = Number(stepIndexRaw);
  const status    = statusRaw?.toLowerCase();

  if (isNaN(stepIndex) || !["done", "failed", "skipped"].includes(status)) {
    console.error('Usage: afterhours.js update <taskId> <stepIndex> <done|failed|skipped> "<note>"');
    process.exit(1);
  }

  const state = readState(taskId);
  const step  = state.steps[stepIndex];
  if (!step) {
    console.error(`[afterhours] step ${stepIndex} not found (total: ${state.steps.length})`);
    process.exit(1);
  }
  if (step.status !== "pending") {
    console.error(`[afterhours] step ${stepIndex} is already "${step.status}" — not updating.`);
    process.exit(1);
  }

  step.status      = status;
  step.result      = note || null;
  step.completedAt = now();
  state.updatedAt  = now();

  // recompute summary
  state.summary = {
    total:   state.steps.length,
    done:    state.steps.filter(s => s.status === "done").length,
    failed:  state.steps.filter(s => s.status === "failed").length,
    pending: state.steps.filter(s => s.status === "pending").length,
  };

  writeState(taskId, state);
  console.log(`[afterhours] step ${stepIndex} → ${status}. ${state.summary.pending} pending remaining.`);

  // hint if all done
  if (state.summary.pending === 0) {
    console.log(`  All steps resolved. Run: node skills/afterhours/scripts/afterhours.js report ${taskId}`);
  }
}

function cmdSetCron(taskId, cronJobId) {
  if (!cronJobId) {
    console.error("Usage: afterhours.js set-cron <taskId> <cronJobId>");
    process.exit(1);
  }
  const state      = readState(taskId);
  state.cronJobId  = cronJobId;
  state.updatedAt  = now();
  writeState(taskId, state);
  console.log(`[afterhours] cronJobId set: ${cronJobId}`);
}

function cmdBuildCronMessage(taskId) {
  const state = readState(taskId);
  const nextStep = state.steps.find(s => s.status === "pending");

  if (!nextStep) {
    console.log("ALL_DONE");
    return;
  }

  const cronJobId     = state.cronJobId || "<cronJobId-not-set>";
  const stateFilePath = path.resolve(DATA_ROOT, state.taskId, "state.json");

  const lines = [
    `[AFTERHOURS CHECK-IN]`,
    `You are an autonomous worker executing one step of a multi-step task.`,
    `You have NO prior context — everything you need is in this message.`,
    ``,
    `Task: ${state.title}`,
    `Workspace: ${WORKSPACE}`,
    `State file: ${stateFilePath}`,
    `Cron Job ID: ${cronJobId}`,
    ``,
    `─── EXPECTED STEP ───`,
    `Step [${nextStep.index}]: ${nextStep.title}`,
    ``,
    (nextStep.context || `(no context — read state file for details: ${stateFilePath})`).replaceAll("$WORKSPACE", WORKSPACE).replaceAll("$SELF", SELF),
    ``,
    `─── INSTRUCTIONS ───`,
    `1. VERIFY: Run this first:`,
    `     node ${SELF} status ${state.taskId}`,
    `   Confirm Step [${nextStep.index}] is still "pending".`,
    `   • If already done → read ${stateFilePath}, find the next pending step, use ITS context.`,
    `   • If no steps are pending → run report, send to user, remove cron. Done.`,
    ``,
    `2. EXECUTE the step. Work in ${WORKSPACE}. Use exec, read, write as needed.`,
    ``,
    `3. MARK DONE:`,
    `     node ${SELF} update ${state.taskId} ${nextStep.index} done "<1-2 sentence summary>"`,
    `   (Use "failed" with error details if it didn't work.)`,
    ``,
    `4. CHECK WHAT'S NEXT:`,
    `     node ${SELF} build-cron-message ${state.taskId}`,
    `   • If it prints ALL_DONE:`,
    `       - Run: node ${SELF} report ${state.taskId}`,
    `       - Send the report as a message to the user`,
    `       - Remove cron job ${cronJobId}`,
    `   • Otherwise: exit. The next cron turn will pick up the next step.`,
    ``,
    `RULES:`,
    `- Do exactly ONE step per turn.`,
    `- If a step fails, mark it failed — don't get stuck.`,
    `- If anything is unclear, send an alert to the user and exit.`,
  ];

  console.log(lines.join("\n"));
}

function cmdReport(taskId) {
  const s = readState(taskId);

  const duration = (() => {
    const start = Date.parse(s.createdAt);
    const end   = Math.max(...s.steps.filter(st => st.completedAt).map(st => Date.parse(st.completedAt)), start);
    const mins  = Math.round((end - start) / 60000);
    if (mins < 60) return `${mins}m`;
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  })();

  const lines = [];
  lines.push(`## 🌙 Afterhours Report — ${s.title}`);
  lines.push(`Started: ${s.createdAt} | Duration: ${duration}`);
  lines.push(`Progress: ${s.summary.done}/${s.summary.total} completed`);
  lines.push("");

  // ✅ completed
  const done = s.steps.filter(st => st.status === "done");
  if (done.length) {
    lines.push(`### ✅ Completed (${done.length}/${s.summary.total})`);
    for (const st of done) {
      lines.push(`- **[${st.index}] ${st.title}**`);
      if (st.result) lines.push(`  → ${st.result}`);
    }
    lines.push("");
  }

  // ❌ failed
  const failed = s.steps.filter(st => st.status === "failed");
  if (failed.length) {
    lines.push(`### ❌ Failed (${failed.length})`);
    for (const st of failed) {
      lines.push(`- **[${st.index}] ${st.title}**`);
      if (st.result) lines.push(`  → ${st.result}`);
    }
    lines.push("");
  }

  // ⏭️ skipped
  const skipped = s.steps.filter(st => st.status === "skipped");
  if (skipped.length) {
    lines.push(`### ⏭️ Skipped (${skipped.length})`);
    for (const st of skipped) {
      lines.push(`- **[${st.index}] ${st.title}** — ${st.result || "no note"}`);
    }
    lines.push("");
  }

  // ⏳ still pending (shouldn't happen at report time, but just in case)
  const pending = s.steps.filter(st => st.status === "pending");
  if (pending.length) {
    lines.push(`### ⏳ Still Pending (${pending.length})`);
    for (const st of pending) {
      lines.push(`- **[${st.index}] ${st.title}**`);
    }
    lines.push("");
  }

  // 💡 needs attention = anything failed or pending
  if (failed.length || pending.length) {
    lines.push(`### 💡 Needs Attention`);
    for (const st of [...failed, ...pending]) {
      lines.push(`- [${st.index}] ${st.title} (${st.status})${st.result ? " — " + st.result : ""}`);
    }
    lines.push("");
  }

  const report = lines.join("\n");
  console.log(report);
  return report;
}

// ── router ─────────────────────────────────────────────────────────────────

const [, , cmd, ...args] = process.argv;

switch (cmd) {
  case "init": {
    const taskId = args[0];
    const title  = args[1];
    const stepsFlag = args.indexOf("--steps");
    const stepsRaw  = stepsFlag >= 0 ? args[stepsFlag + 1] : null;
    cmdInit(taskId, title, stepsRaw);
    break;
  }
  case "status":   cmdStatus(args[0]); break;
  case "update":   cmdUpdate(args[0], args[1], args[2], args.slice(3).join(" ")); break;
  case "set-cron":            cmdSetCron(args[0], args[1]); break;
  case "build-cron-message":  cmdBuildCronMessage(args[0]); break;
  case "report":              cmdReport(args[0]); break;
  default:
    console.log(`
afterhours.js — Afterhours task state CLI

  init                <taskId> <title> --steps "step1|step2|..."   Create task
  status              <taskId>                                     Show state
  update              <taskId> <stepIndex> <done|failed> "<note>"  Update step
  set-cron            <taskId> <cronJobId>                         Store cron ID
  build-cron-message  <taskId>                                     Output self-contained cron message for next step (or ALL_DONE)
  report              <taskId>                                     Generate report
    `);
}
