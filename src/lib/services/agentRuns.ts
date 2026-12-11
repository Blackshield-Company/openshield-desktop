/**
 * Agent runs: headless agent tasks on the core (`POST /api/v1/agent`,
 * `GET /api/v1/agent`, `GET /api/v1/agent/:id`). A run works on its own
 * until it completes or fails; the app starts runs and watches them.
 *
 * Like the rest of the services, every call resolves to a `Result` and
 * never throws. Demo mode has no runs (they would execute real tools).
 */

import { get } from "svelte/store";
import { RATE_LIMIT_ERROR, request, type Result } from "./backend";
import { mockMode } from "./mock";

// ── Types ────────────────────────────────────────────────────────────────

export type AgentRunStatus = "running" | "completed" | "failed";

export interface AgentRun {
  id: string;
  task: string;
  status: AgentRunStatus;
  /** Final summary (completed) or error text (failed); null while running. */
  result: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRunLimits {
  maxConcurrent: number;
  maxTimeoutSecs: number;
  maxTurns: number;
}

export interface AgentRunList {
  /** Newest first, as the server sends them. */
  runs: AgentRun[];
  running: number;
  limits: AgentRunLimits;
}

export interface AgentRunInput {
  task: string;
  maxTurns: number;
  timeoutSecs: number;
  /** Auto-approve tool calls. The server only allows this with the master token. */
  yolo: boolean;
}

// ── Errors ───────────────────────────────────────────────────────────────

export const RUNS_DEMO_ERROR =
  "Demo mode has no agent runs. Turn Demo mode off and connect an openshield serve backend.";
export const RUNS_UNSUPPORTED_ERROR =
  "This openshield server can't list agent runs yet. Update openshield to a build with GET /api/v1/agent.";
export const RUNS_BUSY_ERROR =
  "The server is already running as many agent tasks as it allows. Wait for one to finish.";
export const YOLO_MASTER_ERROR =
  "Auto-approve needs the desktop master token. This device is paired with a limited token; start the run without auto-approve.";
export const RUNS_BAD_SHAPE_ERROR = "The server sent a response this app doesn't recognize.";

/** Same cap as the server (MAX_AGENT_TASK_BYTES). */
export const MAX_TASK_BYTES = 32 * 1024;

/** Server defaults when nothing is chosen (AgentTaskRequest). */
export const DEFAULT_MAX_TURNS = 50;
export const DEFAULT_TIMEOUT_SECS = 300;

const FALLBACK_LIMITS: AgentRunLimits = { maxConcurrent: 4, maxTimeoutSecs: 3600, maxTurns: 200 };

export function taskBytes(task: string): number {
  return new TextEncoder().encode(task.trim()).length;
}

// ── Normalizers (exported for tests) ─────────────────────────────────────

function obj(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function posInt(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}

export function normalizeRun(raw: unknown): AgentRun | null {
  const o = obj(raw);
  if (!o || typeof o.id !== "string" || !o.id) return null;
  const status: AgentRunStatus =
    o.status === "completed" || o.status === "failed" ? o.status : "running";
  return {
    id: o.id,
    task: typeof o.task === "string" ? o.task : "",
    status,
    result: typeof o.result === "string" ? o.result : null,
    createdAt: typeof o.created_at === "string" ? o.created_at : "",
    updatedAt: typeof o.updated_at === "string" ? o.updated_at : "",
  };
}

export function normalizeRunList(raw: unknown): AgentRunList | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.tasks)) return null;
  const runs = o.tasks.map(normalizeRun).filter((r): r is AgentRun => r !== null);
  const l = obj(o.limits) ?? {};
  return {
    runs,
    running:
      typeof o.running === "number" ? o.running : runs.filter((r) => r.status === "running").length,
    limits: {
      maxConcurrent: posInt(l.max_concurrent, FALLBACK_LIMITS.maxConcurrent),
      maxTimeoutSecs: posInt(l.max_timeout_secs, FALLBACK_LIMITS.maxTimeoutSecs),
      maxTurns: posInt(l.max_turns, FALLBACK_LIMITS.maxTurns),
    },
  };
}

// ── API ──────────────────────────────────────────────────────────────────

export async function listAgentRuns(): Promise<Result<AgentRunList>> {
  if (get(mockMode)) return { success: false, error: RUNS_DEMO_ERROR };
  const r = await request<unknown>("/api/v1/agent", undefined, { errorDetail: true });
  if (!r.success) {
    // Older cores only had POST on this route (405) or nothing at all (404).
    if (/HTTP 40[45]/.test(r.error)) return { success: false, error: RUNS_UNSUPPORTED_ERROR };
    return r;
  }
  const list = normalizeRunList(r.data);
  return list ? { success: true, data: list } : { success: false, error: RUNS_BAD_SHAPE_ERROR };
}

export async function getAgentRun(id: string): Promise<Result<AgentRun>> {
  if (get(mockMode)) return { success: false, error: RUNS_DEMO_ERROR };
  const r = await request<unknown>(`/api/v1/agent/${encodeURIComponent(id)}`, undefined, {
    errorDetail: true,
  });
  if (!r.success) return r;
  const run = normalizeRun(r.data);
  return run ? { success: true, data: run } : { success: false, error: RUNS_BAD_SHAPE_ERROR };
}

/** Start a run. Resolves to the new run's id. */
export async function startAgentRun(input: AgentRunInput): Promise<Result<string>> {
  if (get(mockMode)) return { success: false, error: RUNS_DEMO_ERROR };
  const task = input.task.trim();
  if (!task) return { success: false, error: "Describe the task first." };
  if (taskBytes(task) > MAX_TASK_BYTES) {
    return { success: false, error: `The task is longer than ${MAX_TASK_BYTES / 1024} KB.` };
  }
  const r = await request<unknown>(
    "/api/v1/agent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        task,
        max_turns: input.maxTurns,
        timeout_secs: input.timeoutSecs,
        yolo: input.yolo,
      }),
    },
    { errorDetail: true },
  );
  if (!r.success) {
    if (r.error === RATE_LIMIT_ERROR) return { success: false, error: RUNS_BUSY_ERROR };
    if (input.yolo && (/master token required/i.test(r.error) || /HTTP 403/.test(r.error))) {
      return { success: false, error: YOLO_MASTER_ERROR };
    }
    return r;
  }
  const id = obj(r.data)?.task_id;
  return typeof id === "string" && id
    ? { success: true, data: id }
    : { success: false, error: RUNS_BAD_SHAPE_ERROR };
}
