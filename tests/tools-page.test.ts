import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { config, status } from "$lib/services/backend";
import { setMockMode } from "$lib/services/mock";
import ToolsPage from "../src/routes/tools/+page.svelte";
import ToolsPanel from "$lib/components/toolbox/ToolsPanel.svelte";
import McpPanel from "$lib/components/toolbox/McpPanel.svelte";
import AgentsPanel from "$lib/components/toolbox/AgentsPanel.svelte";
import PluginsPanel from "$lib/components/toolbox/PluginsPanel.svelte";

/**
 * A tiny in-memory stand-in for the openshield serve tool-manager routes,
 * shaped like the real handlers (src/api/toolbox.rs), so the panels are
 * exercised end to end through fetch.
 */
function fakeServer() {
  const state = {
    tools: [
      { name: "terminal", description: "Run shell commands", source: "native", enabled: true },
      { name: "web", description: "Fetch pages", source: "capability", enabled: true },
    ],
    plugins: [] as { name: string; description: string; path: string; interpreter: string; enabled: boolean }[],
    mcpEnabled: false,
    /** The server keeps live connections (statuses are real). */
    live: true,
    /** Status overrides per server; default is connected (or disabled). */
    liveStatus: {} as Record<string, Record<string, unknown>>,
    serverTools: {} as Record<string, { name: string; description?: string }[]>,
    disabledKeys: new Set<string>(),
    servers: [] as Record<string, unknown>[],
    secrets: {} as Record<string, Record<string, string>>,
    active: "openshield",
  };
  const json = (body: unknown, code = 200) =>
    new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
  const agents = () => ({
    active: state.active,
    default: "openshield",
    personas: [
      { id: "openshield", display_name: "OpenShield", emoji: "🛡", tagline: "The harness", is_default: true },
      { id: "debugger", display_name: "The Debugger", emoji: "🐛", tagline: "Find the bug", voice: "stern" },
    ].map((p) => ({ ...p, active: p.id === state.active })),
    swarm: { enabled: false, roles: [], max_agents: 8 },
  });
  const view = (s: Record<string, unknown>) => {
    const { env, headers, ...rest } = s as Record<string, unknown> & {
      env?: Record<string, string | null>;
      headers?: Record<string, string | null>;
    };
    const base =
      s.transport === "stdio"
        ? { ...rest, env_keys: Object.keys(env ?? {}).sort() }
        : { ...rest, header_keys: Object.keys(headers ?? {}).sort() };
    const name = s.name as string;
    const known = state.serverTools[name] ?? [];
    let status: Record<string, unknown>;
    if (!state.mcpEnabled || s.enabled === false) {
      status = { state: "disabled", tool_count: 0, attempts: 0 };
    } else if (!state.live) {
      status = { state: "stopped", tool_count: 0, attempts: 0 };
    } else {
      status = state.liveStatus[name] ?? { state: "connected", tool_count: known.length, attempts: 0, since_ms: 1 };
    }
    const tools =
      status.state === "connected"
        ? known.map((t) => ({
            name: t.name,
            exposed_name: t.name,
            description: t.description ?? "",
            enabled: !state.disabledKeys.has(`mcp:${name}:${t.name}`),
            key: `mcp:${name}:${t.name}`,
          }))
        : [];
    return { ...base, status, tools };
  };
  const mcpBody = () => ({ enabled: state.mcpEnabled, live: state.live, servers: state.servers.map(view) });
  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const p = url.pathname;
    if (p === "/api/v1/tools/catalog") return json({ tools: state.tools, count: state.tools.length });
    if (p.startsWith("/api/v1/tools/") && method === "PUT") {
      const name = decodeURIComponent(p.slice("/api/v1/tools/".length));
      const tool = state.tools.find((t) => t.name === name);
      if (!tool) return json({ error: `Unknown tool '${name}'` }, 404);
      tool.enabled = body.enabled;
      return json(tool);
    }
    if (p === "/api/v1/plugins") return json({ plugins: state.plugins, dirs: ["/home/me/.config/openshield/hooks"] });
    if (p === "/api/v1/mcp" && method === "GET") return json(mcpBody());
    if (p === "/api/v1/mcp" && method === "PUT") {
      state.mcpEnabled = body.enabled;
      return json(mcpBody());
    }
    const tm = p.match(/^\/api\/v1\/mcp\/servers\/([^/]+)\/tools\/([^/]+)$/);
    if (tm && method === "PUT") {
      const sname = decodeURIComponent(tm[1]);
      const tname = decodeURIComponent(tm[2]);
      const srv = state.servers.find((s) => s.name === sname);
      if (!srv) return json({ error: `Unknown MCP server '${sname}'` }, 404);
      if (!(state.serverTools[sname] ?? []).some((t) => t.name === tname)) {
        return json({ error: `MCP server '${sname}' has no connected tool '${tname}'` }, 404);
      }
      const key = `mcp:${sname}:${tname}`;
      if (body.enabled) state.disabledKeys.delete(key);
      else state.disabledKeys.add(key);
      return json(view(srv));
    }
    if (p === "/api/v1/mcp/servers" && method === "POST") {
      if (state.servers.some((s) => s.name === body.name)) return json({ error: "exists" }, 409);
      state.servers.push({ ...body, enabled: body.enabled ?? true });
      return json(view(state.servers[state.servers.length - 1]), 201);
    }
    const m = p.match(/^\/api\/v1\/mcp\/servers\/([^/]+)(\/test)?$/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      const idx = state.servers.findIndex((s) => s.name === name);
      if (idx < 0) return json({ error: "Unknown MCP server" }, 404);
      if (m[2]) {
        return json({ name, ok: true, tool_count: 2, tools: [{ name: "read_file" }, { name: "write_file" }], elapsed_ms: 42 });
      }
      if (method === "DELETE") {
        state.servers.splice(idx, 1);
        return json({ deleted: name });
      }
      if (method === "PUT") {
        state.servers[idx] = { ...body, enabled: body.enabled ?? state.servers[idx].enabled };
        return json(view(state.servers[idx]));
      }
    }
    if (p === "/api/v1/agents") return json(agents());
    if (p === "/api/v1/agents/active" && method === "PUT") {
      state.active = body.id ?? "openshield";
      return json(agents());
    }
    return json({ error: "unexpected" }, 404);
  });
  return { state, handler };
}

