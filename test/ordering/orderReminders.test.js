const test = require("node:test");
const assert = require("node:assert/strict");
const { dueReminder } = require("../../Utils/ordering/reminders");

const now = new Date("2026-12-31T12:00:00Z");
const min = (m) => new Date(now.getTime() + m * 60000);
const ready = (o) => ({ status: "Ready", createdAt: min(-60), ...o });
const slot = (o) => ({ status: "Waiting", createdAt: min(-60), ...o });

test("ready reminder: after 5 minutes, once, not long after an outage", () => {
  assert.equal(dueReminder(ready({ readyAt: min(-4.9) }), now), null);
  assert.equal(dueReminder(ready({ readyAt: min(-5) }), now), "ready");
  assert.equal(dueReminder(ready({ readyAt: min(-6), readyReminderAt: min(-1) }), now), null);
  assert.equal(dueReminder(ready({ readyAt: min(-60) }), now), null);
  assert.equal(dueReminder(ready({}), now), null); // order from before this version
  assert.equal(dueReminder({ ...ready({ readyAt: min(-6) }), status: "Completed" }, now), null);
});

test("ready before the slot: the five minutes count from the slot", () => {
  assert.equal(dueReminder(ready({ readyAt: min(-10), pickupSlotStart: min(5) }), now), null);
  assert.equal(dueReminder(ready({ readyAt: min(-20), pickupSlotStart: min(-6) }), now), "ready");
});

test("slot reminder: 15 minutes before, once, not when ordered at the last minute", () => {
  assert.equal(dueReminder(slot({ pickupSlotStart: min(16) }), now), null);
  assert.equal(dueReminder(slot({ pickupSlotStart: min(15) }), now), "slot");
  assert.equal(dueReminder(slot({ pickupSlotStart: min(14.2) }), now), "slot");
  assert.equal(dueReminder(slot({ pickupSlotStart: min(9) }), now), null);
  assert.equal(dueReminder(slot({ pickupSlotStart: min(14), slotReminderAt: min(-1) }), now), null);
  assert.equal(dueReminder(slot({ pickupSlotStart: min(14), createdAt: min(-0.5) }), now), null);
  assert.equal(dueReminder({ ...slot({ pickupSlotStart: min(14) }), status: "Cancelled" }, now), null);
  assert.equal(dueReminder(slot({}), now), null);
});

test("slot reminder also when the order is ready before its slot", () => {
  assert.equal(dueReminder(ready({ readyAt: min(-10), pickupSlotStart: min(14) }), now), "slot");
  assert.equal(dueReminder(ready({ readyAt: min(-10), pickupSlotStart: min(14), slotReminderAt: min(-1) }), now), null);
  assert.equal(dueReminder(ready({ readyAt: min(-10), pickupSlotStart: min(16) }), now), null);
});
