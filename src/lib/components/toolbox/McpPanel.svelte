<script lang="ts">
  /**
   * MCP tab: the `[gateway.mcp]` master switch, every configured server
   * with its own switch and its live connection status (kept by the
   * server's MCP pool and re-read every few seconds), a switch for each
   * tool a connected server offers, the one-off "Test" (connect +
   * handshake + tools/list), and add / edit / remove. All reads and writes
   * hit config.toml through the server; env and header values never come
   * back to the app.
   */
  import { onMount } from "svelte";
  import Toggle from "./Toggle.svelte";
  import McpServerForm from "./McpServerForm.svelte";
  import {
    getMcp,
    setMcpEnabled,
    createMcpServer,
    updateMcpServer,
    deleteMcpServer,
    testMcpServer,
    setMcpToolEnabled,
    type McpServer,
    type McpStatus,
    type McpServerTool,
    type McpServerInput,
    type McpTestResult,
  } from "$lib/services/toolbox";
  import { emptyForm, formFromServer, toggleInput } from "$lib/services/mcpForm";
  import type { Result } from "$lib/services/backend";

  /** How often live status is re-read while the tab is open. */
  const POLL_MS = 4000;

  let enabled = false;
  /** The server keeps live connections, so statuses are real. */
  let live = false;
  let servers: McpServer[] = [];
  let loaded = false;
  /** At least one successful GET, so the switch reflects the server. */
  let loadOk = false;
  let loading = false;
  let error: string | null = null;
  let notice: string | null = null;

  let masterBusy = false;
  let rowBusy: string | null = null;
  let editing: string | null = null; // server name, or "+new"
  let confirmRemove: string | null = null;
  let testing: string | null = null;
  let toolBusy: string | null = null; // "<server>\u0000<tool>"
  let results: Record<string, McpTestResult> = {};
  /** Bumped by every change; a poll started before a change is discarded. */
  let changeSeq = 0;

  async function refresh() {
    changeSeq += 1;
    loading = true;
    try {
      const r = await getMcp();
      if (r.success) {
        enabled = r.data.enabled;
        live = r.data.live;
        servers = r.data.servers;
        error = null;
        loadOk = true;
      } else {
        error = r.error;
      }
    } finally {
      loading = false;
      loaded = true;
    }
  }

  /**
   * Quiet re-read of the live status. Skipped while the user is mid-action
   * (a form is open, a switch or test is in flight) so it never swaps a
   * row out from under them, and while the window is hidden.
   */
  async function poll() {
    if (typeof document !== "undefined" && document.hidden) return;
    if (!loadOk || loading || editing !== null) return;
    if (masterBusy || rowBusy !== null || testing !== null || toolBusy !== null) return;
    const seq = changeSeq;
    const r = await getMcp();
    if (!r.success) return;
    if (editing !== null || masterBusy || rowBusy !== null || toolBusy !== null) return;
    // Anything that changed the list while this read was in flight is newer
    // than the read: drop the stale snapshot instead of flipping it back.
    if (seq !== changeSeq) return;
    enabled = r.data.enabled;
    live = r.data.live;
    servers = r.data.servers;
  }

  const STATE_LABEL: Record<McpStatus["state"], string> = {
    connecting: "connecting",
    connected: "connected",
    error: "error",
    disabled: "disabled",
    stopped: "not running",
  };

  function stateTone(state: McpStatus["state"]): string | undefined {
    if (state === "connected") return "ok";
    if (state === "error") return "err";
    if (state === "disabled") return "warn";
    return undefined;
  }

  function statusLine(s: McpStatus): string {
    switch (s.state) {
      case "connected":
        return `Connected · ${s.toolCount} tool${s.toolCount === 1 ? "" : "s"}`;
      case "connecting":
        return s.attempts > 0 ? `Connecting… (retry ${s.attempts})` : "Connecting…";
      case "error":
        return `Retrying (attempt ${s.attempts + 1})`;
      case "stopped":
        return "This server keeps no live connections; use Test to check it.";
      default:
        return "";
    }
  }

  function toolKey(server: string, tool: string): string {
    return `${server}\u0000${tool}`;
  }

  async function toggleTool(server: McpServer, tool: McpServerTool, next: boolean) {
    if (toolBusy) return;
    toolBusy = toolKey(server.name, tool.name);
    changeSeq += 1;
    error = null;
    try {
      const r = await setMcpToolEnabled(server.name, tool.name, next);
      if (r.success) {
        servers = servers.map((s) => (s.name === server.name ? r.data : s));
      } else {
        error = `Couldn't switch ${tool.name} ${next ? "on" : "off"}: ${r.error}`;
      }
    } finally {
      toolBusy = null;
    }
  }

  async function toggleMaster(next: boolean) {
    masterBusy = true;
    changeSeq += 1;
    error = null;
    try {
      const r = await setMcpEnabled(next);
      if (r.success) {
        enabled = r.data.enabled;
        live = r.data.live;
        servers = r.data.servers;
      } else {
        error = `Couldn't switch MCP ${next ? "on" : "off"}: ${r.error}`;
      }
    } finally {
      masterBusy = false;
    }
  }

  async function toggleServer(server: McpServer, next: boolean) {
    if (rowBusy) return;
    rowBusy = server.name;
    changeSeq += 1;
    error = null;
    try {
      const r = await updateMcpServer(server.name, toggleInput(server, next));
      if (r.success) {
        servers = servers.map((s) => (s.name === server.name ? r.data : s));
      } else {
        error = `Couldn't update ${server.name}: ${r.error}`;
      }
    } finally {
      rowBusy = null;
    }
  }

  function otherNames(except: string | null): string[] {
    return servers.map((s) => s.name).filter((n) => n !== except);
  }

  async function submitNew(input: McpServerInput): Promise<Result<unknown>> {
    changeSeq += 1;
    const r = await createMcpServer(input);
    if (r.success) {
      servers = [...servers, r.data];
      editing = null;
      notice = `Added ${r.data.name}.`;
    }
    return r;
  }

  function submitEdit(original: string) {
    return async (input: McpServerInput): Promise<Result<unknown>> => {
      changeSeq += 1;
      const r = await updateMcpServer(original, input);
      if (r.success) {
        servers = servers.map((s) => (s.name === original ? r.data : s));
        if (original !== r.data.name) {
          const { [original]: _old, ...rest } = results;
          results = rest;
        }
        editing = null;
        notice = `Saved ${r.data.name}.`;
      }
      return r;
    };
  }

  async function remove(server: McpServer) {
    if (confirmRemove !== server.name) {
      confirmRemove = server.name;
      return;
    }
    rowBusy = server.name;
    changeSeq += 1;
    error = null;
    try {
      const r = await deleteMcpServer(server.name);
      if (r.success) {
        servers = servers.filter((s) => s.name !== server.name);
        const { [server.name]: _gone, ...rest } = results;
        results = rest;
        notice = `Removed ${server.name}.`;
      } else {
        error = `Couldn't remove ${server.name}: ${r.error}`;
      }
    } finally {
      rowBusy = null;
      confirmRemove = null;
    }
  }

  async function test(server: McpServer) {
    if (testing) return;
    testing = server.name;
    error = null;
    try {
      const r = await testMcpServer(server.name);
      if (r.success) {
        results = { ...results, [server.name]: r.data };
      } else {
        error = `Test failed for ${server.name}: ${r.error}`;
      }
    } finally {
      testing = null;
    }
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  });
</script>

