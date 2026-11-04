import { strict as assert } from "node:assert";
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
  assert.deepEqual(
    parseArgs(["--config", "/a b/config.jsonc", "--dry-run", "allow", pattern]),
    {
      config: "/a b/config.jsonc",
      dryRun: true,
      yes: false,
      effect: "allow",
      resource: pattern,
    },
  );
  assert.equal(parseArgs(["deny", "--", "-command"]).resource, "-command");
  assert.equal(parseArgs(["--help"]).help, true);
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
  ) assert.throws(() => parseArgs(args));
});
Deno.test("reject invalid effects in arguments", () => {
  for (const effect of ["", "ALLOW", "block", "allow "]) {
    assert.throws(() => parseArgs([effect, pattern]), /Effect must be/);
  }
  assert.throws(() => parseArgs([pattern]), /Pass an effect/);
});

Deno.test("CLI owns candidate staging, verified backup, apply and cleanup", () =>
  withConfig(async (config, scratch) => {
    await chmod(config, 0o640);
    const before = await readdir(scratch);
    const expected = addPermission(original, "allow", pattern).text;
    let previews = 0;
    await main(
      ["--config", config, "--yes", "allow", pattern],
      async (files) => {
        assert.deepEqual(Object.keys(files).sort(), ["candidate", "path"]);
        assert.equal(files.path, config);
        assert.equal(await readFile(config, "utf8"), original);
        assert.equal(await readFile(files.candidate, "utf8"), expected);
        assert.equal((await lstat(files.candidate)).mode & 0o777, 0o600);
        previews++;
      },
    );
    assert.equal(previews, 1);
    const added = (await readdir(scratch)).filter((name) =>
      !before.includes(name)
    );
    assert.equal(added.length, 1);
    assert.match(added[0], /\.backup-/);
    const backup = `${scratch}/${added[0]}`;
    assert.equal(await readFile(backup, "utf8"), original);
    assert.equal((await lstat(backup)).mode & 0o777, 0o600);
    assert.equal((await lstat(config)).mode & 0o777, 0o640);
    assert.equal(await readFile(config, "utf8"), expected);
  }));

Deno.test("duplicates create no candidate or backup", () =>
  withConfig(async (config, scratch) => {
    await writeFile(config, addPermission(original, "allow", pattern).text);
    const before = await readdir(scratch);
    await main(["--config", config, "--yes", "allow", pattern], () => {
      throw new Error("Unexpected preview");
    });
    assert.deepEqual(await readdir(scratch), before);
  }));

Deno.test("refuses changed source and cleans candidate", () =>
  withConfig(async (config, scratch) => {
    const before = await readdir(scratch);
    await assert.rejects(
      () =>
        main(["--config", config, "--yes", "allow", pattern], async () => {
          await writeFile(config, original + "// concurrent change\n");
        }),
      /Config changed/,
    );
    assert.equal(
      await readFile(config, "utf8"),
      original + "// concurrent change\n",
    );
    assert.deepEqual(await readdir(scratch), before);
  }));

Deno.test("refuses changed candidate and cleans it", () =>
  withConfig(async (config, scratch) => {
    const before = await readdir(scratch);
    await assert.rejects(
      () =>
        main(["--config", config, "--yes", "allow", pattern], async (files) => {
          await writeFile(files.candidate, "{}");
        }),
      /Candidate changed/,
    );
    assert.equal(await readFile(config, "utf8"), original);
    assert.deepEqual(await readdir(scratch), before);
  }));

Deno.test("CLI dry-run, apply, duplicate, candidate cleanup", () =>
  withConfig(async (config, scratch) => {
    let previews = 0;
    const preview = async (p: { readonly candidate: string }) => {
      assert.equal(await readFile(config, "utf8"), original);
      assert.equal(
        await readFile(p.candidate, "utf8"),
        addPermission(original, "allow", pattern).text,
      );
      previews++;
    };
    const beforeDryRun = (await readdir(scratch)).sort();
    await main(["--config", config, "--dry-run", "allow", pattern], preview);
    assert.equal(await readFile(config, "utf8"), original);
    assert.deepEqual((await readdir(scratch)).sort(), beforeDryRun);
    await main(["--config", config, "--yes", "allow", pattern], preview);
    assert.equal(
      parse(await readFile(config, "utf8")).permissions[0].resource,
      pattern,
    );
    assert.equal(previews, 2);
    assert(
      !(await readdir(scratch)).some((name) => name.startsWith(".oc-perms-")),
    );
    const afterApply = (await readdir(scratch)).sort();
    await main(["--config", config, "--yes", "allow", pattern], () => {
      throw new Error("Unexpected preview");
    });
    assert.deepEqual((await readdir(scratch)).sort(), afterApply);
  }));

for (const effect of ["ask", "allow", "deny"]) {
  Deno.test(`CLI ${effect} effect and duplicate handling`, () =>
    withConfig(async (config, scratch) => {
      const preview = async (p: { readonly candidate: string }) => {
        assert.equal(await readFile(config, "utf8"), original);
        assert.equal(
          await readFile(p.candidate, "utf8"),
          addPermission(original, effect, pattern).text,
        );
      };
      await main([effect, pattern, "--config", config, "--yes"], preview);
      assert.deepEqual(parse(await readFile(config, "utf8")).permissions, [{
        action: "shell",
        resource: pattern,
        effect,
      }]);
      const afterApply = (await readdir(scratch)).sort();
      await main([effect, pattern, "--config", config, "--yes"], () => {
        throw new Error("Unexpected preview");
      });
      assert.deepEqual((await readdir(scratch)).sort(), afterApply);
    }));
}

Deno.test("failed preview leaves config unchanged and cleans candidate", () =>
  withConfig(async (config, scratch) => {
    await assert.rejects(
      () =>
        main(["--config", config, "--yes", "allow", pattern], () => {
          throw new Error("Diff unavailable");
        }),
      /Diff unavailable/,
    );
    assert.equal(await readFile(config, "utf8"), original);
    assert(
      !(await readdir(scratch)).some((name) => name.startsWith(".oc-perms-")),
    );
  }));
