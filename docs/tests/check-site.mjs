#!/usr/bin/env node
// Checks the static docs site with Node alone (no packages). It reads only the site's own files.
//   - every local href and src (pages, styles, scripts, icons, fonts, CSS url()) resolves to a file;
//   - every #anchor exists on its target page;
//   - every page is structurally sound: balanced tags, no duplicate ids, one <main>, one <h1>,
//     <html lang>, a <title>, a skip link to <main>, no skipped heading level, and no inline
//     style, inline script or inline event handler (the pages run under a strict CSP).
// External links are listed, never fetched.
// Usage: node docs/tests/check-site.mjs

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const errors = [];
const external = new Set();
const fail = (file, msg) => errors.push(`${relative(ROOT, file)}: ${msg}`);
const lineOf = (text, index) => text.slice(0, index).split("\n").length;

function htmlFiles() {
  return readdirSync(ROOT, { recursive: true })
    .filter((name) => name.endsWith(".html"))
    .map((name) => join(ROOT, name));
}

// ---------- A small tag scanner (no regular expressions with nested quantifiers) ----------

function readAttrs(source) {
  const attrs = new Map();
  let i = 0;
  while (i < source.length) {
    while (i < source.length && /[\s/]/.test(source[i])) i++;
    let name = "";
    while (i < source.length && !/[\s=/>]/.test(source[i])) name += source[i++];
    if (!name) break;
    const parsed = readValue(source, i);
    attrs.set(name.toLowerCase(), parsed.value);
    i = parsed.next;
  }
  return attrs;
}

const skipSpaces = (source, start) => start + (/^ */.exec(source.slice(start))?.[0].length ?? 0);

function readValue(source, start) {
  let i = skipSpaces(source, start);
  if (source[i] !== "=") return { value: "", next: i };
  i = skipSpaces(source, i + 1);
  const quote = source[i];
  if (quote === '"' || quote === "'") {
    const end = source.indexOf(quote, i + 1);
    return { value: source.slice(i + 1, end).replaceAll("&amp;", "&"), next: end + 1 };
  }
  const value = /^[^\s>]*/.exec(source.slice(i))[0];
  return { value, next: i + value.length };
}

function tagEnd(text, start) {
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) quote = ch === quote ? null : quote;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ">") return i;
  }
  return -1;
}

function scan(text) {
  const out = [];
  let i = text.indexOf("<");
  while (i !== -1) {
    if (text.startsWith("<!--", i)) {
      i = text.indexOf("<", text.indexOf("-->", i) + 3);
      continue;
    }
    const end = tagEnd(text, i);
    const raw = text.slice(i + 1, end);
    const close = raw.startsWith("/");
    const body = close ? raw.slice(1) : raw;
    const name = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(body)?.[0]?.toLowerCase();
    if (name)
      out.push({
        name,
        close,
        selfClosing: raw.endsWith("/"),
        attrs: readAttrs(body.slice(name.length)),
        index: i,
      });
    i = text.indexOf("<", end + 1);
  }
  return out;
}

// ---------- Structure ----------

function checkNesting(file, text, list) {
  const stack = [];
  for (const t of list.filter((tag) => !VOID.has(tag.name) && !tag.selfClosing)) {
    if (!t.close) {
      stack.push(t);
      continue;
    }
    const open = stack.pop();
    if (open?.name === t.name) continue;
    fail(file, `line ${lineOf(text, t.index)}: </${t.name}> closes <${open?.name ?? "nothing"}>`);
    return;
  }
  if (stack.length) fail(file, `unclosed <${stack.map((t) => t.name).join(">, <")}>`);
}

function collectIds(file, list) {
  const ids = new Set();
  for (const t of list) {
    const id = t.close ? null : t.attrs.get("id");
    if (!id) continue;
    if (ids.has(id)) fail(file, `duplicate id "${id}"`);
    ids.add(id);
  }
  return ids;
}

function checkDocument(file, text, list) {
  const opened = list.filter((t) => !t.close);
  const count = (name) => opened.filter((t) => t.name === name).length;
  for (const name of ["main", "h1", "title"]) {
    if (count(name) !== 1) fail(file, `expected one <${name}>, found ${count(name)}`);
  }
  if (!opened.find((t) => t.name === "html")?.attrs.get("lang")) fail(file, "<html> has no lang");
  if (!text.toLowerCase().startsWith("<!doctype html>")) fail(file, "missing <!doctype html>");
  checkSkipLink(file, opened);
}

