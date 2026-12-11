import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { config, status } from "$lib/services/backend";
import { setMockMode } from "$lib/services/mock";
import {
  MAX_TASK_BYTES,
  RUNS_BUSY_ERROR,
  RUNS_DEMO_ERROR,
  RUNS_UNSUPPORTED_ERROR,
  YOLO_MASTER_ERROR,
  getAgentRun,
  listAgentRuns,
  normalizeRunList,
  startAgentRun,
} from "$lib/services/agentRuns";
import AgentRunsPanel from "$lib/components/toolbox/AgentRunsPanel.svelte";
import ToolsPage from "../src/routes/tools/+page.svelte";

type Task = { id: string; task: string; status: string; result: string | null; created_at: string; updated_at: string };

/** A tiny in-memory `openshield serve` agent API. */
function fakeServer() {
  const state = {
    tasks: [] as Task[],
    master: true,
    maxConcurrent: 4,
    seq: 0,
  };
  const json = (body: unknown, code = 200) =>
    new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
  const listBody = () => ({
    tasks: [...state.tasks].reverse(),
    running: state.tasks.filter((t) => t.status === "running").length,
    limits: { max_concurrent: state.maxConcurrent, max_timeout_secs: 3600, max_turns: 200 },
  });
  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const p = url.pathname;
    if (p === "/api/v1/agent" && method === "GET") return json(listBody());
    if (p === "/api/v1/agent" && method === "POST") {
      const body = JSON.parse(String(init?.body));
      if (body.yolo && !state.master) return json({ error: "forbidden: master token required" }, 403);
      if (state.tasks.filter((t) => t.status === "running").length >= state.maxConcurrent) {
        return json({ error: "4 agent tasks are already running; wait for one to finish" }, 429);
      }
      state.seq += 1;
      const id = `task-${state.seq}`;
      state.tasks.push({
        id,
        task: body.task,
        status: "running",
        result: null,
        created_at: "2026-12-11T10:00:00Z",
        updated_at: "2026-12-11T10:00:00Z",
      });
      return json({ task_id: id }, 202);
    }
    const m = p.match(/^\/api\/v1\/agent\/([^/]+)$/);
    if (m) {
      const t = state.tasks.find((x) => x.id === decodeURIComponent(m[1]));
      return t ? json(t) : json({ error: "Task not found" }, 404);
    }
    if (p === "/api/v1/health") return json({ status: "ok" });
    return json({ error: "unexpected" }, 404);
  });
  return { state, handler };
}

let server: ReturnType<typeof fakeServer>;

beforeEach(() => {
  setMockMode(false);
  config.set({ host: "127.0.0.1", port: 9310, token: "master-token" });
  status.set("connected");
  server = fakeServer();
  vi.stubGlobal("fetch", server.handler);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  status.set("disconnected");
  setMockMode(false);
});

function calls(method: string, path: string) {
  return server.handler.mock.calls.filter(
    ([input, init]) => (init?.method ?? "GET") === method && new URL(String(input)).pathname === path,
  );
}

describe("agent runs service", () => {
  it("normalizes the list, keeping the server's limits and skipping junk", () => {
    const l = normalizeRunList({
      tasks: [
        { id: "b", task: "two", status: "completed", result: "done", created_at: "x", updated_at: "y" },
        { id: "a", task: "one", status: "weird" },
        { task: "no id" },
      ],
      running: 1,
      limits: { max_concurrent: 2, max_timeout_secs: 60, max_turns: 10 },
    });
    expect(l?.runs.map((r) => [r.id, r.status])).toEqual([
      ["b", "completed"],
      ["a", "running"],
    ]);
    expect(l?.limits).toEqual({ maxConcurrent: 2, maxTimeoutSecs: 60, maxTurns: 10 });
    expect(normalizeRunList({ nope: 1 })).toBeNull();
    // Missing limits fall back to the server defaults.
    expect(normalizeRunList({ tasks: [] })?.limits.maxConcurrent).toBe(4);
  });

  it("starts a run with the bearer token and the server's field names", async () => {
    const r = await startAgentRun({ task: "  fix the bug  ", maxTurns: 7, timeoutSecs: 90, yolo: false });
    expect(r).toEqual({ success: true, data: "task-1" });
    const [input, init] = calls("POST", "/api/v1/agent")[0];
    expect(new URL(String(input)).pathname).toBe("/api/v1/agent");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer master-token");
    expect(JSON.parse(String(init?.body))).toEqual({ task: "fix the bug", max_turns: 7, timeout_secs: 90, yolo: false });
    const one = await getAgentRun("task-1");
    expect(one.success && one.data.status).toBe("running");
  });

  it("checks the task before sending it", async () => {
    expect((await startAgentRun({ task: "   ", maxTurns: 1, timeoutSecs: 1, yolo: false })).success).toBe(false);
    const big = "x".repeat(MAX_TASK_BYTES + 1);
    expect((await startAgentRun({ task: big, maxTurns: 1, timeoutSecs: 1, yolo: false })).success).toBe(false);
    expect(server.handler).not.toHaveBeenCalled();
  });

  it("explains the server's refusals", async () => {
    server.state.master = false;
    expect(await startAgentRun({ task: "t", maxTurns: 1, timeoutSecs: 1, yolo: true })).toEqual({
      success: false,
      error: YOLO_MASTER_ERROR,
    });
    server.state.maxConcurrent = 0;
    expect(await startAgentRun({ task: "t", maxTurns: 1, timeoutSecs: 1, yolo: false })).toEqual({
      success: false,
      error: RUNS_BUSY_ERROR,
    });
  });

  it("recognizes an older server without the list route", async () => {
    server.handler.mockImplementationOnce(async () => new Response("", { status: 405 }));
    expect(await listAgentRuns()).toEqual({ success: false, error: RUNS_UNSUPPORTED_ERROR });
  });

  it("never calls the server in Demo mode", async () => {
    setMockMode(true);
    expect(await listAgentRuns()).toEqual({ success: false, error: RUNS_DEMO_ERROR });
    expect(await startAgentRun({ task: "t", maxTurns: 1, timeoutSecs: 1, yolo: false })).toEqual({
      success: false,
      error: RUNS_DEMO_ERROR,
    });
    expect(server.handler).not.toHaveBeenCalled();
  });
});

