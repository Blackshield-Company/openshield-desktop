<script lang="ts">
  /**
   * MCP tab: the `[gateway.mcp]` master switch, every configured server
   * with its own switch, live "Test" (connect + handshake + tools/list),
   * and add / edit / remove. All reads and writes hit config.toml through
   * the server; env and header values never come back to the app.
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
    type McpServer,
    type McpServerInput,
    type McpTestResult,
  } from "$lib/services/toolbox";
  import { emptyForm, formFromServer, formToInput } from "$lib/services/mcpForm";
  import type { Result } from "$lib/services/backend";

  let enabled = false;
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
  let results: Record<string, McpTestResult> = {};

  async function refresh() {
    loading = true;
    try {
      const r = await getMcp();
      if (r.success) {
        enabled = r.data.enabled;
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

  async function toggleMaster(next: boolean) {
    masterBusy = true;
    error = null;
    try {
      const r = await setMcpEnabled(next);
      if (r.success) {
        enabled = r.data.enabled;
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
    const built = formToInput({ ...formFromServer(server), enabled: next });
    if (!built.success) {
      error = built.error;
      return;
    }
    rowBusy = server.name;
    error = null;
    try {
      const r = await updateMcpServer(server.name, built.data);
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

  onMount(() => void refresh());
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
      Master switch (<code>[gateway.mcp] enabled</code>). When it is on, the harness connects every
      enabled server below at startup and offers their tools to the model.
    </p>
  </div>

  <div class="tb-bar">
    <span class="tb-summary">
      {servers.length} server{servers.length === 1 ? "" : "s"}{servers.length > 0
        ? `  ·  ${servers.filter((s) => s.enabled).length} enabled`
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
              {#if !server.enabled}<span class="tb-chip" data-tone="warn">disabled</span>{/if}
              {#if result}
                <span class="tb-chip" data-tone={result.ok ? "ok" : "err"}>
                  {result.ok ? "reachable" : "failed"}
                </span>
              {/if}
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
