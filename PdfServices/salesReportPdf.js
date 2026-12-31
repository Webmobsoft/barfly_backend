// Draws the sales report (see salesReportModel.js) as in the client's design.

const { createCanvas, COLORS, FOOTER, PAGE_WIDTH } = require("./pdfDesign");
const { t } = require("../Utils/translator");

const LEFT = 80;
const RIGHT = 981;
const WIDTH = RIGHT - LEFT;
const NEXT_PAGE_TOP = 150;
const CONTENT_BOTTOM = 1365;
const FOOTER_LINE = 1385;
const ROW = 48;

const SECTION = { size: 13.4, spacing: 1, color: COLORS.muted };
const LABEL = { size: 12, spacing: 1, color: COLORS.muted };
const HEAD = { ...LABEL, font: "medium" };
const VALUE = { size: 15.6, font: "semibold" };
const DETAIL = { size: 14.7, color: COLORS.muted };
const CELL = { size: 16.2 };
const right = (style) => ({ ...style, align: "right" });

/** @returns {Promise<Buffer>} the PDF */
const renderSalesReport = (model) => {
  const canvas = createCanvas({ Title: `${model.title} ${model.venue}`.trim() });
  const { text, textLines, wrap, widthOf, line, box, logo } = canvas;

  // Period and account, as wide as their text
  const infoWidth = ({ label, value, detail }) =>
    Math.max(
      widthOf(label.toUpperCase(), LABEL),
      widthOf(value, VALUE),
      widthOf(detail, DETAIL),
    );
  const accountX = RIGHT - 22 - infoWidth(model.account);
  const periodX = accountX - 32 - infoWidth(model.period);
  const infoLeft = periodX - 21;
  box(infoLeft, 164, RIGHT - infoLeft, 98, 18, { fill: COLORS.panel });
  for (const [x, info] of [[periodX, model.period], [accountX, model.account]]) {
    text(info.label.toUpperCase(), x, 193, LABEL);
    text(info.value, x, 220, VALUE);
    text(info.detail, x, 241.5, DETAIL);
  }

  // Venue, next to the info box
  const venueStyle = { size: 36.7, font: "bold" };
  const addressStyle = { size: 16.1, color: COLORS.muted };
  const venue = wrap(model.venue, infoLeft - LEFT - 30, venueStyle);
  const address = wrap(model.address, infoLeft - LEFT - 30, addressStyle);
  textLines(venue, LEFT, 226, 44, venueStyle);
  const addressY = 255 + (venue.length - 1) * 44;
  textLines(address, LEFT, addressY, 22, addressStyle);
  let y = Math.max(299, addressY + (address.length - 1) * 22 + 38);

  // Four figures
  const cardWidth = (WIDTH - 3 * 16.6) / 4;
  model.cards.forEach((card, i) => {
    const x = LEFT + i * (cardWidth + 16.6);
    let size = 31.5;
    while (widthOf(card.value, { size, font: "bold" }) > cardWidth - 46) size -= 1;
    box(x, y + 0.8, cardWidth, 124, 16, { stroke: COLORS.line });
    text(card.label.toUpperCase(), x + 23, y + 33, LABEL);
    text(card.value, x + 23, y + 77, { size, font: "bold" });
    text(card.detail, x + 23, y + 101, { ...DETAIL, size: 14.9 });
  });

  // Settlement
  y += 180;
  text(model.settlement.title.toUpperCase(), LEFT, y, SECTION);
  box(LEFT, y + 18, WIDTH, 92, 16, { fill: COLORS.accent });
  text(model.settlement.label, 104, y + 60, { size: 19.9, font: "semibold", color: COLORS.white });
  text(model.settlement.detail, 104, y + 84.5, { size: 13.5, color: COLORS.white });
  text(model.settlement.amount, 957, y + 66, {
    size: 26.4,
    font: "bold",
    color: COLORS.white,
    align: "right",
  });
  y += 110;

  // Tables; `edges` are the right edges of the number columns.
  const table = ({ title, head, rows, foot }, edges, { nameFont, lastFont }) => {
    const nameWidth = edges[0] - 100 - LEFT;
    const nameStyle = { ...CELL, font: nameFont };
    const drawHead = () => {
      text(head[0].toUpperCase(), LEFT, y + 42, HEAD);
      head.slice(1).forEach((label, i) =>
        text(label.toUpperCase(), edges[i], y + 42, right(HEAD)),
      );
      line(LEFT, RIGHT, y + 60, { width: 1.6 });
      y += 60;
    };
    const startPage = () => {
      canvas.addPage();
      y = NEXT_PAGE_TOP;
      drawHead();
    };

    const names = rows.map((row) => wrap(row[0], nameWidth, nameStyle));
    const heightOf = (i) => ROW + (names[i].length - 1) * 21;
    y += 54;
    // The heading never stands alone at the end of a page.
    if (y + 60 + (rows.length ? heightOf(0) : ROW) > CONTENT_BOTTOM) {
      canvas.addPage();
      y = NEXT_PAGE_TOP;
    }
    text(title.toUpperCase(), LEFT, y, SECTION);
    drawHead();

    if (!rows.length) {
      text(model.empty, LEFT, y + 30, { ...CELL, color: COLORS.muted });
      y += ROW;
      if (!foot) line(LEFT, RIGHT, y, { width: 1.6 });
    }
    rows.forEach((row, i) => {
      const last = i === rows.length - 1;
      // The last row and the total stay together.
      const needed = heightOf(i) + (last && foot ? ROW + 6 : 0);
      if (y + needed > CONTENT_BOTTOM) startPage();
      textLines(names[i], LEFT, y + 30, 21, nameStyle);
      row.slice(1).forEach((cell, c) =>
        text(cell, edges[c], y + 30, right({
          ...CELL,
          font: c === row.length - 2 ? lastFont : "regular",
        })),
      );
      y += heightOf(i);
      if (!(last && foot)) line(LEFT, RIGHT, y, { width: 1.6 });
    });
    if (foot) {
      line(LEFT, RIGHT, y + 2, { width: 2.4, color: COLORS.text });
      foot.forEach((cell, i) =>
        text(cell, i ? edges[i - 1] : LEFT, y + 33, {
          ...CELL,
          font: "semibold",
          align: i ? "right" : "left",
        }),
      );
      y += ROW + 6;
    }
  };
  table(model.counters, [549, 693, 837, RIGHT], { nameFont: "semibold", lastFont: "semibold" });
  table(model.products, [657, 819, RIGHT], { nameFont: "medium", lastFont: "regular" });

  return canvas.finish((page, pages) => {
    logo(LEFT, 70, 193);
    text(model.title, RIGHT, 85.5, { size: 15.6, font: "bold", align: "right" });
    text(model.date, RIGHT, 105.5, { size: 14.4, color: COLORS.muted, align: "right" });

    const small = { size: 12.8, color: COLORS.muted };
    line(LEFT, RIGHT, FOOTER_LINE, { width: 1.6 });
    text(FOOTER.company, LEFT, FOOTER_LINE + 51, { size: 15.2, font: "semibold" });
    text(t("PDF_PAGE_OF", model.lang, { page, pages }), PAGE_WIDTH / 2, FOOTER_LINE + 51, {
      ...small,
      align: "center",
    });
    text(FOOTER.site, RIGHT, FOOTER_LINE + 32, right(small));
    text(FOOTER.mail, RIGHT, FOOTER_LINE + 51, right(small));
  });
};

module.exports = { renderSalesReport };
