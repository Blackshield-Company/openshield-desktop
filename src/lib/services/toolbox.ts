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
}

export interface McpState {
  enabled: boolean;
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
): Promise<Result<unknown>> {
  if (get(mockMode)) return { success: false, error: DEMO_MODE_ERROR };
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const r = await request<unknown>(path, init, { errorDetail: true });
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

export function normalizeServer(raw: unknown): McpServer | null {
  const e = obj(raw);
  if (!e || typeof e.name !== "string" || !e.name) return null;
  const transport: McpTransportKind = e.transport === "sse" ? "sse" : "stdio";
  return {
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

export async function setToolEnabled(name: string, enabled: boolean): Promise<Result<null>> {
  const r = await sendJson(`/api/v1/tools/${seg(name)}`, "PUT", { enabled });
  return r.success ? { success: true, data: null } : r;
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
  return shaped(await sendJson(`/api/v1/mcp/servers/${seg(name)}/test`, "POST"), normalizeTest);
}

export async function getAgents(): Promise<Result<AgentsReport>> {
  return shaped(await getJson("/api/v1/agents"), normalizeAgents);
}

export async function setActiveAgent(id: string | null): Promise<Result<AgentsReport>> {
  return shaped(await sendJson("/api/v1/agents/active", "PUT", { id }), normalizeAgents);
}
