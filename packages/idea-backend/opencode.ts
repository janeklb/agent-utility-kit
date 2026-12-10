import { basename, dirname, join } from "node:path";
import {
  getNodeValue,
  type Node,
  type ParseError,
  parseTree,
} from "jsonc-parser";
import { globalConfigPath, openConfig } from "../opencode-config/file.ts";
import { appendObjectProperty } from "../opencode-config/jsonc.ts";

function properties(node: Node | undefined, field: string) {
  if (node === undefined) return new Map<string, Node>();
  if (node.type !== "object") {
    throw new Error(`Expected ${field} to be an object.`);
  }
  const entries = new Map<string, Node>();
  for (const property of node.children ?? []) {
    const [key, value] = property.children!;
    if (entries.has(key.value)) {
      throw new Error(`Duplicate entry in ${field}: ${key.value}`);
    }
    entries.set(key.value, value);
  }
  return entries;
}

function inspect(source: string) {
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, { allowTrailingComma: true });
  if (errors.length || root?.type !== "object") {
    throw new Error("Expected a valid OpenCode configuration object.");
  }
  const mcp = properties(root, "OpenCode configuration").get("mcp");
  const legacy = properties(mcp, "mcp");
  const servers = legacy.get("servers");
  legacy.delete("servers");
  const entries = new Map([...legacy, ...properties(servers, "mcp.servers")]);
  return { root, mcp, servers, entries };
}

export async function registerMcp(
  configHome: string,
  projectPath: string,
  url: string,
  confirm: (message: string) => boolean | Promise<boolean> = (message) =>
    Deno.stdin.isTerminal() && globalThis.confirm(message),
  readName: (message: string) => string | null = (message) =>
    globalThis.prompt(message),
) {
  const path = await globalConfigPath(configHome);
  const config = await openConfig(
    path,
    '{\n  "$schema": "https://opencode.ai/config.json"\n}\n',
  );
  const current = inspect(config.source);
  const entries = new Map<string, Node>();
  if (basename(path) === "opencode.jsonc") {
    const json = await openConfig(join(dirname(path), "opencode.json"), "{}");
    for (const [name, node] of inspect(json.source).entries) {
      entries.set(name, node);
    }
  }
  for (const [name, node] of current.entries) entries.set(name, node);
  for (const node of entries.values()) {
    const server = getNodeValue(node);
    if (server?.type === "remote" && server.url === url) return;
  }

  const label =
    basename(projectPath).replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 48) ||
    "project";
  const prefix = `intellij-${label}`;
  let defaultName = prefix;
  for (let i = 2; entries.has(defaultName); i++) defaultName = `${prefix}-${i}`;
  if (!await confirm(`Add remote MCP server (${url}) to ${path}?`)) {
    return;
  }

  let name: string;
  while (true) {
    const answer = readName(`MCP server name (Enter for ${defaultName}):`);
    if (answer === null) return;
    name = answer || defaultName;
    if (!entries.has(name)) break;
    console.error(
      `OpenCode already has an MCP server named ${JSON.stringify(name)}.`,
    );
  }

  const server = {
    type: "remote",
    url,
    oauth: false,
    headers: { IJ_MCP_SERVER_PROJECT_PATH: projectPath },
  };
  let node = current.root;
  let key = "mcp";
  let value: object = { servers: { [name]: server } };
  if (current.servers) {
    node = current.servers;
    key = name;
    value = server;
  } else if (current.mcp) {
    node = current.mcp;
    key = "servers";
    value = { [name]: server };
  }
  const candidate = appendObjectProperty(
    config.source,
    node,
    `${JSON.stringify(key)}: ${JSON.stringify(value)}`,
  );
  inspect(candidate);
  const result = await config.update(candidate);
  if (result.backup) console.error(`OpenCode config backup: ${result.backup}`);
  console.error(`Added OpenCode MCP server ${name} to ${path}`);
}
