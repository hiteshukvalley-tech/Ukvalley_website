// A small PDF writer for the AI interview report (no dependency): A4 pages,
// the built-in Helvetica fonts, wrapped text, rules and bars, a footer on
// every page. Like GrowthValley's report (pdfkit, built-in fonts), it covers
// Western European letters; anything else becomes "?" in the PDF (the panel
// keeps every character). Pure (node:zlib only), so the unit tests use it.

import { deflateSync } from "node:zlib";

const W = 595.28;
const H = 841.89;
const M = { top: 42, bottom: 48, left: 46, right: 46 };

// Helvetica and Helvetica-Bold advance widths (1/1000 em) for ASCII 32–126 (Adobe AFM).
const REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// WinAnsi codes for the few characters above 0xFF the report uses.
const WIN: Record<number, number> = { 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2026: 0x85, 0x20ac: 0x80, 0x2122: 0x99 };
const SWAP: Record<number, string> = { 0x2010: "-", 0x2011: "-", 0x2012: "-", 0x2192: "->", 0x2264: "<=", 0x2265: ">=", 0x00d7: "x", 0x2009: " ", 0x202f: " " };

/** Text the built-in fonts can show: one byte per character (WinAnsi), unknown ones as "?". */
export function pdfText(s: unknown): string {
  let out = "";
  for (const ch of String(s ?? "").normalize("NFC")) {
    const c = ch.codePointAt(0)!;
    if (c === 10 || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) out += ch;
    else if (c === 9) out += " ";
    else if (WIN[c]) out += String.fromCharCode(WIN[c]);
    else if (SWAP[c]) out += SWAP[c];
    else out += "?";
  }
  return out;
}

/** The width of already-mapped text in points. */
export function textWidth(s: string, size: number, bold = false): number {
  const table = bold ? BOLD : REG;
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 32 && c <= 126 ? table[c - 32] : c === 0x95 ? 350 : c === 0x97 || c === 0x85 ? 1000 : 556;
  }
  return (w * size) / 1000;
}

/** Splits text into lines no wider than `width` (words longer than a line are broken). */
export function wrap(text: string, size: number, width: number, bold = false): string[] {
  const lines: string[] = [];
  for (const para of pdfText(text).split("\n")) {
    let line = "";
    for (const word of para.split(/ +/)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textWidth(tryLine, size, bold) <= width) {
        line = tryLine;
        continue;
      }
      if (line) lines.push(line);
      let rest = word;
      while (textWidth(rest, size, bold) > width && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && textWidth(rest.slice(0, n), size, bold) > width) n--;
        lines.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/\r/g, "");
const rgb = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(" ");
};
const f = (n: number) => (Math.round(n * 100) / 100).toString();

export type TextOpts = { size?: number; bold?: boolean; color?: string; indent?: number; gap?: number; align?: "left" | "right" | "center"; width?: number; x?: number };

/** Builds a PDF top to bottom: `y` is the distance from the top of the page. */
export class PdfDoc {
  readonly width = W - M.left - M.right;
  readonly left = M.left;
  y = M.top;
  private pages: string[][] = [];
  private info: { title: string; author: string };
  constructor(info: { title: string; author: string }) {
    this.info = info;
    this.addPage();
  }
  private get ops() {
    return this.pages[this.pages.length - 1];
  }
  addPage() {
    this.pages.push([]);
    this.y = M.top;
  }
  get pageCount() {
    return this.pages.length;
  }
  /** Starts a new page when `h` more points don't fit. */
  room(h: number) {
    if (this.y + h > H - M.bottom) this.addPage();
  }
  moveDown(pt: number) {
    this.y += pt;
  }
  /** One line of text at the current position, no wrapping and no page break (labels, scores). */
  line(s: string, o: TextOpts = {}) {
    const size = o.size ?? 10;
    const t = pdfText(s);
    const width = o.width ?? this.width;
    const x0 = o.x ?? this.left + (o.indent ?? 0);
    const w = textWidth(t, size, o.bold);
    const x = o.align === "right" ? x0 + width - w : o.align === "center" ? x0 + (width - w) / 2 : x0;
    this.ops.push(`BT /${o.bold ? "F2" : "F1"} ${f(size)} Tf ${rgb(o.color ?? "#1f2937")} rg ${f(x)} ${f(H - this.y - size * 0.8)} Td (${esc(t)}) Tj ET`);
  }
  /** Wrapped text from the current position, breaking pages as needed. */
  text(s: string | null | undefined, o: TextOpts = {}) {
    if (!s) return;
    const size = o.size ?? 10;
    const lead = size * 1.25;
    const indent = o.indent ?? 0;
    for (const l of wrap(s, size, (o.width ?? this.width) - indent, o.bold)) {
      this.room(lead);
      this.line(l, { ...o, indent });
      this.y += lead;
    }
    this.y += (o.gap ?? 0.25) * size;
  }
  rule(color = "#e2e8f0") {
    this.ops.push(`${rgb(color)} RG 0.6 w ${f(this.left)} ${f(H - this.y)} m ${f(this.left + this.width)} ${f(H - this.y)} l S`);
  }
  rect(x: number, y: number, w: number, h: number, color: string) {
    this.ops.push(`${rgb(color)} rg ${f(x)} ${f(H - y - h)} ${f(Math.max(0, w))} ${f(h)} re f`);
  }
  /** The finished file; `footer(page, count)` is written at the bottom of each page. */
  toBuffer(footer?: (page: number, count: number) => string): Buffer {
    const count = this.pages.length;
    const objects: (string | Buffer)[] = [];
    const add = (o: string | Buffer) => objects.push(o);
    const catalog = add("");
    const pagesObj = add("");
    const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const date = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const infoObj = add(`<< /Title (${esc(pdfText(this.info.title))}) /Author (${esc(pdfText(this.info.author))}) /Producer (${esc(pdfText(this.info.author))} admin panel) /CreationDate (D:${date}Z) >>`);
    const kids: number[] = [];
    this.pages.forEach((ops, n) => {
      const all = [...ops];
      if (footer) {
        const t = pdfText(footer(n + 1, count));
        const size = 7.5;
        const x = this.left + (this.width - textWidth(t, size)) / 2;
        all.push(`BT /F1 ${size} Tf ${rgb("#94a3b8")} rg ${f(x)} 24 Td (${esc(t)}) Tj ET`);
      }
      const data = deflateSync(Buffer.from(all.join("\n"), "latin1"));
      const content = add(Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
    });
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${count} >>`;
    const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    let offset = parts[0].length;
    const offsets: number[] = [];
    objects.forEach((o, n) => {
      offsets.push(offset);
      const body = Buffer.concat([Buffer.from(`${n + 1} 0 obj\n`, "latin1"), typeof o === "string" ? Buffer.from(o, "latin1") : o, Buffer.from("\nendobj\n", "latin1")]);
      parts.push(body);
      offset += body.length;
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoObj} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
    return Buffer.concat(parts);
  }
}