let server: ReturnType<typeof fakeServer>;

beforeEach(() => {
  setMockMode(false);
  config.set({ host: "127.0.0.1", port: 9310, token: "master-token" });
  status.set("connected");
  server = fakeServer();
  vi.stubGlobal("fetch", server.handler);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  status.set("disconnected");
  setMockMode(false);
});

function calls(method: string, path: string) {
  return server.handler.mock.calls.filter(
    ([input, init]) => (init?.method ?? "GET") === method && new URL(String(input)).pathname === path,
  );
}

describe("tools page", () => {
  it("switches between the four sections", async () => {
    render(ToolsPage);
    expect(await screen.findByText("terminal")).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "Agents" }));
    expect(await screen.findByText("The Debugger")).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "MCP servers" }));
    expect(await screen.findByText("No MCP servers yet.")).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "Plugins" }));
    expect(await screen.findByText("No plugins found.")).toBeTruthy();
  });

  it("shows no data in Demo mode", async () => {
    setMockMode(true);
    render(ToolsPage);
    expect(await screen.findByText("Not available in Demo mode.")).toBeTruthy();
    expect(server.handler).not.toHaveBeenCalled();
  });

  it("explains a missing connection", async () => {
    status.set("disconnected");
    render(ToolsPage);
    expect(await screen.findByText("Tools are out of reach.")).toBeTruthy();
  });
});

