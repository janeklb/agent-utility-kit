import { assert, assertEquals, assertThrows } from "@std/assert";
import { findArgs, main } from "./mod.ts";

for (
  const args of [
    [],
    ["."],
    ["src", "test"],
    ["directory with spaces", "-type", "f"],
    ["-name", "*.ts"],
    ["src", "-maxdepth", "3", "-mindepth", "1", "-name", "*.ts"],
    [
      ".",
      "(",
      "-name",
      "*.ts",
      "-o",
      "-iname",
      "*.tsx",
      ")",
      "-type",
      "f",
      "-print0",
    ],
    [".", "-path", "./node_modules", "-prune", "-o", "-type", "f", "-print"],
    [".", "-not", "-empty", "-and", "-type", "d"],
    [".", "!", "-ipath", "*hidden*", "-a", "-type", "l", "-or", "-type", "s"],
    ["./-exec", "-name", "-delete"],
    [".", "-name", "-exec"],
    [".", "-path", "-execdir"],
    [".", "-name", "$(touch marker)"],
    [".", "-name", "; touch marker"],
  ]
) {
  Deno.test(`accept ${JSON.stringify(args)}`, () => {
    const result = findArgs(args);
    assertEquals(result[0], "-P");
    assert(result.length >= 2);
    if (args.length && !args[0].startsWith("-")) {
      assertEquals(result.slice(1), args);
    } else assertEquals(result.slice(1), [".", ...args]);
  });
}

for (
  const action of [
    "-exec",
    "-execdir",
    "-ok",
    "-okdir",
    "-delete",
    "-fprint",
    "-fprint0",
    "-fprintf",
    "-fls",
    "-printf",
    "-ls",
    "-quit",
    "-unknown",
    "-L",
    "-H",
    "-P",
    "-f",
    "-files0-from",
    "--",
    "--help",
  ]
) {
  Deno.test(`reject ${action} before launching anything`, () => {
    assertThrows(
      () =>
        main([".", action, "target"], () => {
          throw new Error("LAUNCHED");
        }),
      Error,
      "Unsupported argument",
    );
    assertThrows(
      () => findArgs([".", "-name", "*.ts", "-o", action]),
      Error,
      "Unsupported argument",
    );
  });
}
Deno.test("reject unknown positional arguments inside expressions", () => {
  assertThrows(
    () => findArgs([".", "-name", "*.ts", "unexpected"]),
    Error,
    "Unsupported argument",
  );
});
Deno.test("validate operand arity and types", () => {
  for (
    const flag of [
      "-name",
      "-iname",
      "-path",
      "-ipath",
      "-type",
      "-mindepth",
      "-maxdepth",
    ]
  ) {
    assertThrows(() => findArgs([".", flag]), Error, "Missing value");
  }
  for (const value of ["-delete", "-1", "1; touch marker", "1.5"]) {
    assertThrows(
      () => findArgs([".", "-maxdepth", value]),
      Error,
      "nonnegative integer",
    );
  }
  for (const value of ["-exec", "ff", "z"]) {
    assertThrows(
      () => findArgs([".", "-type", value]),
      Error,
      "-type requires",
    );
  }
  for (const value of ["", "a\0b"]) {
    assertThrows(
      () => findArgs([".", "-name", value]),
      Error,
      "Arguments must",
    );
  }
});
Deno.test("launch only fixed find with literal argv, no shell and minimal environment", () => {
  let calls = 0;
  assertEquals(
    main([".", "-name", "$(touch marker)"], (binary, options) => {
      calls++;
      assertEquals(binary, "/usr/bin/find");
      assertEquals(options, {
        args: ["-P", ".", "-name", "$(touch marker)"],
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
        clearEnv: true,
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
      });
      return { code: 0, signal: null };
    }),
    0,
  );
  assertEquals(calls, 1);
});
Deno.test("propagate find failure and launch errors", () => {
  assertEquals(main(["."], () => ({ code: 1, signal: null })), 1);
  assertEquals(main(["."], () => ({ code: 130, signal: "SIGINT" })), 1);
  assertThrows(
    () =>
      main(["."], () => {
        throw new Error("Unavailable");
      }),
    Error,
    "Unavailable",
  );
});
