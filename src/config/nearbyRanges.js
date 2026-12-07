/**
 * Allowed search ranges for nearby feature filters (e.g., nearby mechanics).
 * Add a new object here to expose an additional dropdown option automatically.
 */
const RAW_NEARBY_RANGES = [
  { id: "1-5", label: "1 - 5 km", minKm: 1, maxKm: 5 },
  { id: "1-10", label: "1 - 10 km", minKm: 1, maxKm: 10 },
  { id: "1-20", label: "1 - 20 km", minKm: 1, maxKm: 20 },
];

const NEARBY_RANGES = Object.freeze(
  RAW_NEARBY_RANGES.map((range) =>
    Object.freeze({
      id: range.id,
      label: range.label,
      minKm: range.minKm,
      maxKm: range.maxKm,
      minMeters: range.minKm * 1000,
      maxMeters: range.maxKm * 1000,
    })
  )
);

/**
 * Look up an allowed nearby range by ID (e.g. "1-5", "1-10", "1-20").
 * Returns the range object or null when invalid/not found.
 */
function getRangeById(id) {
  if (typeof id !== "string" || !id.trim()) {
    return null;
  }
  const normalizedId = id.trim();
  const match = NEARBY_RANGES.find((range) => range.id === normalizedId);
  return match ? { ...match } : null;
}

module.exports = {
  NEARBY_RANGES,
  getRangeById,
};
