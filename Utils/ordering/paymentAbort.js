// Wallee aborted by the guest (1.0.3 client decision): when the guest closes
// Wallee's payment method selection, no ticket may remain — the unpaid
// "Payment Processing" order is discarded and the guest is back on the
// ready-to-pay screen.
//
// An order may only be discarded while Wallee has taken no money and none is
// on the way. PENDING / CREATE / CONFIRMED mean the guest never submitted a
// payment. PROCESSING, AUTHORIZED, COMPLETED, FULFILL mean money is (or may
// be) moving — the webhook will settle the order. FAILED / DECLINE / VOIDED
// are a technically failed payment, which keeps its order for the
// failed-payment screen.
const ABORTABLE_WALLEE_STATES = ["PENDING", "CREATE", "CONFIRMED"];

/**
 * @param {object} p
 * @param {string} p.orderStatus     the order's status
 * @param {boolean} p.hasTransaction the order has a Wallee transaction
 * @param {string|null} p.walleeState the transaction state, null when the
 *   lookup failed (then nothing is discarded — we cannot prove it is unpaid)
 */
const canDiscardAbortedOrder = ({ orderStatus, hasTransaction, walleeState }) => {
  if (orderStatus !== "Payment Processing") return false;
  // create-payment never reached Wallee: nothing can be paid for this order.
  if (!hasTransaction) return true;
  if (!walleeState) return false;
  return ABORTABLE_WALLEE_STATES.includes(String(walleeState).toUpperCase());
};

/**
 * What to do when Wallee reports a transaction whose order was discarded
 * (the guest aborted, then the payment went through after all — rare, but
 * the guest must not be charged for an order that no longer exists):
 * "void" while the money is only reserved (AUTHORIZED), "refund" once it is
 * captured (COMPLETED / FULFILL), null otherwise (nothing taken yet, or the
 * transaction already failed / was voided).
 */
const discardedPaymentAction = (walleeState) => {
  switch (String(walleeState || "").toUpperCase()) {
    case "AUTHORIZED":
      return "void";
    case "COMPLETED":
    case "FULFILL":
      return "refund";
    default:
      return null;
  }
};

module.exports = {
  canDiscardAbortedOrder,
  discardedPaymentAction,
  ABORTABLE_WALLEE_STATES,
};
