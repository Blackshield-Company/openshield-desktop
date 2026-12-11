// Regression tests for the service-layer fixes on perfect/openshield-1211:
// live-server payload shapes, request timeouts, rate-limit wording, the
// loopback-token guard, MCP toggles that keep args, tool switches that report
// the server's state, and the session-switch races in chat.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const sent: Record<string, unknown>[] = [];

class TestWebSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.());
  }
  close() {}
  send(payload: string) {
    sent.push(JSON.parse(payload) as Record<string, unknown>);
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response> | undefined;
let route: Route = () => undefined;
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const r = await route(url, init);
  return r ?? jsonResponse({ status: "ok" });
});

beforeAll(() => {
  localStorage.setItem("openshield.mock", "0");
  vi.stubGlobal("WebSocket", TestWebSocket);
  vi.stubGlobal("fetch", fetchMock);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  const { setMockMode } = await import("$lib/services/mock");
  const backend = await import("$lib/services/backend");
  setMockMode(false);
  backend.config.set({ host: "127.0.0.1", port: 9310, token: "test-token" });
  route = () => undefined;
  fetchMock.mockClear();
  sent.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("live server payload shapes", () => {
  it("reads approvals wrapped as {approvals: [...]} and flags a malformed payload", async () => {
    const approvals = await import("$lib/services/approvals");
    approvals.pendingApprovals.set([]);
    route = (url) =>
      url.pathname === "/api/v1/approvals"
        ? jsonResponse({
            approvals: [{ id: "a1", tool: "terminal", risk: "high", args: { cmd: "ls" }, session: "s" }],
            pending: 1,
            ws_clients: 0,
          })
        : undefined;
    const r = await approvals.refreshApprovals();
    expect(r).toEqual({ success: true, data: 1 });
    expect(get(approvals.pendingApprovals).map((a) => a.id)).toEqual(["a1"]);

    route = (url) => (url.pathname === "/api/v1/approvals" ? jsonResponse({ nope: true }) : undefined);
    const bad = await approvals.refreshApprovals();
    expect(bad.success).toBe(false);
    expect(get(approvals.approvalError)).toBe("Malformed approvals payload.");
    // A bad payload never clears what is already pending.
    expect(get(approvals.pendingApprovals).map((a) => a.id)).toEqual(["a1"]);
  });

  it("drops approvals the server no longer lists, but not ones that arrived mid-request", async () => {
    const approvals = await import("$lib/services/approvals");
    approvals.pendingApprovals.set([]);
    approvals.handleApprovalEnvelope({ type: "approval_req", data: { id: "old", tool: "terminal", risk: "high" } });
    expect(get(approvals.pendingApprovals).map((a) => a.id)).toEqual(["old"]);

    const gate = deferred<Response>();
    route = (url) => (url.pathname === "/api/v1/approvals" ? gate.promise : undefined);
    const pending = approvals.refreshApprovals();
    // Raised over the socket while the GET snapshot is in flight.
    approvals.handleApprovalEnvelope({ type: "approval_req", data: { id: "fresh", tool: "terminal", risk: "high" } });
    gate.resolve(jsonResponse({ approvals: [] }));
    await pending;
    expect(get(approvals.pendingApprovals).map((a) => a.id)).toEqual(["fresh"]);
  });

  it("groups the flat {models: [{provider, name}]} list by provider", async () => {
    const { normalizeModels } = await import("$lib/services/models");
    const groups = normalizeModels({
      models: [
        { provider: "ollama", name: "llama3" },
        { provider: "remote", name: "big-model" },
        { provider: "ollama", name: "qwen" },
      ],
    });
    expect(groups).toEqual([
      { provider: "ollama", models: [{ id: "llama3", label: "llama3" }, { id: "qwen", label: "qwen" }] },
      { provider: "remote", models: [{ id: "big-model", label: "big-model" }] },
    ]);
  });

  it("reads a running swarm from running/cycles and formats the consensus object", async () => {
    const { normalizeSwarm } = await import("$lib/services/swarm");
    const v = normalizeSwarm({
      running: true,
      cycles: { completed: 3 },
      agents: [],
      consensus: {
        approved: 1,
        pending: 1,
        rejected: 0,
        entries: [
          { task: "Add tests", status: "approved", author: "qa" },
          { task: "Refactor", status: "pending" },
        ],
      },
    });
    expect(v.status).toBe("running");
    expect(v.round).toBe(3);
    expect(v.consensus).toBe(
      "2 proposals: 1 approved, 1 pending, 0 rejected\n- [approved] Add tests (qa)\n- [pending] Refactor",
    );
    expect(normalizeSwarm({ running: false }).status).toBe("stopped");
    expect(normalizeSwarm({ consensus: { entries: [] } }).consensus).toBeNull();
  });
});

describe("requests", () => {
  it("gives slow routes room: 1.5 s loopback health, 15 s default, 25 s MCP test, 60 s doctor fix", async () => {
    const backend = await import("$lib/services/backend");
    const toolbox = await import("$lib/services/toolbox");
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      timeouts.push(ms);
      return real(ms);
    });
    route = (url) =>
      url.pathname.endsWith("/test")
        ? jsonResponse({ name: "fs", ok: true, tool_count: 0, tools: [] })
        : jsonResponse({ status: "ok" });

    await backend.checkHealth();
    await backend.getSessions();
    await toolbox.testMcpServer("fs");
    await backend.fixDoctor();
    expect(timeouts).toEqual([1500, 15000, toolbox.MCP_TEST_TIMEOUT_MS, 60000]);
    expect(toolbox.MCP_TEST_TIMEOUT_MS).toBeGreaterThan(15000);

    timeouts.length = 0;
    backend.config.set({ host: "10.0.0.5", port: 9310, token: "remote-token" });
    await backend.checkHealth();
    expect(timeouts).toEqual([8000]);
  });

  it("explains a 429 outside pairing as a busy server", async () => {
    const backend = await import("$lib/services/backend");
    route = () => jsonResponse({ error: "too many" }, 429);
    expect(await backend.getSessions()).toEqual({ success: false, error: backend.RATE_LIMIT_ERROR });
  });

  it("refuses to carry the loopback token to another host", async () => {
    const backend = await import("$lib/services/backend");
    backend.config.set({ host: "127.0.0.1", port: 9310, token: "local-master" });
    const r = backend.saveConfig({ host: "192.168.1.20", port: 9310, token: "local-master" });
    expect(r).toEqual({ success: false, error: backend.TOKEN_FOR_NEW_HOST_ERROR });
    expect(get(backend.config).host).toBe("127.0.0.1");

    const ok = backend.saveConfig({ host: "192.168.1.20", port: 9310, token: "pocket-token" });
    expect(ok.success).toBe(true);
    expect(get(backend.config)).toMatchObject({ host: "192.168.1.20", token: "pocket-token" });
  });
});