describe("agent runs panel", () => {
  it("starts a run, polls while it runs, and shows the result", async () => {
    const intervals: (() => void)[] = [];
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 3000) intervals.push(fn);
      return realSetInterval(() => {}, 1_000_000);
    }) as typeof setInterval);

    render(AgentRunsPanel);
    expect(await screen.findByText("No agent runs yet.")).toBeTruthy();
    const form = screen.getByRole("form", { name: "Start an agent run" });
    const startBtn = within(form).getByRole("button", { name: "Start run" }) as HTMLButtonElement;
    expect(startBtn.disabled).toBe(true);

    await fireEvent.input(within(form).getByLabelText("Task"), { target: { value: "Write the changelog" } });
    // An emptied field falls back to the server default; out-of-range values
    // are stopped by the inputs' own min/max before submit.
    await fireEvent.input(within(form).getByLabelText("Max turns"), { target: { value: "" } });
    await fireEvent.input(within(form).getByLabelText(/Timeout/), { target: { value: "120" } });
    await fireEvent.click(startBtn);

    const row = await screen.findByTestId("agent-run");
    expect(within(row).getByText("Write the changelog")).toBeTruthy();
    expect(within(row).getByTestId("run-status").textContent).toBe("running");
    expect(JSON.parse(String(calls("POST", "/api/v1/agent")[0][1]?.body))).toMatchObject({
      task: "Write the changelog",
      max_turns: 50,
      timeout_secs: 120,
      yolo: false,
    });
    expect(screen.getByTestId("runs-summary").textContent).toContain("1 of 4 running");

    // The run finishes; the next poll picks it up.
    Object.assign(server.state.tasks[0], { status: "completed", result: "CHANGELOG.md updated" });
    expect(intervals).toHaveLength(1);
    intervals[0]();
    await waitFor(() =>
      expect(within(screen.getByTestId("agent-run")).getByTestId("run-status").textContent).toBe("completed"),
    );
    expect(screen.queryByTestId("run-result")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Show result of Write the changelog" }));
    expect(screen.getByTestId("run-result").textContent).toBe("CHANGELOG.md updated");

    // Nothing is running any more: polling stops hitting the server.
    const before = calls("GET", "/api/v1/agent").length;
    intervals[0]();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls("GET", "/api/v1/agent").length).toBe(before);
  });

  it("warns before an auto-approve run and explains a limited token", async () => {
    server.state.master = false;
    render(AgentRunsPanel);
    await screen.findByText("No agent runs yet.");
    expect(screen.queryByTestId("yolo-warning")).toBeNull();
    await fireEvent.click(screen.getByLabelText(/Auto-approve tool calls/));
    expect(screen.getByTestId("yolo-warning").textContent).toContain("master token");
    await fireEvent.input(screen.getByLabelText("Task"), { target: { value: "deploy" } });
    await fireEvent.click(screen.getByRole("button", { name: "Start run" }));
    expect((await screen.findByRole("alert")).textContent).toContain(YOLO_MASTER_ERROR);
    expect(screen.queryByTestId("agent-run")).toBeNull();
  });

  it("disables Start while the server is at its concurrency limit", async () => {
    server.state.maxConcurrent = 1;
    server.state.tasks.push({ id: "busy", task: "long job", status: "running", result: null, created_at: "", updated_at: "" });
    render(AgentRunsPanel);
    expect(await screen.findByTestId("runs-capacity")).toBeTruthy();
    await fireEvent.input(screen.getByLabelText("Task"), { target: { value: "another" } });
    expect((screen.getByRole("button", { name: "Start run" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is reachable as the Runs tab of the tools page", async () => {
    render(ToolsPage);
    await fireEvent.click(await screen.findByRole("tab", { name: "Runs" }));
    expect(await screen.findByText("No agent runs yet.")).toBeTruthy();
    expect(window.location.search).toContain("tab=runs");
  });
});
