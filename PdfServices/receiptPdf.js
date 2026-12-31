// Draws a receipt (see receiptModel.js) as in the client's design.

const { createCanvas, COLORS, FOOTER } = require("./pdfDesign");
const { t } = require("../Utils/translator");

const LEFT = 85;
const RIGHT = 971;
const WIDTH = RIGHT - LEFT;
const NAME_X = 150;
const CONTENT_TOP = 214;
const CONTENT_BOTTOM = 1300;
const FOOTER_LINE = 1337;

const LABEL = { size: 17, spacing: 1.4, color: COLORS.muted };
const STYLE = {
  venue: { size: 42.4, font: "bold" },
  address: { size: 22.6, color: COLORS.muted },
  timeLabel: { size: 21.5, font: "semibold" },
  time: { size: 20.4 },
  value: { size: 22.6, font: "semibold" },
  detail: { size: 22.6 },
  quantity: { size: 23.3, font: "semibold", color: COLORS.accent },
  item: { size: 23.3 },
  extra: { size: 20.8, color: COLORS.muted },
  sum: { size: 23.7, color: "#3A3A3C" },
  meta: { size: 17.9, color: COLORS.muted },
};
const right = (style) => ({ ...style, align: "right" });

/** The receipt as blocks of { height, draw(y) }. `gap` (1 = as designed)
 * squeezes the space between them, so a slightly longer order stays on one
 * page. */
const layout = (canvas, model, gap) => {
  const { text, textLines, wrap, widthOf, line, box, tick } = canvas;
  const blocks = [];
  const add = (height, draw, options) => blocks.push({ height, draw, ...options });

  // Venue
  const venue = wrap(model.venue, WIDTH, STYLE.venue);
  const address = wrap(model.address, WIDTH, STYLE.address);
  const addressTop = venue.length * 50;
  add(addressTop + address.length * 28 + 42 * gap, (y) => {
    textLines(venue, LEFT, y + 39, 50, STYLE.venue);
    textLines(address, LEFT, y + addressTop + 27, 28, STYLE.address);
  });

  // Ordered (and picked up)
  add(110 + 46 * gap, (y) => {
    box(LEFT, y, WIDTH, 110, 24, { fill: COLORS.panel });
    const entry = ({ label, value }, x) => {
      tick(x + 21, y + 55);
      text(label, x + 61, y + 49, STYLE.timeLabel);
      text(value, x + 61, y + 78, STYLE.time);
    };
    const [ordered, pickedUp] = model.times;
    entry(ordered, 119);
    if (pickedUp) {
      const x = 937 - widthOf(pickedUp.value, STYLE.time) - 61;
      entry(pickedUp, x);
      line(180 + widthOf(ordered.value, STYLE.time) + 22, x - 22, y + 55, {
        width: 4,
        color: COLORS.text,
      });
    }
  });

  // Order number, pickup, payment, customer
  let x = LEFT;
  const columns = model.columns.map((column, i) => {
    const natural = Math.max(
      widthOf(column.label.toUpperCase(), LABEL),
      widthOf(column.value, STYLE.value),
      // A slot on another day takes two lines: the day, then the time.
      Math.min(widthOf(column.detail || "", STYLE.detail), 180),
    );
    // Room that the columns after this one need at least.
    const rest = (model.columns.length - 1 - i) * 170;
    const width = Math.min(natural + 1, RIGHT - x - rest);
    const placed = {
      x,
      label: column.label.toUpperCase(),
      value: wrap(column.value, width, STYLE.value),
      detail: wrap(column.detail || "", width, STYLE.detail),
    };
    x += width + 53;
    return placed;
  });
  const rows = Math.max(...columns.map((c) => c.value.length + c.detail.length));
  const columnsHeight = 97 + 32 * rows;
  add(columnsHeight + 39 * gap, (y) => {
    line(LEFT, RIGHT, y);
    for (const c of columns) {
      text(c.label, c.x, y + 50, LABEL);
      textLines(c.value, c.x, y + 89, 32, STYLE.value);
      textLines(c.detail, c.x, y + 89 + c.value.length * 32, 32, STYLE.detail);
    }
    line(LEFT, RIGHT, y + columnsHeight);
  });

  // Items
  add(14 + 28 * gap, (y) =>
    text(model.itemsTitle.toUpperCase(), LEFT, y + 14, LABEL),
  );
  for (const item of model.items) {
    const nameX = Math.max(NAME_X, LEFT + widthOf(item.quantity, STYLE.quantity) + 14);
    const priced = (name, amount, style) => ({
      style,
      amount,
      lines: wrap(name, RIGHT - nameX - widthOf(amount, style) - 30, style),
    });
    const parts = [
      priced(item.name, item.amount, STYLE.item),
      ...item.extras.map((e) => priced(e.name, e.amount, STYLE.extra)),
      item.note && priced(item.note, "", STYLE.extra),
    ].filter(Boolean);
    // A very long item continues on the next page, part by part.
    parts.forEach((part, i) => {
      const first = i === 0;
      const last = i === parts.length - 1;
      const leading = first ? 30 : 28.5;
      const height = part.lines.length * leading + (last ? 18.5 * gap : 0);
      add(
        height,
        (y) => {
          const baseline = y + (first ? 24 : 24.5);
          if (first) text(item.quantity, LEFT, baseline, STYLE.quantity);
          textLines(part.lines, nameX, baseline, leading, part.style);
          text(part.amount, RIGHT, baseline, right(part.style));
        },
        { keepWithNext: !last && parts.length < 15 },
      );
    });
  }

  // Sums, total and payment stay together on one page.
  const sumStep = 25 + 20.5 * gap;
  add(20 * gap + model.sums.length * sumStep + 18 * gap, (y) => {
    line(LEFT, RIGHT, y + 4);
    model.sums.forEach(({ label, amount }, i) => {
      const baseline = y + 4 + 20 * gap + 26 + i * sumStep;
      text(label, LEFT, baseline, STYLE.sum);
      text(amount, RIGHT, baseline, right(STYLE.sum));
    });
  }, { keepWithNext: true });

  add(129 + 28 * gap, (y) => {
    box(LEFT, y, WIDTH, 129, 22, { fill: COLORS.accent });
    text(model.total.label, 116, y + 60, { size: 27.8, font: "bold", color: COLORS.white });
    text(model.total.detail, 116, y + 92, { size: 18.2, color: COLORS.white });
    text(model.total.amount, 940, y + 66, {
      size: 35.4,
      font: "bold",
      color: COLORS.white,
      align: "right",
    });
  }, { keepWithNext: true });

  const bold = { ...STYLE.meta, font: "semibold", color: COLORS.text };
  add(model.paidVia ? 48 : 20, (y) => {
    let baseline = y + 19;
    if (model.paidVia) {
      const { before, bold: name, after } = model.paidVia;
      const nameX = LEFT + widthOf(before, STYLE.meta);
      text(before, LEFT, baseline, STYLE.meta);
      text(name, nameX, baseline, bold);
      text(after, nameX + widthOf(name, bold), baseline, STYLE.meta);
      baseline += 28;
    }
    text(model.orderId, LEFT, baseline, STYLE.meta);
  });
  return blocks;
};

