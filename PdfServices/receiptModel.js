// What a receipt says, as plain text: no database, no drawing.
// Drawn by receiptPdf.js, loaded and sent by customerOrderReport.js.

const { t } = require("../Utils/translator");
const {
  pdfLanguage,
  resolveTimeZone,
  zonedParts,
  formatDay,
  formatDayTime,
  money,
  cleanText,
  addressLine,
} = require("./pdfUtils");

const DEFAULT_SLOT_MINUTES = 15;

const toDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
};

/** The timezone the guest ordered in; the venue's when it is not known. */
const receiptTimeZone = (order, entity) => {
  const own = order.timezone;
  return own && resolveTimeZone(own) === own
    ? own
    : resolveTimeZone(entity?.timezone);
};

/** "12:15–12:30 Uhr", with the day in front when it is not the order's day. */
const slotText = (order, orderedAt, timeZone, lang) => {
  const start = toDate(order.pickupSlotStart);
  if (!start) return null;
  const minutes = Number(order.pickupSlotLength) || DEFAULT_SLOT_MINUTES;
  const from = zonedParts(start, timeZone);
  const to = zonedParts(new Date(start.getTime() + minutes * 60000), timeZone);
  const slot = t("PDF_SLOT", lang, { from: from.time, to: to.time });
  const day = formatDay(from, lang);
  return day === formatDay(zonedParts(orderedAt, timeZone), lang)
    ? slot
    : `${day}, ${slot}`;
};

const pickupColumn = (order, orderedAt, timeZone, lang) => {
  const value = order.isSelfPickup
    ? t("PDF_SELF_PICKUP", lang)
    : order.tableNo > 0
      ? t("PDF_TABLE", lang, { table: order.tableNo })
      : null;
  const slot = slotText(order, orderedAt, timeZone, lang);
  if (!value && !slot) return null;
  return {
    label: t("PDF_PICKUP", lang),
    value: value || slot,
    detail: value ? slot : null,
  };
};

/** Name and price as they were when ordering; the current menu entry only
 * for orders saved without them. */
const itemLines = (order, itemsById, lang) =>
  (order.items || []).map((line) => {
    const quantity = line.quantity || 1;
    const populated =
      line.itemId && typeof line.itemId === "object" && line.itemId.itemName
        ? line.itemId
        : null;
    const menuItem = populated || itemsById[String(line.itemId)];
    const note = cleanText(line.note);
    return {
      quantity: `${quantity}×`,
      name: cleanText(line.itemName || menuItem?.itemName) || "–",
      amount: `CHF ${money((line.itemPrice ?? menuItem?.price ?? 0) * quantity)}`,
      extras: (line.extras || []).map((extra) => ({
        name: `+ ${cleanText(extra.name)}`,
        amount: `CHF ${money((extra.price || 0) * quantity)}`,
      })),
      note: note ? `${t("PDF_NOTE", lang)}: ${note}` : null,
    };
  });

/**
 * @param order         Order or OfflineOrder (lean or document)
 * @param entity        EntityDetails of the venue
 * @param customerEmail address of the guest
 * @param mode          "Online" (paid with Wallee) or "Offline" (at the counter)
 * @param language      used when the order has none
 * @param itemsById     { itemId: { itemName, price } } for lines without a snapshot
 */
const buildReceiptModel = ({
  order,
  entity,
  customerEmail,
  mode = "Online",
  language,
  itemsById = {},
}) => {
  const lang = pdfLanguage(order.language || language);
  const timeZone = receiptTimeZone(order, entity);
  const orderedAt = toDate(order.createdAt) || new Date();
  const pickedUpAt = toDate(order.completedAt);
  const online = mode !== "Offline";
  const orderId = String(order._id || "");
  const orderNumber = cleanText(order.tokenNumber ?? order.internalNumber);
  // An offline order is entered by the staff: their address is not the guest's.
  const customer = cleanText(
    online ? customerEmail || order.countrTag : order.countrTag,
  );
  const discount = Number(order.discountAmount) || 0;
  const platformFees = Number(order.platformFees) || 0;
  const method = cleanText(order.paymentMethod);

  return {
    lang,
    title: t("PDF_RECEIPT", lang),
    date: formatDay(zonedParts(orderedAt, timeZone), lang),
    venue: cleanText(entity?.entityName),
    address: addressLine(entity),
    times: pickedUpAt
      ? [
          {
            label: t("PDF_ORDERED", lang),
            value: formatDayTime(orderedAt, timeZone, lang),
          },
          {
            label: t("PDF_PICKED_UP", lang),
            value: formatDayTime(pickedUpAt, timeZone, lang),
          },
        ]
      : [
          {
            label: t("PDF_ORDERED_ON", lang),
            value: formatDayTime(orderedAt, timeZone, lang),
          },
        ],
    columns: [
      orderNumber && { label: t("PDF_ORDER_NUMBER", lang), value: orderNumber },
      pickupColumn(order, orderedAt, timeZone, lang),
      online
        ? {
            label: t("PDF_PAYMENT", lang),
            value: t("PDF_ONLINE", lang),
            detail: t("PDF_VIA_WALLEE", lang),
          }
        : { label: t("PDF_PAYMENT", lang), value: t("PDF_ON_SITE", lang) },
      customer && { label: t("PDF_CUSTOMER", lang), value: customer },
    ].filter(Boolean),
    itemsTitle: t("PDF_YOUR_ORDER", lang),
    items: itemLines(order, itemsById, lang),
    sums: [
      {
        label: t("PDF_SUBTOTAL", lang),
        amount: `CHF ${money(order.totalAmount)}`,
      },
      discount > 0 && {
        label: t("PDF_DISCOUNT", lang),
        amount: `– CHF ${money(discount)}`,
      },
      platformFees > 0 && {
        label: t("PDF_SERVICE_FEE", lang),
        amount: `CHF ${money(platformFees)}`,
      },
    ].filter(Boolean),
    total: {
      label: t(online ? "PDF_TOTAL_PAID" : "PDF_TOTAL", lang),
      detail: t(online ? "PDF_INCL_VAT_AND_CHARGES" : "PDF_INCL_VAT", lang),
      amount: `CHF ${money(order.finalAmount)}`,
    },
    // The design's reference is the start of the order id, in both languages.
    paidVia: online
      ? {
          before: `${t("PDF_PAID_VIA", lang)} `,
          bold: "Wallee",
          after: `${method ? ` (${method})` : ""} · ${t("PDF_PAYMENT_REFERENCE", lang, { id: orderId.slice(0, 12) })}`,
        }
      : null,
    orderId: t("PDF_ORDER_ID", lang, { id: orderId }),
    thanks: t("PDF_THANKS", lang),
  };
};

module.exports = { buildReceiptModel };
