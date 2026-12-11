<script lang="ts">
  /**
   * /tools — tool manager (desktop 0.4): tools, plugins, MCP servers,
   * agents and headless agent runs, all backed by the server's real
   * config.toml and API. No demo data: in
   * Demo mode or while disconnected the page says so instead.
   */
  import "$lib/components/toolbox/toolbox.css";
  import { onMount } from "svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { connected } from "$lib/services/backend";
  import { mockMode } from "$lib/services/mock";
  import ToolsPanel from "$lib/components/toolbox/ToolsPanel.svelte";
  import PluginsPanel from "$lib/components/toolbox/PluginsPanel.svelte";
  import McpPanel from "$lib/components/toolbox/McpPanel.svelte";
  import AgentsPanel from "$lib/components/toolbox/AgentsPanel.svelte";
  import AgentRunsPanel from "$lib/components/toolbox/AgentRunsPanel.svelte";

  type Tab = "tools" | "plugins" | "mcp" | "agents" | "runs";
  const TABS: { id: Tab; label: string }[] = [
    { id: "tools", label: "Tools" },
    { id: "plugins", label: "Plugins" },
    { id: "mcp", label: "MCP servers" },
    { id: "agents", label: "Agents" },
    { id: "runs", label: "Runs" },
  ];

  let tab: Tab = "tools";

  function isTab(v: string | null): v is Tab {
    return v === "tools" || v === "plugins" || v === "mcp" || v === "agents" || v === "runs";
  }

  function choose(next: Tab) {
    tab = next;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      /* non-browser host — tab still switches */
    }
  }

  function onTabKey(e: KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    choose(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  }

  onMount(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    if (isTab(wanted)) tab = wanted;
  });
</script>

<svelte:head>
  <title>Tools — OpenShield</title>
</svelte:head>

<div class="tools-page">
  <header class="page-head">
    <h1>Tools &amp; agents</h1>
  </header>

  <div class="tabs" role="tablist" aria-label="Tool manager sections" tabindex="-1" onkeydown={onTabKey}>
    {#each TABS as t (t.id)}
      <button
        type="button"
        role="tab"
        id="tab-{t.id}"
        aria-selected={tab === t.id}
        aria-controls="panel-{t.id}"
        tabindex={tab === t.id ? 0 : -1}
        class:sel={tab === t.id}
        onclick={() => choose(t.id)}
      >
        {t.label}
      </button>
    {/each}
  </div>

  {#if $mockMode}
    <div class="tb-empty">
      <div class="glyph"><Icon name="tool" size={34} /></div>
      <h2>Not available in Demo mode.</h2>
      <p>
        This screen changes real harness settings, so it has no demo data. Turn Demo mode off in
        <a href="/settings">Settings</a> and connect an <code>openshield serve</code> backend.
      </p>
    </div>
  {:else if !$connected}
    <div class="tb-empty">
      <div class="glyph"><Icon name="tool" size={34} /></div>
      <h2>Tools are out of reach.</h2>
      <p>
        Connect to an <code>openshield serve</code> backend in <a href="/settings">Settings</a> to
        manage tools, plugins, MCP servers, agents and agent runs.
      </p>
    </div>
  {:else}
    <div class="panel" role="tabpanel" id="panel-{tab}" aria-labelledby="tab-{tab}">
      {#if tab === "tools"}
        <ToolsPanel />
      {:else if tab === "plugins"}
        <PluginsPanel />
      {:else if tab === "mcp"}
        <McpPanel />
      {:else if tab === "agents"}
        <AgentsPanel />
      {:else}
        <AgentRunsPanel />
      {/if}
    </div>
  {/if}
</div>

<style>
  .tools-page {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .page-head h1 {
    font-size: 18px;
  }

  .tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
  }

  .tabs button {
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text);
    padding: 8px 14px;
    white-space: nowrap;
  }

  .tabs button:hover:not(:disabled) {
    background: var(--surface);
    border-color: transparent;
    border-bottom-color: var(--border-strong);
  }

  .tabs button.sel,
  .tabs button.sel:hover:not(:disabled) {
    color: var(--text-strong);
    border-bottom-color: var(--accent);
    background: transparent;
  }

  .panel {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 12px;
  }

  .glyph {
    color: var(--text-faint);
  }
</style>
