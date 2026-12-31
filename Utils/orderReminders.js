// Reminder pushes to the guest (client feedback 3, 9 Dec 2026):
//  - the order has been ready for 5 minutes and was not picked up;
//  - the booked pickup slot starts in 15 minutes.
// Run by the minute ticker. Each is sent once per order: the order is marked
// first, in one atomic step, and only the process that marked it sends.

const Order = require("../Models/Order");
const NotificationSettings = require("../Models/notificationSettings");
const { ORDER_STATUS } = require("./globalConstants");
const { t } = require("./translator");
const { sendFirebaseNotification } = require("./commonFunction");
const { READY_AFTER, SLOT_BEFORE, dueReminder } = require("./ordering/reminders");

/** @returns {Promise<{orderId: string, kind: string}[]>} the reminders sent */
const runOrderReminders = async ({
  now = new Date(),
  send = sendFirebaseNotification,
} = {}) => {
  const at = now.getTime();
  const orders = await Order.find(
    {
      $or: [
        {
          status: ORDER_STATUS.READY,
          readyAt: { $exists: true, $lte: new Date(at - READY_AFTER) },
          readyReminderAt: { $exists: false },
        },
        {
          status: { $in: [ORDER_STATUS.WAITING, ORDER_STATUS.IN_PROGRESS, ORDER_STATUS.READY] },
          pickupSlotStart: { $gt: now, $lte: new Date(at + SLOT_BEFORE) },
          slotReminderAt: { $exists: false },
        },
      ],
    },
    "status userId tokenNumber language createdAt readyAt pickupSlotStart readyReminderAt slotReminderAt",
  ).lean();

  const sent = [];
  for (const order of orders) {
    const kind = dueReminder(order, now);
    if (!kind || !order.userId) continue;
    const field = kind === "ready" ? "readyReminderAt" : "slotReminderAt";
    // Only if the status is still the same: picked up meanwhile = no reminder.
    const marked = await Order.updateOne(
      { _id: order._id, status: order.status, [field]: { $exists: false } },
      { $set: { [field]: now } },
      { timestamps: false },
    );
    if (!(marked.nModified ?? marked.modifiedCount)) continue;

    const settings = await NotificationSettings.findOne(
      { userId: order.userId },
      { isPushOn: 1 },
    ).lean();
    if (settings?.isPushOn === false) continue;

    const key = kind === "ready" ? "PUSH_READY_REMINDER" : "PUSH_SLOT_REMINDER";
    const orderNo = String(order.tokenNumber ?? "");
    const topic = `user_${order.userId}`;
    await send({
      topic,
      showNotification: true,
      alertSound: true,
      title: t(`${key}_TITLE`, order.language),
      body: t(`${key}_BODY`, order.language, { orderNo }),
      data: {
        orderId: String(order._id),
        orderNo,
        status: order.status,
        reminder: kind,
        action: "order_status_update",
        screen: "status",
        topic,
      },
    });
    sent.push({ orderId: String(order._id), kind });
  }
  return sent;
};

module.exports = { runOrderReminders };
