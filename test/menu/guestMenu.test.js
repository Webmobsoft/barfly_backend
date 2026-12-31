const test = require("node:test");
const assert = require("node:assert/strict");
const { venueWeekday, guestOpeningHours, uniqueDishes } = require("../../Utils/guestMenu");

test("a dish whose copy keeps another counter's id is listed once", () => {
  const items = [
    { _id: 1, counterId: "a", itemName: "Sweet Potato Fries" },
    { _id: 2, counterId: "b", itemName: "Sweet Potato Fries " },
    { _id: 3, counterId: "a", itemName: "Daily Menu" },
  ];
  assert.deepEqual(uniqueDishes(items).map((i) => i._id), [1, 3]);
});

test("opening hours: seven days, sorted, disabled or missing = closed", () => {
  const block = (pickupFrom, pickupTo) => ({ pickupFrom, pickupTo, mode: "both" });
  const week = guestOpeningHours([
    { day: 5, enabled: true, blocks: [block("16:00", "23:00"), block("10:00", "14:00")] },
    { day: 6, enabled: false, blocks: [block("10:00", "14:00")] },
  ]);
  assert.equal(week.length, 7);
  assert.deepEqual(week[5].times, [{ from: "10:00", to: "14:00" }, { from: "16:00", to: "23:00" }]);
  assert.deepEqual([week[0].times, week[6].times], [[], []]);
  assert.deepEqual(guestOpeningHours(undefined)[3], { day: 3, times: [] });
});

test("today is the venue's day, not the server's", () => {
  const late = new Date("2026-12-31T23:30:00Z"); // Thursday in UTC, Friday in Zurich
  assert.equal(venueWeekday(late, "UTC"), 3);
  assert.equal(venueWeekday(late, "Europe/Zurich"), 4);
});
