/*
 * OpenShield Desktop — tool manager client (desktop 0.4).
 *
 * Tools, hook plugins, MCP servers and agent personas, all read from and
 * written to the server's real config.toml through `openshield serve`:
 *
 *   GET  /api/v1/tools/catalog          PUT /api/v1/tools/:name {enabled}
 *   GET  /api/v1/plugins                PUT /api/v1/plugins/:name {enabled}
 *   GET  /api/v1/mcp                    PUT /api/v1/mcp {enabled}
 *   POST /api/v1/mcp/servers            PUT|DELETE /api/v1/mcp/servers/:name
 *   POST /api/v1/mcp/servers/:name/test
 *   PUT  /api/v1/mcp/servers/:name/tools/:tool {enabled}
 *   GET  /api/v1/agents                 PUT /api/v1/agents/active {id}
 *
 * There is deliberately no demo/mock data here: these screens change real
 * harness settings, so Demo mode gets an honest "connect a server" error.
 * Every call returns a Result and never throws.
 */

import { get } from "svelte/store";
import { request, type Result } from "./backend";
import { mockMode } from "./mock";

// ── Types ────────────────────────────────────────────────────────────────

export type ToolSource = "native" | "capability" | "mcp" | "custom" | "plugin";

export interface ToolEntry {
  name: string;
  description: string;
  source: ToolSource | string;
  enabled: boolean;
  /** Namespaced deny-list key (`mcp:<server>:<tool>`, `plugin:<name>`), when it has one. */
  key?: string;
}

export interface ToolCatalog {
  tools: ToolEntry[];
  count: number;
  enabled: number;
}

export interface PluginEntry {
  name: string;
  description: string;
  path: string;
  interpreter: string | null;
  enabled: boolean;
}

export interface PluginList {
  plugins: PluginEntry[];
  dirs: string[];
}

export type McpTransportKind = "stdio" | "sse";

/**
 * Live connection state kept by `openshield serve`'s MCP pool.
 * `disabled`: switched off (server or master). `stopped`: should be running
 * but the host keeps no live pool (older server or embedded host).
 */
export type McpLiveState = "connecting" | "connected" | "error" | "disabled" | "stopped";

export interface McpStatus {
  state: McpLiveState;
  /** Last failure; kept while the pool retries. */
  error: string | null;
  toolCount: number;
  /** Consecutive failed attempts since the last stable connection. */
  attempts: number;
  /** Unix ms of the last state change. */
  sinceMs: number | null;
  /** Unix ms of the next reconnect attempt (state "error"). */
  nextRetryMs: number | null;
}

/** One tool a connected server offers, with its own on/off switch. */
export interface McpServerTool {
  name: string;
  /** Name the model sees (prefixed `<server>__` when it would collide). */
  exposedName: string;
  description: string;
  enabled: boolean;
  /** Deny-list key `mcp:<server>:<tool>` in config `tools_disabled`. */
  key: string;
}

export interface McpServer {
  name: string;
  enabled: boolean;
  transport: McpTransportKind;
  command: string;
  args: string[];
  /** Saved env var names (values are never sent to the client). */
  envKeys: string[];
  url: string;
  /** Saved header names (values are never sent to the client). */
  headerKeys: string[];
  status: McpStatus;
  /** Tools of a connected server (empty otherwise). */
  tools: McpServerTool[];
}

export interface McpState {
  enabled: boolean;
  /** True when the server keeps live connections (statuses are real). */
  live: boolean;
  servers: McpServer[];
}

/** Body for create/update. A null env/header value keeps the saved one. */
export interface McpServerInput {
  name: string;
  enabled?: boolean;
  transport: McpTransportKind;
  command?: string;
  args?: string[];
  env?: Record<string, string | null>;
  url?: string;
  headers?: Record<string, string | null>;
}

export interface McpTestResult {
  name: string;
  ok: boolean;
  toolCount: number;
  tools: { name: string; description?: string }[];
  error?: string;
  elapsedMs: number;
}

export interface AgentPersona {
  id: string;
  name: string;
  displayName: string;
  emoji: string;
  tagline: string;
  soul: string;
  voice: string;
  isDefault: boolean;
  active: boolean;
}

export interface AgentsReport {
  active: string;
  defaultId: string;
  personas: AgentPersona[];
  swarm: { enabled: boolean; roles: string[]; maxAgents: number };
}

// ── Errors ───────────────────────────────────────────────────────────────

export const DEMO_MODE_ERROR =
  "Demo mode has no tool manager. Turn Demo mode off and connect an openshield serve backend.";
export const MASTER_TOKEN_ERROR =
  "This device is paired with a limited token. Managing tools needs the desktop master token (~/.config/openshield/desktop.token).";
export const UNSUPPORTED_ERROR =
  "This openshield server has no tool manager API yet. Update openshield to a build with /api/v1/tools/catalog.";
/** Client-side limit for POST /mcp/servers/:name/test (server limit is 15 s). */
export const MCP_TEST_TIMEOUT_MS = 25000;

