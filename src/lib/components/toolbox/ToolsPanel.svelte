<script lang="ts">
  /**
   * Tools tab: every tool the harness registers (native, capability, MCP,
   * custom, plugin) with an on/off switch backed by `tools_disabled` /
   * `plugins_disabled` in config.toml.
   */
  import { onMount } from "svelte";
  import Toggle from "./Toggle.svelte";
  import { getToolCatalog, setToolEnabled, type ToolEntry } from "$lib/services/toolbox";

  const SOURCE_ORDER = ["native", "capability", "mcp", "custom", "plugin"];
  const SOURCE_LABEL: Record<string, string> = {
    native: "Native",
    capability: "Capabilities",
    mcp: "MCP",
    custom: "Custom",
    plugin: "Plugins",
  };

  let tools: ToolEntry[] = [];
  let loaded = false;
  let loading = false;
  let error: string | null = null;
  let busy: string | null = null;
  let query = "";

  async function refresh() {
    loading = true;
    try {
      const r = await getToolCatalog();
      if (r.success) {
        tools = r.data.tools;
        error = null;
      } else {
        error = r.error;
      }
    } finally {
      loading = false;
      loaded = true;
    }
  }

  async function toggle(tool: ToolEntry, next: boolean) {
    if (busy) return;
    busy = tool.name;
    error = null;
    try {
      const r = await setToolEnabled(tool.name, next);
      if (r.success) {
        tools = tools.map((t) => (t.name === tool.name ? { ...t, enabled: r.data } : t));
        if (r.data !== next) {
          error = `${tool.name} is still ${r.data ? "on" : "off"} (another setting keeps it that way).`;
        }
      } else {
        error = `Couldn't turn ${tool.name} ${next ? "on" : "off"}: ${r.error}`;
      }
    } finally {
      busy = null;
    }
  }

  onMount(() => void refresh());

  $: needle = query.trim().toLowerCase();
  $: visible = needle
    ? tools.filter(
        (t) => t.name.toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle),
      )
    : tools;
  $: groups = [
    ...SOURCE_ORDER,
    ...[...new Set(visible.map((t) => t.source))].filter((s) => !SOURCE_ORDER.includes(s)),
  ]
    .map((source) => ({ source, items: visible.filter((t) => t.source === source) }))
    .filter((g) => g.items.length > 0);
  $: enabledCount = tools.filter((t) => t.enabled).length;
</script>

<section class="tb-panel" aria-label="Tools">
  <div class="tb-bar">
    <input
      class="tb-search"
      type="search"
      placeholder="Filter tools…"
      aria-label="Filter tools"
      bind:value={query}
    />
    {#if loaded && tools.length > 0}
      <span class="tb-summary" data-testid="tools-summary">{enabledCount} of {tools.length} enabled</span>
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

  <p class="tb-note">
    Switched-off tools are hidden from the model and refuse to run. Changes are saved to the
    server's <code>config.toml</code> and apply on the next turn.
  </p>

  {#if !loaded}
    <div class="tb-empty"><p>Loading the tool catalog…</p></div>
  {:else if tools.length === 0 && !error}
    <div class="tb-empty">
      <h2>No tools reported.</h2>
      <p>The server returned an empty catalog.</p>
    </div>
  {:else if visible.length === 0 && tools.length > 0}
    <div class="tb-empty"><p>No tools match “{query}”.</p></div>
  {:else if tools.length > 0}
    <div class="tb-list">
      {#each groups as group (group.source)}
        <div class="tb-group">{SOURCE_LABEL[group.source] ?? group.source} · {group.items.length}</div>
        {#each group.items as tool (tool.name)}
          <div class="tb-row" class:off={!tool.enabled} data-testid="tool-row">
            <div class="tb-main">
              <span class="tb-name">{tool.name}</span>
              {#if tool.description}<span class="tb-desc">{tool.description}</span>{/if}
            </div>
            <Toggle
              checked={tool.enabled}
              busy={busy === tool.name}
              disabled={busy !== null && busy !== tool.name}
              label={`${tool.enabled ? "Disable" : "Enable"} ${tool.name}`}
              onToggle={(next) => void toggle(tool, next)}
            />
          </div>
        {/each}
      {/each}
    </div>
  {/if}
</section>
