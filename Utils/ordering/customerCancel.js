// Guest cancellation (1.0.3, design sheet 9): a guest may cancel only while
// the order is still waiting. As soon as the counter has started it
// (In Process) — or anything later (Ready, Completed) — the app hides the
// «Bestellung stornieren» link and the backend must refuse the cancel.
const CUSTOMER_CANCELLABLE_STATUSES = ["Waiting"];
const CUSTOMER_CANCEL_TOO_LATE_STATUSES = ["In Process", "Ready", "Completed"];

const CUSTOMER_CANCEL_ERRORS = {
  TOO_LATE: "ORDER_CANCEL_TOO_LATE",
  NOT_FOUND: "ORDER_NOT_FOUND",
};

const canCustomerCancel = (status) =>
  CUSTOMER_CANCELLABLE_STATUSES.includes(status);

/**
 * Why a guest cancel of an order in [status] is refused, or null when it is
 * allowed. [status] is undefined when the guest has no such order.
 * The returned code doubles as the translation key.
 */
const customerCancelRefusal = (status) => {
  if (canCustomerCancel(status)) return null;
  if (CUSTOMER_CANCEL_TOO_LATE_STATUSES.includes(status)) {
    return CUSTOMER_CANCEL_ERRORS.TOO_LATE;
  }
  // Missing, already cancelled or never paid (Payment Processing / Failed).
  return CUSTOMER_CANCEL_ERRORS.NOT_FOUND;
};

module.exports = {
  CUSTOMER_CANCELLABLE_STATUSES,
  CUSTOMER_CANCEL_TOO_LATE_STATUSES,
  CUSTOMER_CANCEL_ERRORS,
  canCustomerCancel,
  customerCancelRefusal,
};
