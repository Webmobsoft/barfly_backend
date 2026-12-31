const { ORDER_STATUS } = require("../Utils/globalConstants");
const Order = require("../Models/Order");
const Counter = require("../Models/Counter");
const EntityDetails = require("../Models/EntityDetails");
const {
  uploadBufferToS3,
  generatePresignedUrl,
} = require("../Controller/aws-service");
const SalesReport = require("../Models/SalesReport");
const ItemDetails = require("../Models/ItemDetails");
const { getLanguageFromRequest } = require("../Utils/translator");
const { getZonedDateRange } = require("./pdfUtils");
const { buildSalesReportModel } = require("./salesReportModel");
const { renderSalesReport } = require("./salesReportPdf");

const byId = (docs) =>
  Object.fromEntries(docs.map((doc) => [String(doc._id), doc]));

/** Sales report of the completed orders between two days: creates the PDF,
 * stores it and returns its URL. */
module.exports.ownerTrades = async (req) => {
  const {
    userId,
    entityId,
    query: { fromDate, toDate },
  } = req;

  // Client timezone (IANA) sent via header; used both to render report dates in
  // the owner's local time and to anchor the query window to the owner's
  // calendar days. Validated downstream (falls back to RECEIPT_TIMEZONE).
  const timeZone = req.headers?.["timezone"];

  // Build the UTC query window as midnight-to-midnight of the selected calendar
  // days IN the client's timezone (not the server's). Accepts ISO "yyyy-MM-dd"
  // or legacy "dd MMM, yyyy"; falls back to server-local boundaries if a date
  // can't be parsed, so it stays backward compatible during rollout.
  const { start, end } = getZonedDateRange(fromDate, toDate, timeZone);
  const safeIso = (d) => (d && !isNaN(d.getTime()) ? d.toISOString() : "Invalid Date");
  console.log("[ownerTrades] query window", {
    fromDate,
    toDate,
    timeZone,
    startUTC: safeIso(start),
    endUTC: safeIso(end),
  });

  const [entity, orders] = await Promise.all([
    EntityDetails.findOne({ userId })
      .populate({ path: "userId", select: "fullName", model: "User" })
      .lean(),
    Order.find({
      status: ORDER_STATUS.COMPLETED,
      entityId,
      createdAt: { $gte: start, $lte: end },
    }).lean(),
  ]);

  const counterIds = orders.map((o) => o.counterId).filter(Boolean);
  const itemIds = orders
    .flatMap((o) => (o.items || []).map((line) => line.itemId))
    .filter(Boolean);
  const [counters, items] = await Promise.all([
    Counter.find({ _id: { $in: counterIds }, entityId }, "counterName").lean(),
    ItemDetails.find({ _id: { $in: itemIds } }, "itemName price").lean(),
  ]);

  const pdfBuffer = await renderSalesReport(
    buildSalesReportModel({
      orders,
      countersById: byId(counters),
      itemsById: byId(items),
      entity,
      ownerName: entity?.userId?.fullName,
      fromDate,
      toDate,
      timeZone,
      language: getLanguageFromRequest(req),
    })
  );

  const safeName = (entity?.entityName || "entity")
    .replace(/[^a-zA-Z0-9]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  const filename = `Entity_${safeName}_${Date.now()}.pdf`;
  const fileKey = `reports/${userId}/${filename}`;

  try {
    const s3Upload = await uploadBufferToS3(pdfBuffer, fileKey);
    const signedUrl = await generatePresignedUrl(fileKey);

    await SalesReport.create({
      userId,
      entityId,
      fromDate,
      toDate,
      filename,
      filePath: s3Upload.Location,
    });

    return signedUrl;
  } catch (uploadError) {
    console.error("S3 or DB error:", uploadError);
    throw uploadError;
  }
};
