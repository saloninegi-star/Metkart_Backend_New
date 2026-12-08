const Vendor = require("../../vendor/auth/vendorAuth.model");
const nearbyController = require("../../nearby/nearby.controller");
const ApiError = require("../../../utils/ApiError");
const { isValidCoordinates, mapLocationsWithinRange } = require("../../../utils/distance");

const COMPLETED_ONBOARDING_STATUSES = ["submitted", "under_review", "approved"];
const FILTER_ALIASES = {
  all: "all",
  nearest: "nearest",
  top_rated: "top_rated",
  toprated: "top_rated",
  rating: "top_rated",
  emergency: "emergency",
};

function resolveFilterOptions({ filter, sortBy, emergency }) {
  const rawFilter = filter !== undefined && filter !== "" ? String(filter).trim().toLowerCase() : null;
  const rawSort = sortBy !== undefined && sortBy !== "" ? String(sortBy).trim().toLowerCase() : null;

  let activeFilter = "all";
  if (rawFilter !== null) {
    if (!FILTER_ALIASES[rawFilter]) {
      throw new ApiError(
        400,
        "Invalid filter. Allowed values: all, top_rated, nearest, emergency"
      );
    }
    activeFilter = FILTER_ALIASES[rawFilter];
  } else if (rawSort !== null) {
    if (!FILTER_ALIASES[rawSort] || FILTER_ALIASES[rawSort] === "emergency") {
      throw new ApiError(400, "Invalid sortBy. Allowed values: nearest, top_rated");
    }
    activeFilter = FILTER_ALIASES[rawSort];
  }

  let emergencyOnly = activeFilter === "emergency";
  if (emergency !== undefined && emergency !== "") {
    const normalizedEmergency = String(emergency).trim().toLowerCase();
    if (normalizedEmergency === "true" || normalizedEmergency === "1") {
      emergencyOnly = true;
    } else if (normalizedEmergency === "false" || normalizedEmergency === "0") {
      emergencyOnly = false;
    } else {
      throw new ApiError(400, "emergency filter must be true or false");
    }
  }

  const sortMode =
    rawSort && FILTER_ALIASES[rawSort] === "top_rated"
      ? "top_rated"
      : activeFilter === "top_rated"
        ? "top_rated"
        : "nearest";

  return { activeFilter, emergencyOnly, sortMode };
}

function resolveMechanicSpecialties(details, onboarding) {
  const rawList = [
    ...(Array.isArray(details.servicesOffered) ? details.servicesOffered : []),
    ...(Array.isArray(details.serviceCategories) ? details.serviceCategories : []),
    ...(Array.isArray(onboarding.servicesOffered) ? onboarding.servicesOffered : []),
    ...(Array.isArray(onboarding.serviceCategories) ? onboarding.serviceCategories : []),
  ];

  const seen = new Set();
  const specialties = [];
  for (const entry of rawList) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    specialties.push(trimmed);
  }
  return specialties;
}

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

  const yearsExperience =
    typeof details.yearsExperience === "number"
      ? details.yearsExperience
      : typeof onboarding.yearsExperience === "number"
        ? onboarding.yearsExperience
        : 0;

  const serviceCharge =
    typeof details.serviceCharge === "number"
      ? details.serviceCharge
      : typeof onboarding.serviceCharge === "number"
        ? onboarding.serviceCharge
        : null;

  const emergencyAvailable = Boolean(
    details.emergencyAvailable ?? onboarding.emergencyAvailable ?? false
  );

  const rawRating = Number(details.rating?.average ?? 0);
  const rating =
    Number.isFinite(rawRating) && rawRating > 0
      ? Number(rawRating.toFixed(1))
      : 0;
  const reviewCount = Number(details.rating?.count ?? 0) || 0;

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
    photo: details.photos?.workshopFront || null,
    isVerified: vendor.onboardingStatus === "approved",
    serviceCharge,
    yearsExperience,
    experienceLabel: yearsExperience > 0 ? `${yearsExperience}+ years` : "0 years",
    emergencyAvailable,
    specialties: resolveMechanicSpecialties(details, onboarding),
    rating,
    reviewCount,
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

async function findNearbyMechanics({ user, rangeId, filter, sortBy, emergency }) {
  const userCoordinates = resolveUserCoordinates(user);
  const selectedRange = resolveSelectedRange(rangeId);
  const { activeFilter, emergencyOnly, sortMode } = resolveFilterOptions({
    filter,
    sortBy,
    emergency,
  });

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

  let mechanics = matched.map(({ item, distance }) =>
    formatNearbyMechanic(item, distance)
  );

  if (emergencyOnly) {
    mechanics = mechanics.filter((mechanic) => mechanic.emergencyAvailable);
  }

  if (sortMode === "top_rated") {
    mechanics.sort((a, b) => b.rating - a.rating || a.distance - b.distance);
  }

  return {
    selectedRange: selectedRange.maxKm,
    rangeId: selectedRange.id,
    rangeLabel: selectedRange.label,
    activeFilter,
    unit: "km",
    totalMechanics: mechanics.length,
    mechanics,
  };
}

module.exports = {
  COMPLETED_ONBOARDING_STATUSES,
  resolveFilterOptions,
  resolveUserCoordinates,
  resolveSelectedRange,
  formatNearbyMechanic,
  isEligibleMechanicVendor,
  findNearbyMechanics,
};
