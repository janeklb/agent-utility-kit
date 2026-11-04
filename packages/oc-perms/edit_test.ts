import { strict as assert } from "node:assert";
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
      assert.equal(errors.length, 0);
      assert.deepEqual(after.permissions, [...before.permissions, rule]);
      if (source.includes("// keep")) assert(result.text.includes("// keep"));
      if (source.includes("/* keep */")) {
        assert(result.text.includes("/* keep */"));
      }
      assert.equal(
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
  assert.equal(addPermission(source, "allow", pattern).text, expected);
});
Deno.test("escaped quotes and backslashes", () => {
  const resource = 'tool "quoted" C:\\path\\*';
  assert.equal(
    parse(addPermission('{"permissions":[]}', "allow", resource).text)
      .permissions[0].resource,
    resource,
  );
});
Deno.test("reject malformed, missing, duplicate, or non-array permissions", () => {
  for (
    const source of [
      "{",
      "{}",
      "[]",
      '{"permissions":{}}',
      '{"permissions":[],"permissions":[]}',
      '{"permissions":[{}]}',
      '{"permissions":[{"action":"shell","action":"read","resource":"*","effect":"allow"}]}',
    ]
  ) {
    assert.throws(() => addPermission(source, "allow", pattern));
  }
  for (const resource of ["", "  ", "a\nb", "a\rb", "a\0b"]) {
    assert.throws(() => addPermission('{"permissions":[]}', "allow", resource));
  }
});
Deno.test("warn conservatively about shell ask/deny rules", () => {
  const source =
    '{"permissions":[{"action":"*","resource":"*","effect":"ask"},{"action":"shell","resource":"git push *","effect":"deny"},{"action":"read","resource":"*","effect":"deny"}]}';
  assert.equal(addPermission(source, "allow", pattern).warnings.length, 2);
});
Deno.test("reject invalid effects in editor", () => {
  for (const effect of [undefined, "", "ALLOW", "block", "allow "]) {
    assert.throws(
      () => addPermission('{"permissions":[]}', effect, pattern),
      /Effect must be/,
    );
  }
});
Deno.test("different effects for the same pattern append rather than count as duplicates", () => {
  let source = '{"permissions":[]}';
  for (const effect of ["allow", "ask", "deny", "allow", "ask", "deny"]) {
    const edit = addPermission(source, effect, pattern);
    assert.equal(edit.changed, true);
    assert.equal(parse(edit.text).permissions.at(-1).effect, effect);
    source = edit.text;
  }
  assert.deepEqual(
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
    assert.equal(result.changed, true);
    assert.deepEqual(parse(result.text).permissions, [rule, later, rule]);
    const repeated = addPermission(result.text, "deny", pattern);
    assert.equal(repeated.changed, false);
    assert.equal(repeated.text, result.text);
  }
});
Deno.test("only a final identical rule is skipped, without resolving later patterns", () => {
  const rule = { action: "shell", resource: pattern, effect: "allow" };
  const later = { action: "read", resource: "*", effect: "deny" };
  const source = JSON.stringify({ permissions: [rule, later] });
  const result = addPermission(source, "allow", pattern);
  assert.equal(result.changed, true);
  assert.deepEqual(parse(result.text).permissions, [rule, later, rule]);
});
Deno.test("warnings include earlier allow rules when adding ask or deny", () => {
  const source =
    '{"permissions":[{"action":"shell","resource":"*","effect":"allow"}]}';
  for (const effect of ["ask", "deny"]) {
    assert.deepEqual(addPermission(source, effect, pattern).warnings, [
      'Earlier allow rule: "*"',
    ]);
  }
});
