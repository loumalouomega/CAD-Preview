/**
 * The finished drawing-sheet SVG as a one-page vector PDF at true paper size.
 * Reads only what `sheetSvg` writes (groups, paths made of M, L and Z, one
 * clip per section, text), and refuses anything else rather than drop it.
 * The file is pure ASCII and holds no date, so repeated exports are identical.
 * Text uses the standard Helvetica font; the hole-callout symbols it lacks are
 * drawn as lines, and any other missing character fails the export by name.
 */

/** Helvetica advance widths for ASCII 32–126, per 1000 units. */
const ASCII_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** WinAnsi characters above ASCII that sheets use: code and width. */
const HIGH: Record<string, [number, number]> = {
  "°": [176, 400], "±": [177, 584], "²": [178, 333], "³": [179, 333], "µ": [181, 556], "·": [183, 278], "×": [215, 584], "Ø": [216, 778],
  "ø": [248, 611], "–": [150, 556], "—": [151, 1000], "‘": [145, 222], "’": [146, 222], "“": [147, 333], "”": [148, 333], "…": [133, 1000],
  "•": [149, 350], "€": [128, 556], "™": [153, 1000],
};

/** Drafting symbols Helvetica lacks, as strokes in a 1000-unit em, y upwards. */
const SYMBOLS: Record<string, { width: number; strokes: number[][] }> = {
  "⌴": { width: 700, strokes: [[80, 560, 80, 0, 620, 0, 620, 560]] },
  "⌵": { width: 700, strokes: [[60, 560, 350, 0, 640, 560]] },
  "↧": { width: 600, strokes: [[120, 700, 480, 700], [300, 700, 300, 0], [140, 180, 300, 0, 460, 180]] },
  "⌀": { width: 778, strokes: [[140, 0, 640, 720], [640, 360, 590, 540, 390, 620, 190, 540, 140, 360, 190, 180, 390, 100, 590, 180, 640, 360]] },
};

const PT_PER_MM = 72 / 25.4;
const num = (n: number): string => String(Math.round(n * 10000) / 10000);

/** WinAnsi Latin-1 character as a Latin-1 code (the Latin-1 range maps one to one). */
function glyph(ch: string): { code: number; width: number } | null {
  const c = ch.codePointAt(0)!;
  if (c >= 32 && c <= 126) return { code: c, width: ASCII_WIDTHS[c - 32] };
  const high = HIGH[ch];
  if (high) return { code: high[0], width: high[1] };
  // Accented Latin-1 letters, centred with the width of an average glyph.
  if (c >= 192 && c <= 255) return { code: c, width: c < 224 ? 667 : 556 };
  if (c === 160) return { code: 160, width: 278 };
  return null;
}

function colour(value: string, operator: "rg" | "RG"): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (!hex) throw new Error(`PDF export: unsupported colour "${value}".`);
  const full = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
  return `${[0, 2, 4].map((i) => num(parseInt(full.slice(i, i + 2), 16) / 255)).join(" ")} ${operator}`;
}

const unescapeXml = (s: string): string =>
  s.replace(/&(lt|gt|amp|quot|apos);/g, (_, e: string) => ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" })[e]!);

function pathOps(d: string): string {
  const tokens = d.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i];
    if (t === "Z") {
      out.push("h");
      i++;
    } else if (t === "M" || t === "L") {
      const x = Number(tokens[i + 1]), y = Number(tokens[i + 2]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("PDF export: a path has a coordinate that is not a number.");
      out.push(`${num(x)} ${num(y)} ${t === "M" ? "m" : "l"}`);
      i += 3;
    } else throw new Error(`PDF export: unsupported path command "${t}".`);
  }
  return out.join("\n");
}

/** A text element: Helvetica runs, with symbols stroked between them. */
function textOps(a: Record<string, string>, text: string, missing: Set<string>): string {
  const size = Number(a["font-size"]);
  const glyphs = [...text].map((ch) => ({ ch, font: glyph(ch), symbol: SYMBOLS[ch] }));
  for (const g of glyphs) if (!g.font && !g.symbol) missing.add(g.ch);
  const width = glyphs.reduce((w, g) => w + (g.font?.width ?? g.symbol?.width ?? 0), 0) * (size / 1000);
  let x = Number(a.x) - (a["text-anchor"] === "middle" ? width / 2 : 0);
  const y = Number(a.y);
  const fill = a.fill ?? "#000000";
  const out = ["q", colour(fill, "rg"), colour(fill, "RG")];
  let run = "";
  let runWidth = 0;
  const flush = () => {
    if (run) out.push(`BT /F1 ${num(size)} Tf 1 0 0 -1 ${num(x)} ${num(y)} Tm (${run}) Tj ET`);
    x += runWidth * (size / 1000);
    run = "";
    runWidth = 0;
  };
  for (const g of glyphs) {
    if (g.font) {
      const c = g.font.code;
      run += c >= 32 && c <= 126 ? String.fromCharCode(c).replace(/[\\()]/, "\\$&") : `\\${c.toString(8).padStart(3, "0")}`;
      runWidth += g.font.width;
    } else if (g.symbol) {
      flush();
      out.push(`${num(size * 0.07)} w 1 J 1 j`);
      for (const stroke of g.symbol.strokes) {
        for (let i = 0; i < stroke.length; i += 2) {
          out.push(`${num(x + (stroke[i] * size) / 1000)} ${num(y - (stroke[i + 1] * size) / 1000)} ${i === 0 ? "m" : "l"}`);
        }
        out.push("S");
      }
      x += (g.symbol.width * size) / 1000;
    }
  }
  flush();
  out.push("Q");
  return out.join("\n");
}