describe("tools panel", () => {
  it("disables a tool through the API and updates the summary", async () => {
    render(ToolsPanel);
    expect(await screen.findByTestId("tools-summary")).toBeTruthy();
    expect(screen.getByTestId("tools-summary").textContent).toContain("2 of 2 enabled");
    const sw = screen.getByRole("switch", { name: "Disable terminal" });
    await fireEvent.click(sw);
    await waitFor(() => expect(screen.getByTestId("tools-summary").textContent).toContain("1 of 2 enabled"));
    const put = calls("PUT", "/api/v1/tools/terminal");
    expect(put).toHaveLength(1);
    expect(JSON.parse(String(put[0][1]?.body))).toEqual({ enabled: false });
    expect((put[0][1]?.headers as Record<string, string>).Authorization).toBe("Bearer master-token");
    expect(screen.getByRole("switch", { name: "Enable terminal" }).getAttribute("aria-checked")).toBe("false");
  });

  it("keeps the old value and shows the reason when a save fails", async () => {
    server.handler.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ tools: [{ name: "terminal", source: "native", enabled: true }] }), { status: 200 }),
    );
    render(ToolsPanel);
    const sw = await screen.findByRole("switch", { name: "Disable terminal" });
    server.handler.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ error: "forbidden: master token required" }), { status: 403 }),
    );
    await fireEvent.click(sw);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("master token");
    expect(screen.getByRole("switch", { name: "Disable terminal" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows the state the server kept when it differs from the click", async () => {
    server.state.tools[1].enabled = false;
    render(ToolsPanel);
    const off = await screen.findByRole("switch", { name: "Enable web" });
    // The server keeps "web" off (e.g. another setting also disables it).
    server.handler.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ name: "web", enabled: false }), { status: 200 }),
    );
    await fireEvent.click(off);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("web is still off");
    expect(screen.getByRole("switch", { name: "Enable web" }).getAttribute("aria-checked")).toBe("false");
  });

  it("filters tools by name or description", async () => {
    render(ToolsPanel);
    await screen.findByText("terminal");
    await fireEvent.input(screen.getByLabelText("Filter tools"), { target: { value: "pages" } });
    await waitFor(() => expect(screen.queryByText("terminal")).toBeNull());
    expect(screen.getByText("web")).toBeTruthy();
  });
});

