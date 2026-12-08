<script lang="ts">
  /**
   * Plugins tab: hook scripts found in the server's hook dirs
   * (`~/.config/openshield/hooks/` and `./.openshield/hooks/`), each with a
   * switch backed by `plugins_disabled`.
   */
  import { onMount } from "svelte";
  import Toggle from "./Toggle.svelte";
  import { getPlugins, setPluginEnabled, type PluginEntry } from "$lib/services/toolbox";

  let plugins: PluginEntry[] = [];
  let dirs: string[] = [];
  let loaded = false;
  let loading = false;
  let error: string | null = null;
  let busy: string | null = null;

  async function refresh() {
    loading = true;
    try {
      const r = await getPlugins();
      if (r.success) {
        plugins = r.data.plugins;
        dirs = r.data.dirs;
        error = null;
      } else {
        error = r.error;
      }
    } finally {
      loading = false;
      loaded = true;
    }
  }

  async function toggle(plugin: PluginEntry, next: boolean) {
    if (busy) return;
    busy = plugin.name;
    error = null;
    try {
      const r = await setPluginEnabled(plugin.name, next);
      if (r.success) {
        plugins = r.data.plugins;
        dirs = r.data.dirs;
      } else {
        error = `Couldn't turn ${plugin.name} ${next ? "on" : "off"}: ${r.error}`;
      }
    } finally {
      busy = null;
    }
  }

  onMount(() => void refresh());
</script>

<section class="tb-panel" aria-label="Plugins">
  <div class="tb-bar">
    {#if loaded && plugins.length > 0}
      <span class="tb-summary">{plugins.filter((p) => p.enabled).length} of {plugins.length} enabled</span>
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

  {#if !loaded}
    <div class="tb-empty"><p>Scanning hook directories…</p></div>
  {:else if plugins.length === 0 && !error}
    <div class="tb-empty">
      <h2>No plugins found.</h2>
      <p>
        Plugins are <code>.sh</code>, <code>.py</code>, <code>.js</code> or <code>.rb</code> scripts
        that read their arguments on stdin. Create one with
        <code>openshield plugins create &lt;name&gt;</code> or drop a script in:
      </p>
      {#each dirs as dir}<code class="tb-mono">{dir}</code>{/each}
    </div>
  {:else if plugins.length > 0}
    <div class="tb-list">
      {#each plugins as plugin (plugin.name)}
        <div class="tb-row" class:off={!plugin.enabled} data-testid="plugin-row">
          <div class="tb-main">
            <span class="tb-name">{plugin.name}</span>
            {#if plugin.description}<span class="tb-desc">{plugin.description}</span>{/if}
            <span class="tb-mono" title={plugin.path}>{plugin.path}</span>
          </div>
          {#if plugin.interpreter}<span class="tb-chip raw">{plugin.interpreter}</span>{/if}
          <Toggle
            checked={plugin.enabled}
            busy={busy === plugin.name}
            disabled={busy !== null && busy !== plugin.name}
            label={`${plugin.enabled ? "Disable" : "Enable"} plugin ${plugin.name}`}
            onToggle={(next) => void toggle(plugin, next)}
          />
        </div>
      {/each}
    </div>
    <p class="tb-note">
      The TUI loads plugins at startup. <code>openshield serve</code> lists them here but does not
      offer them to the model yet.
    </p>
  {/if}
</section>
