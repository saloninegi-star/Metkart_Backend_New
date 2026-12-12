const Setting = require("../Setting");

async function calculateRiderPayout(distanceKm) {
  const s = (await Setting.findOne()) || { baseFare: 20, perKmRate: 6 };
  return Math.round(s.baseFare + distanceKm * s.perKmRate);
}
module.exports = { calculateRiderPayout };