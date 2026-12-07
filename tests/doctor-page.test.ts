import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { config } from "$lib/services/backend";
import DoctorPage from "../src/routes/doctor/+page.svelte";

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function doctorReport() {
  return {
    checks: [
      { component: "Config", status: "healthy", message: "Valid TOML", fixable: false },
    ],
  };
}

beforeEach(() => {
  config.set({ host: "127.0.0.1", port: 9310, token: "test-token" });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("doctor page", () => {
  it("posts an authenticated fix and renders the applied fixes", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/doctor/fix" && init?.method === "POST") {
        return jsonResponse({ ...doctorReport(), fixes_applied: ["Repaired config"] });
      }
      if (url.pathname === "/api/v1/doctor") return jsonResponse(doctorReport());
      return jsonResponse({ error: "unexpected" }, 404);
    });
    render(DoctorPage);

    const button = await screen.findByRole("button", { name: "Run --fix" });
    await fireEvent.click(button);

    expect(await screen.findByText("Fix pass applied: Repaired config.")).toBeTruthy();
    expect((button as HTMLButtonElement).disabled).toBe(false);
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(new URL(String(post?.[0])).pathname).toBe("/api/v1/doctor/fix");
    const headers = post?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-token");
  });

  it("reports a failed fix and re-enables the action", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/doctor/fix" && init?.method === "POST") {
        return jsonResponse({ error: "denied" }, 403);
      }
      if (url.pathname === "/api/v1/doctor") return jsonResponse(doctorReport());
      return jsonResponse({ error: "unexpected" }, 404);
    });
    render(DoctorPage);

    const button = await screen.findByRole("button", { name: "Run --fix" });
    await fireEvent.click(button);

    expect(await screen.findByText("Fix failed: HTTP 403 from /api/v1/doctor/fix")).toBeTruthy();
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});
