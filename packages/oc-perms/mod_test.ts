import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertThrows,
} from "@std/assert";
import { chmod, lstat, readdir, readFile, writeFile } from "node:fs/promises";
import { parse } from "jsonc-parser";
import { addPermission } from "./edit.ts";
import { main, parseArgs } from "./mod.ts";

const pattern = "gh run view *";
const original = '{\n  "permissions": [], // keep\n}\n';

async function withConfig(
  run: (config: string, scratch: string) => Promise<void>,
) {
  const scratch = await Deno.makeTempDir({ prefix: "oc-perms-test-" });
  const config = `${scratch}/config with spaces.jsonc`;
  try {
    await writeFile(config, original, { mode: 0o640 });
    await run(config, scratch);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

Deno.test("arguments and help", () => {
  assertEquals(
    parseArgs(["--config", "/a b/config.jsonc", "--dry-run", "allow", pattern]),
    {
      config: "/a b/config.jsonc",
      dryRun: true,
      yes: false,
      command: "allow",
      resource: pattern,
    },
  );
  assertEquals(parseArgs(["deny", "--", "-command"]).resource, "-command");
  assertEquals(parseArgs(["--help"]).help, true);
  for (
    const args of [
      [],
      ["a", "b"],
      ["allow"],
      ["allow", "gh", "run"],
      ["--config"],
      ["--unknown"],
      ["--yes", "--dry-run", "allow", pattern],
    ]
  ) assertThrows(() => parseArgs(args));
});
Deno.test("reject invalid commands in arguments", () => {
  for (const effect of ["", "ALLOW", "block", "allow "]) {
    assertThrows(() => parseArgs([effect, pattern]), Error, "Command must be");
  }
  assertThrows(() => parseArgs([pattern]), Error, "Command must be");
});

Deno.test("check and cleanup arguments", () => {
  assertEquals(parseArgs(["check", "--", "--flag"]).resource, "--flag");
  assertEquals(parseArgs(["--dry-run", "cleanup"]).command, "cleanup");
  assertEquals(parseArgs(["check", "yq"]).command, "check");
  for (
    const args of [
      ["cleanup", "extra"],
      ["check"],
      ["check", "yq", "jq"],
      ["check", "yq", "--yes"],
      ["check", "yq", "--dry-run"],
      ["--cleanup"],
    ]
  ) assertThrows(() => parseArgs(args));
});

Deno.test("CLI previews a staged edit and applies it with a verified backup", () =>
  withConfig(async (config, scratch) => {
    await chmod(config, 0o640);
    const before = await readdir(scratch);
    const expected = addPermission(original, "allow", pattern).text;
    let previews = 0;
    await main(
      ["--config", config, "--yes", "allow", pattern],
      async (files) => {
        assertEquals(Object.keys(files).sort(), ["candidate", "path"]);
        assertEquals(files.path, config);
        assertEquals(await readFile(config, "utf8"), original);
        assertEquals(await readFile(files.candidate, "utf8"), expected);
        assertEquals((await lstat(files.candidate)).mode & 0o777, 0o600);
        previews++;
      },
    );
    assertEquals(previews, 1);
    const added = (await readdir(scratch)).filter((name) =>
      !before.includes(name)
    );
    assertEquals(added.length, 1);
    assertMatch(added[0], /\.backup-/);
    const backup = `${scratch}/${added[0]}`;
    assertEquals(await readFile(backup, "utf8"), original);
    assertEquals((await lstat(backup)).mode & 0o777, 0o600);
    assertEquals((await lstat(config)).mode & 0o777, 0o640);
    assertEquals(await readFile(config, "utf8"), expected);
  }));

Deno.test("duplicates create no candidate or backup", () =>
  withConfig(async (config, scratch) => {
    await writeFile(config, addPermission(original, "allow", pattern).text);
    const before = await readdir(scratch);
    await main(["--config", config, "--yes", "allow", pattern], () => {
      throw new Error("Unexpected preview");
    });
    assertEquals(await readdir(scratch), before);
  }));

Deno.test("earlier duplicates create no candidate or backup after unrelated rules", () =>
  withConfig(async (config, scratch) => {
    const source = JSON.stringify({
      permissions: [
        { action: "shell", resource: pattern, effect: "allow" },
        { action: "read", resource: "*", effect: "deny" },
      ],
    });
    await writeFile(config, source);
    const before = (await readdir(scratch)).sort();
    await main(["--config", config, "--yes", "allow", pattern], () => {
      throw new Error("Unexpected preview for an existing permission");
    });
    assertEquals(await readFile(config, "utf8"), source);
    assertEquals((await readdir(scratch)).sort(), before);
  }));

Deno.test("refuses changed source and cleans candidate", () =>
  withConfig(async (config, scratch) => {
    const before = await readdir(scratch);
    await assertRejects(
      () =>
        main(["--config", config, "--yes", "allow", pattern], async () => {
          await writeFile(config, original + "// concurrent change\n");
        }),
      Error,
      "Config changed",
    );
    assertEquals(
      await readFile(config, "utf8"),
      original + "// concurrent change\n",
    );
    assertEquals(await readdir(scratch), before);
  }));

Deno.test("refuses changed candidate and cleans it", () =>
  withConfig(async (config, scratch) => {
    const before = await readdir(scratch);
    await assertRejects(
      () =>
        main(["--config", config, "--yes", "allow", pattern], async (files) => {
          await writeFile(files.candidate, "{}");
        }),
      Error,
      "Candidate changed",
    );
    assertEquals(await readFile(config, "utf8"), original);
    assertEquals(await readdir(scratch), before);
  }));

Deno.test("CLI dry-run, apply, duplicate, candidate cleanup", () =>
  withConfig(async (config, scratch) => {
    let previews = 0;
    const preview = async (p: { readonly candidate: string }) => {
      assertEquals(await readFile(config, "utf8"), original);
      assertEquals(
        await readFile(p.candidate, "utf8"),
        addPermission(original, "allow", pattern).text,
      );
      previews++;
    };
    const beforeDryRun = (await readdir(scratch)).sort();
    await main(["--config", config, "--dry-run", "allow", pattern], preview);
    assertEquals(await readFile(config, "utf8"), original);
    assertEquals((await readdir(scratch)).sort(), beforeDryRun);
    await main(["--config", config, "--yes", "allow", pattern], preview);
    assertEquals(
      parse(await readFile(config, "utf8")).permissions[0].resource,
      pattern,
    );
    assertEquals(previews, 2);
    assert(
      !(await readdir(scratch)).some((name) =>
        name.startsWith(".opencode-config-")
      ),
    );
    const afterApply = (await readdir(scratch)).sort();
    await main(["--config", config, "--yes", "allow", pattern], () => {
      throw new Error("Unexpected preview");
    });
    assertEquals((await readdir(scratch)).sort(), afterApply);
  }));

for (const effect of ["ask", "allow", "deny"]) {
  Deno.test(`CLI ${effect} effect and duplicate handling`, () =>
    withConfig(async (config, scratch) => {
      const preview = async (p: { readonly candidate: string }) => {
        assertEquals(await readFile(config, "utf8"), original);
        assertEquals(
          await readFile(p.candidate, "utf8"),
          addPermission(original, effect, pattern).text,
        );
      };
      await main([effect, pattern, "--config", config, "--yes"], preview);
      assertEquals(parse(await readFile(config, "utf8")).permissions, [{
        action: "shell",
        resource: pattern,
        effect,
      }]);
      const afterApply = (await readdir(scratch)).sort();
      await main([effect, pattern, "--config", config, "--yes"], () => {
        throw new Error("Unexpected preview");
      });
      assertEquals((await readdir(scratch)).sort(), afterApply);
    }));
}

Deno.test("failed preview leaves config unchanged and cleans candidate", () =>
  withConfig(async (config, scratch) => {
    await assertRejects(
      () =>
        main(["--config", config, "--yes", "allow", pattern], () => {
          throw new Error("Diff unavailable");
        }),
      Error,
      "Diff unavailable",
    );
    assertEquals(await readFile(config, "utf8"), original);
    assert(
      !(await readdir(scratch)).some((name) =>
        name.startsWith(".opencode-config-")
      ),
    );
  }));

Deno.test("cleanup rejects preview-time mutations and removes staged files", () =>
  withConfig(async (config, scratch) => {
    const rule = { action: "shell", resource: pattern, effect: "allow" };
    const source = JSON.stringify({ permissions: [rule, rule] });
    for (const target of ["source", "candidate"]) {
      await writeFile(config, source);
      const before = (await readdir(scratch)).sort();
      await assertRejects(
        () =>
          main(["--config", config, "--yes", "cleanup"], async (files) => {
            await writeFile(
              target === "source" ? config : files.candidate,
              "{}",
            );
          }),
        Error,
        target === "source" ? "Config changed" : "Candidate changed",
      );
      assertEquals(
        await readFile(config, "utf8"),
        target === "source" ? "{}" : source,
      );
      assertEquals((await readdir(scratch)).sort(), before);
    }
  }));
