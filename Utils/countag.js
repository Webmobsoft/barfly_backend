// Countag (user handle, stored as `countrTag`, e.g. "@jez") — the one place
// for its normalisation and format rules, shared by registration and the live
// availability check of the 1.0.3 «Konto erstellen» screen (design sheet 02).

const COUNTAG_MAX_LENGTH = 30; // without the leading "@"
// Letters, digits, dot, underscore, hyphen — what the generated suggestions
// ("@vorname.nachname") and the app's input filter use. No spaces, no second "@".
const COUNTAG_PATTERN = /^[a-z0-9._-]+$/;

/** "  @Jez " / "jez" -> "@jez"; empty input -> "". Mirrors the app (trim, lower, "@"). */
function normalizeCountag(raw) {
  const value = String(raw == null ? "" : raw).trim().toLowerCase();
  const handle = value.startsWith("@") ? value.slice(1) : value;
  return handle ? `@${handle}` : "";
}

/**
 * Format check of an already normalised tag.
 * Returns null when valid, otherwise "EMPTY" | "TOO_LONG" | "INVALID_CHARS".
 */
function countagFormatError(tag) {
  const handle = (tag || "").startsWith("@") ? tag.slice(1) : tag || "";
  if (!handle) return "EMPTY";
  if (handle.length > COUNTAG_MAX_LENGTH) return "TOO_LONG";
  if (!COUNTAG_PATTERN.test(handle)) return "INVALID_CHARS";
  return null;
}

/** Name part for generated suggestions: lower case, spaces and odd chars removed. */
function countagNamePart(name) {
  return String(name || "")
    .toLowerCase()
    // Transliterate first so "Müller" becomes "mueller", not "mller", and
    // accents are dropped ("José" -> "jose"); only then remove the rest.
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]/g, "");
}

module.exports = {
  COUNTAG_MAX_LENGTH,
  normalizeCountag,
  countagFormatError,
  countagNamePart,
};
