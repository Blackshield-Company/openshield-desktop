<script lang="ts">
  /**
   * Runs tab: headless agent runs on the server (`POST /api/v1/agent`).
   * A run works through its task on its own and ends completed or failed;
   * this panel starts runs and watches them (polling only while any run is
   * still going).
   */
  import { onMount } from "svelte";
  import {
    DEFAULT_MAX_TURNS,
    DEFAULT_TIMEOUT_SECS,
    MAX_TASK_BYTES,
    listAgentRuns,
    startAgentRun,
    taskBytes,
    type AgentRun,
    type AgentRunList,
  } from "$lib/services/agentRuns";

  const POLL_MS = 3000;

  let list: AgentRunList | null = null;
  let loading = false;
  let loaded = false;
  let error: string | null = null;

  let task = "";
  let maxTurns: number | null = DEFAULT_MAX_TURNS;
  let timeoutSecs: number | null = DEFAULT_TIMEOUT_SECS;
  let yolo = false;
  let starting = false;
  let expanded: Record<string, boolean> = {};
  /** Bumped by every refresh/start; a poll that started earlier is discarded. */
  let changeSeq = 0;

  async function refresh() {
    changeSeq += 1;
    loading = true;
    try {
      const r = await listAgentRuns();
      if (r.success) {
        list = r.data;
        error = null;
      } else {
        error = r.error;
      }
    } finally {
      loading = false;
      loaded = true;
    }
  }

  async function poll() {
    if (typeof document !== "undefined" && document.hidden) return;
    if (loading || starting || !list || list.running === 0) return;
    const seq = changeSeq;
    const r = await listAgentRuns();
    if (!r.success || seq !== changeSeq) return;
    list = r.data;
  }

  function clamp(v: number | null, fallback: number, max: number): number {
    const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback;
    return Math.min(Math.max(n, 1), max);
  }

  async function start(e: SubmitEvent) {
    e.preventDefault();
    if (!canStart) return;
    starting = true;
    changeSeq += 1;
    error = null;
    try {
      const r = await startAgentRun({
        task,
        maxTurns: clamp(maxTurns, DEFAULT_MAX_TURNS, limits.maxTurns),
        timeoutSecs: clamp(timeoutSecs, DEFAULT_TIMEOUT_SECS, limits.maxTimeoutSecs),
        yolo,
      });
      if (r.success) {
        task = "";
        yolo = false;
        await refresh();
      } else {
        error = `Couldn't start the run: ${r.error}`;
      }
    } finally {
      starting = false;
    }
  }

  function toggle(run: AgentRun) {
    expanded = { ...expanded, [run.id]: !expanded[run.id] };
  }

  function when(iso: string): string {
    const t = Date.parse(iso);
    return Number.isNaN(t) ? "" : new Date(t).toLocaleString();
  }

  const TONE: Record<AgentRun["status"], string> = { running: "accent", completed: "ok", failed: "err" };

  onMount(() => {
    void refresh();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  });

  $: limits = list?.limits ?? { maxConcurrent: 4, maxTimeoutSecs: 3600, maxTurns: 200 };
  $: bytes = taskBytes(task);
  $: tooLong = bytes > MAX_TASK_BYTES;
  $: atCapacity = list !== null && list.running >= limits.maxConcurrent;
  $: canStart = task.trim().length > 0 && !tooLong && !starting && !atCapacity;
</script>

