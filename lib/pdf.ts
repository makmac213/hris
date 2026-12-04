// A small PDF writer for payslips and BIR certificates: text in Helvetica, lines and boxes on A4 pages.
// No dependencies, so the same code runs in the browser (download) and on the server (/api/v1).
// Text is limited to Latin-1. The peso sign isn't in the standard fonts, so amounts use "PHP".

export interface PdfText { x: number; y: number; text: string; size?: number; bold?: boolean; align?: "left" | "right" | "center" }

const A4 = { w: 595.28, h: 841.89 };

/** Latin-1 only, with PDF string escapes. Characters outside it become "?". Dashes become hyphens. */
function esc(s: string) {
  return s
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u20b1/g, "PHP ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
    .replace(/([\\()])/g, "\\$1");
}

// Helvetica widths (per 1000 em) for printable ASCII, from the standard AFM. Used to right-align and centre.
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const WB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

export function textWidth(s: string, size: number, bold = false) {
  const t = bold ? WB : W;
  let n = 0;
  for (const ch of s) { const c = ch.charCodeAt(0); n += c >= 32 && c < 127 ? t[c - 32] : 556; }
  return (n * size) / 1000;
}

export class PdfDoc {
  private pages: string[][] = [];
  private cur: string[] = [];
  readonly width = A4.w;
  readonly height = A4.h;
  constructor(private title: string) { this.addPage(); }

  addPage() {
    this.cur = [];
    this.pages.push(this.cur);
    return this;
  }

  /** y is measured from the top of the page, in points. */
  text({ x, y, text, size = 10, bold = false, align = "left" }: PdfText) {
    const w = textWidth(text, size, bold);
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    this.cur.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${left.toFixed(2)} ${(this.height - y).toFixed(2)} Td (${esc(text)}) Tj ET`);
    return this;
  }

  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, gray = 0.6) {
    this.cur.push(`${gray} G ${width} w ${x1.toFixed(2)} ${(this.height - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.height - y2).toFixed(2)} l S 0 G`);
    return this;
  }

  rect(x: number, y: number, w: number, h: number, fillGray?: number) {
    const r = `${x.toFixed(2)} ${(this.height - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`;
    this.cur.push(fillGray === undefined ? `0.6 G 0.5 w ${r} S 0 G` : `${fillGray} g ${r} f 0 g`);
    return this;
  }

  /** Wraps text to a width; returns the y after the last line. */
  paragraph(x: number, y: number, width: number, text: string, size = 9, lineHeight = 1.35) {
    const words = text.split(/\s+/);
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (textWidth(next, size) > width && line) { this.text({ x, y, text: line, size }); y += size * lineHeight; line = w; } else line = next;
    }
    if (line) { this.text({ x, y, text: line, size }); y += size * lineHeight; }
    return y;
  }

  /** The finished file. */
  bytes(): Uint8Array {
    const objs: string[] = [];
    const add = (s: string) => { objs.push(s); return objs.length; };
    const catalog = add(""); // filled below
    const pagesId = add("");
    const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const kids: number[] = [];
    for (const p of this.pages) {
      const stream = p.join("\n");
      const content = add(`<< /Length ${latin1Length(stream)} >>\nstream\n${stream}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const info = add(`<< /Title (${esc(this.title)}) /Producer (Halden HRIS) >>`);

    let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
    const offsets: number[] = [];
    objs.forEach((o, i) => { offsets.push(latin1Length(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = latin1Length(out);
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}

const latin1Length = (s: string) => s.length; // every character here is a single Latin-1 byte

/** Amount with thousands separators and two decimals, no currency sign. */
export const amt = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
