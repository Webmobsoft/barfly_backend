const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSalesReportModel } = require("../../PdfServices/salesReportModel");
const { renderSalesReport } = require("../../PdfServices/salesReportPdf");
const { getZonedDateRange, formatDayRange } = require("../../PdfServices/pdfUtils");

const itemsById = {
  a: { itemName: "Daily Menu Pouletbrust", price: 24 },
  b: { itemName: "Sweet Potato Fries", price: 9 },
};
const build = (o = {}) =>
  buildSalesReportModel({
    orders: [],
    itemsById,
    countersById: { c1: { counterName: "Haupttheke" } },
    entity: { entityName: "FOX", location: "Weg 1", zipcode: "8001", city: "Zürich", walleeSpaceId: 102769 },
    ownerName: "Muster",
    fromDate: "2026-12-01",
    toDate: "2026-12-11",
    timeZone: "Europe/Zurich",
    language: "de",
    now: new Date("2026-12-11T12:00:00Z"),
    ...o,
  });

test("the design's figures: 22 orders in 11 days, 501.30", () => {
  const orders = Array.from({ length: 22 }, (_, i) => ({
    counterId: "c1",
    totalAmount: i ? 22.79 : 501.3 - 21 * 22.79,
    items: [{ itemId: i < 15 ? "a" : "b", quantity: 1 }],
  }));
  const m = build({ orders });
  assert.equal(m.period.value, "01.12. – 11.12.2026");
  assert.equal(m.period.detail, "11 Tage");
  assert.equal(m.account.detail, "Export 11.12.2026");
  assert.equal(m.address, "Muster · Weg 1 · 8001 Zürich");
  assert.deepEqual(m.cards.map((c) => c.value), ["22", "501.30", "22.79", "14.0"]);
  assert.deepEqual(m.counters.rows, [["Haupttheke", "22", "14.0", "22.79", "501.30"]]);
  assert.deepEqual(m.products.foot, ["Total brutto", "", "22", "423.00"]);
  const en = build({ orders, language: "en" });
  assert.equal(en.period.value, "Dec 1 – Dec 11, 2026");
  assert.equal(en.account.detail, "Exported Dec 11, 2026");
});

test("net is the stored totalAmount: no discount or fee; gross leaves out extras", () => {
  const m = build({
    orders: [{
      counterId: "c1", totalAmount: 26, discountAmount: 6, platformFees: 2.55, finalAmount: 22.55,
      items: [{ itemId: "a", itemPrice: 20, quantity: 1, extras: [{ price: 2 }] }],
    }],
  });
  assert.equal(m.settlement.amount, "CHF 26.00");
  assert.equal(m.products.foot[3], "24.00"); // today's menu price, as before
});

test("deleted product keeps the name and price it was sold with", () => {
  const m = build({
    orders: [{ totalAmount: 7, items: [{ itemId: "gone", itemName: "Früher", itemPrice: 3.5, quantity: 2 }] }],
  });
  assert.deepEqual(m.products.rows, [["Früher", "3.50", "2", "7.00"]]);
  assert.deepEqual(m.counters.rows, []); // no counter on the order
  assert.equal(m.cards[0].value, "1");
});

test("empty period, one day", () => {
  const m = build({ fromDate: "2026-12-11" });
  assert.equal(m.period.value, "11.12.2026");
  assert.equal(m.period.detail, "1 Tag");
  assert.deepEqual(m.cards.map((c) => c.value), ["0", "0.00", "0.00", "0.0"]);
});

test("dates from older apps, over New Year, and unreadable ones", () => {
  assert.equal(build({ fromDate: "28 Dez, 2025", toDate: "03 Jan, 2026" }).period.value, "28.12.2025 – 03.01.2026");
  const day = (year, month, d) => ({ year, month, day: d });
  assert.equal(formatDayRange(day(2025, 12, 28), day(2026, 1, 3), "en"), "Dec 28, 2025 – Jan 3, 2026");
  assert.equal(build({ fromDate: "?" }).period.value, "–");
  const { start, end } = getZonedDateRange("2026-12-01", "2026-12-11", "Europe/Zurich");
  assert.equal(start.toISOString(), "2026-11-30T23:00:00.000Z");
  assert.equal(end.toISOString(), "2026-12-11T22:59:59.999Z");
});

test("report PDF: empty on one page, many rows on several", async () => {
  const pages = (pdf) => pdf.toString("latin1").match(/\/Type \/Page\b/g).length;
  assert.equal(pages(await renderSalesReport(build())), 1);
  const orders = Array.from({ length: 60 }, (_, i) => ({
    counterId: `k${i}`, totalAmount: 5, items: [{ itemId: `i${i}`, itemName: `Gericht ${i}`, itemPrice: i, quantity: 1 }],
  }));
  assert.ok(pages(await renderSalesReport(build({ orders }))) > 2);
});