describe("toolbox writes", () => {
  it("toggles an MCP server without touching its args or saved secrets", async () => {
    const { toggleInput } = await import("$lib/services/mcpForm");
    const body = toggleInput(
      {
        name: "fs",
        enabled: true,
        transport: "stdio",
        command: "npx",
        args: ["-y", " ", ""],
        envKeys: ["API_KEY"],
        url: "",
        headerKeys: [],
      } as never,
      false,
    );
    expect(body).toEqual({
      name: "fs",
      enabled: false,
      transport: "stdio",
      command: "npx",
      args: ["-y", " ", ""],
      env: { API_KEY: null },
    });
    const sse = toggleInput(
      { name: "r", enabled: false, transport: "sse", command: "", args: [], envKeys: [], url: "https://x", headerKeys: ["Authorization"] } as never,
      true,
    );
    expect(sse).toEqual({ name: "r", enabled: true, transport: "sse", url: "https://x", headers: { Authorization: null } });
  });

  it("reports the tool state the server settled on", async () => {
    const toolbox = await import("$lib/services/toolbox");
    route = () => jsonResponse({ name: "read_file", enabled: false });
    expect(await toolbox.setToolEnabled("read_file", true)).toEqual({ success: true, data: false });
    route = () => jsonResponse({ name: "read_file" });
    expect(await toolbox.setToolEnabled("read_file", true)).toEqual({ success: true, data: true });
  });
});

describe("session switch races", () => {
  async function connectedChat() {
    const backend = await import("$lib/services/backend");
    const chat = await import("$lib/services/chat");
    chat.currentSessionId.set(null);
    chat.messages.set([]);
    chat.streaming.set(false);
    chat.initChat();
    await vi.waitFor(() => expect(get(backend.wsStatus)).toBe("connected"));
    return chat;
  }

  it("does not post a first message into a session the user opened meanwhile", async () => {
    const chat = await connectedChat();
    const create = deferred<Response>();
    route = (url, init) => {
      if (url.pathname === "/api/v1/sessions" && init?.method === "POST") return create.promise;
      if (url.pathname === "/api/v1/sessions/other") return jsonResponse({ id: "other", messages: [] });
      if (url.pathname === "/api/v1/sessions") return jsonResponse([]);
      return undefined;
    };
    const sending = chat.sendMessage("hello");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect((await chat.resumeSession("other")).success).toBe(true);
    create.resolve(jsonResponse({ id: "new-session" }));
    const r = await sending;
    expect(r.success).toBe(false);
    expect(get(chat.currentSessionId)).toBe("other");
    expect(sent.filter((f) => f.type === "chat")).toEqual([]);
  });

  it("keeps the last clicked session when an older history load finishes late", async () => {
    const chat = await connectedChat();
    const slow = deferred<Response>();
    route = (url) => {
      if (url.pathname === "/api/v1/sessions/a") return slow.promise;
      if (url.pathname === "/api/v1/sessions/b") return jsonResponse({ id: "b", messages: [] });
      return undefined;
    };
    const first = chat.resumeSession("a");
    expect((await chat.resumeSession("b")).success).toBe(true);
    slow.resolve(jsonResponse({ id: "a", messages: [{ role: "user", content: "from a" }] }));
    expect((await first).success).toBe(false);
    expect(get(chat.currentSessionId)).toBe("b");
    expect(get(chat.messages)).toEqual([]);
  });
});
