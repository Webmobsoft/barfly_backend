const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeCountag,
  countagFormatError,
  countagNamePart,
  COUNTAG_MAX_LENGTH,
} = require("../../Utils/countag");

test("normalises like the app: trim, lower case, one leading @", () => {
  assert.equal(normalizeCountag("jez"), "@jez");
  assert.equal(normalizeCountag("  @Jez "), "@jez");
  assert.equal(normalizeCountag("@Anna.Weber"), "@anna.weber");
  assert.equal(normalizeCountag(""), "");
  assert.equal(normalizeCountag("@"), "");
  assert.equal(normalizeCountag(undefined), "");
});

test("format: letters, digits, dot, underscore, hyphen; max length", () => {
  assert.equal(countagFormatError("@jez"), null);
  assert.equal(countagFormatError("@anna.weber_89-x"), null);
  assert.equal(countagFormatError(""), "EMPTY");
  assert.equal(countagFormatError("@"), "EMPTY");
  assert.equal(countagFormatError("@anna weber"), "INVALID_CHARS");
  assert.equal(countagFormatError("@je@z"), "INVALID_CHARS");
  assert.equal(countagFormatError("@jöz"), "INVALID_CHARS");
  assert.equal(countagFormatError("@" + "a".repeat(COUNTAG_MAX_LENGTH)), null);
  assert.equal(countagFormatError("@" + "a".repeat(COUNTAG_MAX_LENGTH + 1)), "TOO_LONG");
});

test("suggestion name parts never produce an invalid tag", () => {
  assert.equal(countagNamePart("Anna Maria"), "annamaria");
  assert.equal(countagNamePart(undefined), "");
  // Umlauts / accents are transliterated, not dropped.
  assert.equal(countagNamePart("Müller"), "mueller");
  assert.equal(countagNamePart("Größe"), "groesse");
  assert.equal(countagNamePart("José Núñez"), "josenunez");
  const tag = `@${countagNamePart("Anna Maria")}.${countagNamePart("Weber")}`;
  assert.equal(countagFormatError(tag), null);
});
