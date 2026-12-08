const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const asyncHandler = require("../../../utils/async-handler");
const Order = require("../orders/order.model");
const Product = require("../../vendor/products/product.model");
const UserComplaint = require("./complaint.model");

const { COMPLAINT_STATUSES } = UserComplaint;

const COMPLAINT_POPULATE = [
  { path: "userId", select: "fullName email mobileNumber currentAddress" },
  {
    path: "orderId",
    select: "status productIds collectibleAmount paymentMode deliveryStatus createdAt",
  },
  {
    path: "vendorId",
    select:
      "ownerFullName fullName roleType onboardingType restaurantDetails shopkeeperDetails mechanicDetails scrapVendorDetails onboardingData",
  },
];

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

function formatComplaint(complaint) {
  const doc =
    typeof complaint?.toObject === "function" ? complaint.toObject() : { ...complaint };

  const rawOrder = doc.orderId;
  const orderIdValue = String(rawOrder?._id || rawOrder || "");
  const orderDetails =
    rawOrder && typeof rawOrder === "object" && rawOrder.status !== undefined
      ? {
          _id: orderIdValue,
          orderReference: buildOrderReference(orderIdValue),
          status: rawOrder.status,
          productIds: rawOrder.productIds || [],
          collectibleAmount: rawOrder.collectibleAmount ?? 0,
          paymentMode: rawOrder.paymentMode || null,
          deliveryStatus: rawOrder.deliveryStatus || null,
          createdAt: rawOrder.createdAt || null,
        }
      : null;

  const rawUser = doc.userId;
  const userIdValue = String(rawUser?._id || rawUser || "");
  const userDetails =
    rawUser && typeof rawUser === "object" && (rawUser.fullName || rawUser.email)
      ? {
          _id: userIdValue,
          fullName: rawUser.fullName || null,
          currentAddress: rawUser.currentAddress || null,
        }
      : null;

  const rawVendor = doc.vendorId;
  const vendorIdValue = rawVendor ? String(rawVendor?._id || rawVendor) : null;
  const vendorDetails =
    rawVendor && typeof rawVendor === "object" && resolveVendorDisplayName(rawVendor)
      ? {
          _id: vendorIdValue,
          name: resolveVendorDisplayName(rawVendor),
        }
      : null;

  return {
    id: String(doc._id),
    _id: String(doc._id),
    order_id: orderIdValue,
    orderId: orderIdValue,
    orderReference: buildOrderReference(orderIdValue),
    userId: userIdValue,
    vendorId: vendorIdValue,
    vendorIds: (doc.vendorIds || []).map((id) => String(id?._id || id)),
    title: doc.title,
    category: doc.category || "general",
    description: doc.description,
    status: doc.status || "open",
    resolutionNote: doc.resolutionNote ?? null,
    resolvedBy: doc.resolvedBy ? String(doc.resolvedBy) : null,
    resolvedAt: doc.resolvedAt ?? null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
    ...(orderDetails ? { order: orderDetails } : {}),
    ...(userDetails ? { user: userDetails } : {}),
    ...(vendorDetails ? { vendor: vendorDetails } : {}),
  };
}

