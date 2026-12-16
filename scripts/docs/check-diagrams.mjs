#!/usr/bin/env node
// Parses every ```mermaid block in the Markdown files under docs/ (or the
// files/directories passed as arguments) and exits non-zero if any fails, so
// a broken diagram is caught before GitHub renders it as an error box.
//
// Uses Mermaid's own parser under jsdom rather than the Mermaid CLI, which
// needs a headless Chromium that doesn't start in this dev container. This
// checks syntax only; it does not lay out or render the diagrams.
//
// Usage: npm run docs:check-diagrams [-- <file-or-dir> ...]

import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";

// Mermaid expects a browser; give it just enough of one to parse.
const dom = new JSDOM("<!doctype html><body></body>");
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;

const { default: mermaid } = await import("mermaid");
mermaid.initialize({ startOnLoad: false });

function markdownFiles(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return target.endsWith(".md") ? [target] : [];
  return fs
    .readdirSync(target, { withFileTypes: true })
    .flatMap((entry) => markdownFiles(path.join(target, entry.name)));
}

// Returns each ```mermaid block with the 1-based line its source starts on.
function mermaidBlocks(text) {
  const blocks = [];
  let current = null;
  text.split(/\r?\n/).forEach((line, i) => {
    if (current === null && /^\s*```mermaid\s*$/.test(line)) {
      current = { line: i + 2, source: [] };
    } else if (current !== null && /^\s*```\s*$/.test(line)) {
      blocks.push({ line: current.line, source: current.source.join("\n") });
      current = null;
    } else if (current !== null) {
      current.source.push(line);
    }
  });
  return blocks;
}

const targets = process.argv.slice(2);
const files = (targets.length ? targets : ["docs"]).flatMap(markdownFiles).sort();

let checked = 0;
let failed = 0;
for (const file of files) {
  for (const block of mermaidBlocks(fs.readFileSync(file, "utf8"))) {
    checked++;
    try {
      await mermaid.parse(block.source);
    } catch (err) {
      failed++;
      const message = String(err?.message ?? err).split("\n").slice(0, 4).join("\n    ");
      console.error(`${file}:${block.line}: invalid Mermaid diagram\n    ${message}`);
    }
  }
}

console.log(`Checked ${checked} Mermaid diagram(s) in ${files.length} file(s): ${failed} failed.`);
process.exit(failed ? 1 : 0);