describe("MCP panel", () => {
  it("ignores a background poll that started before a switch was flipped", async () => {
    server.state.mcpEnabled = true;
    server.state.servers.push({ name: "files", enabled: true, transport: "stdio", command: "npx", args: ["-y", " ", ""], env: {} });
    const intervals: (() => void)[] = [];
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 4000) intervals.push(fn);
      return realSetInterval(() => {}, 1_000_000);
    }) as typeof setInterval);
    render(McpPanel);
    const card = await screen.findByTestId("mcp-server");
    expect(intervals).toHaveLength(1);

    // The poll's GET is answered with the snapshot from *before* the switch.
    const original = server.handler.getMockImplementation()!;
    const stale = await original(new URL("http://127.0.0.1:9310/api/v1/mcp"), { method: "GET" });
    const staleBody = await stale.text();
    let release!: () => void;
    server.handler.mockImplementationOnce(
      () => new Promise<Response>((r) => (release = () => r(new Response(staleBody, { status: 200 })))),
    );
    intervals[0]();

    await fireEvent.click(within(card).getByRole("switch", { name: "Disable server files" }));
    await waitFor(() => expect(within(screen.getByTestId("mcp-server")).getByText("disabled")).toBeTruthy());
    // The toggle kept the args exactly as saved (no trimming or dropping).
    const put = calls("PUT", "/api/v1/mcp/servers/files");
    expect(JSON.parse(String(put[0][1]?.body))).toMatchObject({ enabled: false, args: ["-y", " ", ""] });

    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(within(screen.getByTestId("mcp-server")).getByText("disabled")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Enable server files" }).getAttribute("aria-checked")).toBe("false");
    vi.restoreAllMocks();
  });

  it("adds, tests, disables and removes a server", async () => {
    render(McpPanel);
    await screen.findByText("No MCP servers yet.");

    await fireEvent.click(screen.getByRole("button", { name: "+ Add server" }));
    const form = screen.getByRole("form", { name: "Add MCP server" });
    await fireEvent.input(within(form).getByLabelText("Name"), { target: { value: "files" } });
    await fireEvent.input(within(form).getByLabelText("Command"), { target: { value: "npx" } });
    await fireEvent.input(within(form).getByLabelText(/Arguments/), {
      target: { value: "-y\n@modelcontextprotocol/server-filesystem\n/tmp" },
    });
    await fireEvent.click(within(form).getByRole("button", { name: "+ Add env var" }));
    await fireEvent.input(within(form).getByLabelText("Env var name"), { target: { value: "API_KEY" } });
    await fireEvent.input(within(form).getByLabelText("Value for API_KEY"), { target: { value: "s3cret" } });
    await fireEvent.click(within(form).getByRole("button", { name: "Add server" }));

    const card = await screen.findByTestId("mcp-server");
    expect(within(card).getByText("files")).toBeTruthy();
    expect(within(card).getByText("API_KEY")).toBeTruthy();
    expect(card.textContent).not.toContain("s3cret");
    const post = calls("POST", "/api/v1/mcp/servers");
    expect(JSON.parse(String(post[0][1]?.body))).toEqual({
      name: "files",
      enabled: true,
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
      env: { API_KEY: "s3cret" },
    });

    await fireEvent.click(within(card).getByRole("button", { name: "Test" }));
    const result = await screen.findByTestId("mcp-test-result");
    expect(result.textContent).toContain("2 tools");
    expect(within(result).getByText("read_file")).toBeTruthy();

    await fireEvent.click(within(card).getByRole("switch", { name: "Disable server files" }));
    await waitFor(() => expect(within(screen.getByTestId("mcp-server")).getByText("disabled")).toBeTruthy());
    const put = calls("PUT", "/api/v1/mcp/servers/files");
    // The saved secret is kept with null, never re-sent.
    expect(JSON.parse(String(put[0][1]?.body))).toMatchObject({ enabled: false, env: { API_KEY: null } });

    await fireEvent.click(within(screen.getByTestId("mcp-server")).getByRole("button", { name: "Remove" }));
    expect(calls("DELETE", "/api/v1/mcp/servers/files")).toHaveLength(0);
    await fireEvent.click(screen.getByRole("button", { name: "Confirm remove" }));
    await waitFor(() => expect(screen.queryByTestId("mcp-server")).toBeNull());
    expect(calls("DELETE", "/api/v1/mcp/servers/files")).toHaveLength(1);
  });

  it("edits a server and keeps blank saved secrets", async () => {
    server.state.servers.push({
      name: "remote",
      enabled: true,
      transport: "sse",
      url: "https://mcp.example.com/sse",
      headers: { Authorization: "Bearer zzz" },
    });
    render(McpPanel);
    const card = await screen.findByTestId("mcp-server");
    await fireEvent.click(within(card).getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Edit remote" });
    await fireEvent.input(within(form).getByLabelText("URL"), { target: { value: "https://mcp.example.com/v2/sse" } });
    await fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved remote.");
    const body = JSON.parse(String(calls("PUT", "/api/v1/mcp/servers/remote")[0][1]?.body));
    expect(body).toEqual({
      name: "remote",
      enabled: true,
      transport: "sse",
      url: "https://mcp.example.com/v2/sse",
      headers: { Authorization: null },
    });
  });

  it("validates the form before sending", async () => {
    render(McpPanel);
    await screen.findByText("No MCP servers yet.");
    await fireEvent.click(screen.getByRole("button", { name: "+ Add server" }));
    const form = screen.getByRole("form", { name: "Add MCP server" });
    await fireEvent.input(within(form).getByLabelText("Name"), { target: { value: "bad name" } });
    await fireEvent.click(within(form).getByRole("button", { name: "Add server" }));
    expect(within(form).getByRole("alert").textContent).toContain("Name must be");
    expect(calls("POST", "/api/v1/mcp/servers")).toHaveLength(0);
  });

  it("flips the MCP master switch", async () => {
    render(McpPanel);
    const sw = await screen.findByRole("switch", { name: "Turn the MCP client on" });
    await waitFor(() => expect((sw as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(sw);
    await screen.findByRole("switch", { name: "Turn the MCP client off" });
    expect(server.state.mcpEnabled).toBe(true);
  });
});

describe("MCP panel live status", () => {
  function seed() {
    server.state.mcpEnabled = true;
    server.state.servers.push(
      { name: "files", enabled: true, transport: "stdio", command: "npx", args: [], env: {} },
      { name: "flaky", enabled: true, transport: "stdio", command: "nope", args: [], env: {} },
      { name: "docs", enabled: false, transport: "sse", url: "https://mcp.example.com/sse", headers: {} },
    );
    server.state.serverTools.files = [
      { name: "read_file", description: "Read a file" },
      { name: "write_file", description: "Write a file" },
    ];
    server.state.liveStatus.flaky = {
      state: "error",
      error: "Failed to spawn MCP server: nope",
      tool_count: 0,
      attempts: 2,
      since_ms: 1,
      next_retry_ms: 2,
    };
  }

  const card = (name: string) =>
    screen.getAllByTestId("mcp-server").find((c) => within(c).queryByText(name, { selector: "strong" }))!;

  it("shows each server's connection state, the last error and the tool count", async () => {
    seed();
    render(McpPanel);
    await screen.findAllByTestId("mcp-server");
    expect(within(card("files")).getByTestId("mcp-status").getAttribute("data-state")).toBe("connected");
    expect(within(card("files")).getByTestId("mcp-status-line").textContent).toContain("2 tools");
    expect(within(card("flaky")).getByTestId("mcp-status").getAttribute("data-state")).toBe("error");
    expect(within(card("flaky")).getByTestId("mcp-status-error").textContent).toContain("Failed to spawn");
    expect(within(card("flaky")).getByTestId("mcp-status-line").textContent).toContain("attempt 3");
    expect(within(card("docs")).getByTestId("mcp-status").getAttribute("data-state")).toBe("disabled");
    expect(screen.getByTestId("mcp-summary").textContent).toContain("1 connected");
    // Only a connected server lists tools.
    expect(within(card("files")).getAllByTestId("mcp-tool")).toHaveLength(2);
    expect(within(card("flaky")).queryAllByTestId("mcp-tool")).toHaveLength(0);
  });

  it("says so when the server keeps no live connections", async () => {
    seed();
    server.state.live = false;
    render(McpPanel);
    await screen.findAllByTestId("mcp-server");
    expect(within(card("files")).getByTestId("mcp-status").textContent).toContain("not running");
    expect(within(card("files")).getByTestId("mcp-status-line").textContent).toContain("use Test");
  });

  it("switches one tool off and back on without touching the others", async () => {
    seed();
    render(McpPanel);
    await screen.findAllByTestId("mcp-server");
    const files = card("files");
    await fireEvent.click(within(files).getByRole("switch", { name: "Disable tool write_file of files" }));
    await waitFor(() =>
      expect(
        within(card("files")).getByRole("switch", { name: "Enable tool write_file of files" }).getAttribute("aria-checked"),
      ).toBe("false"),
    );
    const put = calls("PUT", "/api/v1/mcp/servers/files/tools/write_file");
    expect(put).toHaveLength(1);
    expect(JSON.parse(String(put[0][1]?.body))).toEqual({ enabled: false });
    expect(
      within(card("files")).getByRole("switch", { name: "Disable tool read_file of files" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(server.state.disabledKeys.has("mcp:files:write_file")).toBe(true);

    await fireEvent.click(within(card("files")).getByRole("switch", { name: "Enable tool write_file of files" }));
    await waitFor(() => expect(server.state.disabledKeys.size).toBe(0));
    await within(card("files")).findByRole("switch", { name: "Disable tool write_file of files" });
  });

  it("keeps the switch and shows the reason when a tool switch fails", async () => {
    seed();
    render(McpPanel);
    await screen.findAllByTestId("mcp-server");
    server.state.serverTools.files = []; // the server no longer offers it
    await fireEvent.click(
      within(card("files")).getByRole("switch", { name: "Disable tool read_file of files" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("has no connected tool");
    expect(
      within(card("files")).getByRole("switch", { name: "Disable tool read_file of files" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  describe("polling", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("re-reads the live status every few seconds", async () => {
      seed();
      server.state.liveStatus.files = { state: "connecting", tool_count: 0, attempts: 0 };
      render(McpPanel);
      await screen.findAllByTestId("mcp-server");
      expect(within(card("files")).getByTestId("mcp-status").getAttribute("data-state")).toBe("connecting");
      const before = calls("GET", "/api/v1/mcp").length;

      delete server.state.liveStatus.files; // it connected
      await vi.advanceTimersByTimeAsync(4100);
      await waitFor(() =>
        expect(within(card("files")).getByTestId("mcp-status").getAttribute("data-state")).toBe("connected"),
      );
      expect(calls("GET", "/api/v1/mcp").length).toBeGreaterThan(before);
      expect(within(card("files")).getAllByTestId("mcp-tool")).toHaveLength(2);
    });

    it("does not swap rows out from under an open form", async () => {
      seed();
      server.state.liveStatus.files = { state: "connecting", tool_count: 0, attempts: 0 };
      render(McpPanel);
      await screen.findAllByTestId("mcp-server");
      await fireEvent.click(screen.getByRole("button", { name: "+ Add server" }));
      const before = calls("GET", "/api/v1/mcp").length;
      delete server.state.liveStatus.files;
      await vi.advanceTimersByTimeAsync(9000);
      expect(calls("GET", "/api/v1/mcp").length).toBe(before);
      expect(within(card("files")).getByTestId("mcp-status").getAttribute("data-state")).toBe("connecting");
      // Closing the form lets the next tick through.
      await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await vi.advanceTimersByTimeAsync(4100);
      await waitFor(() =>
        expect(within(card("files")).getByTestId("mcp-status").getAttribute("data-state")).toBe("connected"),
      );
    });

    it("stops polling when the tab is closed", async () => {
      seed();
      const view = render(McpPanel);
      await screen.findAllByTestId("mcp-server");
      view.unmount();
      const before = calls("GET", "/api/v1/mcp").length;
      await vi.advanceTimersByTimeAsync(20000);
      expect(calls("GET", "/api/v1/mcp").length).toBe(before);
    });
  });
});

describe("agents panel", () => {
  it("selects a persona and marks it active", async () => {
    render(AgentsPanel);
    expect((await screen.findByTestId("active-agent")).textContent).toContain("OpenShield");
    await fireEvent.click(screen.getByRole("button", { name: "Use The Debugger" }));
    await waitFor(() => expect(screen.getByTestId("active-agent").textContent).toContain("The Debugger"));
    const put = calls("PUT", "/api/v1/agents/active");
    expect(JSON.parse(String(put[0][1]?.body))).toEqual({ id: "debugger" });
    await fireEvent.click(screen.getByRole("button", { name: "Use OpenShield" }));
    await waitFor(() => expect(screen.getByTestId("active-agent").textContent).toContain("OpenShield"));
    // The default persona clears the override instead of pinning it.
    expect(JSON.parse(String(calls("PUT", "/api/v1/agents/active")[1][1]?.body))).toEqual({ id: null });
  });
});

describe("plugins panel", () => {
  it("lists and toggles plugins", async () => {
    server.state.plugins.push({
      name: "lint-all",
      description: "Run every linter",
      path: "/home/me/.config/openshield/hooks/lint-all.sh",
      interpreter: "bash",
      enabled: true,
    });
    server.handler.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/plugins/lint-all" && init?.method === "PUT") {
        server.state.plugins[0].enabled = JSON.parse(String(init.body)).enabled;
      }
      return new Response(
        JSON.stringify({ plugins: server.state.plugins, dirs: ["/home/me/.config/openshield/hooks"] }),
        { status: 200 },
      );
    });
    render(PluginsPanel);
    expect(await screen.findByText("lint-all")).toBeTruthy();
    await fireEvent.click(screen.getByRole("switch", { name: "Disable plugin lint-all" }));
    await screen.findByRole("switch", { name: "Enable plugin lint-all" });
    expect(server.state.plugins[0].enabled).toBe(false);
  });
});