export const BAD_SHAPE_ERROR = "The server sent a response this app doesn't recognize.";

/** A 403 from these routes always means "not the master token". */
function friendly(error: string): string {
  if (/master token required/i.test(error) || /HTTP 403/.test(error)) return MASTER_TOKEN_ERROR;
  return error;
}

/** GET with a 404 meaning "old server without this API". */
async function getJson(path: string): Promise<Result<unknown>> {
  if (get(mockMode)) return { success: false, error: DEMO_MODE_ERROR };
  const r = await request<unknown>(path, undefined, { errorDetail: true });
  if (r.success) return r;
  if (/HTTP 404/.test(r.error)) return { success: false, error: UNSUPPORTED_ERROR };
  return { success: false, error: friendly(r.error) };
}

async function sendJson(
  path: string,
  method: "POST" | "PUT" | "DELETE",
  body?: unknown,
  timeoutMs?: number,
): Promise<Result<unknown>> {
  if (get(mockMode)) return { success: false, error: DEMO_MODE_ERROR };
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const r = await request<unknown>(path, init, { errorDetail: true, timeoutMs });
  if (r.success) return r;
  return { success: false, error: friendly(r.error) };
}

function seg(name: string): string {
  return encodeURIComponent(name);
}

// ── Normalizers (exported for tests) ─────────────────────────────────────

function obj(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function normalizeCatalog(raw: unknown): ToolCatalog | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.tools)) return null;
  const tools: ToolEntry[] = [];
  for (const t of o.tools) {
    const e = obj(t);
    if (!e || typeof e.name !== "string" || !e.name) continue;
    tools.push({
      name: e.name,
      description: str(e.description),
      source: str(e.source, "native"),
      enabled: e.enabled !== false,
      key: typeof e.key === "string" ? e.key : undefined,
    });
  }
  return {
    tools,
    count: tools.length,
    enabled: tools.filter((t) => t.enabled).length,
  };
}

export function normalizePlugins(raw: unknown): PluginList | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.plugins)) return null;
  const plugins: PluginEntry[] = [];
  for (const p of o.plugins) {
    const e = obj(p);
    if (!e || typeof e.name !== "string" || !e.name) continue;
    plugins.push({
      name: e.name,
      description: str(e.description),
      path: str(e.path),
      interpreter: typeof e.interpreter === "string" ? e.interpreter : null,
      enabled: e.enabled !== false,
    });
  }
  return { plugins, dirs: strList(o.dirs) };
}

const LIVE_STATES: readonly McpLiveState[] = [
  "connecting",
  "connected",
  "error",
  "disabled",
  "stopped",
];

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A server from before live status existed reads as stopped (or disabled). */
export function normalizeStatus(raw: unknown, enabled: boolean): McpStatus {
  const o = obj(raw);
  const state = LIVE_STATES.find((s) => s === o?.state) ?? (enabled ? "stopped" : "disabled");
  return {
    state,
    error: typeof o?.error === "string" && o.error ? o.error : null,
    toolCount: num(o?.tool_count) ?? 0,
    attempts: num(o?.attempts) ?? 0,
    sinceMs: num(o?.since_ms),
    nextRetryMs: num(o?.next_retry_ms),
  };
}

function normalizeServerTools(raw: unknown, server: string): McpServerTool[] {
  if (!Array.isArray(raw)) return [];
  const out: McpServerTool[] = [];
  for (const t of raw) {
    const e = obj(t);
    if (!e || typeof e.name !== "string" || !e.name) continue;
    out.push({
      name: e.name,
      exposedName: str(e.exposed_name, e.name),
      description: str(e.description),
      enabled: e.enabled !== false,
      key: str(e.key, `mcp:${server}:${e.name}`),
    });
  }
  return out;
}

export function normalizeServer(raw: unknown): McpServer | null {
  const e = obj(raw);
  if (!e || typeof e.name !== "string" || !e.name) return null;
  const transport: McpTransportKind = e.transport === "sse" ? "sse" : "stdio";
  return {
    status: normalizeStatus(e.status, e.enabled !== false),
    tools: normalizeServerTools(e.tools, e.name),
    name: e.name,
    enabled: e.enabled !== false,
    transport,
    command: str(e.command),
    args: strList(e.args),
    envKeys: strList(e.env_keys),
    url: str(e.url),
    headerKeys: strList(e.header_keys),
  };
}

export function normalizeMcp(raw: unknown): McpState | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.servers)) return null;
  return {
    enabled: o.enabled === true,
    live: o.live === true,
    servers: o.servers.map(normalizeServer).filter((s): s is McpServer => s !== null),
  };
}

export function normalizeTest(raw: unknown): McpTestResult | null {
  const o = obj(raw);
  if (!o || typeof o.ok !== "boolean") return null;
  const tools = Array.isArray(o.tools)
    ? o.tools
        .map((t) => obj(t))
        .filter((t): t is Record<string, unknown> => !!t && typeof t.name === "string")
        .map((t) => ({
          name: t.name as string,
          description: typeof t.description === "string" ? t.description : undefined,
        }))
    : [];
  return {
    name: str(o.name),
    ok: o.ok,
    toolCount: typeof o.tool_count === "number" ? o.tool_count : tools.length,
    tools,
    error: typeof o.error === "string" ? o.error : undefined,
    elapsedMs: typeof o.elapsed_ms === "number" ? o.elapsed_ms : 0,
  };
}

