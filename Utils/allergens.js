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

/**
 * The three cases an item can be in (client feedback 3, 9 Dec 2026):
 * allergens listed; `allergenFree` = the venue states that none of the 14 is
 * in it; neither = no information, the guest is asked to contact the venue.
 * A listed allergen always wins over `allergenFree`.
 * @param sent what the form sent; missing fields keep the current value
 * @param current the stored item, if there is one
 */
const resolveAllergens = (sent, current = {}) => {
  const allergens =
    normalizeAllergens(sent.allergens) ?? [...(current?.allergens ?? [])];
  const free =
    sent.allergenFree === undefined
      ? current?.allergenFree === true
      : String(sent.allergenFree) === "true";
  return { allergens, allergenFree: free && allergens.length === 0 };
};

module.exports = { ALLERGENS, normalizeAllergens, resolveAllergens };