async function resolveOrderVendorIds(order) {
  const vendorIdSet = new Set();

  for (const candidate of [order.vendorId, order.vendorActionBy]) {
    if (candidate) {
      vendorIdSet.add(String(candidate?._id || candidate));
    }
  }

  const productIds = (order.productIds || [])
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

function parseListFilters(query) {
  const filters = {};

  if (query?.status !== undefined && query.status !== "") {
    const normalized = String(query.status).trim().toLowerCase();
    if (!COMPLAINT_STATUSES.includes(normalized)) {
      throw new ApiError(
        400,
        `Invalid status. Allowed values: ${COMPLAINT_STATUSES.join(", ")}`
      );
    }
    filters.status = normalized;
  }

  const orderFilter = query?.order_id ?? query?.orderId;
  if (orderFilter !== undefined && orderFilter !== "") {
    if (!mongoose.Types.ObjectId.isValid(orderFilter)) {
      throw new ApiError(400, "A valid order_id is required");
    }
    filters.orderId = orderFilter;
  }

  return filters;
}

async function executeComplaintListQuery(queryFilter) {
  let builder = UserComplaint.find(queryFilter);
  if (typeof builder?.sort === "function") {
    builder = builder.sort({ createdAt: -1 });
  }
  if (typeof builder?.populate === "function") {
    builder = builder.populate(COMPLAINT_POPULATE);
  }
  return (await builder) || [];
}

async function buildVendorMonthlySummary(vendorId, vendorComplaints) {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  let totalOrdersThisMonth = 0;
  try {
    const prodQuery = Product.find({ vendorId });
    const vendorProducts =
      typeof prodQuery?.select === "function"
        ? await prodQuery.select("_id")
        : await prodQuery;
    const productIds = (vendorProducts || []).map((p) => p._id);

    const orderQuery = {
      createdAt: { $gte: startOfMonth },
      $or: [
        { vendorId },
        { vendorActionBy: vendorId },
        ...(productIds.length > 0 ? [{ productIds: { $in: productIds } }] : []),
      ],
    };
    totalOrdersThisMonth = await Order.countDocuments(orderQuery);
  } catch {
    totalOrdersThisMonth = 0;
  }

  const complainedOrdersThisMonth = new Set(
    (vendorComplaints || [])
      .filter((c) => c.createdAt && new Date(c.createdAt) >= startOfMonth)
      .map((c) => String(c.orderId?._id || c.orderId))
  ).size;

  const complaintFreePercent =
    totalOrdersThisMonth <= 0
      ? 100
      : Number(
          Math.max(
            0,
            ((totalOrdersThisMonth - complainedOrdersThisMonth) / totalOrdersThisMonth) * 100
          ).toFixed(1)
        );

  const openCount = (vendorComplaints || []).filter((c) =>
    ["open", "in_review"].includes(c.status || "open")
  ).length;
  const resolvedCount = (vendorComplaints || []).filter(
    (c) => c.status === "resolved"
  ).length;

  return {
    totalOrdersThisMonth,
    complainedOrdersThisMonth,
    complaintFreePercent,
    openCount,
    resolvedCount,
  };
}

/**
 * @desc    Create a complaint against an order belonging to the authenticated user
 * @route   POST /api/user/complaints
 */
const createComplaint = asyncHandler(async (req, res) => {
  ensureActiveUser(req.user);

  const body = req.body || {};
  const rawUserId = body.userId ?? body.user_id;
  if (
    rawUserId !== undefined &&
    rawUserId !== null &&
    String(rawUserId).trim() !== "" &&
    String(rawUserId).trim() !== String(req.user._id)
  ) {
    throw new ApiError(403, "You can only create complaints for your own account");
  }

  const orderId = body.order_id ?? body.orderId;
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new ApiError(400, "A valid order_id is required");
  }

  const rawTitle = body.title ?? body.subject ?? body.issueType ?? body.category;
  if (typeof rawTitle !== "string" || !rawTitle.trim()) {
    throw new ApiError(400, "Complaint title is required");
  }
  const title = rawTitle.trim();
  if (title.length > 160) {
    throw new ApiError(400, "Complaint title must be 160 characters or fewer");
  }

  const rawCategory = body.category ?? body.issueType;
  if (rawCategory !== undefined && rawCategory !== null && typeof rawCategory !== "string") {
    throw new ApiError(400, "Complaint category must be a string");
  }
  const category =
    typeof rawCategory === "string" && rawCategory.trim() ? rawCategory.trim() : "general";
  if (category.length > 80) {
    throw new ApiError(400, "Complaint category must be 80 characters or fewer");
  }

  const rawDescription =
    body.description ?? body.message ?? body.reason ?? body.details;
  if (typeof rawDescription !== "string" || !rawDescription.trim()) {
    throw new ApiError(400, "Complaint description is required");
  }
  const description = rawDescription.trim();
  if (description.length > 1000) {
    throw new ApiError(400, "Complaint description must be 1000 characters or fewer");
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  const orderUserId = String(order.userId?._id || order.userId);
  if (orderUserId !== String(req.user._id)) {
    throw new ApiError(403, "You can only complain about your own orders");
  }

  const existingActive = await UserComplaint.findOne({
    orderId,
    userId: req.user._id,
    status: { $in: ["open", "in_review"] },
  });
  if (existingActive) {
    throw new ApiError(409, "An active complaint already exists for this order");
  }

  const vendorIds = await resolveOrderVendorIds(order);
  const complaint = await UserComplaint.create({
    userId: req.user._id,
    orderId: order._id,
    vendorId: vendorIds[0] || null,
    vendorIds,
    title,
    category,
    description,
    status: "open",
  });

  if (typeof complaint?.populate === "function") {
    await complaint.populate(COMPLAINT_POPULATE);
  }

  return res.status(201).json({
    success: true,
    message: "Complaint submitted successfully",
    data: formatComplaint(complaint),
  });
});

/**
 * @desc    Fetch all complaints submitted by the authenticated user
 * @route   GET /api/user/complaints
 */
const getUserComplaints = asyncHandler(async (req, res) => {
  ensureActiveUser(req.user);

  const filters = parseListFilters(req.query);
  const complaints = await executeComplaintListQuery({
    userId: req.user._id,
    ...filters,
  });

  const formatted = complaints.map(formatComplaint);
  return res.status(200).json({
    success: true,
    count: formatted.length,
    data: formatted,
  });
});

/**
 * @desc    Fetch a single complaint submitted by the authenticated user
 * @route   GET /api/user/complaints/:complaintId
 */
const getUserComplaintById = asyncHandler(async (req, res) => {
  ensureActiveUser(req.user);

  const { complaintId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(complaintId)) {
    throw new ApiError(400, "A valid complaintId is required");
  }

  let query = UserComplaint.findOne({
    _id: complaintId,
    userId: req.user._id,
  });
  if (typeof query?.populate === "function") {
    query = query.populate(COMPLAINT_POPULATE);
  }
  const complaint = await query;
  if (!complaint) {
    throw new ApiError(404, "Complaint not found");
  }

  return res.status(200).json({
    success: true,
    data: formatComplaint(complaint),
  });
});

/**
 * @desc    Fetch all customer complaints for the authenticated vendor's orders
 * @route   GET /api/vendor/complaints
 */
const getVendorComplaints = asyncHandler(async (req, res) => {
  const vendorId = req.vendor?._id;
  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw new ApiError(400, "A valid vendorId is required");
  }

  const filters = parseListFilters(req.query);
  const vendorScope = {
    $or: [{ vendorIds: vendorId }, { vendorId }],
  };

  const allVendorComplaints = await executeComplaintListQuery(vendorScope);
  const filteredComplaints = allVendorComplaints.filter((complaint) => {
    if (filters.status && complaint.status !== filters.status) return false;
    if (
      filters.orderId &&
      String(complaint.orderId?._id || complaint.orderId) !== String(filters.orderId)
    ) {
      return false;
    }
    return true;
  });

  const summary = await buildVendorMonthlySummary(vendorId, allVendorComplaints);
  const formatted = filteredComplaints.map(formatComplaint);

  return res.status(200).json({
    success: true,
    count: formatted.length,
    summary,
    data: formatted,
  });
});