export function normalizeAgents(raw: unknown): AgentsReport | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.personas)) return null;
  const personas: AgentPersona[] = [];
  for (const p of o.personas) {
    const e = obj(p);
    if (!e || typeof e.id !== "string" || !e.id) continue;
    personas.push({
      id: e.id,
      name: str(e.name, e.id),
      displayName: str(e.display_name, e.id),
      emoji: str(e.emoji),
      tagline: str(e.tagline),
      soul: str(e.soul),
      voice: str(e.voice),
      isDefault: e.is_default === true,
      active: e.active === true,
    });
  }
  const swarm = obj(o.swarm) ?? {};
  const active = str(o.active, personas.find((p) => p.active)?.id ?? "");
  return {
    active,
    defaultId: str(o.default, personas.find((p) => p.isDefault)?.id ?? ""),
    personas: personas.map((p) => ({ ...p, active: p.id === active })),
    swarm: {
      enabled: swarm.enabled === true,
      roles: strList(swarm.roles),
      maxAgents: typeof swarm.max_agents === "number" ? swarm.max_agents : 0,
    },
  };
}

function shaped<T>(r: Result<unknown>, norm: (raw: unknown) => T | null): Result<T> {
  if (!r.success) return r;
  const v = norm(r.data);
  return v === null ? { success: false, error: BAD_SHAPE_ERROR } : { success: true, data: v };
}

// ── API ──────────────────────────────────────────────────────────────────

export async function getToolCatalog(): Promise<Result<ToolCatalog>> {
  return shaped(await getJson("/api/v1/tools/catalog"), normalizeCatalog);
}

/**
 * Switch a tool on/off. Resolves to the state the server reports afterwards,
 * which can differ from the request (e.g. an MCP tool also switched off by its
 * plain name stays off).
 */
export async function setToolEnabled(name: string, enabled: boolean): Promise<Result<boolean>> {
  const r = await sendJson(`/api/v1/tools/${seg(name)}`, "PUT", { enabled });
  if (!r.success) return r;
  const reported = obj(r.data)?.enabled;
  return { success: true, data: typeof reported === "boolean" ? reported : enabled };
}

export async function getPlugins(): Promise<Result<PluginList>> {
  return shaped(await getJson("/api/v1/plugins"), normalizePlugins);
}

export async function setPluginEnabled(name: string, enabled: boolean): Promise<Result<PluginList>> {
  return shaped(await sendJson(`/api/v1/plugins/${seg(name)}`, "PUT", { enabled }), normalizePlugins);
}

export async function getMcp(): Promise<Result<McpState>> {
  return shaped(await getJson("/api/v1/mcp"), normalizeMcp);
}

export async function setMcpEnabled(enabled: boolean): Promise<Result<McpState>> {
  return shaped(await sendJson("/api/v1/mcp", "PUT", { enabled }), normalizeMcp);
}

export async function createMcpServer(input: McpServerInput): Promise<Result<McpServer>> {
  return shaped(await sendJson("/api/v1/mcp/servers", "POST", input), normalizeServer);
}

export async function updateMcpServer(
  originalName: string,
  input: McpServerInput,
): Promise<Result<McpServer>> {
  return shaped(
    await sendJson(`/api/v1/mcp/servers/${seg(originalName)}`, "PUT", input),
    normalizeServer,
  );
}

export async function deleteMcpServer(name: string): Promise<Result<null>> {
  const r = await sendJson(`/api/v1/mcp/servers/${seg(name)}`, "DELETE");
  return r.success ? { success: true, data: null } : r;
}

export async function testMcpServer(name: string): Promise<Result<McpTestResult>> {
  // The server allows a probe 15 s (first `npx` starts are slow); leave room.
  return shaped(
    await sendJson(`/api/v1/mcp/servers/${seg(name)}/test`, "POST", undefined, MCP_TEST_TIMEOUT_MS),
    normalizeTest,
  );
}

/** Switch one tool of an MCP server on or off. Returns the refreshed server. */
export async function setMcpToolEnabled(
  server: string,
  tool: string,
  enabled: boolean,
): Promise<Result<McpServer>> {
  return shaped(
    await sendJson(`/api/v1/mcp/servers/${seg(server)}/tools/${seg(tool)}`, "PUT", { enabled }),
    normalizeServer,
  );
}

export async function getAgents(): Promise<Result<AgentsReport>> {
  return shaped(await getJson("/api/v1/agents"), normalizeAgents);
}

export async function setActiveAgent(id: string | null): Promise<Result<AgentsReport>> {
  return shaped(await sendJson("/api/v1/agents/active", "PUT", { id }), normalizeAgents);
}
