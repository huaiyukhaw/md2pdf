#!/usr/bin/env node
/**
 * md2pdf — compile a Markdown document into a PDF.
 *
 * Usage:
 *   md2pdf <input.md> [more.md ...] [output.pdf]
 *
 * Examples:
 *   md2pdf docs/SDD.md                 # -> docs/SDD.pdf
 *   md2pdf docs/SDD.md out/sdd.pdf     # explicit output
 *   md2pdf docs/*.md                   # one PDF per file
 *
 * How it works:
 *   1. Markdown -> HTML using the `marked` library (bundled as a dependency,
 *      no network access needed after install).
 *   2. HTML is wrapped in a GitHub-style print stylesheet. A <base> tag points
 *      at the markdown file's directory so relative image paths keep working.
 *   3. Headless Edge/Chrome prints the page to PDF (both commonly already
 *      installed; no Puppeteer download needed).
 *
 * Override the browser with the MD2PDF_BROWSER env var if auto-detection fails.
 */

import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, rmSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { marked } from "marked";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

const CSS = `
  @page { size: A4; margin: 20mm 18mm; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    font-family: "Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif;
    font-size: 10.5pt; line-height: 1.6; color: #1f2328; margin: 0;
  }
  h1, h2, h3, h4, h5, h6 {
    font-weight: 600; line-height: 1.25;
    margin: 1.6em 0 0.6em; page-break-after: avoid;
  }
  h1 { font-size: 1.9em; border-bottom: 1px solid #d0d7de; padding-bottom: .3em; }
  h2 { font-size: 1.45em; border-bottom: 1px solid #d0d7de; padding-bottom: .3em; }
  h3 { font-size: 1.2em; }
  h4 { font-size: 1.05em; }
  p, ul, ol, table, blockquote, pre { margin: 0 0 0.9em; }
  ul, ol { padding-left: 1.8em; }
  li + li { margin-top: .2em; }
  a { color: #0969da; text-decoration: none; }
  blockquote {
    border-left: 4px solid #d0d7de; color: #59636e;
    padding: 0 1em; margin-left: 0;
  }
  code, pre {
    font-family: "Cascadia Code", Consolas, "Courier New", monospace;
    font-size: .9em; background: #f6f8fa; border-radius: 4px;
  }
  code { padding: .15em .35em; }
  pre { padding: .8em 1em; overflow-x: auto; page-break-inside: avoid; }
  pre code { padding: 0; background: none; }
  table {
    border-collapse: collapse; width: 100%; font-size: .92em;
  }
  th, td { border: 1px solid #d0d7de; padding: .4em .7em; text-align: left; vertical-align: top; }
  th { background: #f6f8fa; font-weight: 600; }
  tr { page-break-inside: avoid; }
  img {
    max-width: 100%; display: block; margin: .5em auto 1em;
    border: 1px solid #d0d7de; border-radius: 6px; page-break-inside: avoid;
  }
  hr { border: none; border-top: 1px solid #d0d7de; margin: 2em 0; }
`;

function findOnPath(bin) {
  try {
    const finder = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(finder, [bin], { encoding: "utf8" }).trim();
    const first = out.split(/\r?\n/)[0];
    return first && existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

function findBrowser() {
  const candidates = [
    process.env.MD2PDF_BROWSER,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/snap/bin/chromium",
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (found) return found;

  const onPath = ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium", "msedge"]
    .map(findOnPath)
    .find(Boolean);
  if (onPath) return onPath;

  console.error(
    "No Edge/Chrome found. Set MD2PDF_BROWSER to your browser executable path."
  );
  process.exit(1);
}

function markdownToHtml(mdPath) {
  const src = readFileSync(mdPath, "utf8");
  return marked.parse(src, { gfm: true });
}

function convert(mdPath, pdfPath, browser) {
  const absMd = path.resolve(mdPath);
  const absPdf = path.resolve(pdfPath);
  const title = path.basename(absMd, path.extname(absMd));
  const body = markdownToHtml(absMd);
  const baseHref = pathToFileURL(path.dirname(absMd) + path.sep).href;

  const html = `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<base href="${baseHref}">
<title>${title}</title>
<style>${CSS}</style>
</head><body>${body}</body></html>`;

  const tmpHtml = path.join(
    tmpdir(),
    `md2pdf-${process.pid}-${Math.random().toString(36).slice(2)}.html`
  );
  writeFileSync(tmpHtml, html, "utf8");

  mkdirSync(path.dirname(absPdf), { recursive: true });
  try {
    execFileSync(browser, [
      "--headless",
      "--disable-gpu",
      "--no-pdf-header-footer",
      "--virtual-time-budget=10000", // give images time to load
      `--print-to-pdf=${absPdf}`,
      pathToFileURL(tmpHtml).href,
    ]);
  } finally {
    rmSync(tmpHtml, { force: true });
  }
  console.log(`✔ ${mdPath} -> ${pdfPath}`);
}

function printHelp() {
  console.log(`md2pdf v${pkg.version} — compile Markdown to PDF

Usage:
  md2pdf <input.md> [more.md ...] [output.pdf]

Examples:
  md2pdf docs/SDD.md                 # -> docs/SDD.pdf
  md2pdf docs/SDD.md out/sdd.pdf      # explicit output
  md2pdf docs/*.md                    # one PDF per file

Options:
  -h, --help      show this help message
  -v, --version   print the version number

Environment:
  MD2PDF_BROWSER  path to a Chrome/Edge executable, if auto-detection fails`);
}

// ---- CLI ----
const args = process.argv.slice(2);

if (args.includes("-h") || args.includes("--help") || args.length === 0) {
  printHelp();
  process.exit(args.length === 0 ? 1 : 0);
}
if (args.includes("-v") || args.includes("--version")) {
  console.log(pkg.version);
  process.exit(0);
}

const mdInputs = args.filter((a) => !a.toLowerCase().endsWith(".pdf"));
const pdfOutputs = args.filter((a) => a.toLowerCase().endsWith(".pdf"));

if (mdInputs.length === 0 || pdfOutputs.length > 1 ||
    (pdfOutputs.length === 1 && mdInputs.length > 1)) {
  console.error("Usage: md2pdf <input.md> [more.md ...] [output.pdf]");
  process.exit(1);
}
for (const md of mdInputs) {
  if (!existsSync(md)) {
    console.error(`File not found: ${md}`);
    process.exit(1);
  }
}

const browser = findBrowser();
for (const md of mdInputs) {
  const out =
    pdfOutputs[0] ??
    path.join(path.dirname(md), path.basename(md, path.extname(md)) + ".pdf");
  convert(md, out, browser);
}
