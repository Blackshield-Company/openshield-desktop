<script lang="ts">
  /**
   * Add/edit form for one MCP server. Validation and the request body come
   * from $lib/services/mcpForm; the parent performs the request through
   * `onSubmit` and gets the server's error back to show here.
   */
  import type { Result } from "$lib/services/backend";
  import type { McpServerInput } from "$lib/services/toolbox";
  import { formToInput, type KvRow, type McpForm } from "$lib/services/mcpForm";

  export let initial: McpForm;
  export let mode: "add" | "edit" = "add";
  export let takenNames: string[] = [];
  export let onSubmit: (input: McpServerInput) => Promise<Result<unknown>>;
  export let onCancel: () => void = () => {};

  let form: McpForm = structuredClone(initial);
  let saving = false;
  let error: string | null = null;
  const uid = Math.random().toString(36).slice(2, 8);

  function addRow(kind: "env" | "headers") {
    form[kind] = [...form[kind], { key: "", value: "", saved: false }];
  }

  function removeRow(kind: "env" | "headers", index: number) {
    form[kind] = form[kind].filter((_: KvRow, i: number) => i !== index);
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    error = null;
    const built = formToInput(form, takenNames);
    if (!built.success) {
      error = built.error;
      return;
    }
    saving = true;
    try {
      const r = await onSubmit(built.data);
      if (!r.success) error = r.error;
    } finally {
      saving = false;
    }
  }
</script>

<form class="tb-card mcp-form" onsubmit={submit} aria-label={mode === "add" ? "Add MCP server" : `Edit ${initial.name}`}>
  <header>
    <strong>{mode === "add" ? "Add MCP server" : `Edit ${initial.name}`}</strong>
  </header>

  <div class="fields">
    <label for="mcp-name-{uid}">Name</label>
    <input
      id="mcp-name-{uid}"
      type="text"
      bind:value={form.name}
      placeholder="filesystem"
      autocomplete="off"
      spellcheck="false"
    />

    <span class="label">Transport</span>
    <div class="seg" role="radiogroup" aria-label="Transport">
      <button
        type="button"
        role="radio"
        aria-checked={form.transport === "stdio"}
        class:sel={form.transport === "stdio"}
        onclick={() => (form.transport = "stdio")}>stdio (local command)</button
      >
      <button
        type="button"
        role="radio"
        aria-checked={form.transport === "sse"}
        class:sel={form.transport === "sse"}
        onclick={() => (form.transport = "sse")}>SSE (remote URL)</button
      >
    </div>

    {#if form.transport === "stdio"}
      <label for="mcp-cmd-{uid}">Command</label>
      <input
        id="mcp-cmd-{uid}"
        type="text"
        bind:value={form.command}
        placeholder="npx"
        autocomplete="off"
        spellcheck="false"
      />

      <label for="mcp-args-{uid}">Arguments <small>one per line</small></label>
      <textarea
        id="mcp-args-{uid}"
        rows="3"
        bind:value={form.argsText}
        placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/home/me/projects"}
        spellcheck="false"
      ></textarea>
    {:else}
      <label for="mcp-url-{uid}">URL</label>
      <input
        id="mcp-url-{uid}"
        type="url"
        bind:value={form.url}
        placeholder="https://mcp.example.com/sse"
        autocomplete="off"
        spellcheck="false"
      />
    {/if}

    {#if form.transport === "stdio"}
      <span class="label">Environment</span>
      <div class="kv">
        {#each form.env as row, i}
          <div class="kv-row">
            <input
              type="text"
              aria-label="Env var name"
              placeholder="API_KEY"
              bind:value={row.key}
              disabled={row.saved}
              spellcheck="false"
            />
            <input
              type="password"
              aria-label={`Value for ${row.key || "new env var"}`}
              placeholder={row.saved ? "saved — leave blank to keep" : "value"}
              bind:value={row.value}
              autocomplete="new-password"
            />
            <button
              type="button"
              class="tb-danger"
              aria-label={`Remove ${row.key || "entry"}`}
              onclick={() => removeRow("env", i)}>✕</button
            >
          </div>
        {/each}
        <button type="button" class="add" onclick={() => addRow("env")}>+ Add env var</button>
      </div>
    {:else}
      <span class="label">Headers</span>
      <div class="kv">
        {#each form.headers as row, i}
          <div class="kv-row">
            <input
              type="text"
              aria-label="Header name"
              placeholder="Authorization"
              bind:value={row.key}
              disabled={row.saved}
              spellcheck="false"
            />
            <input
              type="password"
              aria-label={`Value for ${row.key || "new header"}`}
              placeholder={row.saved ? "saved — leave blank to keep" : "value"}
              bind:value={row.value}
              autocomplete="new-password"
            />
            <button
              type="button"
              class="tb-danger"
              aria-label={`Remove ${row.key || "entry"}`}
              onclick={() => removeRow("headers", i)}>✕</button
            >
          </div>
        {/each}
        <button type="button" class="add" onclick={() => addRow("headers")}>+ Add header</button>
      </div>
    {/if}

    <span class="label">Enabled</span>
    <label class="check"><input type="checkbox" bind:checked={form.enabled} /> Connect this server</label>
  </div>

  <p class="tb-note">
    Values are written to the server's <code>config.toml</code> (owner-only) and are never sent back
    to this app.
  </p>

  {#if error}
    <div class="tb-err" role="alert"><span>{error}</span></div>
  {/if}

  <div class="tb-actions">
    <button type="submit" class="primary" disabled={saving}>
      {saving ? "Saving…" : mode === "add" ? "Add server" : "Save changes"}
    </button>
    <button type="button" onclick={onCancel} disabled={saving}>Cancel</button>
  </div>
</form>

<style>
  .mcp-form {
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

  textarea {
    font-family: var(--font-mono);
    font-size: 12.5px;
    resize: vertical;
  }

  .seg {
    display: inline-flex;
    gap: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    width: fit-content;
  }

  .seg button {
    border: none;
    border-radius: 0;
    padding: 6px 12px;
    font-size: 12.5px;
    background: var(--bg-inset);
    color: var(--text);
  }

  .seg button.sel {
    background: var(--accent-soft);
    color: var(--text-strong);
    box-shadow: inset 0 -2px 0 var(--accent);
  }

  .kv {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kv-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto;
    gap: 6px;
  }

  .kv-row input {
    font-family: var(--font-mono);
    font-size: 12.5px;
    min-width: 0;
  }

  .kv-row button {
    padding: 4px 10px;
  }

  .add {
    width: fit-content;
    padding: 4px 10px;
    font-size: 12px;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text) !important;
  }

  @media (max-width: 759px) {
    .fields {
      grid-template-columns: 1fr;
    }
  }
</style>
