import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const sent: Record<string, unknown>[] = [];
const events: string[] = [];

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
    events.push("socket");
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.pathname === "/api/v1/sessions" && init?.method === "POST") {
    events.push("post");
    return jsonResponse({ id: "server-session" });
  }
  if (url.pathname === "/api/v1/sessions") {
    return jsonResponse([{ id: "server-session", title: "Persisted" }]);
  }
  return jsonResponse({ status: "ok" });
});

beforeAll(() => {
  localStorage.setItem("openshield.mock", "0");
  vi.stubGlobal("WebSocket", TestWebSocket);
  vi.stubGlobal("fetch", fetchMock);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("first-message session creation", () => {
  it("posts and awaits a server session before opening the turn", async () => {
    const backend = await import("$lib/services/backend");
    const chat = await import("$lib/services/chat");
    backend.config.set({ host: "127.0.0.1", port: 9310, token: "test-token" });
    chat.currentSessionId.set(null);
    chat.messages.set([]);
    chat.streaming.set(false);
    chat.initChat();
    await vi.waitFor(() => expect(get(backend.wsStatus)).toBe("connected"));

    const result = await chat.sendMessage("persist this session");

    expect(result.success).toBe(true);
    expect(get(chat.currentSessionId)).toBe("server-session");
    expect(events).toEqual(["post", "socket"]);
    expect(sent).toEqual([
      { type: "chat", session: "server-session", message: "persist this session" },
    ]);
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post).toBeTruthy();
    expect(new URL(String(post?.[0])).pathname).toBe("/api/v1/sessions");
    const headers = post?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-token");
  });
});
