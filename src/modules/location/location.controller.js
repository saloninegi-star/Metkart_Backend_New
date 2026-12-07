const ApiError = require("../../utils/ApiError");
const asyncHandler = require("../../utils/async-handler");

/**
 * @desc    Add or update the authenticated User's or Vendor's geographical location
 * @route   PUT /api/location
 * @route   PATCH /api/location
 */
const updateLocation = asyncHandler(async (req, res) => {
  const account = req.authEntity;
  const role = req.authRole;

  if (!account || !role) {
    throw new ApiError(401, "Authenticated user or vendor account is required");
  }

  // Prevent targeting another account via body identifiers
  for (const key of ["userId", "vendorId", "accountId"]) {
    if (
      req.body?.[key] !== undefined &&
      req.body?.[key] !== null &&
      String(req.body[key]).trim() !== "" &&
      String(req.body[key]) !== String(account._id)
    ) {
      throw new ApiError(403, "You can only update your own account location");
    }
  }

  const prevLocation =
    typeof account.location?.toObject === "function"
      ? account.location.toObject()
      : { ...(account.location || {}) };

  const incoming = req.validatedLocation;
  const updatedLocation = {
    ...prevLocation,
    latitude: incoming.latitude,
    longitude: incoming.longitude,
  };

  if (incoming.address !== undefined) {
    updatedLocation.address = incoming.address;
    if (role === "vendor") {
      updatedLocation.formattedAddress = incoming.address;
    }
  }
  if (incoming.city !== undefined) updatedLocation.city = incoming.city;
  if (incoming.state !== undefined) updatedLocation.state = incoming.state;
  if (incoming.pincode !== undefined) updatedLocation.pincode = incoming.pincode;

  account.location = updatedLocation;
  await account.save();

  const savedLocation =
    typeof account.location?.toObject === "function"
      ? account.location.toObject()
      : account.location;

  return res.status(200).json({
    success: true,
    message: "Location updated successfully",
    data: {
      latitude: savedLocation.latitude,
      longitude: savedLocation.longitude,
      address: savedLocation.address || savedLocation.formattedAddress || "",
      city: savedLocation.city || "",
      state: savedLocation.state || "",
      pincode: savedLocation.pincode || "",
    },
  });
});

module.exports = {
  updateLocation,
};
