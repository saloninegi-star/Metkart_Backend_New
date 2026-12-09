const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const Product = require("../../vendor/products/product.model");

function ensureActiveUser(user) {
  if (!user) {
    throw new ApiError(401, "Verified user account not found");
  }
  if (user.deletedAt) {
    throw new ApiError(403, "User profile has been deleted");
  }
  if (user.status === "blocked") {
    throw new ApiError(403, "User account is blocked");
  }
}

function buildOrderReference(orderId) {
  const idStr = String(orderId?._id || orderId || "");
  if (!idStr) return null;
  return `#${idStr.slice(-6).toUpperCase()}`;
}

function resolveVendorDisplayName(vendor) {
  if (!vendor || typeof vendor !== "object" || vendor instanceof mongoose.Types.ObjectId) {
    return null;
  }
  const onboarding = vendor.onboardingData || {};
  return (
    vendor.restaurantDetails?.restaurantName ||
    vendor.shopkeeperDetails?.shopkeeperName ||
    vendor.shopkeeperDetails?.shopName ||
    vendor.mechanicDetails?.garageName ||
    vendor.scrapVendorDetails?.businessName ||
    onboarding.restaurantName ||
    onboarding.shopkeeperName ||
    onboarding.garageName ||
    onboarding.businessName ||
    vendor.ownerFullName ||
    vendor.fullName ||
    null
  );
}

async function resolveOrderVendorIds(order) {
  const vendorIdSet = new Set();

  for (const candidate of [order?.vendorId, order?.vendorActionBy]) {
    if (candidate) {
      vendorIdSet.add(String(candidate?._id || candidate));
    }
  }

  const productIds = (order?.productIds || [])
    .map((item) => item?._id || item)
    .filter((id) => mongoose.Types.ObjectId.isValid(id));

  if (productIds.length > 0) {
    const query = Product.find({ _id: { $in: productIds } });
    const products =
      typeof query?.select === "function" ? await query.select("vendorId") : await query;
    for (const product of products || []) {
      if (product?.vendorId) {
        vendorIdSet.add(String(product.vendorId?._id || product.vendorId));
      }
    }
  }

  return [...vendorIdSet];
}

module.exports = {
  ensureActiveUser,
  buildOrderReference,
  resolveVendorDisplayName,
  resolveOrderVendorIds,
};
