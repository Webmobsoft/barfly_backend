const test = require("node:test");
const assert = require("node:assert/strict");

const { addressQuery, distanceKm } = require("../../Utils/geocode");

test("address for the geocoder: street, zip and city, country", () => {
  assert.equal(
    addressQuery({ location: " Bahnhofstrasse 1 ", zipcode: "8001", city: "Zürich", country: "Switzerland" }),
    "Bahnhofstrasse 1, 8001 Zürich, Switzerland",
  );
  assert.equal(addressQuery({ city: "Rapperswil SG" }), "Rapperswil SG");
  assert.equal(addressQuery({}), "");
});

test("distance in km between two points", () => {
  const zurich = { lat: 47.3769, lng: 8.5417 };
  const rapperswil = { lat: 47.2267, lng: 8.8184 };
  const km = distanceKm(zurich, rapperswil);
  assert.ok(km > 26 && km < 27, String(km));
  assert.equal(distanceKm(zurich, zurich), 0);
});

test("geocode: a saved 'undefined' / 'null' is left out of the address", () => {
  assert.equal(
    addressQuery({ location: "Sector 17", zipcode: "160062", city: "Chandigarh", country: "undefined" }),
    "Sector 17, 160062 Chandigarh",
  );
  assert.equal(addressQuery({ city: "Zürich", country: "null" }), "Zürich");
});
