import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "$lib/services/backend";
import { setMockMode } from "$lib/services/mock";
import {
  BAD_SHAPE_ERROR,
  DEMO_MODE_ERROR,
  MASTER_TOKEN_ERROR,
  UNSUPPORTED_ERROR,
  createMcpServer,
  deleteMcpServer,
  getAgents,
  getMcp,
  getToolCatalog,
  normalizeAgents,
  normalizeCatalog,
  normalizeMcp,
  normalizeTest,
  setActiveAgent,
  setToolEnabled,
  testMcpServer,
  updateMcpServer,
} from "$lib/services/toolbox";

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  setMockMode(false);
  config.set({ host: "127.0.0.1", port: 9310, token: "master-token" });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  setMockMode(false);
});

function lastCall() {
  const [input, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  const url = new URL(String(input));
  return { url, init: init as RequestInit, headers: (init?.headers ?? {}) as Record<string, string> };
}

describe("toolbox normalizers", () => {
  it("normalizes the tool catalog and counts enabled tools", () => {
    const c = normalizeCatalog({
      tools: [
        { name: "terminal", description: "Run", source: "native", enabled: true },
        { name: "web", description: "Fetch", source: "capability", enabled: false },
        { description: "no name" },
      ],
      count: 3,
      enabled: 1,
    });
    expect(c?.tools.map((t) => t.name)).toEqual(["terminal", "web"]);
    expect(c?.enabled).toBe(1);
    expect(normalizeCatalog({ nope: true })).toBeNull();
  });

  it("maps MCP servers and never invents secret values", () => {
    const m = normalizeMcp({
      enabled: true,
      servers: [
        { name: "fs", enabled: true, transport: "stdio", command: "npx", args: ["-y"], env_keys: ["K"] },
        { name: "remote", enabled: false, transport: "sse", url: "https://x", header_keys: ["Authorization"] },
      ],
    });
    expect(m?.enabled).toBe(true);
    expect(m?.servers[0]).toMatchObject({ name: "fs", command: "npx", args: ["-y"], envKeys: ["K"] });
    expect(m?.servers[1]).toMatchObject({ transport: "sse", enabled: false, headerKeys: ["Authorization"] });
    expect(JSON.stringify(m)).not.toContain("value");
  });

  it("maps test results and agent reports", () => {
    expect(
      normalizeTest({ name: "fs", ok: true, tool_count: 1, tools: [{ name: "read" }], elapsed_ms: 12 }),
    ).toEqual({ name: "fs", ok: true, toolCount: 1, tools: [{ name: "read", description: undefined }], error: undefined, elapsedMs: 12 });
    const a = normalizeAgents({
      active: "debugger",
      default: "openshield",
      personas: [
        { id: "openshield", display_name: "OpenShield", is_default: true },
        { id: "debugger", display_name: "The Debugger", emoji: "🐛" },
      ],
      swarm: { enabled: false, roles: ["coder"], max_agents: 8 },
    });
    expect(a?.personas.find((p) => p.active)?.id).toBe("debugger");
    expect(a?.defaultId).toBe("openshield");
    expect(a?.swarm).toEqual({ enabled: false, roles: ["coder"], maxAgents: 8 });
  });
});

describe("toolbox requests", () => {
  it("loads the catalog with the bearer token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ tools: [{ name: "fs", source: "native", enabled: true }] }));
    const r = await getToolCatalog();
    expect(r.success).toBe(true);
    const { url, headers } = lastCall();
    expect(url.pathname).toBe("/api/v1/tools/catalog");
    expect(headers.Authorization).toBe("Bearer master-token");
  });

  it("PUTs a tool switch as JSON", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ name: "web search", enabled: false }));
    const r = await setToolEnabled("web search", false);
    expect(r.success).toBe(true);
    const { url, init, headers } = lastCall();
    expect(url.pathname).toBe("/api/v1/tools/web%20search");
    expect(init.method).toBe("PUT");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ enabled: false });
  });

  it("explains a 403 as a master-token problem", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "forbidden: master token required" }, 403));
    const r = await setToolEnabled("fs", false);
    expect(r).toEqual({ success: false, error: MASTER_TOKEN_ERROR });
  });

  it("explains a 404 on GET as an older server", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));
    expect(await getMcp()).toEqual({ success: false, error: UNSUPPORTED_ERROR });
  });

  it("surfaces server validation errors on writes", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "A stdio server needs a command" }, 400));
    const r = await createMcpServer({ name: "x", transport: "stdio", command: "" });
    expect(r).toEqual({ success: false, error: "A stdio server needs a command (HTTP 400)" });
  });

  it("rejects responses it doesn't recognize", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ unexpected: true }));
    expect(await getAgents()).toEqual({ success: false, error: BAD_SHAPE_ERROR });
  });

  it("hits the MCP CRUD and test routes", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ name: "fs", enabled: true, transport: "stdio", command: "npx", ok: true, tools: [] }),
    );
    await createMcpServer({ name: "fs", transport: "stdio", command: "npx" });
    expect(lastCall().url.pathname).toBe("/api/v1/mcp/servers");
    expect(lastCall().init.method).toBe("POST");
    await updateMcpServer("old name", { name: "fs", transport: "stdio", command: "npx", env: { K: null } });
    expect(lastCall().url.pathname).toBe("/api/v1/mcp/servers/old%20name");
    expect(JSON.parse(String(lastCall().init.body)).env).toEqual({ K: null });
    await testMcpServer("fs");
    expect(lastCall().url.pathname).toBe("/api/v1/mcp/servers/fs/test");
    fetchMock.mockResolvedValue(jsonResponse({ deleted: "fs" }));
    expect((await deleteMcpServer("fs")).success).toBe(true);
    expect(lastCall().init.method).toBe("DELETE");
  });

  it("selects an agent and clears with null", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ active: "openshield", personas: [{ id: "openshield" }] }));
    await setActiveAgent(null);
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ id: null });
  });

  it("never sends requests or shows data in Demo mode", async () => {
    setMockMode(true);
    expect(await getToolCatalog()).toEqual({ success: false, error: DEMO_MODE_ERROR });
    expect(await setToolEnabled("fs", false)).toEqual({ success: false, error: DEMO_MODE_ERROR });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
