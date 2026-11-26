// Coordinates of a restaurant's address, so the guest app can list the
// nearest restaurants first (design 1.0.3, "Entdecken"). Uses the free
// OpenStreetMap geocoder (Nominatim: at most 1 request per second, with an
// identifying User-Agent). Looked up when the owner saves the address and by
// scripts/backfill-entity-geo.js; a failed lookup never blocks a save.

const EntityDetails = require("../Models/EntityDetails");

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "countr-backend/1.0 (+https://countr-plus.ch)";

// Some older restaurants have the text "undefined" / "null" saved as a value
// (e.g. country) — treat that as empty, else the lookup finds nothing.
const clean = (value) => {
  const text = typeof value === "string" ? value.trim() : "";
  return /^(undefined|null)$/i.test(text) ? "" : text;
};

// "Bahnhofstrasse 1, 8001 Zürich, Switzerland"
const addressQuery = (entity) => {
  const place = [clean(entity?.zipcode), clean(entity?.city)]
    .filter(Boolean)
    .join(" ");
  return [clean(entity?.location), place, clean(entity?.country)]
    .filter(Boolean)
    .join(", ");
};

const cityQuery = (entity) =>
  [[clean(entity?.zipcode), clean(entity?.city)].filter(Boolean).join(" "), clean(entity?.country)]
    .filter(Boolean)
    .join(", ");

// Nominatim allows at most 1 request per second. updateEntityGeo may send two
// back to back (address, then city fallback) and several owners can save at
// the same time, so every request waits for its turn in one queue.
const MIN_GAP_MS = 1100;
let turn = Promise.resolve();
const waitForTurn = () => {
  const mine = turn.then(() => new Promise((resolve) => setTimeout(resolve, MIN_GAP_MS)));
  const ready = turn;
  turn = mine;
  return ready;
};

const lookup = async (query) => {
  if (!query || typeof fetch !== "function") return null;
  await waitForTurn();
  const url = `${NOMINATIM_URL}?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "de,en" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const [hit] = await response.json();
  const lat = Number(hit?.lat);
  const lng = Number(hit?.lon);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

// Looks the address up again only when it changed. Falls back to the city
// when the street cannot be found.
const updateEntityGeo = async (entityId, { force = false } = {}) => {
  const entity = await EntityDetails.findById(entityId, {
    location: 1,
    zipcode: 1,
    city: 1,
    country: 1,
    geo: 1,
  }).lean();
  if (!entity) return null;
  const query = addressQuery(entity);
  if (!query) return null;
  if (!force && entity.geo?.query === query) return entity.geo;
  const point = (await lookup(query)) || (await lookup(cityQuery(entity)));
  const geo = { ...(point || {}), query, at: new Date() };
  await EntityDetails.updateOne({ _id: entityId }, { $set: { geo } });
  return geo;
};

// Fire and forget after an address change.
const refreshEntityGeo = (entityId) => {
  updateEntityGeo(entityId).catch((error) =>
    console.error(`Geocoding entity ${entityId} failed:`, error.message),
  );
};

// Great-circle distance in km.
const distanceKm = (a, b) => {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};

module.exports = {
  addressQuery,
  updateEntityGeo,
  refreshEntityGeo,
  distanceKm,
};
