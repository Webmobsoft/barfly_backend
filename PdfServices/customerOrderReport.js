const mongoose = require("mongoose");
const User = require("../Models/User");
const Order = require("../Models/Order");
const { ORDER_STATUS } = require("../Utils/globalConstants");
const EntityDetails = require("../Models/EntityDetails");
const CustomerOrderReport = require("../Models/CustomerOrderReport");
const ItemDetails = require("../Models/ItemDetails");
const {
  uploadBufferToS3,
  generatePresignedUrl,
} = require("../Controller/aws-service");
const { createMail } = require("../Utils/mailer");
const { buildReceiptModel } = require("./receiptModel");
const { renderReceipt } = require("./receiptPdf");

/** Menu entries for order lines saved without a name or price (offline
 * orders and orders from before the snapshots). */
const loadMissingItems = async (order) => {
  const ids = (order.items || [])
    .filter((line) => line.itemId && (!line.itemName || line.itemPrice == null))
    .map((line) => line.itemId._id || line.itemId);
  if (!ids.length) return {};
  try {
    const items = await ItemDetails.find(
      { _id: { $in: ids } },
      "itemName price"
    ).lean();
    return Object.fromEntries(items.map((item) => [String(item._id), item]));
  } catch (error) {
    console.error("Error fetching item details:", error);
    return {};
  }
};

/** The receipt PDF of one of the guest's own orders, for «Beleg teilen» in
 * the app. Null if the order is not theirs or was cancelled (a cancelled
 * order has no design; the app then builds its own). */
const buildOwnReceipt = async ({ orderId, userId, language }) => {
  if (!mongoose.isValidObjectId(orderId)) return null;
  const order = await Order.findOne({ _id: orderId, userId })
    .populate("counterId", "counterName")
    .lean();
  if (!order || order.status === ORDER_STATUS.CANCELLED) return null;
  const [user, entity, itemsById] = await Promise.all([
    User.findById(userId).select("email").lean(),
    EntityDetails.findById(order.entityId).lean(),
    loadMissingItems(order),
  ]);
  return renderReceipt(
    buildReceiptModel({
      // Shared in the language the app is set to now.
      order: { ...order, language: language || order.language },
      entity,
      customerEmail: user?.email,
      mode: "Online",
      language,
      itemsById,
    })
  );
};

/** Creates the receipt of an order, stores it and mails it to the account.
 * `language` is used when the order itself has none. Returns the PDF's URL. */
const genrateCustomerOrderReport = async (req) => {
  const { userId, entityId, orders, mode = "Online", language } = req;

  const [currentUser, entity, itemsById] = await Promise.all([
    User.findById(userId).select("email fullName").lean(),
    EntityDetails.findById(entityId).lean(),
    loadMissingItems(orders),
  ]);

  const pdfBuffer = await renderReceipt(
    buildReceiptModel({
      order: orders,
      entity,
      customerEmail: currentUser?.email,
      mode,
      language,
      itemsById,
    })
  );

  const filename = `order_report_${Date.now()}.pdf`;
  const fileKey = `orders/${userId}/${filename}`;

  try {
    const s3Upload = await uploadBufferToS3(pdfBuffer, fileKey);
    const signedUrl = generatePresignedUrl(fileKey);

    await CustomerOrderReport.create({
      userId,
      entityId,
      date: new Date(),
      filename,
      filePath: s3Upload.Location,
    });

    if (currentUser?.email) {
      try {
        await createMail({
          to: currentUser.email,
          subject: "Your Order Report",
          text: `Dear ${
            currentUser.fullName || "Customer"
          },\n\nPlease find your order report attached.\n\nThank you for using our service!\n\nBest regards,\ncountr App Team`,
          attachments: [
            {
              filename,
              content: pdfBuffer,
              contentType: "application/pdf",
            },
          ],
        });
      } catch (emailError) {
        console.error("Error sending order report email:", emailError.message);
      }
    }

    return signedUrl;
  } catch (uploadError) {
    console.error("S3 or DB error:", uploadError);
    throw uploadError;
  }
};

module.exports = { buildOwnReceipt, genrateCustomerOrderReport };
