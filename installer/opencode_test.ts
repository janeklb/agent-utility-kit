import {
  assertEquals,
  assertMatch,
  assertRejects,
  assertThrows,
} from "@std/assert";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { addInstructions, registerInstructions } from "./opencode.ts";

const home = "/Users/test";
const instructions = `${home}/.local/share/agent-utility-kit/instructions.md`;

Deno.test("instruction edits preserve comments, other settings and existing entries", () => {
  const source = `{
  // Personal guidance
  "instructions": [
    "~/personal.md", // keep this comment
  ],
  "permissions": [{"action":"shell","resource":"*","effect":"ask"}],
  "model": "provider/model",
}\n`;
  const updated = addInstructions(source, instructions, home);
  assertMatch(updated, /\/\/ Personal guidance/);
  assertMatch(updated, /"~\/personal.md", \/\/ keep this comment/);
  assertMatch(
    updated,
    /"permissions": \[{"action":"shell","resource":"\*","effect":"ask"}\]/,
  );
  assertEquals(parse(updated), {
    ...parse(source),
    instructions: ["~/personal.md", instructions],
  });
  assertEquals(addInstructions(updated, instructions, home), updated);
});

Deno.test("instruction edits support absent and empty arrays, JSON and CRLF", () => {
  for (
    const source of [
      "{}\n",
      '{"instructions":[]}',
      '{"instructions":["personal.md"]}',
      '{"instructions":[/* existing comment */]}',
      '{"instructions":["personal.md" /* existing comment */]}',
      '{"instructions":[\n    "personal.md" // existing comment\n  ]}',
      '{\r\n\t"model": "x"\r\n}\r\n',
    ]
  ) {
    const updated = addInstructions(source, instructions, home);
    assertEquals(parse(updated), {
      ...parse(source),
      instructions: [...(parse(source).instructions ?? []), instructions],
    });
    if (source.includes("\r\n")) {
      assertEquals(updated.replaceAll("\r\n", "").includes("\n"), false);
    }
  }
});

Deno.test("home-relative instruction registration is already satisfied", () => {
  const source =
    '{"instructions":["~/.local/share/agent-utility-kit/instructions.md"]}\n';
  assertEquals(addInstructions(source, instructions, home), source);
});

Deno.test("instruction edits refuse malformed or ambiguous configs", () => {
  for (
    const source of [
      "{broken",
      "[]",
      '{"instructions":"personal.md"}',
      '{"instructions":[],"instructions":[]}',
      '{"instructions":[42]}',
    ]
  ) assertThrows(() => addInstructions(source, instructions, home));
});

async function withConfig(
  test: (directory: string, path: string) => Promise<void>,
) {
  const directory = await Deno.makeTempDir({
    prefix: "agent-utility-kit-opencode-test-",
  });
  try {
    await Deno.mkdir(join(directory, "opencode"));
    await test(directory, join(directory, "opencode/opencode.jsonc"));
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
}

Deno.test("registration requires consent and backs up a formatting-preserving update", () =>
  withConfig(async (directory, path) => {
    const source =
      '{\n  // personal\n  "instructions": ["~/personal.md"],\n  "model": "x"\n}\n';
    await Deno.writeTextFile(path, source, { mode: 0o640 });
    await registerInstructions(home, directory, instructions, () => false);
    assertEquals(await Deno.readTextFile(path), source);
    let prompts = 0;
    await registerInstructions(home, directory, instructions, () => {
      prompts++;
      return true;
    });
    assertEquals(prompts, 1);
    const updated = await Deno.readTextFile(path);
    assertEquals(parse(updated).instructions, ["~/personal.md", instructions]);
    assertMatch(updated, /\/\/ personal/);
    assertEquals((await Deno.stat(path)).mode! & 0o777, 0o640);
    const backups = [];
    for await (const entry of Deno.readDir(join(directory, "opencode"))) {
      if (entry.name.includes(".backup-")) backups.push(entry.name);
    }
    assertEquals(backups.length, 1);
    assertEquals(
      await Deno.readTextFile(join(directory, "opencode", backups[0])),
      source,
    );
    await registerInstructions(home, directory, instructions, () => {
      throw new Error("Must not prompt again");
    });
    assertEquals(await Deno.readTextFile(path), updated);
  }));

Deno.test("registration creates config only with consent and includes schema", () =>
  withConfig(async (directory, path) => {
    await registerInstructions(home, directory, instructions, () => false);
    await assertRejects(() => Deno.stat(path), Deno.errors.NotFound);
    await registerInstructions(home, directory, instructions, () => true);
    assertEquals(JSON.parse(await Deno.readTextFile(path)), {
      $schema: "https://opencode.ai/config.json",
      instructions: [instructions],
    });
  }));

Deno.test("registration honors config directory and existing JSON, preferring JSONC", () =>
  withConfig(async (directory, path) => {
    const json = join(directory, "opencode/opencode.json");
    await Deno.writeTextFile(json, "{}\n");
    await registerInstructions(home, directory, instructions, () => true);
    assertEquals(JSON.parse(await Deno.readTextFile(json)).instructions, [
      instructions,
    ]);
    await assertRejects(() => Deno.stat(path), Deno.errors.NotFound);
    await Deno.writeTextFile(path, "{}\n");
    const originalJson = await Deno.readTextFile(json);
    await registerInstructions(home, directory, instructions, () => true);
    assertEquals(await Deno.readTextFile(json), originalJson);
    assertEquals(parse(await Deno.readTextFile(path)).instructions, [
      instructions,
    ]);
  }));

Deno.test("registration refuses linked, invalid and concurrently modified configs", () =>
  withConfig(async (directory, path) => {
    const target = join(directory, "personal.jsonc");
    await Deno.writeTextFile(target, "{}\n");
    await Deno.symlink(target, path);
    await assertRejects(
      () => registerInstructions(home, directory, instructions, () => true),
      Error,
      "regular file",
    );
    assertEquals(await Deno.readTextFile(target), "{}\n");
    await Deno.remove(path);
    await Deno.link(target, path);
    await assertRejects(
      () => registerInstructions(home, directory, instructions, () => true),
      Error,
      "regular file",
    );
    await Deno.remove(path);
    await Deno.writeTextFile(path, "{invalid");
    await assertRejects(
      () => registerInstructions(home, directory, instructions, () => true),
      Error,
      "valid JSONC",
    );
    assertEquals(await Deno.readTextFile(path), "{invalid");
    await Deno.writeTextFile(path, "{}\n");
    await assertRejects(
      () =>
        registerInstructions(home, directory, instructions, async () => {
          await Deno.writeTextFile(path, '{"model":"changed"}\n');
          return true;
        }),
      Error,
      "Config changed",
    );
    assertEquals(await Deno.readTextFile(path), '{"model":"changed"}\n');
  }));
