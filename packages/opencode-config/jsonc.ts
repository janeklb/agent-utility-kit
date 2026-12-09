import { createScanner, type Node } from "jsonc-parser";

export function appendArrayEntry(
  source: string,
  array: Node,
  render: (format: { indent: string; eol: string }) => string,
) {
  return appendEntry(source, array, render);
}

export function appendObjectProperty(
  source: string,
  object: Node,
  property: string,
) {
  return appendEntry(source, object, () => property);
}

// Insert before the closing delimiter so existing comments stay with their entries.
function appendEntry(
  source: string,
  container: Node,
  render: (format: { indent: string; eol: string }) => string,
) {
  const lineIndent = (offset: number) => {
    const prefix = source.slice(
      source.lastIndexOf("\n", offset - 1) + 1,
      offset,
    );
    return /^[\t ]*$/.test(prefix) ? prefix : undefined;
  };
  const first = container.children![0];
  const last = container.children!.at(-1);
  const close = container.offset + container.length - 1;
  const closingIndent = lineIndent(close);
  const unit = source.match(/\n([\t ]+)"/)?.[1] ?? "  ";
  const indent = (first && lineIndent(first.offset)) ??
    (closingIndent ?? "") + unit;
  const eol = source.match(/\r?\n/)?.[0] ?? "\n";
  const scanner = createScanner(source, true);
  scanner.setPosition(last ? last.offset + last.length : container.offset + 1);
  const trailingComma = last && scanner.scan() === createScanner(",").scan();
  const entry = render({ indent, eol }) + (trailingComma ? "," : "");
  const insertion = closingIndent === undefined
    ? `${last ? " " : ""}${entry}`
    : `${indent}${entry}${eol}`;
  const position = closingIndent === undefined
    ? close
    : close - closingIndent.length;
  let text = source.slice(0, position) + insertion + source.slice(position);
  if (last && !trailingComma) {
    const end = last.offset + last.length;
    text = text.slice(0, end) + "," + text.slice(end);
  }
  return text;
}
