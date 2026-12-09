import { assertEquals, AssertionError, assertRejects } from "@std/assert";
import { join } from "node:path";
import { checkSkillDestination, copySkillFiles } from "./fs.ts";

Deno.test("skill destination checks accept only absent or installer-managed paths", async () => {
  const root = await Deno.makeTempDir({
    prefix: "agent-utility-kit-skill-test-",
  });
  try {
    const absent = join(root, "absent");
    assertEquals(await checkSkillDestination(absent), false);
    await assertRejects(() => Deno.lstat(absent), Deno.errors.NotFound);
    const managed = join(root, "managed");
    await Deno.mkdir(managed);
    await Deno.writeTextFile(
      join(managed, ".agent-utility-kit-managed"),
      "agent-utility-kit skill: run-secure-js\n",
    );
    assertEquals(await checkSkillDestination(managed), true);

    for (
      const kind of [
        "file",
        "directory",
        "symlink",
        "marker symlink",
        "wrong marker",
      ]
    ) {
      const path = join(root, kind);
      if (kind === "file") {
        await Deno.writeTextFile(path, "user file\n");
      } else if (kind === "symlink") {
        await Deno.symlink(managed, path);
      } else {
        await Deno.mkdir(path);
        await Deno.writeTextFile(join(path, "SKILL.md"), "user skill\n");
        if (kind === "marker symlink") {
          await Deno.symlink(
            join(managed, ".agent-utility-kit-managed"),
            join(path, ".agent-utility-kit-managed"),
          );
        } else if (kind === "wrong marker") {
          await Deno.writeTextFile(
            join(path, ".agent-utility-kit-managed"),
            "unrelated\n",
          );
        }
      }
      await assertRejects(
        () => checkSkillDestination(path),
        AssertionError,
        kind === "file" || kind === "symlink"
          ? "Refusing unrelated skill path:"
          : "Refusing to overwrite unrelated skill:",
      );
      if (kind === "file") {
        assertEquals(await Deno.readTextFile(path), "user file\n");
      } else if (kind === "symlink") {
        assertEquals(await Deno.readLink(path), managed);
      } else {
        assertEquals(
          await Deno.readTextFile(join(path, "SKILL.md")),
          "user skill\n",
        );
      }
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("skill copying rejects symlinked directories and files", async () => {
  const root = await Deno.makeTempDir({
    prefix: "agent-utility-kit-skill-test-",
  });
  try {
    const source = join(root, "source");
    await Deno.mkdir(source);
    const original = join(root, "SKILL.md");
    await Deno.writeTextFile(original, "skill contents\n");
    await Deno.symlink(original, join(source, "SKILL.md"));
    const directoryLink = join(root, "directory link");
    await Deno.symlink(source, directoryLink);
    await assertRejects(
      () => copySkillFiles(directoryLink, join(root, "output")),
      AssertionError,
      "Cannot install non-directory skill source:",
    );
    await assertRejects(
      () => copySkillFiles(source, join(root, "output")),
      AssertionError,
      "Cannot install non-regular skill source:",
    );
    assertEquals(await Deno.readTextFile(original), "skill contents\n");
    await assertRejects(
      () => Deno.lstat(join(root, "output/SKILL.md")),
      Deno.errors.NotFound,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
