import { assertEquals } from "@std/assert";
import {
  findNodeAtLocation,
  parse,
  type ParseError,
  parseTree,
} from "jsonc-parser";
import { appendArrayEntry } from "./jsonc.ts";

Deno.test("array insertion supports strings and objects without changing surrounding text", () => {
  for (
    const contents of [
      "",
      " ",
      "/* keep */",
      '"old"',
      '"old",',
      '"old" /* keep */ ',
      '\n    "old" // keep\n  ',
      '\n    "old", // keep\n  ',
      "\n    // keep\n  ",
    ]
  ) {
    for (
      const value of ["new", {
        action: "shell",
        resource: "test *",
        effect: "allow",
      }]
    ) {
      const prefix = '{\n  "model": "keep",\n  "items": [';
      const suffix = '], // array\n  "other": true,\n}\n';
      const source = prefix + contents + suffix;
      const array = findNodeAtLocation(parseTree(source)!, ["items"])!;
      const text = appendArrayEntry(source, array, () => JSON.stringify(value));
      const errors: ParseError[] = [];
      assertEquals(parse(text, errors, { allowTrailingComma: true }), {
        ...parse(source),
        items: [...parse(source).items, value],
      });
      assertEquals(errors, []);
      assertEquals(text.startsWith(prefix), true);
      assertEquals(text.endsWith(suffix), true);
      if (source.includes("keep */")) {
        assertEquals(text.includes("/* keep */"), true);
      }
      if (source.includes('"old" // keep')) {
        assertEquals(text.includes('"old", // keep'), true);
      }
    }
  }
});

Deno.test("array insertion reuses entry indentation and trailing comma style", () => {
  const source = '{\n  "items": [\n      "old", // keep\n  ]\n}\n';
  const array = findNodeAtLocation(parseTree(source)!, ["items"])!;
  assertEquals(
    appendArrayEntry(source, array, () => '"new"'),
    source.replace("  ]", '      "new",\n  ]'),
  );
});

Deno.test("array renderers receive matching tabs and CRLF for multiline values", () => {
  const source = '{\r\n\t"items": [\r\n\t]\r\n}\r\n';
  const array = findNodeAtLocation(parseTree(source)!, ["items"])!;
  const text = appendArrayEntry(source, array, ({ indent, eol }) => {
    assertEquals(indent, "\t\t");
    assertEquals(eol, "\r\n");
    return `{${eol}${indent}\t"key": true${eol}${indent}}`;
  });
  assertEquals(parse(text).items, [{ key: true }]);
  assertEquals(text.replaceAll("\r\n", "").includes("\n"), false);
});
