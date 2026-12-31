const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeAllergens, resolveAllergens, ALLERGENS } = require("../../Utils/allergens");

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

test("three cases: listed, none of the 14, no information", () => {
  const none = { allergens: [], allergenFree: true };
  const unknown = { allergens: [], allergenFree: false };
  const milk = { allergens: ["milk"], allergenFree: false };
  assert.deepEqual(resolveAllergens({}), unknown);
  assert.deepEqual(resolveAllergens({ allergens: "[]", allergenFree: "true" }), none);
  assert.deepEqual(resolveAllergens({ allergens: "[]", allergenFree: "false" }, none), unknown);
  // A listed allergen always wins.
  assert.deepEqual(resolveAllergens({ allergens: '["milk"]', allergenFree: "true" }), milk);
  assert.deepEqual(resolveAllergens({ allergens: '["milk"]' }, none), milk);
  // Nothing sent (e.g. only the price changed): unchanged.
  assert.deepEqual(resolveAllergens({}, none), none);
  assert.deepEqual(resolveAllergens({}, milk), milk);
  // An older app clears the list: no information, never «none».
  assert.deepEqual(resolveAllergens({ allergens: "[]" }, milk), unknown);
});