const drawFrame = (canvas, model, page, pages) => {
  const { text, line, logo } = canvas;
  logo(LEFT, 84, 230);
  text(model.title, RIGHT, 106, { size: 22, font: "bold", align: "right" });
  text(model.date, RIGHT, 134, { size: 20.5, color: COLORS.muted, align: "right" });

  line(LEFT, RIGHT, FOOTER_LINE);
  text(model.thanks, LEFT, FOOTER_LINE + 50, { size: 21.4, font: "bold" });
  text(FOOTER.company, LEFT, FOOTER_LINE + 80, { size: 18.1, color: COLORS.muted });
  text(FOOTER.site, RIGHT, FOOTER_LINE + 54, right({ size: 18.1, color: COLORS.muted }));
  text(FOOTER.mail, RIGHT, FOOTER_LINE + 80, right({ size: 18.1, color: COLORS.muted }));
  if (pages > 1) {
    text(t("PDF_PAGE_OF", model.lang, { page, pages }), (LEFT + RIGHT) / 2, FOOTER_LINE + 80, {
      size: 18.1,
      color: COLORS.muted,
      align: "center",
    });
  }
};

/** @returns {Promise<Buffer>} the PDF */
const renderReceipt = (model) => {
  const canvas = createCanvas({ Title: `${model.title} ${model.venue}`.trim() });
  const room = CONTENT_BOTTOM - CONTENT_TOP;
  const total = (blocks) => blocks.reduce((sum, b) => sum + b.height, 0);

  let blocks = layout(canvas, model, 1);
  for (const gap of [0.8, 0.6, 0.45]) {
    if (total(blocks) <= room) break;
    blocks = layout(canvas, model, gap);
  }
  if (total(blocks) > room) blocks = layout(canvas, model, 1);

  let y = CONTENT_TOP;
  blocks.forEach((block, i) => {
    // The height up to the end of the group this block starts.
    let needed = block.height;
    for (let j = i; blocks[j].keepWithNext; j += 1) needed += blocks[j + 1].height;
    const startsGroup = i === 0 || !blocks[i - 1].keepWithNext;
    if (y + (startsGroup ? needed : block.height) > CONTENT_BOTTOM + 0.5) {
      canvas.addPage();
      y = CONTENT_TOP;
    }
    block.draw(y);
    y += block.height;
  });

  return canvas.finish((page, pages) => drawFrame(canvas, model, page, pages));
};

module.exports = { renderReceipt };
