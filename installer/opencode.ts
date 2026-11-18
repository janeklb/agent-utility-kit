import { dirname, join } from "node:path";
import {
  applyEdits,
  createScanner,
  getNodeValue,
  modify,
  type ParseError,
  parseTree,
} from "jsonc-parser";
import { lstatIfExists } from "./fs.ts";

export function addInstructions(source: string, path: string, home: string) {
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, { allowTrailingComma: true });
  if (errors.length || root?.type !== "object") {
    throw new Error("Expected a valid JSONC configuration object.");
  }
  const properties = root.children!.filter((property) =>
    property.children![0].value === "instructions"
  );
  if (
    properties.length > 1 ||
    (properties.length === 1 && properties[0].children![1].type !== "array")
  ) {
    throw new Error("Expected at most one top-level instructions array.");
  }
  const entries: unknown[] = properties.length
    ? getNodeValue(properties[0].children![1])
    : [];
  if (!entries.every((entry) => typeof entry === "string")) {
    throw new Error("Expected instructions to contain only strings.");
  }
  if (
    entries.some((entry) =>
      (entry as string).replace(/^~\//, `${home}/`) === path
    )
  ) return source;

  const checked = (text: string) => {
    const errors: ParseError[] = [];
    const candidate = parseTree(text, errors, { allowTrailingComma: true });
    const expected = {
      ...getNodeValue(root),
      instructions: [...entries, path],
    };
    if (
      errors.length || !candidate ||
      JSON.stringify(getNodeValue(candidate)) !== JSON.stringify(expected)
    ) throw new Error("Instruction candidate validation failed.");
    return text;
  };
  const indent = source.match(/\n([\t ]+)"/)?.[1] ?? "  ";
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  if (properties.length) {
    const array = properties[0].children![1];
    const last = array.children!.at(-1);
    const close = array.offset + array.length - 1;
    const prefix = source.slice(source.lastIndexOf("\n", close - 1) + 1, close);
    const multiline = /^[\t ]*$/.test(prefix);
    const scanner = createScanner(source, true);
    scanner.setPosition(last ? last.offset + last.length : array.offset + 1);
    const trailingComma = last && scanner.scan() === createScanner(",").scan();
    const position = multiline ? close - prefix.length : close;
    const entry = JSON.stringify(path) + (trailingComma ? "," : "");
    const insertion = multiline
      ? `${prefix}${indent}${entry}${eol}`
      : `${last ? " " : ""}${entry}`;
    // Insert at the closing bracket, keeping comments attached to existing entries.
    const edits = [{ offset: position, length: 0, content: insertion }];
    if (last && !trailingComma) {
      const end = last.offset + last.length;
      if (end === position) edits[0].content = "," + insertion;
      else edits.push({ offset: end, length: 0, content: "," });
    }
    return checked(applyEdits(source, edits));
  }
  return checked(applyEdits(
    source,
    modify(
      source,
      ["instructions"],
      [path],
      {
        formattingOptions: {
          insertSpaces: !indent.includes("\t"),
          tabSize: indent.length,
          eol,
        },
      },
    ),
  ));
}

// The callback makes consent testable without touching the user's real config.
export async function registerInstructions(
  home: string,
  configHome: string,
  instructions: string,
  confirm: (message: string) => boolean | Promise<boolean> = (message) =>
    Deno.stdin.isTerminal() && globalThis.confirm(message),
) {
  const directory = join(configHome, "opencode");
  let path = join(directory, "opencode.jsonc");
  if (
    !await lstatIfExists(path) &&
    await lstatIfExists(join(directory, "opencode.json"))
  ) path = join(directory, "opencode.json");

  const stat = await lstatIfExists(path);
  if (stat && (!stat.isFile || stat.isSymlink || stat.nlink !== 1)) {
    throw new Error(`Config must be a regular file, not a link: ${path}`);
  }
  const source = stat
    ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await Deno.readFile(path),
    )
    : '{\n  "$schema": "https://opencode.ai/config.json"\n}\n';
  const candidate = addInstructions(source, instructions, home);
  if (candidate === source) {
    console.log(`OpenCode instructions already registered in ${path}`);
    return;
  }
  console.log(
    `OpenCode: add ${
      JSON.stringify(instructions)
    } to "instructions" in ${path}. Existing instructions and permissions are preserved.`,
  );
  if (!await confirm("Update this OpenCode config?")) {
    console.log(
      `OpenCode config unchanged. To enable toolkit guidance, add ${
        JSON.stringify(instructions)
      } to its "instructions" array.`,
    );
    return;
  }

  const checkOriginal = async () => {
    const now = await lstatIfExists(path);
    if (
      stat
        ? !now?.isFile || now.isSymlink || now.nlink !== 1 ||
          now.ino !== stat.ino || now.dev !== stat.dev ||
          now.mode !== stat.mode ||
          now.mtime?.getTime() !== stat.mtime?.getTime() ||
          await Deno.readTextFile(path) !== source
        : now !== null
    ) throw new Error("OpenCode config changed; rerun the installer.");
  };
  await checkOriginal();
  await Deno.mkdir(dirname(path), { recursive: true });
  const temp = await Deno.makeTempFile({
    dir: dirname(path),
    prefix: ".ai-toolkit-config-",
  });
  try {
    await Deno.writeTextFile(temp, candidate);
    if (stat) {
      const backup = `${path}.backup-${crypto.randomUUID()}`;
      await Deno.writeTextFile(backup, source, {
        createNew: true,
        mode: 0o600,
      });
      console.log(`OpenCode config backup: ${backup}`);
    }
    await Deno.chmod(temp, stat?.mode == null ? 0o600 : stat.mode & 0o777);
    await checkOriginal();
    await Deno.rename(temp, path);
    console.log(`Registered ai-toolkit instructions in ${path}`);
  } finally {
    if (await lstatIfExists(temp)) await Deno.remove(temp);
  }
}
