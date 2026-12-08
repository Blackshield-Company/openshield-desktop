<script lang="ts">
  /**
   * Agents tab: the personas the harness can speak as (the configured
   * `[agent]` identity plus the stock ones) and which one new chat turns
   * use (`agent_persona` in config.toml). Swarm roles are shown read-only;
   * the pool itself lives on /swarm.
   */
  import { onMount } from "svelte";
  import { getAgents, setActiveAgent, type AgentsReport, type AgentPersona } from "$lib/services/toolbox";

  let report: AgentsReport | null = null;
  let loading = false;
  let loaded = false;
  let error: string | null = null;
  let busy: string | null = null;

  async function refresh() {
    loading = true;
    try {
      const r = await getAgents();
      if (r.success) {
        report = r.data;
        error = null;
      } else {
        error = r.error;
      }
    } finally {
      loading = false;
      loaded = true;
    }
  }

  async function select(persona: AgentPersona) {
    if (busy || persona.active) return;
    busy = persona.id;
    error = null;
    try {
      const r = await setActiveAgent(persona.isDefault ? null : persona.id);
      if (r.success) report = r.data;
      else error = `Couldn't switch to ${persona.displayName}: ${r.error}`;
    } finally {
      busy = null;
    }
  }

  onMount(() => void refresh());

  $: activePersona = report?.personas.find((p) => p.active) ?? null;
</script>

<section class="tb-panel" aria-label="Agents">
  <div class="tb-bar">
    {#if activePersona}
      <span class="tb-summary" data-testid="active-agent">
        Active: {activePersona.emoji} {activePersona.displayName}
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

  <p class="tb-note">
    The selected agent sets the system prompt for new chat turns from this app, the TUI and
    channels. It's saved to the server's <code>config.toml</code>.
  </p>

  {#if !loaded}
    <div class="tb-empty"><p>Loading agents…</p></div>
  {:else if report}
    <div class="tb-grid">
      {#each report.personas as persona (persona.id)}
        <article class="tb-card" class:active={persona.active} data-testid="agent-card">
          <header>
            <span class="emoji" aria-hidden="true">{persona.emoji}</span>
            <strong>{persona.displayName}</strong>
            {#if persona.isDefault}<span class="tb-chip">default</span>{/if}
            {#if persona.active}<span class="tb-chip" data-tone="accent">active</span>{/if}
          </header>
          {#if persona.tagline}<p class="tagline">{persona.tagline}</p>{/if}
          {#if persona.soul}<p class="tb-desc">{persona.soul}</p>{/if}
          <div class="foot">
            <code class="tb-mono">{persona.id}</code>
            {#if persona.voice}<span class="tb-chip">{persona.voice}</span>{/if}
            <span class="grow"></span>
            <button
              type="button"
              class:primary={!persona.active}
              disabled={persona.active || busy !== null}
              aria-label={persona.active ? `${persona.displayName} is active` : `Use ${persona.displayName}`}
              onclick={() => void select(persona)}
            >
              {persona.active ? "In use" : busy === persona.id ? "Switching…" : "Use this agent"}
            </button>
          </div>
        </article>
      {/each}
    </div>

    <div class="tb-card swarm">
      <header>
        <strong>Swarm roles</strong>
        <span class="tb-chip" data-tone={report.swarm.enabled ? "ok" : undefined}>
          {report.swarm.enabled ? "enabled" : "disabled"}
        </span>
      </header>
      {#if report.swarm.roles.length > 0}
        <div class="roles">
          {#each report.swarm.roles as role}<span class="tb-chip raw">{role}</span>{/each}
        </div>
      {:else}
        <p class="tb-note">No roles configured; the swarm uses its built-in roles.</p>
      {/if}
      <p class="tb-note">
        Up to {report.swarm.maxAgents} agents. Start and watch the pool on <a href="/swarm">Swarm</a>.
      </p>
    </div>
  {/if}
</section>

<style>
  .emoji {
    font-size: 18px;
  }

  .tagline {
    margin: 0;
    color: var(--text-strong);
    font-size: 13px;
  }

  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: auto;
  }

  .foot button {
    padding: 5px 12px;
    font-size: 12.5px;
  }

  .grow {
    flex: 1;
  }

  .roles {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .tb-card .tb-desc {
    margin: 0;
  }
</style>
