import {
  applyEdits,
  createScanner,
  type Edit,
  findNodeAtLocation,
  getNodeValue,
  type Node,
  type ParseError,
  parseTree,
} from "jsonc-parser";

// jsonc-parser declares SyntaxKind as an ambient const enum, which cannot be
// imported under isolatedModules. Derive the comma token through its scanner.
const commaToken = createScanner(",").scan();

function document(source: string) {
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, { allowTrailingComma: true });
  if (errors.length || root?.type !== "object") {
    throw new Error("Expected a valid JSONC configuration object.");
  }
  const properties = root.children!.filter((property) =>
    property.children![0].value === "permissions"
  );
  if (properties.length !== 1 || properties[0].children![1].type !== "array") {
    throw new Error(
      "Expected exactly one top-level permissions array; refusing to repair the config.",
    );
  }
  const array = properties[0].children![1] as Node & { children: Node[] };
  const rules = array.children.map((node) => {
    const rule = getNodeValue(node);
    if (
      node.type !== "object" ||
      new Set(node.children!.map((p) => p.children![0].value)).size !==
        node.children!.length ||
      !["action", "resource"].every((key) => typeof rule[key] === "string") ||
      !["allow", "ask", "deny"].includes(rule.effect)
    ) {
      throw new Error(
        "Malformed permission rule; refusing to edit the config.",
      );
    }
    return rule;
  });
  return { array, rules };
}

function nextToken(source: string, offset: number) {
  const scanner = createScanner(source, true);
  scanner.setPosition(offset);
  return scanner.scan();
}

function lineIndent(source: string, offset: number) {
  const prefix = source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset);
  return /^[\t ]*$/.test(prefix) ? prefix : undefined;
}

function matchesShell(action: string) {
  return new RegExp(
    `^${
      action.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
        .replace(/\?/g, ".")
    }$`,
  ).test("shell");
}

export function findShellPermissions(source: string, query: string) {
  if (!query.trim() || /[\r\n\0]/.test(query)) {
    throw new Error("Pass one nonempty, single-line search term.");
  }
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`(^|\\W)${literal}(?=\\W|$)`);
  return document(source).rules.filter((rule) =>
    matchesShell(rule.action) && word.test(rule.resource)
  );
}

// Prove coverage for exact patterns, the universal wildcard, and literal prefixes.
// More complicated wildcard relationships are deliberately left unchanged.
function coversShellResource(broader: string, narrower: string) {
  if (broader === narrower || broader === "*") return true;
  if (!broader.endsWith("*")) return false;
  const prefix = broader.slice(0, -1);
  if (/[*?]/.test(prefix)) return false;
  if (narrower.startsWith(prefix)) return true;
  // Shell patterns ending in " *" also match the command without arguments.
  return broader.endsWith(" *") && narrower === broader.slice(0, -2);
}

export function cleanupPermissions(source: string) {
  const { array, rules } = document(source);
  // Preserve rules with unrecognized fields rather than guessing their semantics.
  const plain = rules.map((rule) =>
    Object.keys(rule).every((key) =>
      ["action", "resource", "effect"].includes(key)
    )
  );
  const removed = new Set<number>();
  const findings: string[] = [];
  for (const [i, rule] of rules.entries()) {
    if (rule.action !== "shell" || !plain[i]) continue;
    const coveredBy = rules.findLastIndex((later, j) =>
      j > i && plain[j] && matchesShell(later.action) &&
      coversShellResource(later.resource, rule.resource)
    );
    if (coveredBy === -1) continue;
    const later = rules[coveredBy];
    const duplicate = rule.action === later.action &&
      rule.resource === later.resource && rule.effect === later.effect;
    findings.push(
      `permissions[${i}] (${duplicate ? "duplicate" : "redundant"}): ${
        JSON.stringify(rule)
      }\n` +
        `  Covered by later permissions[${coveredBy}]: ${
          JSON.stringify(later)
        }`,
    );
    removed.add(i);
  }
  if (!removed.size) {
    return { text: source, changed: false, warnings: [], findings };
  }

  const edits: Edit[] = [];
  for (const i of removed) {
    const node = array.children[i];
    const end = node.offset + node.length;
    // A removed rule always has a later rule, so it must have a following comma.
    const scanner = createScanner(source, true);
    scanner.setPosition(end);
    if (scanner.scan() !== commaToken) {
      throw new Error("Expected rule separator.");
    }
    const comma = scanner.getTokenOffset();
    const indent = lineIndent(source, node.offset);
    const newline = source.slice(comma + 1).match(/^[\t ]*\r?\n/)?.[0];
    if (indent !== undefined && newline && !source.slice(end, comma).trim()) {
      edits.push({
        offset: node.offset - indent.length,
        length: comma + 1 + newline.length - (node.offset - indent.length),
        content: "",
      });
    } else {
      // Keep surrounding comments, including comments between the rule and comma.
      edits.push({ offset: node.offset, length: node.length, content: "" });
      edits.push({ offset: comma, length: 1, content: "" });
    }
  }
  const text = applyEdits(source, edits);
  const expected = rules.filter((_, i) => !removed.has(i));
  if (JSON.stringify(document(text).rules) !== JSON.stringify(expected)) {
    throw new Error("Candidate validation failed.");
  }
  return { text, changed: true, warnings: [], findings };
}

