import { join } from "node:path";
import {
  applyEdits,
  getNodeValue,
  modify,
  type ParseError,
  parseTree,
} from "jsonc-parser";
import { lstatIfExists } from "./fs.ts";
import { openConfig } from "../packages/opencode-config/file.ts";
import { appendArrayEntry } from "../packages/opencode-config/jsonc.ts";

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
  const eol = source.match(/\r?\n/)?.[0] ?? "\n";
  if (properties.length) {
    return checked(appendArrayEntry(
      source,
      properties[0].children![1],
      () => JSON.stringify(path),
    ));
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

  const config = await openConfig(
    path,
    '{\n  "$schema": "https://opencode.ai/config.json"\n}\n',
  );
  const candidate = addInstructions(config.source, instructions, home);
  if (candidate === config.source) {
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

  const result = await config.update(candidate);
  if (result.backup) console.log(`OpenCode config backup: ${result.backup}`);
  console.log(`Registered agent-utility-kit instructions in ${path}`);
}
