const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const asyncHandler = require("../../../utils/async-handler");
const Vendor = require("../auth/vendorAuth.model");
const { DeliveryAssignment } = require("../../delivery/models");
const { decryptAesGcm } = require("../../delivery/lib/crypto");
const { deliveryEnv } = require("../../delivery/config/env");
const { signFileIdsMap } = require("../../delivery/lib/runtime");

const BUSINESS_NAME_FIELDS = {
  shopkeeper: "shopkeeperName",
  restaurant: "restaurantName",
  mechanic: "garageName",
  scrapVendor: "businessName",
};

const ALLOWED_AVAILABILITY_BODY_FIELDS = new Set([
  "isOnline",
  "status",
  "availabilityStatus",
  "vendorId",
]);

function normalizeStatusString(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "online" || normalized === "offline") {
    return normalized;
  }
  return null;
}

function resolveVendorAvailability(vendor) {
  const explicitStatus = normalizeStatusString(vendor?.availabilityStatus);
  const hasBooleanOnline = typeof vendor?.isOnline === "boolean";

  if (!explicitStatus && !hasBooleanOnline) {
    return {
      hasStoredAvailability: false,
      isOnline: false,
      availabilityStatus: "offline",
      availabilityUpdatedAt: vendor?.availabilityUpdatedAt ?? null,
    };
  }

  const isOnline = hasBooleanOnline
    ? vendor.isOnline
    : explicitStatus === "online";

  return {
    hasStoredAvailability: true,
    isOnline,
    availabilityStatus: isOnline ? "online" : "offline",
    availabilityUpdatedAt: vendor?.availabilityUpdatedAt ?? null,
  };
}

function formatAvailabilityData(vendor) {
  const availability = resolveVendorAvailability(vendor);
  return {
    vendorId: String(vendor._id),
    isOnline: availability.isOnline,
    availabilityStatus: availability.availabilityStatus,
    status: availability.availabilityStatus,
    availabilityUpdatedAt: availability.availabilityUpdatedAt,
  };
}

function parseAvailabilityInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Request body must be a JSON object");
  }

  const unknownFields = Object.keys(body).filter(
    (key) => !ALLOWED_AVAILABILITY_BODY_FIELDS.has(key)
  );
  if (unknownFields.length > 0) {
    throw new ApiError(
      400,
      `Unsupported availability fields: ${unknownFields.join(", ")}`
    );
  }

  const candidates = [];

  if (Object.hasOwn(body, "isOnline") && body.isOnline !== undefined) {
    if (typeof body.isOnline !== "boolean") {
      throw new ApiError(400, "isOnline must be a boolean");
    }
    candidates.push(body.isOnline);
  }

  for (const field of ["status", "availabilityStatus"]) {
    if (Object.hasOwn(body, field) && body[field] !== undefined) {
      const normalized = normalizeStatusString(body[field]);
      if (!normalized) {
        throw new ApiError(400, `${field} must be 'online' or 'offline'`);
      }
      candidates.push(normalized === "online");
    }
  }

  if (candidates.length === 0) {
    throw new ApiError(
      400,
      "Provide isOnline (boolean) or status ('online' | 'offline')"
    );
  }

  const resolvedOnline = candidates[0];
  if (candidates.some((value) => value !== resolvedOnline)) {
    throw new ApiError(400, "Conflicting online/offline status values provided");
  }

  return {
    isOnline: resolvedOnline,
    availabilityStatus: resolvedOnline ? "online" : "offline",
  };
}

exports.getDashboard = (req, res) => {
  const vendor = req.vendor;
  const form = vendor.onboardingData || {};
  const businessName = form[BUSINESS_NAME_FIELDS[vendor.onboardingType]] ?? null;
  const availability = resolveVendorAvailability(vendor);

  return res.status(200).json({
    success: true,
    data: {
      vendor: {
        vendorId: String(vendor._id),
        name: form.ownerFullName ?? vendor.ownerFullName ?? businessName ?? null,
        businessName,
        type: vendor.onboardingType ?? null,
        isVerified: vendor.onboardingStatus === "approved",
        availabilityStatus: availability.hasStoredAvailability
          ? availability.availabilityStatus
          : null,
      },
      availability: {
        isOnline: availability.isOnline,
        availabilityStatus: availability.availabilityStatus,
        status: availability.availabilityStatus,
        updatedAt: availability.availabilityUpdatedAt,
      },
      achievement: {
        title: "Special Achievement Unlock!",
        description:
          "Complete 20 scrap tasks to win a certificate and an exclusive Indore plant.",
        completed: 0,
        target: 20,
      },
      metrics: {
        todaysOrders: { count: 0 },
        pendingOrders: { count: 0 },
        earnings: { amount: 0, currency: "INR", monthlyChangePercent: 0 },
        wallet: { balance: 0, currency: "INR", leaderboardRank: null },
      },
      vendorHub: [
        { key: "food", label: "Food" },
        { key: "mechanic", label: "Mechanic" },
        { key: "scrap", label: "Scrap Booking" },
      ],
      recentActivity: [],
      notifications: [],
      ecoImpact: { carbonOffsetKg: 0, ecoPointsEarned: 0 },
      campaign: {
        title: "Summer Organic Drive",
        description:
          "Boost your visibility by opting into our zero-waste packaging program this summer.",
        actionLabel: "Learn More",
      },
    },
  });
};

