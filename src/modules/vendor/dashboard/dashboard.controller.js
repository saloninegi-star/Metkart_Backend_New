const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const asyncHandler = require("../../../utils/async-handler");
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

exports.getDashboard = (req, res) => {
  const vendor = req.vendor;
  const form = vendor.onboardingData || {};
  const businessName = form[BUSINESS_NAME_FIELDS[vendor.onboardingType]] ?? null;

  return res.status(200).json({
    success: true,
    data: {
      vendor: {
        vendorId: String(vendor._id),
        name: form.ownerFullName ?? businessName ?? null,
        businessName,
        type: vendor.onboardingType ?? null,
        isVerified: vendor.onboardingStatus === "approved",
        availabilityStatus: null,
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
