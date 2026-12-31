const test = require("node:test");
const assert = require("node:assert/strict");
const { buildReceiptModel } = require("../../PdfServices/receiptModel");
const { renderReceipt } = require("../../PdfServices/receiptPdf");

// The order on the client's design page.
const order = (o = {}) => ({
  _id: "6b1a788ccc0cee48d6637d4d",
  tokenNumber: 55,
  isSelfPickup: true,
  language: "de",
  timezone: "Europe/Zurich",
  createdAt: new Date("2026-12-10T14:31:00Z"),
  totalAmount: 29,
  platformFees: 2.55,
  finalAmount: 31.55,
  items: [
    {
      itemId: "a",
      itemName: "Sweet Potato Fries",
      itemPrice: 9,
      quantity: 1,
      extras: [
        { name: "Extra Pepper", price: 0.5 },
        { name: "Extra Home Made Sauce", price: 1.5 },
      ],
    },
    { itemId: "a", itemName: "Sweet Potato Fries", itemPrice: 9, quantity: 1, note: "with sauce" },
  ],
  ...o,
});
const entity = { entityName: "FOX Cuisine Test", location: "Weg 1", zipcode: "8001", city: "Zürich" };
const build = (o, rest) =>
  buildReceiptModel({ order: order(o), entity, customerEmail: "gast@beispiel.ch", ...rest });
const column = (model, label) => model.columns.find((c) => c.label === label);

test("receipt in German, as designed", () => {
  const m = build();
  assert.equal(m.title, "Beleg");
  assert.equal(m.date, "10.12.2026");
  assert.equal(m.address, "Weg 1 · 8001 Zürich");
  assert.deepEqual(m.times, [{ label: "Bestellt am", value: "10.12.2026 um 15:31 Uhr" }]);
  assert.deepEqual(m.columns, [
    { label: "Bestellnummer", value: "55" },
    { label: "Abholung", value: "Selbstabholung", detail: null },
    { label: "Zahlung", value: "Online", detail: "via Wallee" },
    { label: "Kunde", value: "gast@beispiel.ch" },
  ]);
  assert.deepEqual(m.items[0], {
    quantity: "1×",
    name: "Sweet Potato Fries",
    amount: "CHF 9.00",
    extras: [
      { name: "+ Extra Pepper", amount: "CHF 0.50" },
      { name: "+ Extra Home Made Sauce", amount: "CHF 1.50" },
    ],
    note: null,
  });
  assert.equal(m.items[1].note, "Notiz: with sauce");
  assert.deepEqual(m.sums, [
    { label: "Zwischensumme", amount: "CHF 29.00" },
    { label: "Servicegebühr", amount: "CHF 2.55" },
  ]);
  assert.equal(m.total.amount, "CHF 31.55");
  assert.equal(m.paidVia.after, " · Zahlungsreferenz #6b1a788ccc0c");
});

test("receipt in English with the pickup time", () => {
  const m = build({ language: "en", completedAt: new Date("2026-12-10T14:37:00Z") });
  assert.deepEqual(m.times, [
    { label: "Ordered", value: "Dec 10, 2026 at 15:31" },
    { label: "Picked up", value: "Dec 10, 2026 at 15:37" },
  ]);
  assert.equal(m.items[1].note, "Note: with sauce");
  assert.equal(m.sums[0].label, "Sum of products");
  assert.equal(m.total.detail, "incl. MWST and charges");
});

test("order language wins, then the given one, then English", () => {
  assert.equal(build({ language: "de-CH" }, { language: "en" }).lang, "de");
  assert.equal(build({ language: undefined }, { language: "de" }).lang, "de");
  assert.equal(build({ language: undefined }).lang, "en");
  assert.equal(build({ language: "fr" }).lang, "en");
});

