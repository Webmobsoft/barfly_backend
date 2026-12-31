const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Weekday at the venue, 0 = Monday … 6 = Sunday (as in Counter.openingHours). */
const venueWeekday = (now, timeZone) =>
  DAY_NAMES.indexOf(
    new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone }).format(now),
  );

/** The week of a counter for the guest's «Öffnungszeiten» sheet: seven days,
 * each with its pickup times in order; an empty list means closed. */
const guestOpeningHours = (openingHours) =>
  DAY_NAMES.map((_, day) => {
    const entry = (openingHours || []).find((d) => d.day === day);
    const blocks = entry?.enabled ? entry.blocks || [] : [];
    return {
      day,
      times: blocks
        .map((b) => ({ from: b.pickupFrom, to: b.pickupTo }))
        .sort((a, b) => a.from.localeCompare(b.from)),
    };
  });

/** One entry per dish of a counter. Copies of a dish may carry the id of the
 * counter they were copied from, so that id must not be part of the key
 * (client feedback 3: «Items displayed twice»). */
const uniqueDishes = (items) => {
  const seen = new Set();
  return items.filter((item) => {
    const key = String(item.itemName).trim().toLowerCase();
    return !seen.has(key) && seen.add(key);
  });
};

module.exports = { venueWeekday, guestOpeningHours, uniqueDishes };
