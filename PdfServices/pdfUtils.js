const { RECEIPT_TIMEZONE } = require("../Utils/globalConstants");

// Validate a client-supplied IANA timezone. An invalid value would make
// toLocaleString/toLocaleDateString throw, so fall back to RECEIPT_TIMEZONE
// when it's missing or not a real timezone.
const resolveTimeZone = (tz) => {
  if (!tz) return RECEIPT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return RECEIPT_TIMEZONE;
  }
};

// Month-name lookup for the legacy "dd MMM, yyyy" format. Includes English and
// German abbreviations so a DE-localized client (e.g. "01 Mai, 2026") still
// parses — native `new Date()` rejects non-English month names.
const MONTH_INDEX = {
  jan: 1, feb: 2, mar: 3, "mär": 3, mrz: 3, apr: 4, may: 5, mai: 5,
  jun: 6, juni: 6, jul: 7, juli: 7, aug: 8, sep: 9, sept: 9, oct: 10,
  okt: 10, nov: 11, dec: 12, dez: 12,
};

// Extract calendar {year, month (1-12), day} from a date input, WITHOUT relying
// on the host timezone. Accepts ISO "yyyy-MM-dd", legacy "dd MMM, yyyy"
// (EN/DE), or a Date object. Returns null if it cannot be parsed.
const parseCalendarParts = (input) => {
  if (input instanceof Date && !isNaN(input.getTime())) {
    return { year: input.getFullYear(), month: input.getMonth() + 1, day: input.getDate() };
  }
  const s = String(input || "").trim();
  // ISO: yyyy-MM-dd (optionally with time) — split, no Date parsing needed
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return { year: +m[1], month: +m[2], day: +m[3] };
  // Legacy: "dd MMM, yyyy" / "d MMM yyyy" (EN or DE month names)
  m = s.match(/^(\d{1,2})\s+([A-Za-zäöüÄÖÜ.]+),?\s+(\d{4})$/);
  if (m) {
    const mo = MONTH_INDEX[m[2].toLowerCase().replace(/\.$/, "")];
    if (mo) return { year: +m[3], month: mo, day: +m[1] };
  }
  // Last resort: native parser (handles other locale-specific shapes)
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
  }
  return null;
};

// Offset (ms) of `timeZone` from UTC at the given instant — DST-aware.
const tzOffsetMs = (date, timeZone) => {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(date).map((x) => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUTC - date.getTime();
};

// UTC instant for the start (or end) of calendar day {year,month,day} in a
// timezone. The tz offset is computed on a whole-second reference (formatToParts
// has no millisecond precision), then the milliseconds are applied separately,
// so the boundary is exact. Day boundaries are never inside a DST gap.
const zonedBoundary = (parts, timeZone, endOfDay) => {
  const [h, mi, s, ms] = endOfDay ? [23, 59, 59, 999] : [0, 0, 0, 0];
  const ref = Date.UTC(parts.year, parts.month - 1, parts.day, h, mi, s, 0);
  const offset = tzOffsetMs(new Date(ref), timeZone);
  return new Date(ref + ms - offset);
};

// Build a UTC {start, end} query window for a calendar date range expressed in
// the client's timezone. Accepts ISO or legacy "dd MMM, yyyy" inputs. If a value
// can't be parsed, falls back to the old server-local day boundary so the report
// never breaks (backward compatible during rollout).
const getZonedDateRange = (fromDate, toDate, timeZone) => {
  const tz = resolveTimeZone(timeZone);
  const fromParts = parseCalendarParts(fromDate);
  const toParts = parseCalendarParts(toDate);

  let start;
  if (fromParts) {
    start = zonedBoundary(fromParts, tz, false);
  } else {
    start = new Date(fromDate);
    start.setHours(0, 0, 0, 0);
  }

  let end;
  if (toParts) {
    end = zonedBoundary(toParts, tz, true);
  } else {
    end = new Date(toDate);
    end.setHours(23, 59, 59, 999);
  }

  return { start, end, timeZone: tz };
};

// ── Text on receipts and reports, as in the client's design of 13 Dec 2026 ──

const PDF_LANGUAGES = ["de", "en"];

/** "de-CH" → "de"; anything we have no translation for → "en". */
const pdfLanguage = (language) => {
  const primary = String(language || "").toLowerCase().split(/[-_]/)[0];
  return PDF_LANGUAGES.includes(primary) ? primary : "en";
};

const MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const pad2 = (n) => String(n).padStart(2, "0");

/** Date and time parts of an instant in a timezone. */
const zonedParts = (instant, timeZone) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: resolveTimeZone(timeZone),
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: +parts.year,
    month: +parts.month,
    day: +parts.day,
    time: `${parts.hour}:${parts.minute}`,
  };
};

/** { year, month, day } → "10.12.2026" / "Dec 10, 2026". */
const formatDay = ({ year, month, day }, lang) =>
  lang === "de"
    ? `${pad2(day)}.${pad2(month)}.${year}`
    : `${MONTHS_EN[month - 1]} ${day}, ${year}`;

/** "10.12.2026 um 15:31 Uhr" / "Dec 10, 2026 at 15:31". */
const formatDayTime = (instant, timeZone, lang) => {
  const p = zonedParts(instant, timeZone);
  return lang === "de"
    ? `${formatDay(p, lang)} um ${p.time} Uhr`
    : `${formatDay(p, lang)} at ${p.time}`;
};

/** "01.12. – 11.12.2026" / "Dec 1 – Dec 11, 2026"; the first year is only
 * written when it differs. */
const formatDayRange = (from, to, lang) => {
  const last = formatDay(to, lang);
  const first = formatDay(from, lang);
  if (first === last) return last;
  if (from.year !== to.year) return `${first} – ${last}`;
  return lang === "de"
    ? `${pad2(from.day)}.${pad2(from.month)}. – ${last}`
    : `${MONTHS_EN[from.month - 1]} ${from.day} – ${last}`;
};

/** Calendar days from `from` to `to`, both counted. */
const countDays = (from, to) =>
  Math.round(
    (Date.UTC(to.year, to.month - 1, to.day) -
      Date.UTC(from.year, from.month - 1, from.day)) /
      86400000,
  ) + 1;

const money = (amount) => (Number(amount) || 0).toFixed(2);

/** One line of printable text: no line breaks, and no emoji, which the PDF
 * font cannot draw. */
const cleanText = (value) =>
  String(value ?? "")
    .normalize("NFC")
    .replace(/[\p{Emoji_Presentation}\u{1F000}-\u{1FAFF}\u200D\uFE0E\uFE0F]/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();

/** "Street 1 · 8001 Zürich", without the parts that are missing. */
const addressLine = (entity) =>
  [
    [entity?.location, entity?.buildingName],
    [entity?.zipcode, entity?.city],
  ]
    .map((parts) => parts.map(cleanText).filter(Boolean).join(" "))
    .filter(Boolean)
    .join(" · ");

module.exports = {
  resolveTimeZone,
  parseCalendarParts,
  getZonedDateRange,
  pdfLanguage,
  zonedParts,
  formatDay,
  formatDayTime,
  formatDayRange,
  countDays,
  money,
  cleanText,
  addressLine,
};
