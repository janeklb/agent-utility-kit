import { assertEquals, assertThrows } from "@std/assert";
import { parseArgs } from "./check.ts";
import { findShellPermissions } from "./edit.ts";

Deno.test("check arguments and help", () => {
  assertEquals(parseArgs(["--config", "/a b/config.jsonc", "yq"]), {
    config: "/a b/config.jsonc",
    help: false,
    query: "yq",
  });
  assertEquals(parseArgs(["--", "--flag"]).query, "--flag");
  assertEquals(parseArgs(["--help"]).help, true);
  for (const args of [[], ["yq", "jq"], ["--config"], ["--unknown"]]) {
    assertThrows(() => parseArgs(args));
  }
});

Deno.test("check matches whole words in shell-compatible resources in config order", () => {
  const included = [
    { action: "shell", resource: "yq *", effect: "allow" },
    { action: "*", resource: "mise exec -- yq *", effect: "ask" },
    { action: "sh*", resource: "/usr/bin/yq *", effect: "deny" },
    { action: "s?ell", resource: "echo 'yq'", effect: "allow" },
    { action: "shell", resource: "yq", effect: "ask" },
  ];
  const excluded = [
    { action: "shell", resource: "bayqua *", effect: "allow" },
    { action: "shell", resource: "yquery *", effect: "allow" },
    { action: "shell", resource: "myyq *", effect: "allow" },
    { action: "shell", resource: "yq2 *", effect: "allow" },
    { action: "shell", resource: "yq_tool *", effect: "allow" },
    { action: "shell", resource: "YQ *", effect: "allow" },
    { action: "read", resource: "yq *", effect: "allow" },
    { action: "shell", resource: "*", effect: "deny" },
  ];
  const source = `{
    // JSONC is supported, including trailing commas.
    "permissions": ${JSON.stringify([...included, ...excluded])},
  }`;
  assertEquals(findShellPermissions(source, "yq"), included);
  assertEquals(findShellPermissions(source, "missing"), []);
});

Deno.test("check treats search terms literally, including regex characters and spaces", () => {
  for (const query of ["tool.js", "c++", "[yq]", "a*b", "yq eval"]) {
    const rule = { action: "shell", resource: `${query} *`, effect: "allow" };
    const source = JSON.stringify({
      permissions: [rule, { ...rule, resource: "toolXjs *" }],
    });
    assertEquals(findShellPermissions(source, query), [rule]);
  }
});

Deno.test("check rejects empty terms and invalid configs", () => {
  for (const query of ["", " ", "yq\njq", "yq\rjq", "yq\0jq"]) {
    assertThrows(() => findShellPermissions('{"permissions":[]}', query));
  }
  for (const source of ["{", "{}", '{"permissions":[{}]}']) {
    assertThrows(() => findShellPermissions(source, "yq"));
  }
});
