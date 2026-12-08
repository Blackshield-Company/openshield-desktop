<script lang="ts">
  /**
   * Accessible on/off switch (role="switch"). The parent owns the state and
   * the request; this only renders it and reports clicks, so a failed save
   * never leaves the switch showing a value the server rejected.
   */
  export let checked = false;
  export let disabled = false;
  export let busy = false;
  export let label: string;
  export let onToggle: (next: boolean) => void = () => {};
</script>

<button
  type="button"
  class="switch"
  class:on={checked}
  class:busy
  role="switch"
  aria-checked={checked}
  aria-label={label}
  aria-busy={busy}
  title={label}
  disabled={disabled || busy}
  onclick={() => onToggle(!checked)}
>
  <span class="knob"></span>
</button>

<style>
  .switch {
    position: relative;
    flex: none;
    width: 38px;
    height: 22px;
    padding: 0;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg-inset);
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .switch:hover:not(:disabled) {
    background: var(--bg-inset);
    border-color: var(--text-faint);
  }

  .switch.on,
  .switch.on:hover:not(:disabled) {
    background: var(--accent);
    border-color: var(--accent);
  }

  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--text-faint);
    transition: transform 0.15s ease, background 0.15s ease;
  }

  .switch.on .knob {
    transform: translateX(16px);
    background: var(--accent-contrast);
  }

  .switch.busy .knob {
    opacity: 0.5;
  }

  @media (prefers-reduced-motion: reduce) {
    .switch,
    .knob {
      transition: none;
    }
  }
</style>
