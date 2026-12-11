/*
 * MCP server form helpers: turn the add/edit form into the API body and
 * back. Pure functions so the rules are unit-tested without a DOM.
 *
 * Secrets: the server never returns env var or header VALUES, only their
 * names. A row that came from the server is "saved"; leaving its value
 * blank sends null, which tells the server to keep the stored value.
 */

import type { Result } from "./backend";
import type { McpServer, McpServerInput, McpTransportKind } from "./toolbox";

export interface KvRow {
  key: string;
  value: string;
  /** The key already exists on the server (blank value = keep it). */
  saved: boolean;
}

export interface McpForm {
  name: string;
  enabled: boolean;
  transport: McpTransportKind;
  command: string;
  /** One argument per line, so paths with spaces need no quoting. */
  argsText: string;
  url: string;
  env: KvRow[];
  headers: KvRow[];
}

export const NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_RE = /^[A-Za-z0-9_-]+$/;

export function emptyForm(): McpForm {
  return {
    name: "",
    enabled: true,
    transport: "stdio",
    command: "",
    argsText: "",
    url: "",
    env: [],
    headers: [],
  };
}

/** The saved-config part of a server; live status and tools are not form fields. */
export type McpServerConfigView = Omit<McpServer, "status" | "tools">;

/**
 * Body for flipping a server's on/off switch: everything else exactly as the
 * server reported it. Going through the edit form would trim and drop args
 * (`" "`, `""`) and rewrite the saved config. Saved env/header values are
 * kept (`null` = keep).
 */
export function toggleInput(server: McpServerConfigView, enabled: boolean): McpServerInput {
  const keep = (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, null])) as Record<string, string | null>;
  if (server.transport === "sse") {
    return { name: server.name, enabled, transport: "sse", url: server.url, headers: keep(server.headerKeys) };
  }
  return {
    name: server.name,
    enabled,
    transport: "stdio",
    command: server.command,
    args: [...server.args],
    env: keep(server.envKeys),
  };
}

export function formFromServer(server: McpServerConfigView): McpForm {
  return {
    name: server.name,
    enabled: server.enabled,
    transport: server.transport,
    command: server.command,
    argsText: server.args.join("\n"),
    url: server.url,
    env: server.envKeys.map((key) => ({ key, value: "", saved: true })),
    headers: server.headerKeys.map((key) => ({ key, value: "", saved: true })),
  };
}

export function parseArgs(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function rowsToMap(
  rows: KvRow[],
  label: string,
  keyRe: RegExp,
): Result<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key && !row.value) continue;
    if (!keyRe.test(key)) return { success: false, error: `Invalid ${label} name "${key}".` };
    if (key in out) return { success: false, error: `Duplicate ${label} "${key}".` };
    if (/[\r\n\0]/.test(row.value)) {
      return { success: false, error: `${label} "${key}" can't contain line breaks.` };
    }
    out[key] = row.saved && row.value === "" ? null : row.value;
  }
  return { success: true, data: out };
}

/**
 * Validate the form and build the request body. `takenNames` are the other
 * servers' names (exclude the one being edited).
 */
export function formToInput(form: McpForm, takenNames: string[] = []): Result<McpServerInput> {
  const name = form.name.trim();
  if (!NAME_RE.test(name)) {
    return {
      success: false,
      error: "Name must be 1-64 letters, digits, dots, dashes or underscores.",
    };
  }
  if (takenNames.includes(name)) {
    return { success: false, error: `A server named "${name}" already exists.` };
  }
  if (form.transport === "stdio") {
    const command = form.command.trim();
    if (!command) return { success: false, error: "A stdio server needs a command." };
    const env = rowsToMap(form.env, "env var", ENV_KEY_RE);
    if (!env.success) return env;
    return {
      success: true,
      data: {
        name,
        enabled: form.enabled,
        transport: "stdio",
        command,
        args: parseArgs(form.argsText),
        env: env.data,
      },
    };
  }
  const url = form.url.trim();
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    parsed = null;
  }
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    return { success: false, error: "An SSE server needs an http:// or https:// URL." };
  }
  const headers = rowsToMap(form.headers, "header", HEADER_RE);
  if (!headers.success) return headers;
  return {
    success: true,
    data: { name, enabled: form.enabled, transport: "sse", url, headers: headers.data },
  };
}
