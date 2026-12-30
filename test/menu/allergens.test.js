const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeAllergens, ALLERGENS } = require("../../Utils/allergens");

test("allergens: 14 keys, every shape a form can send", () => {
  assert.equal(ALLERGENS.length, 14);
  assert.equal(normalizeAllergens(undefined), undefined);
  assert.deepEqual(normalizeAllergens([]), []);
  assert.deepEqual(normalizeAllergens(["milk", "gluten"]), ["gluten", "milk"]);
  assert.deepEqual(normalizeAllergens('["milk","eggs"]'), ["eggs", "milk"]);
  assert.deepEqual(normalizeAllergens("milk, Eggs ,milk"), ["eggs", "milk"]);
  assert.deepEqual(normalizeAllergens("milk"), ["milk"]);
  assert.deepEqual(normalizeAllergens(""), []);
  assert.deepEqual(normalizeAllergens(["milk", "plutonium"]), ["milk"]);
  assert.deepEqual(normalizeAllergens("[broken"), []);
});
