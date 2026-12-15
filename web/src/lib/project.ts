// Multi-file web apps without a build step.
//
// A builder writes a small project as file blocks:
//   === FILE: index.html ===
//   ...
//   === FILE: styles.css ===
// The Worker flattens it into ONE html document (CSS and scripts inlined, each
// tagged with data-file="<path>") so the whole pipeline (lint, judge, preview,
// share link) keeps working on a single string. Because every inlined block
// remembers its path, the project can be taken apart again losslessly for
// display, download and the next repair round. Plain classic scripts only: they
// share globals, no import/export, no bundler, no backend.

export interface ProjectFile {
  path: string;
  content: string;
}

const FILE_RE = /^===\s*FILE:\s*([A-Za-z0-9_./-]+?)\s*===\s*$/m;
const ALLOWED = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]*\.(html|css|js|json)$/;

export function hasFileBlocks(raw: string): boolean {
  return FILE_RE.test(raw);
}

/** Parse `=== FILE: path ===` blocks. Tolerates a markdown fence around each file. */
export function parseFileBlocks(raw: string): ProjectFile[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const files: ProjectFile[] = [];
  let cur: { path: string; buf: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    let body = cur.buf.join("\n").trim();
    const fence = body.match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```$/);
    if (fence) body = fence[1];
    else body = body.replace(/^```[a-zA-Z]*\n/, "").replace(/\n```\s*$/, "");
    if (ALLOWED.test(cur.path)) files.push({ path: cur.path, content: body.trim() });
    cur = null;
  };
  for (const line of lines) {
    const m = line.match(/^===\s*FILE:\s*([A-Za-z0-9_./-]+?)\s*===\s*$/);
    if (m) {
      flush();
      cur = { path: m[1], buf: [] };
    } else if (cur) cur.buf.push(line);
  }
  flush();
  return files;
}

const esc = (s: string) => s.replace(/<\/(script|style)/gi, "<\\/$1");
const unesc = (s: string) => s.replace(/<\\\/(script|style)/gi, "</$1");
const norm = (p: string) => p.replace(/^\.\//, "").replace(/^\//, "");

/** Inline css/js/json files into index.html, tagging each with data-file. */
export function flattenProject(files: ProjectFile[]): { html: string; missing: string[] } {
  const byPath = new Map(files.map((f) => [norm(f.path), f.content]));
  const index = byPath.get("index.html");
  if (index === undefined) return { html: "", missing: ["index.html"] };
  const missing: string[] = [];
  let html = index;
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
    const href = tag.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || /^(https?:)?\/\//i.test(href)) return tag;
    const c = byPath.get(norm(href));
    if (c === undefined) {
      missing.push(href);
      return tag;
    }
    return `<style data-file="${norm(href)}">\n${esc(c)}\n</style>`;
  });
  html = html.replace(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script>/gi, (tag, src: string) => {
    if (/^(https?:)?\/\//i.test(src)) return tag;
    const c = byPath.get(norm(src));
    if (c === undefined) {
      missing.push(src);
      return tag;
    }
    if (/\.json$/i.test(src)) return `<script type="application/json" data-file="${norm(src)}">\n${esc(c)}\n</script>`;
    return `<script data-file="${norm(src)}">\n${esc(c)}\n</script>`;
  });
  return { html, missing };
}

export function isProject(html: string): boolean {
  return /<(style|script)\b[^>]*\sdata-file="/i.test(html);
}

/** Reverse of flattenProject: rebuild the file list from a flattened document. */
export function splitProject(html: string): ProjectFile[] {
  const files: ProjectFile[] = [];
  const index = html
    .replace(/<style\b[^>]*\sdata-file="([^"]+)"[^>]*>([\s\S]*?)<\/style>/gi, (_m, p: string, c: string) => {
      files.push({ path: p, content: unesc(c).trim() });
      return `<link rel="stylesheet" href="${p}">`;
    })
    .replace(/<script\b[^>]*\sdata-file="([^"]+)"[^>]*>([\s\S]*?)<\/script>/gi, (_m, p: string, c: string) => {
      files.push({ path: p, content: unesc(c).trim() });
      return `<script src="${p}"></script>`;
    });
  return [{ path: "index.html", content: index.trim() }, ...files];
}

/** Text form shown back to a builder for repairs and upgrades. */
export function toProjectText(html: string): string {
  if (!isProject(html)) return html;
  return splitProject(html)
    .map((f) => `=== FILE: ${f.path} ===\n${f.content}`)
    .join("\n\n");
}

// ---- Minimal ZIP writer (stored, no compression) -------------------------

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZip(files: ProjectFile[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number) => [v & 255, (v >>> 8) & 255];
  const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.path);
    const data = enc.encode(f.content);
    const crc = crc32(data);
    const local = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0),
    ]);
    chunks.push(local, name, data);
    central.push(
      new Uint8Array([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
        ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ]),
      name
    );
    offset += local.length + name.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ]);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

export function downloadProjectZip(html: string, name: string): void {
  const bytes = buildZip(splitProject(html));
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.zip`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
