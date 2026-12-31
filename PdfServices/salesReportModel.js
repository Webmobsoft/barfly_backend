// The figures and texts of the sales report: no database, no drawing.
// Drawn by salesReportPdf.js, loaded and stored by ownerTrades.js.

const { t } = require("../Utils/translator");
const {
  pdfLanguage,
  parseCalendarParts,
  zonedParts,
  formatDay,
  formatDayRange,
  countDays,
  money,
  cleanText,
  addressLine,
} = require("./pdfUtils");

/** Net sales as in every report so far: the sum of `totalAmount`, which is
 * products and extras before discount and without the service fee. */
const netSales = (orders) =>
  orders.reduce(
    (sum, { totalAmount }) =>
      typeof totalAmount === "number" && !isNaN(totalAmount)
        ? sum + totalAmount
        : sum,
    0,
  );

/** One entry per product: today's menu name and price (the price when
 * ordering if the product is gone) times the quantity, without extras. */
const productTotals = (orders, itemsById) => {
  const byId = {};
  for (const order of orders) {
    for (const line of order.items || []) {
      const id = line.itemId?.toString();
      if (!id) continue;
      byId[id] ||= {
        name: itemsById[id]?.itemName || line.itemName,
        price: itemsById[id]?.price ?? line.itemPrice ?? 0,
        quantity: 0,
      };
      byId[id].quantity += line.quantity || 1;
    }
  }
  return Object.values(byId)
    .map((entry) => ({ ...entry, total: entry.price * entry.quantity }))
    .sort((a, b) => b.total - a.total || b.quantity - a.quantity);
};

/**
 * @param orders       completed orders of the period
 * @param countersById { counterId: { counterName } }
 * @param itemsById    { itemId: { itemName, price } }
 * @param entity       EntityDetails; @param ownerName its account's full name
 * @param fromDate, toDate as sent by the app ("yyyy-MM-dd" or "dd MMM, yyyy")
 */
const buildSalesReportModel = ({
  orders,
  countersById = {},
  itemsById = {},
  entity,
  ownerName,
  fromDate,
  toDate,
  timeZone,
  language,
  now = new Date(),
}) => {
  const lang = pdfLanguage(language);
  const from = parseCalendarParts(fromDate);
  const to = parseCalendarParts(toDate);
  const days = from && to ? Math.max(0, countDays(from, to)) : 0;
  // Both days counted, as in the design (22 orders in 11 days = 14.0).
  const weeks = Math.max(1, days / 7);
  const exportDay = formatDay(zonedParts(now, timeZone), lang);

  const figures = (list) => {
    const total = netSales(list);
    return {
      orders: String(list.length),
      perWeek: (list.length / weeks).toFixed(1),
      orderValue: money(list.length ? total / list.length : 0),
      total: money(total),
    };
  };
  const all = figures(orders);

  const byCounter = new Map();
  for (const order of orders) {
    const id = order.counterId?.toString();
    if (!id) continue;
    if (!byCounter.has(id)) byCounter.set(id, []);
    byCounter.get(id).push(order);
  }

  const products = productTotals(orders, itemsById);
  const pieces = products.reduce((sum, p) => sum + p.quantity, 0);
  const gross = products.reduce((sum, p) => sum + p.total, 0);

  return {
    lang,
    title: t("PDF_REPORT", lang),
    date: exportDay,
    venue: cleanText(entity?.entityName),
    address: [cleanText(ownerName), addressLine(entity)]
      .filter(Boolean)
      .join(" · "),
    period: {
      label: t("PDF_PERIOD", lang),
      value: from && to ? formatDayRange(from, to, lang) : "–",
      detail: !days
        ? ""
        : days === 1
          ? t("PDF_DAY", lang)
          : t("PDF_DAYS", lang, { count: days }),
    },
    account: {
      label: t("PDF_WALLEE_ACCOUNT", lang),
      value: String(entity?.walleeSpaceId || "–"),
      detail: t("PDF_EXPORTED", lang, { date: exportDay }),
    },
    cards: [
      {
        label: t("PDF_ORDERS", lang),
        value: all.orders,
        detail:
          pieces === 1
            ? t("PDF_ITEM_COUNT_ONE", lang)
            : t("PDF_ITEM_COUNT", lang, { count: pieces }),
      },
      {
        label: t("PDF_NET_SALES", lang),
        value: all.total,
        detail: t("PDF_CHF_INCL_VAT", lang),
      },
      {
        label: t("PDF_AVG_ORDER_VALUE", lang),
        value: all.orderValue,
        detail: t("PDF_CHF_PER_ORDER", lang),
      },
      {
        label: t("PDF_AVG_PER_WEEK", lang),
        value: all.perWeek,
        detail: t("PDF_ORDERS_UNIT", lang),
      },
    ],
    settlement: {
      title: t("PDF_SETTLEMENT", lang),
      label: t("PDF_NET_SALES", lang),
      detail: t("PDF_INCL_VAT_AND_SERVICE_FEE", lang),
      amount: `CHF ${all.total}`,
    },
    counters: {
      title: t("PDF_BY_COUNTER", lang),
      head: [
        t("PDF_COUNTER", lang),
        t("PDF_ORDERS", lang),
        t("PDF_AVG_PER_WEEK", lang),
        t("PDF_AVG_ORDER_VALUE", lang),
        t("PDF_TOTAL_CHF", lang),
      ],
      rows: [...byCounter].map(([id, list]) => {
        const f = figures(list);
        return [
          cleanText(countersById[id]?.counterName) || "–",
          f.orders,
          f.perWeek,
          f.orderValue,
          f.total,
        ];
      }),
    },
    products: {
      title: t("PDF_ITEMS", lang),
      head: [
        t("PDF_ITEM_NAME", lang),
        t("PDF_ITEM_PRICE", lang),
        t("PDF_QUANTITY", lang),
        t("PDF_TOTAL_CHF", lang),
      ],
      rows: products.map((p) => [
        cleanText(p.name) || "–",
        money(p.price),
        String(p.quantity),
        money(p.total),
      ]),
      foot: [t("PDF_GROSS_TOTAL", lang), "", String(pieces), money(gross)],
    },
    empty: t("PDF_NO_ORDERS", lang),
  };
};

module.exports = { buildSalesReportModel };
