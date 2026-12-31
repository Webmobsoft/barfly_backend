// When a guest is due a reminder push. Pure rules; sent by Utils/orderReminders.js.

const { ORDER_STATUS } = require("../globalConstants");

const MINUTE = 60 * 1000;
const READY_AFTER = 5 * MINUTE;
const SLOT_BEFORE = 15 * MINUTE;
// After an outage a late reminder would state a wrong time: skip it.
const GRACE = 5 * MINUTE;

/** Which reminder is due for an order now: "ready", "slot" or null. */
const dueReminder = (order, now) => {
  const at = now.getTime();
  const slot = order.pickupSlotStart ? order.pickupSlotStart.getTime() : null;

  const early = order.status === ORDER_STATUS.READY && slot && at < slot;
  if (order.status === ORDER_STATUS.READY && !early) {
    if (!order.readyAt || order.readyReminderAt) return null;
    // Ready before the booked slot: the guest is not late yet, so the five
    // minutes count from the start of the slot.
    const since = Math.max(order.readyAt.getTime(), slot ?? 0);
    const waited = at - since;
    return waited >= READY_AFTER && waited < READY_AFTER + GRACE ? "ready" : null;
  }

  // Also when the order is ready before its slot starts.
  if (!early && ![ORDER_STATUS.WAITING, ORDER_STATUS.IN_PROGRESS].includes(order.status)) {
    return null;
  }
  if (!slot || order.slotReminderAt) return null;
  // Ordered less than 15 minutes ahead: the guest has only just chosen it.
  if (order.createdAt.getTime() > slot - SLOT_BEFORE) return null;
  const left = slot - at;
  return left <= SLOT_BEFORE && left > SLOT_BEFORE - GRACE ? "slot" : null;
};

module.exports = { READY_AFTER, SLOT_BEFORE, dueReminder };