export function addPermission(
  source: string,
  effect: string | undefined,
  resource: string,
) {
  if (
    typeof effect !== "string" || !["ask", "allow", "deny"].includes(effect)
  ) {
    throw new Error("Effect must be ask, allow, or deny.");
  }
  if (
    typeof resource !== "string" || !resource.trim() ||
    /[\r\n\0]/.test(resource)
  ) {
    throw new Error("Pass one nonempty, single-line shell command pattern.");
  }
  const { array, rules } = document(source);
  const rule = { action: "shell", resource, effect };
  const identical = rules.findLastIndex((r) =>
    r.action === rule.action && r.resource === resource && r.effect === effect
  );
  // A later shell-compatible rule with a different effect may overlap the pattern.
  if (
    identical !== -1 &&
    !rules.slice(identical + 1).some((r) =>
      r.effect !== effect && matchesShell(r.action)
    )
  ) {
    return { text: source, changed: false, warnings: [] };
  }
  const eol = source.match(/\r?\n/)?.[0] ?? "\n";
  const first = array.children[0];
  const last = array.children.at(-1);
  const close = array.offset + array.length - 1;
  const closingIndent = lineIndent(source, close);
  const parentIndent = closingIndent ?? "";
  const unit = source.match(/\n([\t ]+)"/)?.[1] ?? "  ";
  const indent = (first && lineIndent(source, first.offset)) ??
    parentIndent + unit;
  const trailingComma = last &&
    nextToken(source, last.offset + last.length) === commaToken;
  let entry = `{ "action": "shell", "resource": ${
    JSON.stringify(resource)
  }, "effect": ${JSON.stringify(effect)} }`;
  if (
    first &&
    /[\r\n]/.test(source.slice(first.offset, first.offset + first.length))
  ) {
    const field = findNodeAtLocation(first, ["action"]);
    const property = field?.parent;
    const fieldIndent = (property && lineIndent(source, property.offset)) ??
      indent + unit;
    const finalProperty = first.children!.at(-1)!;
    const innerComma =
      nextToken(source, finalProperty.offset + finalProperty.length) ===
        commaToken;
    entry = `{${eol}${fieldIndent}"action": "shell",${eol}` +
      `${fieldIndent}"resource": ${JSON.stringify(resource)},${eol}` +
      `${fieldIndent}"effect": ${JSON.stringify(effect)}${
        innerComma ? "," : ""
      }${eol}${indent}}`;
  }
  const insertion = closingIndent === undefined
    ? `${last ? " " : ""}${entry}${trailingComma ? "," : ""}`
    : `${indent}${entry}${trailingComma ? "," : ""}${eol}`;
  const position = closingIndent === undefined
    ? close
    : close - closingIndent.length;
  let text = source.slice(0, position) + insertion + source.slice(position);
  if (last && !trailingComma) {
    const end = last.offset + last.length;
    text = text.slice(0, end) + "," + text.slice(end);
  }
  const candidate = document(text);
  if (
    candidate.rules.length !== rules.length + 1 ||
    JSON.stringify(candidate.rules.at(-1)) !== JSON.stringify(rule)
  ) {
    throw new Error("Candidate validation failed.");
  }
  const warnings = rules.filter((r) =>
    r.effect !== effect && matchesShell(r.action)
  )
    .map((r) => `Earlier ${r.effect} rule: ${JSON.stringify(r.resource)}`);
  if (identical !== -1) {
    warnings.unshift(
      `Identical rule already exists at permissions[${identical}], but later rules may override it; appending restores its precedence.`,
    );
  }
  return { text, changed: true, warnings };
}
