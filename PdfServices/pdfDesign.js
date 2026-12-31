// Drawing tools shared by the receipt and the sales report. All measures are
// those of the client's design pages, which are 1500 units high (A4).

const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const SVGtoPDF = require("svg-to-pdfkit");

const ASSETS = path.join(__dirname, "..", "Assets");
const A4 = [595.28, 841.89];
const UNIT = A4[1] / 1500;
const PAGE_WIDTH = A4[0] / UNIT;

const COLORS = {
  text: "#111111",
  muted: "#6B6A6E",
  line: "#E4E4E6",
  panel: "#F1F0F2",
  accent: "#603DE8",
  white: "#FFFFFF",
};

const FONTS = {
  regular: "Inter-Regular.ttf",
  medium: "Inter-Medium.ttf",
  semibold: "Inter-SemiBold.ttf",
  bold: "Inter-Bold.ttf",
};

// The logo file has empty space around the drawing; this is the drawing.
const LOGO = { x: 10, y: 15.7, width: 147.7, height: 26 };
const logoSvg = fs.readFileSync(path.join(ASSETS, "logo_export.svg"), "utf8");

const FOOTER = {
  company: "countr App KLG",
  site: "www.countr-app.ch",
  mail: "info@countr-app.ch",
};

// Inter's ascender, to place text by its baseline.
const ASCENT = 2728 / 2816;

const createCanvas = (info) => {
  const doc = new PDFDocument({ size: A4, margin: 0, bufferPages: true, info });
  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const [name, file] of Object.entries(FONTS)) {
    doc.registerFont(name, path.join(ASSETS, "fonts", file));
  }

  const setFont = ({ font = "regular", size }) =>
    doc.font(font).fontSize(size * UNIT);

  const widthOf = (string, style) => {
    setFont(style);
    return (
      doc.widthOfString(string, {
        characterSpacing: (style.spacing || 0) * UNIT,
      }) / UNIT
    );
  };

  /** One line of text, `y` is its baseline. */
  const text = (string, x, y, style) => {
    const { size, color = COLORS.text, align = "left", spacing = 0 } = style;
    if (!string) return;
    const width = align === "left" ? 0 : widthOf(string, style);
    const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
    setFont(style);
    doc.fillColor(color).text(string, left * UNIT, (y - ASCENT * size) * UNIT, {
      lineBreak: false,
      characterSpacing: spacing * UNIT,
    });
  };

  /** Lines that fit `width`; a word that is too long is cut,
   * after a sign like @ or . if it has one. */
  const wrap = (string, width, style) => {
    const fits = (s) => widthOf(s, style) <= width;
    const lines = [];
    let line = "";
    for (let word of String(string).split(" ")) {
      const longer = line ? `${line} ${word}` : word;
      if (fits(longer)) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      while (!fits(word)) {
        const chars = [...word];
        let n = chars.length - 1;
        while (n > 1 && !fits(chars.slice(0, n).join(""))) n -= 1;
        if (chars.length <= 1) break;
        // Rather after a sign, as in "name@" or "sub.domain.".
        const sign = chars.slice(0, n).findLastIndex((c) => "@.-_/".includes(c)) + 1;
        if (sign >= n / 3) n = sign;
        lines.push(chars.slice(0, n).join(""));
        word = chars.slice(n).join("");
      }
      line = word;
    }
    if (line) lines.push(line);
    return lines;
  };

  /** Several lines from baseline `y` down. */
  const textLines = (lines, x, y, leading, style) =>
    lines.forEach((line, i) => text(line, x, y + i * leading, style));

  const line = (x1, x2, y, { width = 2, color = COLORS.line } = {}) =>
    doc
      .moveTo(x1 * UNIT, y * UNIT)
      .lineTo(x2 * UNIT, y * UNIT)
      .lineWidth(width * UNIT)
      .strokeColor(color)
      .stroke();

  const box = (x, y, width, height, radius, { fill, stroke }) => {
    doc.roundedRect(x * UNIT, y * UNIT, width * UNIT, height * UNIT, radius * UNIT);
    if (fill) doc.fill(fill);
    else doc.lineWidth(1.6 * UNIT).strokeColor(stroke).stroke();
  };

  /** White tick in a black disc. */
  const tick = (cx, cy) => {
    doc.circle(cx * UNIT, cy * UNIT, 21 * UNIT).fill(COLORS.text);
    doc
      .moveTo((cx - 7) * UNIT, (cy + 0.5) * UNIT)
      .lineTo((cx - 2) * UNIT, (cy + 5.5) * UNIT)
      .lineTo((cx + 7) * UNIT, (cy - 4.5) * UNIT)
      .lineWidth(3 * UNIT)
      .lineCap("round")
      .lineJoin("round")
      .strokeColor(COLORS.white)
      .stroke()
      .lineCap("butt")
      .lineJoin("miter");
  };

  const logo = (x, y, width) => {
    const scale = (width * UNIT) / LOGO.width;
    doc.save();
    doc.translate(x * UNIT - LOGO.x * scale, y * UNIT - LOGO.y * scale);
    doc.scale(scale);
    SVGtoPDF(doc, logoSvg, 0, 0, { width: 161, height: 49, assumePt: true });
    doc.restore();
  };

  /** Runs `draw(page, pages)` on every page, then closes the document. */
  const finish = (draw) => {
    const { count } = doc.bufferedPageRange();
    for (let i = 0; i < count; i += 1) {
      doc.switchToPage(i);
      draw(i + 1, count);
    }
    doc.end();
    return finished;
  };

  return {
    text,
    textLines,
    widthOf,
    wrap,
    line,
    box,
    tick,
    logo,
    addPage: () => doc.addPage(),
    finish,
  };
};

module.exports = { createCanvas, COLORS, FOOTER, PAGE_WIDTH };
