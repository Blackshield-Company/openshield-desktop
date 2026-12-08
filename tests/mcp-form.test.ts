import { describe, expect, it } from "vitest";
import { emptyForm, formFromServer, formToInput, parseArgs } from "$lib/services/mcpForm";

describe("MCP form", () => {
  it("builds a stdio body with one argument per line", () => {
    const form = {
      ...emptyForm(),
      name: " files ",
      command: " npx ",
      argsText: "-y\n @modelcontextprotocol/server-filesystem \n\n/home/me/My Projects\n",
      env: [{ key: "API_KEY", value: "abc", saved: false }],
    };
    expect(formToInput(form)).toEqual({
      success: true,
      data: {
        name: "files",
        enabled: true,
        transport: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/home/me/My Projects"],
        env: { API_KEY: "abc" },
      },
    });
  });

  it("sends null for saved secrets left blank and ignores empty rows", () => {
    const form = formFromServer({
      name: "gh",
      enabled: false,
      transport: "sse",
      command: "",
      args: [],
      envKeys: [],
      url: "https://mcp.example.com/sse",
      headerKeys: ["Authorization"],
    });
    form.headers.push({ key: "", value: "", saved: false });
    const r = formToInput(form);
    expect(r).toEqual({
      success: true,
      data: {
        name: "gh",
        enabled: false,
        transport: "sse",
        url: "https://mcp.example.com/sse",
        headers: { Authorization: null },
      },
    });
  });

  it("rejects bad names, duplicates, missing commands and bad URLs", () => {
    const base = { ...emptyForm(), command: "x" };
    expect(formToInput({ ...base, name: "has space" }).success).toBe(false);
    expect(formToInput({ ...base, name: "fs" }, ["fs"])).toEqual({
      success: false,
      error: 'A server named "fs" already exists.',
    });
    expect(formToInput({ ...base, name: "fs", command: " " }).success).toBe(false);
    expect(formToInput({ ...emptyForm(), name: "r", transport: "sse", url: "ftp://x" }).success).toBe(false);
    expect(formToInput({ ...emptyForm(), name: "r", transport: "sse", url: "nope" }).success).toBe(false);
  });

  it("rejects invalid or duplicate env keys and multi-line values", () => {
    const base = { ...emptyForm(), name: "fs", command: "x" };
    expect(formToInput({ ...base, env: [{ key: "1BAD", value: "v", saved: false }] }).success).toBe(false);
    expect(
      formToInput({
        ...base,
        env: [
          { key: "K", value: "a", saved: false },
          { key: "K", value: "b", saved: false },
        ],
      }).success,
    ).toBe(false);
    expect(formToInput({ ...base, env: [{ key: "K", value: "a\nb", saved: false }] }).success).toBe(false);
  });

  it("parses args and round-trips a server into the form", () => {
    expect(parseArgs("a\r\n b \n\n")).toEqual(["a", "b"]);
    const form = formFromServer({
      name: "fs",
      enabled: true,
      transport: "stdio",
      command: "npx",
      args: ["-y", "pkg"],
      envKeys: ["TOKEN"],
      url: "",
      headerKeys: [],
    });
    expect(form.argsText).toBe("-y\npkg");
    expect(form.env).toEqual([{ key: "TOKEN", value: "", saved: true }]);
  });
});