<section class="tb-panel" aria-label="Agent runs">
  <div class="tb-bar">
    {#if list}
      <span class="tb-summary" data-testid="runs-summary">
        {list.running} of {limits.maxConcurrent} running · {list.runs.length} tracked
      </span>
    {/if}
    <span class="tb-spacer"></span>
    <button type="button" onclick={() => void refresh()} disabled={loading}>
      {loading ? "Refreshing…" : "Refresh"}
    </button>
  </div>

  {#if error}
    <div class="tb-err" role="alert">
      <span>{error}</span>
      <button type="button" aria-label="Dismiss error" onclick={() => (error = null)}>✕</button>
    </div>
  {/if}

  <form class="tb-card run-form" onsubmit={start} aria-label="Start an agent run">
    <header><strong>Start an agent run</strong></header>
    <div class="fields">
      <label for="run-task">Task</label>
      <textarea
        id="run-task"
        rows="3"
        bind:value={task}
        placeholder="Add a unit test for the config loader and make it pass"
        spellcheck="false"
      ></textarea>
      <label for="run-turns">Max turns</label>
      <input id="run-turns" type="number" min="1" max={limits.maxTurns} bind:value={maxTurns} />
      <label for="run-timeout">Timeout <small>seconds</small></label>
      <input id="run-timeout" type="number" min="1" max={limits.maxTimeoutSecs} bind:value={timeoutSecs} />
      <span class="label">Approvals</span>
      <label class="check">
        <input type="checkbox" bind:checked={yolo} />
        Auto-approve tool calls (yolo)
      </label>
    </div>

    {#if yolo}
      <p class="tb-bad warn" role="status" data-testid="yolo-warning">
        Auto-approve runs every tool call that would normally ask you first: shell commands, file
        writes, sudo. Calls the policy blocks outright stay blocked. Only the desktop master token
        may start these runs.
      </p>
    {:else}
      <p class="tb-note">
        Runs are headless: a tool call that needs approval is refused, because no one is there to
        ask. The rest of the security policy applies as in chat.
      </p>
    {/if}
    {#if tooLong}
      <p class="tb-bad" role="status">The task is longer than {MAX_TASK_BYTES / 1024} KB.</p>
    {/if}
    {#if atCapacity}
      <p class="tb-note" data-testid="runs-capacity">
        {limits.maxConcurrent} runs are going already; start another when one finishes.
      </p>
    {/if}

    <div class="tb-actions">
      <button type="submit" class="primary" disabled={!canStart}>
        {starting ? "Starting…" : "Start run"}
      </button>
    </div>
  </form>

  {#if !loaded}
    <div class="tb-empty"><p>Loading runs…</p></div>
  {:else if list && list.runs.length === 0}
    <div class="tb-empty">
      <h2>No agent runs yet.</h2>
      <p>Runs started here, or with <code>POST /api/v1/agent</code>, show up in this list.</p>
    </div>
  {:else if list}
    <ul class="tb-list" aria-label="Agent runs">
      {#each list.runs as run (run.id)}
        <li class="tb-row run" data-testid="agent-run">
          <div class="tb-main">
            <span class="tb-name task">{run.task}</span>
            <span class="tb-desc">
              {when(run.createdAt)}
              {#if run.status !== "running" && run.updatedAt}· finished {when(run.updatedAt)}{/if}
            </span>
            {#if expanded[run.id] && run.result !== null}
              <pre class="tb-mono result" data-testid="run-result">{run.result}</pre>
            {/if}
          </div>
          <span class="tb-chip" data-tone={TONE[run.status]} data-testid="run-status">{run.status}</span>
          {#if run.result !== null}
            <button
              type="button"
              class="small"
              aria-expanded={!!expanded[run.id]}
              aria-label={`${expanded[run.id] ? "Hide" : "Show"} result of ${run.task}`}
              onclick={() => toggle(run)}
            >
              {expanded[run.id] ? "Hide" : "Result"}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .run-form {
    border-color: var(--border-strong);
  }

  .fields {
    display: grid;
    grid-template-columns: 130px 1fr;
    gap: 8px 12px;
    align-items: center;
  }

  .fields label,
  .fields .label {
    color: var(--text-faint);
    font-size: 12.5px;
  }

  .fields small {
    display: block;
    font-size: 11px;
  }

  .fields input[type="number"] {
    max-width: 140px;
  }

  textarea {
    font-family: var(--font-mono);
    font-size: 12.5px;
    resize: vertical;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text) !important;
  }

  .warn {
    margin: 0;
    font-size: 12.5px;
  }

  .run {
    align-items: flex-start;
  }

  .task {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .result {
    margin: 6px 0 0;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-inset);
    white-space: pre-wrap;
    max-height: 320px;
    overflow: auto;
  }

  button.small {
    padding: 4px 10px;
    font-size: 12px;
  }

  @media (max-width: 759px) {
    .fields {
      grid-template-columns: 1fr;
    }
  }
</style>
