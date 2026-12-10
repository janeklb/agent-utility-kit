import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { registerMcp } from "./opencode.ts";

Deno.test("OpenCode MCP registration checks both global files and requires consent", async () => {
  const home = await Deno.makeTempDir();
  try {
    const directory = join(home, "opencode");
    await Deno.mkdir(directory);
    const json = join(directory, "opencode.json");
    const jsonc = join(directory, "opencode.jsonc");
    const url = "http://127.0.0.1:54321/stream";
    const project = join(home, "Example");
    const server = {
      type: "remote",
      url,
      oauth: false,
      headers: { IJ_MCP_SERVER_PROJECT_PATH: project },
    };
    const existing = "http://127.0.0.1:54320/stream";
    await Deno.writeTextFile(
      json,
      JSON.stringify({
        mcp: { servers: { existing: { type: "remote", url: existing } } },
      }),
    );
    const original = `{
  "mcp": {
    "servers": {
      // Keep this connection.
      "intellij-Example": {"type":"remote","url":"https://example.com/mcp"},
    },
  },
}
`;
    await Deno.writeTextFile(jsonc, original);
    const unexpected = () => {
      throw new Error("Unexpected confirmation");
    };
    await registerMcp(home, project, existing, unexpected);
    await registerMcp(home, project, url, () => false, unexpected);
    await registerMcp(home, project, url, () => true, () => null);
    assertEquals(await Deno.readTextFile(jsonc), original);
    await registerMcp(home, project, url, () => true, (message) => {
      assertStringIncludes(message, "Enter for intellij-Example-2");
      return "";
    });
    const updated = await Deno.readTextFile(jsonc);
    assertStringIncludes(updated, "// Keep this connection.");
    assertEquals(parse(updated).mcp.servers, {
      "intellij-Example": {
        type: "remote",
        url: "https://example.com/mcp",
      },
      "intellij-Example-2": server,
    });
    await registerMcp(home, project, url, unexpected);

    const custom = 'My "IDE"';
    const customUrl = "http://127.0.0.1:54322/stream";
    const otherProject = join(home, "Other Project");
    const names = ["intellij-Example", custom];
    await registerMcp(
      home,
      otherProject,
      customUrl,
      () => true,
      (message) => {
        assertStringIncludes(message, "Enter for intellij-Other-Project");
        return names.shift() ?? null;
      },
    );
    const servers = parse(await Deno.readTextFile(jsonc)).mcp.servers;
    assertEquals(servers[custom], {
      type: "remote",
      url: customUrl,
      oauth: false,
      headers: { IJ_MCP_SERVER_PROJECT_PATH: otherProject },
    });
    assertEquals(servers["intellij-Example"].url, "https://example.com/mcp");
  } finally {
    await Deno.remove(home, { recursive: true });
  }
});
