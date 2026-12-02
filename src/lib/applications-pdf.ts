// A small PDF table writer for the applications export (no dependency): A3 landscape pages, the
// built-in Helvetica fonts, a dark header row repeated on every page, zebra rows, clickable links
// and a footer on every page. Like GrowthValley's export (pdfkit, built-in fonts), it covers
// Western European letters; anything else becomes "?" in the PDF (the Excel file keeps every
// character). Text measuring and wrapping come from the AI interview report's writer. Pure.

import { deflateSync } from "node:zlib";
import { pdfText, textWidth, wrap } from "./ai-interview/pdf.ts";

const W = 1190.55;
const H = 841.89;
const M = { top: 28, bottom: 34, left: 24, right: 24 };

export type PdfPart = { text: string; bold?: boolean; muted?: boolean; link?: string | null };
export type PdfColumn<R> = { h: string; w: number; cell: (r: R) => (PdfPart | false | null | undefined | "")[] };

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/\r/g, "");
const rgb = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(" ");
};
const f = (n: number) => (Math.round(n * 100) / 100).toString();

type Page = { ops: string[]; links: { x: number; y: number; w: number; h: number; uri: string }[] };

/**
 * The PDF file. `head`: lines above the table on the first page (title first); `footer(page,
 * count)` is written at the bottom of each page.
 */
export function buildTablePdf<R>(o: {
  title: string;
  author: string;
  head: { text: string; size?: number; bold?: boolean; color?: string }[];
  columns: PdfColumn<R>[];
  rows: R[];
  empty: string;
  footer: (page: number, count: number) => string;
}): Buffer {
  const width = W - M.left - M.right;
  const fixed = o.columns.reduce((n, c) => n + c.w, 0);
  const cols = o.columns.map((c) => ({ ...c, w: c.w || Math.max(60, width - fixed) }));
  const PAD = 4;
  const SIZE = 7;
  const LEAD = SIZE * 1.22;
  const GAP = 1.5;
  const pages: Page[] = [];
  let y = M.top;
  const page = () => pages[pages.length - 1];
  const addPage = () => {
    pages.push({ ops: [], links: [] });
    y = M.top;
  };
  const text = (s: string, x: number, top: number, size: number, bold: boolean, color: string) =>
    page().ops.push(`BT /${bold ? "F2" : "F1"} ${f(size)} Tf ${rgb(color)} rg ${f(x)} ${f(H - top - size * 0.8)} Td (${esc(s)}) Tj ET`);
  const rect = (x: number, top: number, w: number, h: number, color: string) => page().ops.push(`${rgb(color)} rg ${f(x)} ${f(H - top - h)} ${f(w)} ${f(h)} re f`);
  const hline = (x1: number, x2: number, top: number, color: string, lw = 0.4) => page().ops.push(`${rgb(color)} RG ${lw} w ${f(x1)} ${f(H - top)} m ${f(x2)} ${f(H - top)} l S`);

  addPage();
  for (const l of o.head) {
    const size = l.size ?? 8.5;
    for (const line of wrap(l.text, size, width, l.bold)) {
      text(line, M.left, y, size, !!l.bold, l.color ?? "#475569");
      y += size * 1.3;
    }
    y += 2;
  }
  y += 6;

  const partsOf = (r: R, c: (typeof cols)[number]) => c.cell(r).filter((p): p is PdfPart => !!p && !!p.text);
  const linesOf = (p: PdfPart, w: number) => wrap(p.text, SIZE, w - PAD * 2, p.bold);
  const cellHeight = (r: R, c: (typeof cols)[number]) =>
    partsOf(r, c).reduce((h, p, i) => h + linesOf(p, c.w).length * LEAD + (i ? GAP : 0), 0);

  const drawHeader = () => {
    const h = Math.max(...cols.map((c) => wrap(c.h, SIZE, c.w - PAD * 2, true).length)) * LEAD + PAD * 2;
    rect(M.left, y, width, h, "#0f1115");
    let x = M.left;
    for (const c of cols) {
      wrap(c.h, SIZE, c.w - PAD * 2, true).forEach((l, i) => text(l, x + PAD, y + PAD + i * LEAD, SIZE, true, "#ffffff"));
      x += c.w;
    }
    y += h;
  };

  drawHeader();
  if (!o.rows.length) {
    const t = pdfText(o.empty);
    text(t, M.left + (width - textWidth(t, 9)) / 2, y + 10, 9, false, "#64748b");
  }
  o.rows.forEach((r, i) => {
    const h = Math.max(...cols.map((c) => cellHeight(r, c))) + PAD * 2;
    if (y + h > H - M.bottom) {
      addPage();
      drawHeader();
    }
    if (i % 2) rect(M.left, y, width, h, "#f8fafc");
    hline(M.left, M.left + width, y + h, "#e2e8f0");
    let x = M.left;
    for (const c of cols) {
      let cy = y + PAD;
      for (const p of partsOf(r, c)) {
        const color = p.link ? "#1d4ed8" : p.muted ? "#64748b" : "#111827";
        for (const l of linesOf(p, c.w)) {
          text(l, x + PAD, cy, SIZE, !!p.bold, color);
          if (p.link) {
            const lw = textWidth(l, SIZE, p.bold);
            hline(x + PAD, x + PAD + lw, cy + SIZE * 0.95, "#1d4ed8", 0.4);
            page().links.push({ x: x + PAD, y: cy, w: lw, h: LEAD, uri: p.link });
          }
          cy += LEAD;
        }
        cy += GAP;
      }
      x += c.w;
    }
    y += h;
  });

  // ---- file ----
  const count = pages.length;
  const objects: (string | Buffer)[] = [];
  const add = (x: string | Buffer) => objects.push(x);
  const catalog = add("");
  const pagesObj = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const date = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const infoObj = add(`<< /Title (${esc(pdfText(o.title))}) /Author (${esc(pdfText(o.author))}) /Creator (${esc(pdfText(o.author))} admin panel) /CreationDate (D:${date}Z) >>`);
  const kids: number[] = [];
  pages.forEach((pg, n) => {
    const t = pdfText(o.footer(n + 1, count));
    const all = [...pg.ops, `BT /F1 7 Tf ${rgb("#94a3b8")} rg ${f(M.left + (width - textWidth(t, 7)) / 2)} 14 Td (${esc(t)}) Tj ET`];
    const data = deflateSync(Buffer.from(all.join("\n"), "latin1"));
    const content = add(Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
    const annots = pg.links.map((l) =>
      add(`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f(l.x)} ${f(H - l.y - l.h)} ${f(l.x + l.w)} ${f(H - l.y)}] /A << /S /URI /URI (${esc(pdfText(l.uri))}) >> >>`)
    );
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R${
          annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(" ")}]` : ""
        } >>`
      )
    );
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${count} >>`;
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = parts[0].length;
  const offsets: number[] = [];
  objects.forEach((x, n) => {
    offsets.push(offset);
    const body = Buffer.concat([Buffer.from(`${n + 1} 0 obj\n`, "latin1"), typeof x === "string" ? Buffer.from(x, "latin1") : x, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(body);
    offset += body.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoObj} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}
