const EARTH_RADIUS_KM = 6371;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/**
 * Validate numeric geographical coordinates.
 * Requires finite numbers within [-90, 90] for latitude and [-180, 180] for longitude.
 */
function isValidCoordinates(latitude, longitude) {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * Calculate great-circle distance in kilometers between two GPS points using the Haversine formula.
 * Returns null if either coordinate pair is missing or invalid.
 */
function calculateHaversineKm(lat1, lng1, lat2, lng2) {
  if (!isValidCoordinates(lat1, lng1) || !isValidCoordinates(lat2, lng2)) {
    return null;
  }

  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(2));
}

/**
 * Map an origin coordinate pair against target items, filter by maxKm (inclusive),
 * and sort results by shortest distance first.
 */
function mapLocationsWithinRange({ origin, items, getCoordinates, maxKm }) {
  if (!origin || !isValidCoordinates(origin.latitude, origin.longitude)) {
    return [];
  }

  const mapped = [];
  for (const item of items || []) {
    const coords = getCoordinates(item);
    if (!coords) continue;

    const distance = calculateHaversineKm(
      origin.latitude,
      origin.longitude,
      coords.latitude,
      coords.longitude
    );
    if (distance === null || distance > maxKm) {
      continue;
    }

    mapped.push({ item, distance });
  }

  mapped.sort((a, b) => a.distance - b.distance);
  return mapped;
}

module.exports = {
  EARTH_RADIUS_KM,
  isValidCoordinates,
  calculateHaversineKm,
  mapLocationsWithinRange,
};
