import { assert, assertEquals, assertMatch, assertThrows } from "@std/assert";
import { parse } from "jsonc-parser";
import { cleanupPermissions } from "./edit.ts";

const shell = (resource: string, effect = "allow") => ({
  action: "shell",
  resource,
  effect,
});

Deno.test("cleanup keeps the last duplicate and removes fully shadowed effects", () => {
  const last = shell("git status *", "deny");
  const source = JSON.stringify({
    permissions: [
      shell("git status *"),
      last,
      shell("git status *", "ask"),
      last,
    ],
  });
  assertEquals(parse(cleanupPermissions(source).text).permissions, [last]);
});

Deno.test("cleanup reports each removed rule and its later covering rule in original order", () => {
  const rule = shell("git status *");
  const deny = shell("yq *", "deny");
  const later = shell("yq *");
  const result = cleanupPermissions(JSON.stringify({
    permissions: [rule, deny, rule, later],
  }));
  assertEquals(result.findings, [
    `permissions[0] (duplicate): ${
      JSON.stringify(rule)
    }\n  Covered by later permissions[2]: ${JSON.stringify(rule)}`,
    `permissions[1] (redundant): ${
      JSON.stringify(deny)
    }\n  Covered by later permissions[3]: ${JSON.stringify(later)}`,
  ]);
  const broader = cleanupPermissions(JSON.stringify({
    permissions: [rule, shell("git *", "deny")],
  }));
  assertMatch(broader.findings[0], /permissions\[0\] \(redundant\)/);
  assertMatch(
    broader.findings[0],
    /Covered by later permissions\[1\]:.*"resource":"git \*"/,
  );
});

Deno.test("cleanup proves simple prefix coverage and leaves uncertain overlaps alone", () => {
  const cases: [string, string, boolean][] = [
    ["git status *", "*", true],
    ["git status *", "git *", true],
    ["git status *", "git st*", true],
    ["git status", "git status *", true],
    ["git", "git *", true],
    ["git *", "git status *", false],
    ["git*", "git *", false],
    ["git?status", "git *", false],
    ["git status *", "git ?*", false],
    ["git status *", "git status", false],
    ["yq *", "jq *", false],
  ];
  for (const [earlier, later, removed] of cases) {
    const rules = [shell(earlier, "deny"), shell(later)];
    const result = cleanupPermissions(JSON.stringify({ permissions: rules }));
    assertEquals(result.changed, removed, `${earlier} -> ${later}`);
    assertEquals(
      parse(result.text).permissions,
      removed ? rules.slice(1) : rules,
    );
  }
});

Deno.test("cleanup preserves non-shell rules and rules with unrecognized fields", () => {
  const rules = [
    { action: "read", resource: "*", effect: "deny" },
    { action: "*", resource: "git *", effect: "deny" },
    { ...shell("git status *"), futureCondition: true },
    { action: "*", resource: "*", effect: "allow" },
  ];
  const source = JSON.stringify({ permissions: rules });
  assertEquals(cleanupPermissions(source).text, source);
  const uncertain = [shell("git status *"), {
    ...shell("*"),
    futureCondition: true,
  }];
  const uncertainSource = JSON.stringify({ permissions: uncertain });
  assertEquals(cleanupPermissions(uncertainSource).text, uncertainSource);
  for (const action of ["*", "sh*", "s?ell"]) {
    const later = { action, resource: "git *", effect: "deny" };
    const source = JSON.stringify({
      permissions: [shell("git status *"), later],
    });
    assertEquals(parse(cleanupPermissions(source).text).permissions, [later]);
  }
});

Deno.test("cleanup surgically removes entries while retaining surrounding JSONC comments", () => {
  const rule = JSON.stringify(shell("yq *"));
  for (const eol of ["\n", "\r\n"]) {
    const source = [
      "{",
      "  // header",
      '  "other": { "keep": 1, },',
      '  "permissions": [',
      "    // before removed rule",
      `    ${rule},`,
      `    ${rule} /* between rule and comma */, // after removed rule`,
      `    ${rule}, // keep final rule`,
      "  ], // array",
      '  "footer": true,',
      "}",
      "",
    ].join(eol);
    const result = cleanupPermissions(source);
    assertEquals(parse(result.text).permissions, [shell("yq *")]);
    assertEquals(parse(result.text).other, { keep: 1 });
    assertEquals(parse(result.text).footer, true);
    for (
      const comment of [
        "header",
        "before removed rule",
        "between rule and comma",
        "after removed rule",
        "keep final rule",
        "array",
      ]
    ) {
      assert(result.text.includes(comment), comment);
    }
    assert(!result.text.includes(`    ${rule},${eol}`));
    if (eol === "\r\n") assert(!/(?<!\r)\n/.test(result.text));
    assertEquals(cleanupPermissions(result.text).text, result.text);
  }
  for (const tail of ["", ","]) {
    const result = cleanupPermissions(
      `{"permissions":[${rule},${rule},${rule}${tail}]}`,
    );
    assertEquals(parse(result.text).permissions, [shell("yq *")]);
  }
});

Deno.test("cleanup leaves already clean configurations byte-for-byte unchanged", () => {
  for (
    const source of [
      "{}",
      '{"permissions":[]}',
      '{"permissions":[/* keep */]}',
      JSON.stringify({
        permissions: [
          shell("*", "ask"),
          shell("git *"),
          shell("git push *", "deny"),
        ],
      }),
    ]
  ) {
    assertEquals(cleanupPermissions(source), {
      text: source,
      changed: false,
      warnings: [],
      findings: [],
    });
  }
  for (const source of ["{", '{"permissions":null}', '{"permissions":[{}]}']) {
    assertThrows(() => cleanupPermissions(source));
  }
});

Deno.test("cleanup preserves last-match decisions across ordered rule combinations", () => {
  const rules = [
    shell("*", "ask"),
    shell("git *"),
    shell("git status *", "deny"),
    shell("git status"),
    shell("git*", "deny"),
    shell("git ?*", "ask"),
    { action: "*", resource: "git *", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
  ];
  const matches = (pattern: string, value: string) => {
    const regex = new RegExp(
      `^${
        pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
          .replace(/\?/g, ".")
      }$`,
    );
    return regex.test(value);
  };
  const decision = (
    rules: ReturnType<typeof shell>[],
    action: string,
    resource: string,
  ) =>
    rules.findLast((rule) =>
      matches(rule.action, action) && (
        matches(rule.resource, resource) ||
        (action === "shell" && rule.resource.endsWith(" *") &&
          rule.resource.slice(0, -2) === resource)
      )
    )?.effect ?? "ask";
  for (const first of rules) {
    for (const second of rules) {
      for (const third of rules) {
        const before = [first, second, third];
        const result = cleanupPermissions(
          JSON.stringify({ permissions: before }),
        );
        const after = parse(result.text).permissions;
        for (const action of ["shell", "read", "subagent"]) {
          for (
            const resource of [
              "",
              "git",
              "git ",
              "git status",
              "git status --short",
              "git push",
              "gitfoo",
              "yq",
            ]
          ) {
            assertEquals(
              decision(after, action, resource),
              decision(before, action, resource),
              JSON.stringify(before),
            );
          }
        }
        assertEquals(cleanupPermissions(result.text).text, result.text);
      }
    }
  }
});