test("times: the order's timezone, else the venue's, else Zurich", () => {
  const time = (timezone, venue) =>
    build({ timezone }, { entity: { ...entity, timezone: venue } }).times[0].value;
  assert.match(time("Asia/Kolkata", "Europe/Zurich"), /20:01/);
  assert.match(time(undefined, "Asia/Kolkata"), /20:01/);
  assert.match(time("Not/AZone", undefined), /15:31/);
  assert.match(build({ createdAt: "2026-12-10T23:05:00Z" }).times[0].value, /^11\.12\.2026 um 00:05/);
});

test("pre-order shows its slot, with the day when it is another one", () => {
  const slot = (start, language = "de") =>
    column(build({ language, pickupSlotStart: new Date(start), pickupSlotLength: 30 }),
      language === "de" ? "Abholung" : "Pickup").detail;
  assert.equal(slot("2026-12-10T16:15:00Z"), "17:15–17:45 Uhr");
  assert.equal(slot("2026-12-10T16:15:00Z", "en"), "17:15–17:45");
  assert.equal(slot("2026-12-11T10:45:00Z"), "11.12.2026, 11:45–12:15 Uhr");
});

test("discount and quantities; amounts add up to the stored subtotal", () => {
  const m = build({
    discountAmount: 5,
    totalAmount: 22,
    finalAmount: 19.55,
    items: [{ itemName: "X", itemPrice: 9, quantity: 2, extras: [{ name: "E", price: 2 }] }],
  });
  assert.equal(m.items[0].amount, "CHF 18.00");
  assert.equal(m.items[0].extras[0].amount, "CHF 4.00");
  assert.deepEqual(m.sums[1], { label: "Rabatt", amount: "– CHF 5.00" });
  assert.equal(m.total.amount, "CHF 19.55");
});

test("old order: only what is known, name and price from the menu", () => {
  const m = buildReceiptModel({
    order: { _id: "x", tokenNumber: 1, createdAt: "2025-08-02T10:00:00Z", totalAmount: 13, finalAmount: 13, items: [{ itemId: "a", quantity: 2 }, { itemId: "gone" }] },
    entity: null,
    itemsById: { a: { itemName: "Müesli", price: 6.5 } },
  });
  assert.equal(m.times.length, 1);
  assert.deepEqual(m.columns.map((c) => c.label), ["Order number", "Payment"]);
  assert.equal(m.items[0].name, "Müesli");
  assert.equal(m.items[0].amount, "CHF 13.00");
  assert.equal(m.items[1].name, "–");
  assert.equal(m.sums.length, 1); // no fee, no discount
});

test("offline order: guest's countag, not the staff's address; not «paid»", () => {
  const m = build(
    { tokenNumber: undefined, internalNumber: "A-17", countrTag: "@guest", isSelfPickup: undefined },
    { mode: "Offline", customerEmail: "staff@venue.ch" },
  );
  assert.equal(column(m, "Bestellnummer").value, "A-17");
  assert.equal(column(m, "Zahlung").value, "Vor Ort");
  assert.equal(column(m, "Kunde").value, "@guest");
  assert.equal(m.total.label, "Total");
  assert.equal(m.paidVia, null);
});

test("notes print on one line, without emoji", () => {
  const m = build({ items: [{ itemName: "Käse", itemPrice: 1, quantity: 1, note: "ohne\nZwiebeln 🙏🏽 «bitte» $& 5" }] });
  assert.equal(m.items[0].note, "Notiz: ohne Zwiebeln «bitte» $& 5");
});

const pages = (pdf) => pdf.toString("latin1").match(/\/Type \/Page\b/g).length;

test("receipt PDF: one page as designed, more for a long order", async () => {
  const pdf = await renderReceipt(build());
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.equal(pages(pdf), 1);
  const line = order().items[0];
  assert.equal(pages(await renderReceipt(build({ items: Array(5).fill({ ...line, extras: [] }) }))), 1);
  assert.ok(pages(await renderReceipt(build({ items: Array(40).fill(line) }))) > 1);
  // One line longer than a page, and a word wider than its column.
  await renderReceipt(build({ items: [{ ...line, itemName: "W".repeat(300), extras: Array(80).fill(line.extras[0]) }] }));
});