function paintOps(a: Record<string, string>, clips: Map<string, string>): string {
  const stroke = a.stroke && a.stroke !== "none" ? a.stroke : undefined;
  const fill = a.fill && a.fill !== "none" ? a.fill : undefined;
  const d = pathOps(a.d ?? "");
  if (!d) return "";
  const out = ["q"];
  const clip = /^url\(#(.+)\)$/.exec(a["clip-path"] ?? "")?.[1];
  if (clip) {
    const shape = clips.get(clip);
    if (shape === undefined) throw new Error(`PDF export: unknown clip path "${clip}".`);
    out.push(shape, "W* n");
  }
  if (fill) out.push(colour(fill, "rg"));
  if (stroke) {
    out.push(colour(stroke, "RG"), `${num(Number(a["stroke-width"] ?? 1))} w`);
    out.push(`${a["stroke-linecap"] === "round" ? 1 : 0} J ${a["stroke-linejoin"] === "round" ? 1 : 0} j`);
    if (a["stroke-dasharray"]) out.push(`[${a["stroke-dasharray"].split(/[\s,]+/).map((v) => num(Number(v))).join(" ")}] 0 d`);
  }
  const even = a["fill-rule"] === "evenodd" ? "*" : "";
  out.push(d, stroke && fill ? `B${even}` : stroke ? "S" : fill ? `f${even}` : "n", "Q");
  return out.join("\n");
}

/** UTF-16BE hex string with a byte-order mark, for the document title. */
function hexString(s: string): string {
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

export function sheetPdf(svg: string): string {
  const tags = /<(\/?)([a-zA-Z]+)((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>([^<]*)/g;
  const content: string[] = [];
  const clips = new Map<string, string>();
  const missing = new Set<string>();
  let width = 0, height = 0, title = "";
  let clipId: string | null = null;
  let end = 0;
  for (let m = tags.exec(svg); m; m = tags.exec(svg)) {
    if (svg.slice(end, m.index).trim()) throw new Error("PDF export: the sheet has markup this writer does not read.");
    end = tags.lastIndex;
    const [, closing, name, attrs, , text] = m;
    if (closing) {
      if (name === "clipPath") clipId = null;
      continue;
    }
    const a: Record<string, string> = {};
    for (const [, key, value] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) a[key] = value;
    switch (name) {
      case "svg": {
        const box = (a.viewBox ?? "").split(/\s+/).map(Number);
        [width, height] = [box[2], box[3]];
        break;
      }
      case "title":
        title = unescapeXml(text);
        break;
      case "rect":
        content.push(`q ${colour(a.fill ?? "#ffffff", "rg")} ${num(Number(a.x))} ${num(Number(a.y))} ${num(Number(a.width))} ${num(Number(a.height))} re f Q`);
        break;
      case "g":
        break;
      case "clipPath":
        clipId = a.id;
        break;
      case "path":
        if (clipId !== null) clips.set(clipId, pathOps(a.d ?? ""));
        else content.push(paintOps(a, clips));
        break;
      case "text":
        content.push(textOps(a, unescapeXml(text), missing));
        break;
      default:
        throw new Error(`PDF export: unsupported element <${name}>.`);
    }
  }
  if (missing.size) {
    const names = [...missing].map((c) => `${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`);
    throw new Error(`PDF export: the font has no ${names.join(", ")}. Change the text, or export SVG.`);
  }
  if (!(width > 0 && height > 0)) throw new Error("PDF export: the sheet has no size.");

  const [w, h] = [num(width * PT_PER_MM), num(height * PT_PER_MM)];
  const stream = [`${num(PT_PER_MM)} 0 0 ${num(-PT_PER_MM)} 0 ${h} cm`, ...content.filter(Boolean)].join("\n") + "\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Title ${hexString(title)} >>`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}
