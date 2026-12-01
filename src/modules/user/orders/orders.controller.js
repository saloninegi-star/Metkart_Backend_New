const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const asyncHandler = require("../../../utils/async-handler");
const Product = require("../../vendor/products/product.model");
const Order = require("./order.model");

const ORDER_DETAIL_POPULATE = [
  { path: "userId", select: "fullName email mobileNumber currentAddress" },
  {
    path: "productIds",
    select: "title category description weightVolume price images vendorId",
  },
];

const ORDER_DECISION_MAP = {
  accept: "accepted",
  accepted: "accepted",
  confirm: "accepted",
  confirmed: "accepted",
  1: "accepted",
  reject: "rejected",
  rejected: "rejected",
  decline: "rejected",
  declined: "rejected",
  cancel: "rejected",
  cancelled: "rejected",
  0: "rejected",
};

function parseOrderDecision(body) {
  const raw = body?.action ?? body?.decision ?? body?.status;
  const normalized =
    raw === undefined || raw === null ? "" : String(raw).trim().toLowerCase();
  return ORDER_DECISION_MAP[normalized] || null;
}

const createOrder = asyncHandler(async (req, res) => {
  const { userId, productIds } = req.body || {};

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, "A valid userId is required");
  }
  if (String(req.user._id) !== String(userId)) {
    throw new ApiError(403, "You can only create orders for your own account");
  }
  if (!Array.isArray(productIds) || productIds.length === 0) {
    throw new ApiError(400, "productIds must be a non-empty array");
  }
  if (productIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
    throw new ApiError(400, "Every productIds entry must be a valid product ID");
  }

  const normalizedProductIds = productIds.map(String);
  const uniqueProductIds = [...new Set(normalizedProductIds)];
  const products = await Product.find({
    _id: { $in: uniqueProductIds },
    status: "published",
  });

  if (
    products.length !== uniqueProductIds.length ||
    products.some((product) => product.availableQuantity < 1)
  ) {
    throw new ApiError(400, "One or more products are unavailable");
  }

  const order = await Order.create({
    userId: req.user._id,
    productIds: normalizedProductIds,
  });
  await order.populate([
    { path: "userId", select: "fullName email mobileNumber currentAddress" },
    {
      path: "productIds",
      select: "title category description weightVolume price images",
    },
  ]);

  return res.status(201).json({
    success: true,
    message: "Order created successfully",
    data: order,
  });
});

const getOrdersByUserId = asyncHandler(async (req, res) => {
  const { userId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, "A valid userId is required");
  }

  const orders = await Order.find({ userId })
    .sort({ createdAt: -1 })
    .populate(ORDER_DETAIL_POPULATE);

  return res.status(200).json({
    success: true,
    count: orders.length,
    data: orders,
  });
});

const getAllOrders = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.query;

  const query = {};
  if (status) {
    query.status = status;
  }

  const queryBuilder = Order.find(query)
    .sort({ createdAt: -1 })
    .populate(ORDER_DETAIL_POPULATE);

  if (page && limit) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const [total, orders] = await Promise.all([
      Order.countDocuments(query),
      queryBuilder.skip(skip).limit(limitNum),
    ]);

    return res.status(200).json({
      success: true,
      count: orders.length,
      total,
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum) || 1,
      },
      data: orders,
    });
  }

  const orders = await queryBuilder;

  return res.status(200).json({
    success: true,
    count: orders.length,
    data: orders,
  });
});

const getVendorOrders = asyncHandler(async (req, res) => {
  const vendorId = req.vendor?._id;

  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw new ApiError(400, "A valid vendorId is required");
  }

  const vendorProducts = await Product.find({ vendorId }).select("_id");
  const productIds = vendorProducts.map((p) => p._id);

  if (productIds.length === 0) {
    return res.status(200).json({
      success: true,
      count: 0,
      data: [],
    });
  }

  const orders = await Order.find({ productIds: { $in: productIds } })
    .sort({ createdAt: -1 })
    .populate(ORDER_DETAIL_POPULATE);

  return res.status(200).json({
    success: true,
    count: orders.length,
    data: orders,
  });
});

const respondToVendorOrder = asyncHandler(async (req, res) => {
  const vendorId = req.vendor?._id;
  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw new ApiError(400, "A valid vendorId is required");
  }

  const paramOrderId = req.params?.orderId;
  const bodyOrderId = req.body?.orderId;
  if (paramOrderId && bodyOrderId && String(paramOrderId) !== String(bodyOrderId)) {
    throw new ApiError(400, "orderId in URL params and request body must match");
  }

  const orderId = paramOrderId || bodyOrderId;
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new ApiError(400, "A valid orderId is required");
  }

  const userId = req.body?.userId ?? req.params?.userId;
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, "A valid userId is required");
  }

  const nextStatus = parseOrderDecision(req.body);
  if (!nextStatus) {
    throw new ApiError(400, "action (or status) must be accept or reject");
  }

  const rawReason = req.body?.rejectionReason ?? req.body?.reason;
  if (rawReason !== undefined && rawReason !== null && typeof rawReason !== "string") {
    throw new ApiError(400, "rejectionReason must be a string");
  }
  const normalizedReason =
    typeof rawReason === "string" ? rawReason.trim() : "";
  if (normalizedReason.length > 500) {
    throw new ApiError(400, "rejectionReason must be 500 characters or fewer");
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  const orderUserId = String(order.userId?._id || order.userId);
  if (orderUserId !== String(userId)) {
    throw new ApiError(400, "Order does not belong to the specified userId");
  }

  const orderProductIds = (order.productIds || []).map((item) => item?._id || item);
  const productQuery = Product.findOne({
    _id: { $in: orderProductIds },
    vendorId,
  });
  const ownsOrderProduct =
    typeof productQuery?.select === "function"
      ? await productQuery.select("_id")
      : await productQuery;

  if (!ownsOrderProduct) {
    throw new ApiError(403, "You are not authorized to respond to this order");
  }

  if (order.status !== "pending") {
    throw new ApiError(409, `Order has already been ${order.status}`);
  }

  order.status = nextStatus;
  order.vendorActionBy = vendorId;
  order.vendorRespondedAt = new Date();
  order.rejectionReason =
    nextStatus === "rejected" && normalizedReason ? normalizedReason : null;
  await order.save();

  if (typeof order.populate === "function") {
    await order.populate(ORDER_DETAIL_POPULATE);
  }

  return res.status(200).json({
    success: true,
    message:
      nextStatus === "accepted"
        ? "Order accepted successfully"
        : "Order rejected successfully",
    data: order,
  });
});

module.exports = {
  createOrder,
  getOrdersByUserId,
  getAllOrders,
  getVendorOrders,
  getOrdersByVendorId: getVendorOrders,
  respondToVendorOrder,
};
