const mongoose = require("mongoose");

const Schema = mongoose.Schema;

// An unpaid order discarded because the guest closed Wallee's payment sheet
// (POST /api/wallee/discard-aborted-order). The order itself is deleted; this
// record stays so that, should Wallee still complete that transaction later,
// the webhook knows the money belongs to no order and gives it back
// (void while AUTHORIZED, refund once captured).
const discardedPaymentSchema = new Schema(
  {
    orderId: { type: String, required: true, unique: true },
    walleeTransactionId: { type: Number, required: true, index: true },
    entityId: { type: Schema.Types.ObjectId },
    userId: { type: Schema.Types.ObjectId },
    // open: nothing to give back (yet) · voided / refunded: money returned.
    status: {
      type: String,
      enum: ["open", "voided", "refunded"],
      default: "open",
    },
    settledAt: { type: Date },
    lastError: { type: String },
  },
  { timestamps: true },
);

module.exports = mongoose.model("DiscardedPayment", discardedPaymentSchema);
