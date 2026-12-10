import { join } from "node:path";
import { registerMcp } from "./opencode.ts";

async function readPort(path: string) {
  let value: string;
  try {
    value = await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return;
    throw error;
  }
  const port = JSON.parse(value)?.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid saved MCP port in ${path}`);
  }
  return port as number;
}

async function assignPort(instances: string, path: string) {
  const assigned = new Set<number>();
  for await (const entry of Deno.readDir(instances)) {
    if (!entry.isDirectory) continue;
    const port = await readPort(join(instances, entry.name, "instance.json"));
    if (port !== undefined) assigned.add(port);
  }

  for (let attempt = 0; attempt < 128; attempt++) {
    using listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
    const { port } = listener.addr;
    if (assigned.has(port)) continue;
    // Rename keeps a failed or interrupted write from leaving a partial port.
    await Deno.writeTextFile(`${path}.tmp`, `${JSON.stringify({ port })}\n`, {
      mode: 0o600,
    });
    await Deno.rename(`${path}.tmp`, path);
    return port;
  }
  throw new Error("Could not find an unassigned MCP port.");
}

async function ensureProperties(instance: string) {
  const properties = join(instance, "idea.properties");
  try {
    if (!(await Deno.stat(properties)).isFile) {
      throw new Error(`Expected a file: ${properties}`);
    }
    return;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  const propertiesText = ["config", "system", "log"].map((name) => {
    const path = join(instance, name).replace(
      /[^ -~]|\\/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    return `idea.${name}.path=${path}\n`;
  }).join("");
  await Deno.writeTextFile(`${properties}.tmp`, propertiesText, {
    mode: 0o600,
  });
  await Deno.rename(`${properties}.tmp`, properties);
}

async function prepare(instances: string, instance: string) {
  await Deno.mkdir(instances, { recursive: true, mode: 0o700 });
  using lock = await Deno.open(join(instances, ".lock"), {
    create: true,
    write: true,
    mode: 0o600,
  });
  await lock.lock(true);
  await Deno.mkdir(instance, { recursive: true, mode: 0o700 });
  await ensureProperties(instance);
  const metadata = join(instance, "instance.json");
  return await readPort(metadata) ?? await assignPort(instances, metadata);
}

try {
  const [instances, instance, configHome, project] = Deno.args;
  const port = await prepare(instances, instance);
  try {
    await registerMcp(
      configHome,
      project,
      `http://127.0.0.1:${port}/stream`,
    );
  } catch (error) {
    console.error(
      `idea-backend: OpenCode configuration unchanged: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
} catch (error) {
  console.error(
    `idea-backend: ${error instanceof Error ? error.message : error}`,
  );
  Deno.exitCode = 1;
}
