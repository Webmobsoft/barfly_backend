const test = require("node:test");
const assert = require("node:assert/strict");

const { canDiscardAbortedOrder } = require("../../Utils/ordering/paymentAbort");

const PP = "Payment Processing";

test("abort: unpaid Wallee states discard the order", () => {
  for (const s of ["PENDING", "CREATE", "CONFIRMED", "confirmed"]) {
    assert.equal(
      canDiscardAbortedOrder({ orderStatus: PP, hasTransaction: true, walleeState: s }),
      true,
      s,
    );
  }
});

test("abort: money moving or settled keeps the order", () => {
  for (const s of ["PROCESSING", "AUTHORIZED", "COMPLETED", "FULFILL"]) {
    assert.equal(
      canDiscardAbortedOrder({ orderStatus: PP, hasTransaction: true, walleeState: s }),
      false,
      s,
    );
  }
});

test("abort: technically failed payment keeps its order (failed screen)", () => {
  for (const s of ["FAILED", "DECLINE", "VOIDED"]) {
    assert.equal(
      canDiscardAbortedOrder({ orderStatus: PP, hasTransaction: true, walleeState: s }),
      false,
      s,
    );
  }
});

test("abort: unknown state (lookup failed) keeps the order", () => {
  assert.equal(
    canDiscardAbortedOrder({ orderStatus: PP, hasTransaction: true, walleeState: null }),
    false,
  );
});

test("abort: no Wallee transaction yet → discard", () => {
  assert.equal(
    canDiscardAbortedOrder({ orderStatus: PP, hasTransaction: false, walleeState: null }),
    true,
  );
});

test("abort: only Payment Processing orders are ever discarded", () => {
  for (const status of ["Waiting", "In Process", "Ready", "Completed", "Cancelled", "Payment Failed"]) {
    assert.equal(
      canDiscardAbortedOrder({ orderStatus: status, hasTransaction: false, walleeState: null }),
      false,
      status,
    );
  }
});

const { discardedPaymentAction } = require("../../Utils/ordering/paymentAbort");

test("discarded order paid anyway: reserved money is voided", () => {
  assert.equal(discardedPaymentAction("AUTHORIZED"), "void");
});

test("discarded order paid anyway: captured money is refunded", () => {
  for (const s of ["COMPLETED", "FULFILL", "fulfill"]) {
    assert.equal(discardedPaymentAction(s), "refund", s);
  }
});

test("discarded order: nothing to give back when no money was taken", () => {
  for (const s of ["PENDING", "CONFIRMED", "PROCESSING", "FAILED", "DECLINE", "VOIDED", null, undefined]) {
    assert.equal(discardedPaymentAction(s), null, String(s));
  }
});
