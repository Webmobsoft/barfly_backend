// Looks up coordinates for every restaurant without them (1 request per
// second, Nominatim's limit). Needs DB_URI / DB_NAME like the server (on the
// testing server they live in the pm2 env of TEST_COUNTR). Run once after
// deploying:
//   node scripts/backfill-entity-geo.js           (missing only)
//   node scripts/backfill-entity-geo.js --all     (look every address up again)
try {
  require("dotenv").config();
} catch {
  /* env comes from the shell */
}
require("../db");
const mongoose = require("mongoose");
const EntityDetails = require("../Models/EntityDetails");
const { updateEntityGeo } = require("../Utils/geocode");

const all = process.argv.includes("--all");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const filter = all ? {} : { $or: [{ "geo.lat": { $exists: false } }, { geo: null }] };
  const entities = await EntityDetails.find(filter, { entityName: 1 }).lean();
  console.log(`${entities.length} restaurants to look up`);
  for (const entity of entities) {
    const geo = await updateEntityGeo(entity._id, { force: all });
    console.log(
      `${entity.entityName}: ${geo?.lat != null ? `${geo.lat}, ${geo.lng}` : "not found"} (${geo?.query || "no address"})`,
    );
    await wait(1100);
  }
  await mongoose.disconnect();
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