/**
 * @desc    Update complaint status / resolution note for a vendor's order
 * @route   PATCH /api/vendor/complaints/:complaintId/resolve
 */
const resolveVendorComplaint = asyncHandler(async (req, res) => {
  const vendorId = req.vendor?._id;
  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw new ApiError(400, "A valid vendorId is required");
  }

  const { complaintId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(complaintId)) {
    throw new ApiError(400, "A valid complaintId is required");
  }

  const body = req.body || {};
  const rawStatus = body.status !== undefined ? String(body.status).trim().toLowerCase() : "resolved";
  if (!["in_review", "resolved", "rejected"].includes(rawStatus)) {
    throw new ApiError(
      400,
      "status must be one of: in_review, resolved, rejected"
    );
  }

  const rawNote = body.resolutionNote ?? body.note;
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== "string") {
    throw new ApiError(400, "resolutionNote must be a string");
  }
  const resolutionNote =
    typeof rawNote === "string" && rawNote.trim() ? rawNote.trim() : null;
  if (resolutionNote && resolutionNote.length > 500) {
    throw new ApiError(400, "resolutionNote must be 500 characters or fewer");
  }

  const complaint = await UserComplaint.findOne({
    _id: complaintId,
    $or: [{ vendorIds: vendorId }, { vendorId }],
  });
  if (!complaint) {
    throw new ApiError(404, "Complaint not found");
  }

  complaint.status = rawStatus;
  if (resolutionNote !== null) {
    complaint.resolutionNote = resolutionNote;
  }
  complaint.resolvedBy = vendorId;
  complaint.resolvedAt =
    rawStatus === "resolved" || rawStatus === "rejected" ? new Date() : null;
  await complaint.save();

  if (typeof complaint?.populate === "function") {
    await complaint.populate(COMPLAINT_POPULATE);
  }

  return res.status(200).json({
    success: true,
    message: `Complaint marked as ${rawStatus}`,
    data: formatComplaint(complaint),
  });
});

module.exports = {
  createComplaint,
  getUserComplaints,
  getUserComplaintById,
  getVendorComplaints,
  resolveVendorComplaint,
};
