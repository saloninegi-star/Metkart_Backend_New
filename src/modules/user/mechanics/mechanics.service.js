const Vendor = require("../../vendor/auth/vendorAuth.model");
const nearbyController = require("../../nearby/nearby.controller");
const ApiError = require("../../../utils/ApiError");
const { isValidCoordinates, mapLocationsWithinRange } = require("../../../utils/distance");

const COMPLETED_ONBOARDING_STATUSES = ["submitted", "under_review", "approved"];

function resolveUserCoordinates(user) {
  if (!user) {
    throw new ApiError(401, "Verified user account not found");
  }
  if (user.deletedAt) {
    throw new ApiError(403, "User profile has been deleted");
  }
  if (user.status === "blocked") {
    throw new ApiError(403, "User account is blocked");
  }

  const lat = user.location?.latitude;
  const lng = user.location?.longitude;

  if (lat === undefined || lat === null || lng === undefined || lng === null) {
    throw new ApiError(
      400,
      "User location is not available. Please update your location first."
    );
  }

  if (!isValidCoordinates(lat, lng)) {
    throw new ApiError(
      400,
      "Invalid user coordinates. Please update your location with valid latitude and longitude."
    );
  }

  return { latitude: lat, longitude: lng };
}

function resolveSelectedRange(rangeInput) {
  if (
    rangeInput === undefined ||
    rangeInput === null ||
    String(rangeInput).trim() === ""
  ) {
    throw new ApiError(
      400,
      "Nearby range is required. Please select a valid range from /api/nearby/ranges."
    );
  }

  const range = nearbyController.getRangeById(String(rangeInput));
  if (!range) {
    throw new ApiError(
      400,
      "Invalid nearby range. Please select a valid range from /api/nearby/ranges."
    );
  }

  return range;
}

function formatNearbyMechanic(vendor, distance) {
  const details = vendor.mechanicDetails || {};
  const onboarding = vendor.onboardingData || {};
  const loc = vendor.location || {};

  return {
    _id: String(vendor._id),
    businessName:
      details.garageName ||
      details.mechanicName ||
      onboarding.garageName ||
      onboarding.mechanicName ||
      null,
    name: vendor.ownerFullName || vendor.fullName || null,
    mobileNumber: vendor.mobileNumber || vendor.primaryContactNumber || null,
    location: {
      latitude: loc.latitude,
      longitude: loc.longitude,
      address: loc.address || loc.formattedAddress || "",
      city: loc.city || "",
      state: loc.state || "",
    },
    distance,
  };
}

async function fetchActiveMechanicVendors() {
  const query = Vendor.find({
    $or: [{ roleType: "mechanic" }, { onboardingType: "mechanic" }],
    status: "active",
    deletedAt: null,
    onboardingStatus: { $in: COMPLETED_ONBOARDING_STATUSES },
    "location.latitude": { $ne: null },
    "location.longitude": { $ne: null },
  });

  if (typeof query?.select === "function") {
    query.select(
      "_id ownerFullName fullName mobileNumber primaryContactNumber location mechanicDetails onboardingData roleType onboardingType onboardingStatus status deletedAt"
    );
  }
  if (typeof query?.lean === "function") {
    return query.lean();
  }
  return query;
}

function isEligibleMechanicVendor(vendor) {
  if (!vendor || vendor.deletedAt) return false;
  if (vendor.status !== "active") return false;
  const role = vendor.roleType || vendor.onboardingType;
  if (role !== "mechanic") return false;
  if (!COMPLETED_ONBOARDING_STATUSES.includes(vendor.onboardingStatus)) {
    return false;
  }
  return isValidCoordinates(vendor.location?.latitude, vendor.location?.longitude);
}

async function findNearbyMechanics({ user, rangeId }) {
  const userCoordinates = resolveUserCoordinates(user);
  const selectedRange = resolveSelectedRange(rangeId);

  const candidateVendors = await fetchActiveMechanicVendors();
  const eligibleVendors = (candidateVendors || []).filter(isEligibleMechanicVendor);

  const matched = mapLocationsWithinRange({
    origin: userCoordinates,
    items: eligibleVendors,
    getCoordinates: (vendor) => ({
      latitude: vendor.location?.latitude,
      longitude: vendor.location?.longitude,
    }),
    maxKm: selectedRange.maxKm,
  });

  const mechanics = matched.map(({ item, distance }) =>
    formatNearbyMechanic(item, distance)
  );

  return {
    selectedRange: selectedRange.maxKm,
    rangeId: selectedRange.id,
    rangeLabel: selectedRange.label,
    unit: "km",
    totalMechanics: mechanics.length,
    mechanics,
  };
}

module.exports = {
  COMPLETED_ONBOARDING_STATUSES,
  resolveUserCoordinates,
  resolveSelectedRange,
  formatNearbyMechanic,
  isEligibleMechanicVendor,
  findNearbyMechanics,
};