function checkSkipLink(file, opened) {
  const skip = opened.find(
    (t) => t.name === "a" && (t.attrs.get("class") ?? "").includes("skip-link"),
  );
  const mainId = opened.find((t) => t.name === "main")?.attrs.get("id");
  const ok = Boolean(mainId) && skip?.attrs.get("href") === `#${mainId}`;
  if (!ok) fail(file, "no skip link to <main>");
}

// Each rule: a problem description when the tag breaks it, or null.
const INLINE_RULES = [
  (t) => (t.attrs.has("style") ? `inline style on <${t.name}>` : null),
  (t) =>
    [...t.attrs.keys()].some((name) => name.startsWith("on"))
      ? `inline event handler on <${t.name}>`
      : null,
  (t) => (t.name === "script" && !t.attrs.get("src") ? "inline <script>" : null),
  (t) => (t.name === "style" ? "inline <style>" : null),
  (t) => (t.name === "img" && !t.attrs.has("alt") ? "<img> without alt" : null),
];

function checkInline(file, list) {
  for (const t of list.filter((tag) => !tag.close)) {
    for (const problem of INLINE_RULES.map((rule) => rule(t)).filter(Boolean)) fail(file, problem);
  }
}

function checkHeadings(file, text, list) {
  let last = 0;
  for (const t of list) {
    const level = t.close ? 0 : Number(/^h([1-6])$/.exec(t.name)?.[1] ?? 0);
    if (!level) continue;
    if (last && level > last + 1)
      fail(file, `line ${lineOf(text, t.index)}: <h${level}> after <h${last}>`);
    last = level;
  }
}

// ---------- Links ----------

const idsByPage = new Map();

function checkCssUrls(cssFile) {
  const css = readFileSync(cssFile, "utf8");
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    if (!existsSync(resolve(dirname(cssFile), m[1]))) fail(cssFile, `url(${m[1]}) does not exist`);
  }
}

function checkExternal(file, value) {
  if (!value.startsWith("https://")) fail(file, `insecure or protocol-relative URL ${value}`);
  external.add(value);
}

const isSiteFile = (target) =>
  target.startsWith(ROOT) && existsSync(target) && statSync(target).isFile();

function checkAnchor(file, value, target, hash) {
  const ids = idsByPage.get(target);
  if (!ids) fail(file, `"${value}": #${hash} points into a file that is not a page`);
  else if (!ids.has(decodeURIComponent(hash)))
    fail(file, `"${value}": no id "${hash}" on ${relative(ROOT, target)}`);
}

function checkLocal(file, value) {
  const [path, hash] = value.split("#");
  const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
  if (!isSiteFile(target)) {
    fail(file, `"${value}" does not resolve to a file of the site`);
    return;
  }
  if (target.endsWith(".css")) checkCssUrls(target);
  if (typeof hash === "string") checkAnchor(file, value, target, hash);
}

const WEB = new Set(["http", "https"]);

function checkLink(file, value) {
  const scheme = value.startsWith("//")
    ? "https"
    : (/^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1]?.toLowerCase() ?? "");
  if (WEB.has(scheme)) checkExternal(file, value);
  else if (scheme === "") checkLocal(file, value);
  else if (scheme !== "mailto") fail(file, `unexpected URL scheme in ${value}`);
}

// ---------- Run ----------

const pages = htmlFiles();
const parsed = new Map();
for (const file of pages) {
  const text = readFileSync(file, "utf8");
  const list = scan(text);
  parsed.set(file, { text, list });
  checkNesting(file, text, list);
  checkDocument(file, text, list);
  checkInline(file, list);
  checkHeadings(file, text, list);
  idsByPage.set(file, collectIds(file, list));
}

let links = 0;
for (const [file, { list }] of parsed) {
  const values = list
    .filter((t) => !t.close)
    .flatMap((t) => [t.attrs.get("href"), t.attrs.get("src")]);
  for (const value of values.filter((v) => v !== undefined)) {
    links++;
    checkLink(file, value);
  }
}

console.log(`Checked ${pages.length} pages and ${links} links.`);
console.log(`External links (listed, not fetched): ${external.size}`);
for (const url of [...external].sort((a, b) => a.localeCompare(b))) console.log(`  ${url}`);
if (errors.length) {
  console.error(`\n${errors.length} problem(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exitCode = 1;
} else {
  console.log("Every link, anchor and page structure is sound.");
}