exports.getAvailabilityStatus = (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Vendor availability status fetched successfully",
    data: formatAvailabilityData(req.vendor),
  });
};

exports.updateAvailabilityStatus = asyncHandler(async (req, res) => {
  const vendor = req.vendor;

  if (vendor.onboardingStatus === "blocked" || vendor.status === "blocked") {
    throw new ApiError(403, "Vendor account is blocked");
  }

  if (
    req.body?.vendorId !== undefined &&
    req.body?.vendorId !== null &&
    String(req.body.vendorId).trim() !== "" &&
    String(req.body.vendorId).trim() !== String(vendor._id)
  ) {
    throw new ApiError(403, "You can only update your own availability status");
  }

  const { isOnline, availabilityStatus } = parseAvailabilityInput(req.body);
  const updatedAt = new Date();

  let updatedVendor = vendor;
  if (typeof vendor.save === "function") {
    vendor.isOnline = isOnline;
    vendor.availabilityStatus = availabilityStatus;
    vendor.availabilityUpdatedAt = updatedAt;
    await vendor.save();
  } else {
    updatedVendor =
      (await Vendor.findByIdAndUpdate(
        vendor._id,
        {
          $set: {
            isOnline,
            availabilityStatus,
            availabilityUpdatedAt: updatedAt,
          },
        },
        { new: true }
      )) || {
        ...vendor,
        isOnline,
        availabilityStatus,
        availabilityUpdatedAt: updatedAt,
      };
  }

  return res.status(200).json({
    success: true,
    message: isOnline ? "Vendor is now online" : "Vendor is now offline",
    data: formatAvailabilityData(updatedVendor),
  });
});

exports.getOrderHandoverDetails = asyncHandler(async (req, res) => {
  const { assignmentId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(assignmentId)) {
    throw new ApiError(400, "A valid assignmentId is required");
  }

  const assignment = await DeliveryAssignment.findById(assignmentId).lean();
  if (!assignment) {
    throw new ApiError(404, "Delivery assignment not found");
  }
  if (!assignment.merchant?.vendorId || String(assignment.merchant.vendorId) !== String(req.vendor._id)) {
    throw new ApiError(403, "You are not authorized to access handover details for this order");
  }

  const vendorPickupPin = assignment.vendorPickupPinEnc
    ? decryptAesGcm(assignment.vendorPickupPinEnc, deliveryEnv.DATA_ENCRYPTION_KEY)
    : null;

  const signedProofs = await signFileIdsMap([
    assignment.pickupPhotoFileId,
    assignment.deliveryItemPhotoFileId,
    assignment.deliverySelfieFileId,
  ]);

  return res.status(200).json({
    success: true,
    data: {
      assignmentId: String(assignment._id),
      orderCode: assignment.orderCode,
      status: assignment.status,
      vendorPickupPin,
      pickupPinVerified: Boolean(assignment.pickupPinVerifiedAt),
      allowSubstitutions: Boolean(assignment.allowSubstitutions),
      items: assignment.items || [],
      proofs: {
        pickupPhoto: assignment.pickupPhotoFileId
          ? signedProofs.get(String(assignment.pickupPhotoFileId)) || null
          : null,
        deliveryItemPhoto: assignment.deliveryItemPhotoFileId
          ? signedProofs.get(String(assignment.deliveryItemPhotoFileId)) || null
          : null,
        deliverySelfie: assignment.deliverySelfieFileId
          ? signedProofs.get(String(assignment.deliverySelfieFileId)) || null
          : null,
      },
    },
  });
});