<section class="tb-panel" aria-label="MCP servers">
  <div class="tb-card master">
    <header>
      <strong>MCP client</strong>
      <span class="tb-chip" data-tone={enabled ? "ok" : undefined}>{enabled ? "on" : "off"}</span>
      <span class="grow"></span>
      <Toggle
        checked={enabled}
        busy={masterBusy}
        disabled={!loadOk}
        label={enabled ? "Turn the MCP client off" : "Turn the MCP client on"}
        onToggle={(next) => void toggleMaster(next)}
      />
    </header>
    <p class="tb-note">
      Master switch (<code>[gateway.mcp] enabled</code>). When it is on, the server keeps every
      enabled server below connected, reconnects it if it drops, and offers its tools to the model.
    </p>
  </div>

  <div class="tb-bar">
    <span class="tb-summary" data-testid="mcp-summary">
      {servers.length} server{servers.length === 1 ? "" : "s"}{servers.length > 0
        ? `  ·  ${servers.filter((s) => s.enabled).length} enabled`
        : ""}{live && servers.some((s) => s.status.state === "connected")
        ? `  ·  ${servers.filter((s) => s.status.state === "connected").length} connected`
        : ""}
    </span>
    <span class="tb-spacer"></span>
    <button type="button" onclick={() => void refresh()} disabled={loading}>
      {loading ? "Refreshing…" : "Refresh"}
    </button>
    <button
      type="button"
      class="primary"
      onclick={() => {
        editing = "+new";
        notice = null;
      }}
      disabled={editing === "+new" || !loadOk}
    >
      + Add server
    </button>
  </div>

  {#if error}
    <div class="tb-err" role="alert">
      <span>{error}</span>
      <button type="button" aria-label="Dismiss error" onclick={() => (error = null)}>✕</button>
    </div>
  {/if}
  {#if notice}
    <p class="tb-note tb-ok" role="status">{notice}</p>
  {/if}

  {#if editing === "+new"}
    <McpServerForm
      initial={emptyForm()}
      mode="add"
      takenNames={otherNames(null)}
      onSubmit={submitNew}
      onCancel={() => (editing = null)}
    />
  {/if}

  {#if !loaded}
    <div class="tb-empty"><p>Loading MCP servers…</p></div>
  {:else if servers.length === 0 && !error && editing !== "+new"}
    <div class="tb-empty">
      <h2>No MCP servers yet.</h2>
      <p>
        Add a local server (a command such as <code>npx -y @modelcontextprotocol/server-filesystem</code>)
        or a remote SSE endpoint. Use Test to check the handshake before you rely on it.
      </p>
    </div>
  {:else}
    <div class="servers">
      {#each servers as server (server.name)}
        {#if editing === server.name}
          <McpServerForm
            initial={formFromServer(server)}
            mode="edit"
            takenNames={otherNames(server.name)}
            onSubmit={submitEdit(server.name)}
            onCancel={() => (editing = null)}
          />
        {:else}
          {@const result = results[server.name]}
          <article class="tb-card" class:off={!server.enabled} data-testid="mcp-server">
            <header>
              <strong>{server.name}</strong>
              <span class="tb-chip">{server.transport}</span>
              <span
                class="tb-chip"
                data-tone={stateTone(server.status.state)}
                data-testid="mcp-status"
                data-state={server.status.state}
              >
                {STATE_LABEL[server.status.state]}
              </span>
              <span class="grow"></span>
              <Toggle
                checked={server.enabled}
                busy={rowBusy === server.name}
                disabled={rowBusy !== null && rowBusy !== server.name}
                label={`${server.enabled ? "Disable" : "Enable"} server ${server.name}`}
                onToggle={(next) => void toggleServer(server, next)}
              />
            </header>

            {#if server.transport === "stdio"}
              <code class="tb-mono">{[server.command, ...server.args].join(" ")}</code>
            {:else}
              <code class="tb-mono">{server.url}</code>
            {/if}

            {#if server.envKeys.length > 0 || server.headerKeys.length > 0}
              <div class="keys">
                <span class="tb-note">{server.transport === "stdio" ? "Env" : "Headers"}:</span>
                {#each server.transport === "stdio" ? server.envKeys : server.headerKeys as key}
                  <span class="tb-chip raw">{key}</span>
                {/each}
              </div>
            {/if}

            {#if statusLine(server.status)}
              <p class="tb-note status" data-testid="mcp-status-line">{statusLine(server.status)}</p>
            {/if}
            {#if server.status.state === "error" && server.status.error}
              <p class="tb-bad status" role="status" data-testid="mcp-status-error">
                ✗ {server.status.error}
              </p>
            {/if}

            {#if server.tools.length > 0}
              <ul class="mcp-tools" aria-label={`Tools of ${server.name}`}>
                {#each server.tools as tool (tool.name)}
                  <li class:off={!tool.enabled} data-testid="mcp-tool">
                    <div class="info">
                      <code class="tb-mono name">{tool.name}</code>
                      {#if tool.exposedName !== tool.name}
                        <span class="tb-note">as {tool.exposedName}</span>
                      {/if}
                      {#if tool.description}
                        <span class="tb-note desc">{tool.description}</span>
                      {/if}
                    </div>
                    <Toggle
                      checked={tool.enabled}
                      busy={toolBusy === toolKey(server.name, tool.name)}
                      disabled={toolBusy !== null && toolBusy !== toolKey(server.name, tool.name)}
                      label={`${tool.enabled ? "Disable" : "Enable"} tool ${tool.name} of ${server.name}`}
                      onToggle={(next) => void toggleTool(server, tool, next)}
                    />
                  </li>
                {/each}
              </ul>
            {/if}

            {#if result}
              <div class="result" data-testid="mcp-test-result">
                {#if result.ok}
                  <span class="tb-ok">
                    ✓ Connected · {result.toolCount} tool{result.toolCount === 1 ? "" : "s"} · {result.elapsedMs} ms
                  </span>
                  {#if result.tools.length > 0}
                    <div class="keys">
                      {#each result.tools as tool}
                        <span class="tb-chip raw" title={tool.description ?? ""}>{tool.name}</span>
                      {/each}
                    </div>
                  {/if}
                {:else}
                  <span class="tb-bad">✗ {result.error ?? "Connection failed"}</span>
                {/if}
              </div>
            {/if}

            <div class="tb-actions">
              <button type="button" onclick={() => void test(server)} disabled={testing !== null}>
                {testing === server.name ? "Testing…" : "Test"}
              </button>
              <button
                type="button"
                onclick={() => {
                  editing = server.name;
                  notice = null;
                  confirmRemove = null;
                }}
                disabled={rowBusy === server.name}
              >
                Edit
              </button>
              <button
                type="button"
                class="tb-danger"
                onclick={() => void remove(server)}
                disabled={rowBusy === server.name}
              >
                {confirmRemove === server.name ? "Confirm remove" : "Remove"}
              </button>
              {#if confirmRemove === server.name}
                <button type="button" onclick={() => (confirmRemove = null)}>Keep</button>
              {/if}
            </div>
          </article>
        {/if}
      {/each}
    </div>
  {/if}
</section>

<style>
  .grow {
    flex: 1;
  }

  .master {
    border-left: 3px solid var(--accent);
  }

  .servers {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .status {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .mcp-tools {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }

  .mcp-tools li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 7px 10px;
  }

  .mcp-tools li + li {
    border-top: 1px solid var(--border);
  }

  .mcp-tools li.off .info {
    opacity: 0.55;
  }

  .mcp-tools .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
  }

  .mcp-tools .name {
    font-weight: 600;
  }

  .mcp-tools .desc {
    flex-basis: 100%;
  }

  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  .result {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12.5px;
    padding: 8px 10px;
    border-radius: var(--radius);
    background: var(--bg-inset);
    overflow-wrap: anywhere;
  }
</style>
