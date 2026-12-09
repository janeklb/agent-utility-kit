import { assert, assertEquals, assertThrows } from "@std/assert";
import { parse, type ParseError } from "jsonc-parser";
import { addPermission } from "./edit.ts";

const pattern = "gh run view *";
const fixtures = [
  '{"permissions":[]}',
  '{"permissions":[ ]}',
  '{"permissions":[{"action":"*","resource":"*","effect":"ask"}]}',
  '{"permissions":[{"action":"*","resource":"*","effect":"ask"},]}',
  '{"permissions":[/* keep */]}',
  '{\n  "permissions": [\n    // keep\n  ]\n}\n',
  '{\n  "permissions": [\n    { "action": "*", "resource": "*", "effect": "ask" } // keep\n  ]\n}',
  '{\n  "permissions": [\n    { "action": "*", "resource": "*", "effect": "ask" }, // keep\n  ]\n}',
  '{\n\t"permissions": [\n\t\t{\n\t\t\t"action": "*",\n\t\t\t"resource": "*",\n\t\t\t"effect": "ask",\n\t\t},\n\t],\n}\n',
  '{\r\n  "permissions": [\r\n    {\r\n      "action": "*",\r\n      "resource": "*",\r\n      "effect": "ask"\r\n    }\r\n  ]\r\n}\r\n',
  '{"permissions":[{"action":"*","resource":"*","effect":"ask"} /* keep */ ]}',
];
for (const [i, source] of fixtures.entries()) {
  for (const effect of ["ask", "allow", "deny"]) {
    Deno.test(`fixture ${i}, ${effect}: valid append, original text retained`, () => {
      const rule = { action: "shell", resource: pattern, effect };
      const result = addPermission(source, effect, pattern);
      const errors: ParseError[] = [];
      const before = parse(source);
      const after = parse(result.text, errors, { allowTrailingComma: true });
      assertEquals(errors.length, 0);
      assertEquals(after.permissions, [...before.permissions, rule]);
      if (source.includes("// keep")) assert(result.text.includes("// keep"));
      if (source.includes("/* keep */")) {
        assert(result.text.includes("/* keep */"));
      }
      assertEquals(
        addPermission(result.text, effect, pattern).text,
        result.text,
      );
      if (source.includes("\r\n")) assert(!/(?<!\r)\n/.test(result.text));
    });
  }
}
Deno.test("surgical insertion before comments, unrelated config unchanged", () => {
  const source =
    '{\n  // header\n  "other": { "keep": 1, },\n  "permissions": [\n    { "action": "*", "resource": "*", "effect": "ask" } // tail\n  ], // array\n  "footer": true,\n}\n';
  const expected = source.replace('"ask" } // tail', '"ask" }, // tail')
    .replace(
      "  ], // array",
      `    { "action": "shell", "resource": "gh run view *", "effect": "allow" }\n  ], // array`,
    );
  assertEquals(addPermission(source, "allow", pattern).text, expected);
});
Deno.test("escaped quotes and backslashes", () => {
  const resource = 'tool "quoted" C:\\path\\*';
  assertEquals(
    parse(addPermission('{"permissions":[]}', "allow", resource).text)
      .permissions[0].resource,
    resource,
  );
});
Deno.test("insert missing permissions without rewriting other properties or comments", () => {
  const source = '{\r\n\t"other": { "keep": 1, }, // tail\r\n}\r\n';
  assertEquals(
    addPermission(source, "allow", pattern).text,
    source.replace(
      "\r\n}",
      `\r\n\t"permissions": [{ "action": "shell", "resource": "${pattern}", "effect": "allow" }],\r\n}`,
    ),
  );
  assertEquals(JSON.parse(addPermission("{}", "allow", pattern).text), {
    permissions: [{ action: "shell", resource: pattern, effect: "allow" }],
  });
});
Deno.test("reject malformed, duplicate, or non-array permissions", () => {
  for (
    const source of [
      "{",
      "[]",
      '{"permissions":{}}',
      '{"permissions":null}',
      '{"permissions":[],"permissions":[]}',
      '{"permissions":[{}]}',
      '{"permissions":[{"action":"shell","action":"read","resource":"*","effect":"allow"}]}',
    ]
  ) {
    assertThrows(() => addPermission(source, "allow", pattern));
  }
  for (const resource of ["", "  ", "a\nb", "a\rb", "a\0b"]) {
    assertThrows(() => addPermission('{"permissions":[]}', "allow", resource));
  }
});
Deno.test("warn conservatively about shell ask/deny rules", () => {
  const source =
    '{"permissions":[{"action":"*","resource":"*","effect":"ask"},{"action":"shell","resource":"git push *","effect":"deny"},{"action":"read","resource":"*","effect":"deny"}]}';
  assertEquals(addPermission(source, "allow", pattern).warnings.length, 2);
});
Deno.test("reject invalid effects in editor", () => {
  for (const effect of [undefined, "", "ALLOW", "block", "allow "]) {
    assertThrows(
      () => addPermission('{"permissions":[]}', effect, pattern),
      Error,
      "Effect must be",
    );
  }
});
Deno.test("different effects for the same pattern append rather than count as duplicates", () => {
  let source = '{"permissions":[]}';
  for (const effect of ["allow", "ask", "deny", "allow", "ask", "deny"]) {
    const edit = addPermission(source, effect, pattern);
    assertEquals(edit.changed, true);
    assertEquals(parse(edit.text).permissions.at(-1).effect, effect);
    source = edit.text;
  }
  assertEquals(
    parse(source).permissions.map((rule: { effect: string }) => rule.effect),
    ["allow", "ask", "deny", "allow", "ask", "deny"],
  );
});
Deno.test("earlier identical rules do not suppress appending after wildcard rules", () => {
  for (const action of ["shell", "*"]) {
    const rule = { action: "shell", resource: pattern, effect: "deny" };
    const later = { action, resource: "*", effect: "allow" };
    const source = JSON.stringify({ permissions: [rule, later] });
    const result = addPermission(source, "deny", pattern);
    assertEquals(result.changed, true);
    assertEquals(parse(result.text).permissions, [rule, later, rule]);
    const repeated = addPermission(result.text, "deny", pattern);
    assertEquals(repeated.changed, false);
    assertEquals(repeated.text, result.text);
  }
});
Deno.test("an earlier identical rule is skipped when later rules cannot override it", () => {
  const rule = { action: "shell", resource: pattern, effect: "allow" };
  for (
    const later of [
      { action: "read", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "allow" },
      { action: "sh*", resource: "*", effect: "allow" },
    ]
  ) {
    const source = JSON.stringify({ permissions: [rule, later] });
    const result = addPermission(source, "allow", pattern);
    assertEquals(result.changed, false);
    assertEquals(result.text, source);
    assertEquals(result.warnings, []);
  }
});
Deno.test("an earlier identical rule is reported when later rules may override it", () => {
  const rule = { action: "shell", resource: pattern, effect: "allow" };
  for (const action of ["shell", "*", "sh*", "s?ell"]) {
    const later = { action, resource: "*", effect: "deny" };
    const source = JSON.stringify({ permissions: [rule, later] });
    const result = addPermission(source, "allow", pattern);
    assertEquals(result.changed, true);
    assertEquals(parse(result.text).permissions, [rule, later, rule]);
    assert(
      result.warnings.some((warning) =>
        warning.includes("Identical rule already exists") &&
        warning.includes("later rules may override it")
      ),
    );
  }
});
Deno.test("only rules after the last identical rule can require another append", () => {
  const rule = { action: "shell", resource: pattern, effect: "allow" };
  const source = JSON.stringify({
    permissions: [
      rule,
      { action: "shell", resource: "*", effect: "deny" },
      rule,
      { action: "read", resource: "*", effect: "deny" },
    ],
  });
  const result = addPermission(source, "allow", pattern);
  assertEquals(result.changed, false);
  assertEquals(result.text, source);
  assertEquals(result.warnings, []);
});
Deno.test("warnings include earlier allow rules when adding ask or deny", () => {
  const source =
    '{"permissions":[{"action":"shell","resource":"*","effect":"allow"}]}';
  for (const effect of ["ask", "deny"]) {
    assertEquals(addPermission(source, effect, pattern).warnings, [
      'Earlier allow rule: "*"',
    ]);
  }
});
