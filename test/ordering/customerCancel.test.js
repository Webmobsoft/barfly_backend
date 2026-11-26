const test = require("node:test");
const assert = require("node:assert/strict");

const {
  canCustomerCancel,
  customerCancelRefusal,
  CUSTOMER_CANCELLABLE_STATUSES,
  CUSTOMER_CANCEL_ERRORS,
} = require("../../Utils/ordering");
const { ORDER_STATUS } = require("../../Utils/globalConstants");

test("cancel: a waiting order can be cancelled by the guest", () => {
  assert.equal(canCustomerCancel(ORDER_STATUS.WAITING), true);
  assert.equal(customerCancelRefusal(ORDER_STATUS.WAITING), null);
  assert.deepEqual(CUSTOMER_CANCELLABLE_STATUSES, [ORDER_STATUS.WAITING]);
});

test("cancel: refused once the counter started (In Process or later)", () => {
  for (const s of [ORDER_STATUS.IN_PROGRESS, ORDER_STATUS.READY, ORDER_STATUS.COMPLETED]) {
    assert.equal(canCustomerCancel(s), false, s);
    assert.equal(customerCancelRefusal(s), CUSTOMER_CANCEL_ERRORS.TOO_LATE, s);
  }
  assert.equal(CUSTOMER_CANCEL_ERRORS.TOO_LATE, "ORDER_CANCEL_TOO_LATE");
});

test("cancel: cancelled, unpaid or missing orders are not found", () => {
  for (const s of [
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.PAYMENT_PROCESSING,
    ORDER_STATUS.PAYMENT_FAILED,
    undefined,
  ]) {
    assert.equal(canCustomerCancel(s), false, String(s));
    assert.equal(customerCancelRefusal(s), CUSTOMER_CANCEL_ERRORS.NOT_FOUND, String(s));
  }
});

test("cancel: both refusal codes have DE and EN texts", () => {
  const de = require("../../Assets/translation/de.json");
  const en = require("../../Assets/translation/en.json");
  for (const code of Object.values(CUSTOMER_CANCEL_ERRORS)) {
    assert.ok(de[code], `de ${code}`);
    assert.ok(en[code], `en ${code}`);
  }
});
