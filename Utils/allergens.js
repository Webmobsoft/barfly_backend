// The 14 allergens that must be declared in Switzerland and the EU, stored on
// a menu item as fixed keys (client mockup 13 Dec 2026: «Enthält 5 Allergene»).
const ALLERGENS = [
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "peanuts",
  "soy",
  "milk",
  "nuts",
  "celery",
  "mustard",
  "sesame",
  "sulphites",
  "lupin",
  "molluscs",
];

/**
 * Multipart forms send arrays in several shapes: an array (allergens[]), a
 * JSON string ('["milk"]') or a comma list ("milk,eggs"). Unknown keys and
 * duplicates are dropped; the result keeps the official order.
 * @returns {string[]|undefined} undefined when nothing was sent (= unchanged)
 */
const normalizeAllergens = (raw) => {
  if (raw === undefined || raw === null) return undefined;
  let values = raw;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (text.startsWith("[")) {
      try {
        values = JSON.parse(text);
      } catch (_) {
        values = [];
      }
    } else {
      values = text ? text.split(",") : [];
    }
  }
  if (!Array.isArray(values)) values = [values];
  const wanted = new Set(
    values.map((value) => String(value).trim().toLowerCase()).filter(Boolean),
  );
  return ALLERGENS.filter((key) => wanted.has(key));
};

module.exports = { ALLERGENS, normalizeAllergens };
