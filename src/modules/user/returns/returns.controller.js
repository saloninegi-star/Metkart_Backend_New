const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const asyncHandler = require("../../../utils/async-handler");
const uploadToCloudinary = require("../../../utils/uploadToCloudinary");
const Order = require("../orders/order.model");
const {
  ensureActiveUser,
  buildOrderReference,
  resolveVendorDisplayName,
  resolveOrderVendorIds,
} = require("../orders/orderVendor.helper");
const UserReturn = require("./return.model");
const { MAX_RETURN_IMAGES } = require("./return.upload.middleware");

const { RETURN_STATUSES } = UserReturn;

const RETURN_STORAGE_DIR = path.resolve(process.cwd(), "storage", "user-returns");
const MIME_TO_EXT = new Map([
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);

const RETURN_POPULATE = [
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

function hasCloudinaryConfig() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
}

function collectUploadedFiles(req) {
  if (!req.files) return [];
  const files = Array.isArray(req.files)
    ? req.files
    : Object.values(req.files).flat();
  if (files.length > MAX_RETURN_IMAGES) {
    throw new ApiError(400, `You can upload at most ${MAX_RETURN_IMAGES} return images`);
  }
  return files;
}

async function storeReturnImages(files, returnId) {
  if (!files.length) return [];

  if (hasCloudinaryConfig()) {
    const uploaded = await Promise.all(
      files.map((file) => uploadToCloudinary.upload(file.buffer, "metkart/order-returns"))
    );
    return uploaded.map((item, idx) => ({
      url: item.url,
      publicId: item.publicId || item.public_id || null,
      filename: null,
      path: null,
      mimeType: files[idx]?.mimetype || null,
      size: item.bytes ?? files[idx]?.size ?? null,
    }));
  }

  fs.mkdirSync(RETURN_STORAGE_DIR, { recursive: true });
  return files.map((file) => {
    const ext = MIME_TO_EXT.get((file.mimetype || "").toLowerCase()) || ".jpg";
    const filename = `${crypto.randomUUID()}${ext}`;
    const absolutePath = path.join(RETURN_STORAGE_DIR, filename);
    fs.writeFileSync(absolutePath, file.buffer);
    const relativePath = path.relative(process.cwd(), absolutePath).split(path.sep).join("/");
    return {
      url: `/api/user/returns/${returnId}/images/${encodeURIComponent(filename)}`,
      publicId: null,
      filename,
      path: relativePath,
      mimeType: file.mimetype || null,
      size: file.size ?? file.buffer?.length ?? null,
    };
  });
}

async function cleanupStoredImages(storedImages) {
  for (const item of storedImages || []) {
    if (item.publicId) {
      try {
        await uploadToCloudinary.deleteFromCloudinary(item.publicId);
      } catch {
        // Ignore cleanup failures
      }
    }
    if (item.path) {
      const resolved = path.resolve(item.path);
      if (resolved.startsWith(`${RETURN_STORAGE_DIR}${path.sep}`) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // Ignore cleanup failures
        }
      }
    }
  }
}

function formatReturnRequest(returnDoc) {
  const doc =
    typeof returnDoc?.toObject === "function" ? returnDoc.toObject() : { ...returnDoc };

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

  const images = (doc.images || []).map((img) => ({
    url: img.url,
    mimeType: img.mimeType || null,
    size: img.size ?? null,
  }));

  return {
    id: String(doc._id),
    _id: String(doc._id),
    orderId: orderIdValue,
    orderid: orderIdValue,
    orderReference: buildOrderReference(orderIdValue),
    userId: userIdValue,
    vendorId: vendorIdValue,
    vendorIds: (doc.vendorIds || []).map((id) => String(id?._id || id)),
    reason: doc.reason,
    image: doc.image ?? images[0]?.url ?? null,
    images,
    status: doc.status || "requested",
    vendorNote: doc.vendorNote ?? null,
    processedBy: doc.processedBy ? String(doc.processedBy) : null,
    processedAt: doc.processedAt ?? null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
    ...(orderDetails ? { order: orderDetails } : {}),
    ...(userDetails ? { user: userDetails } : {}),
    ...(vendorDetails ? { vendor: vendorDetails } : {}),
  };
}

function parseListFilters(query) {
  const filters = {};

  if (query?.status !== undefined && query.status !== "") {
    const normalized = String(query.status).trim().toLowerCase();
    if (!RETURN_STATUSES.includes(normalized)) {
      throw new ApiError(
        400,
        `Invalid status. Allowed values: ${RETURN_STATUSES.join(", ")}`
      );
    }
    filters.status = normalized;
  }

  const orderFilter = query?.orderId ?? query?.orderid ?? query?.order_id;
  if (orderFilter !== undefined && orderFilter !== "") {
    if (!mongoose.Types.ObjectId.isValid(orderFilter)) {
      throw new ApiError(400, "A valid orderId is required");
    }
    filters.orderId = orderFilter;
  }

  return filters;
}

async function executeReturnListQuery(queryFilter) {
  let builder = UserReturn.find(queryFilter);
  if (typeof builder?.sort === "function") {
    builder = builder.sort({ createdAt: -1 });
  }
  if (typeof builder?.populate === "function") {
    builder = builder.populate(RETURN_POPULATE);
  }
  return (await builder) || [];
}

/**
 * @desc    Submit a return request for an order (User Bearer token required; optional image)
 * @route   POST /api/user/returns
 */
const createReturnRequest = asyncHandler(async (req, res) => {
  ensureActiveUser(req.user);

  const body = req.body || {};
  const rawUserId = body.userId ?? body.user_id;
  if (
    rawUserId !== undefined &&
    rawUserId !== null &&
    String(rawUserId).trim() !== "" &&
    String(rawUserId).trim() !== String(req.user._id)
  ) {
    throw new ApiError(403, "You can only submit return requests for your own account");
  }

  const rawOrderId = body.orderId ?? body.orderid ?? body.order_id;
  const orderId = typeof rawOrderId === "string" ? rawOrderId.trim() : rawOrderId;
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new ApiError(400, "A valid orderId is required");
  }

  const rawReason = body.reason ?? body.returnReason;
  if (typeof rawReason !== "string" || !rawReason.trim()) {
    throw new ApiError(400, "Return reason is required");
  }
  const reason = rawReason.trim();
  if (reason.length > 1000) {
    throw new ApiError(400, "Return reason must be 1000 characters or fewer");
  }

  const uploadedFiles = collectUploadedFiles(req);
  const rawImageUrl = body.image;
  if (
    uploadedFiles.length === 0 &&
    rawImageUrl !== undefined &&
    rawImageUrl !== null &&
    typeof rawImageUrl !== "string"
  ) {
    throw new ApiError(400, "image must be a file upload or valid URL string");
  }
  const optionalImageUrl =
    typeof rawImageUrl === "string" && rawImageUrl.trim() ? rawImageUrl.trim() : null;
  if (optionalImageUrl && optionalImageUrl.length > 500) {
    throw new ApiError(400, "image URL must be 500 characters or fewer");
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  const orderUserId = String(order.userId?._id || order.userId);
  if (orderUserId !== String(req.user._id)) {
    throw new ApiError(403, "You can only return your own orders");
  }

  if (["cancelled", "rejected"].includes(order.status)) {
    throw new ApiError(409, "Cancelled or rejected orders cannot be returned");
  }

  const existingReturn = await UserReturn.findOne({
    orderId,
    userId: req.user._id,
    status: { $ne: "rejected" },
  });
  if (existingReturn) {
    throw new ApiError(409, "A return request already exists for this order");
  }

  const vendorIds = await resolveOrderVendorIds(order);
  const returnId = new mongoose.Types.ObjectId();

  let storedImages = [];
  if (uploadedFiles.length > 0) {
    storedImages = await storeReturnImages(uploadedFiles, String(returnId));
  } else if (optionalImageUrl) {
    storedImages = [{ url: optionalImageUrl, publicId: null, filename: null, path: null }];
  }

  let createdReturn;
  try {
    createdReturn = await UserReturn.create({
      _id: returnId,
      userId: req.user._id,
      orderId: order._id,
      vendorId: vendorIds[0] || null,
      vendorIds,
      reason,
      image: storedImages[0]?.url || null,
      images: storedImages,
      status: "requested",
    });
  } catch (error) {
    await cleanupStoredImages(storedImages);
    throw error;
  }

  if (typeof createdReturn?.populate === "function") {
    await createdReturn.populate(RETURN_POPULATE);
  }

  return res.status(201).json({
    success: true,
    message: "Return request submitted successfully",
    data: formatReturnRequest(createdReturn),
  });
});

/**
 * @desc    Fetch all return requests submitted by the authenticated user
 * @route   GET /api/user/returns
 */
const getUserReturns = asyncHandler(async (req, res) => {
  ensureActiveUser(req.user);

  const filters = parseListFilters(req.query);
  const returns = await executeReturnListQuery({
    userId: req.user._id,
    ...filters,
  });

  const formatted = returns.map(formatReturnRequest);
  return res.status(200).json({
    success: true,
    count: formatted.length,
    data: formatted,
  });
});

/**
 * @desc    Fetch a single return request belonging to the authenticated user
 * @route   GET /api/user/returns/:returnId
 */
const getUserReturnById = asyncHandler(async (req, res) => {
  ensureActiveUser(req.user);

  const { returnId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(returnId)) {
    throw new ApiError(400, "A valid returnId is required");
  }

  let query = UserReturn.findOne({
    _id: returnId,
    userId: req.user._id,
  });
  if (typeof query?.populate === "function") {
    query = query.populate(RETURN_POPULATE);
  }
  const returnDoc = await query;
  if (!returnDoc) {
    throw new ApiError(404, "Return request not found");
  }

  return res.status(200).json({
    success: true,
    data: formatReturnRequest(returnDoc),
  });
});

/**
 * @desc    Serve locally stored return image (fallback when Cloudinary is unconfigured)
 * @route   GET /api/user/returns/:returnId/images/:filename
 */
const getReturnImage = asyncHandler(async (req, res) => {
  const { returnId, filename } = req.params;
  if (!mongoose.Types.ObjectId.isValid(returnId)) {
    throw new ApiError(404, "Return image not found");
  }

  const returnDoc = await UserReturn.findById(returnId);
  if (!returnDoc) {
    throw new ApiError(404, "Return request not found");
  }

  const safeName = path.basename(filename);
  const matched = (returnDoc.images || []).find((item) => item.filename === safeName);
  if (!matched?.path) {
    throw new ApiError(404, "Return image not found");
  }

  const absolutePath = path.resolve(process.cwd(), matched.path);
  if (
    !absolutePath.startsWith(`${RETURN_STORAGE_DIR}${path.sep}`) ||
    !fs.existsSync(absolutePath)
  ) {
    throw new ApiError(404, "Return image not found");
  }

  return res.sendFile(absolutePath);
});

/**
 * @desc    Fetch return requests for the authenticated vendor's orders
 * @route   GET /api/vendor/returns
 */
const getVendorReturns = asyncHandler(async (req, res) => {
  const vendorId = req.vendor?._id;
  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw new ApiError(400, "A valid vendorId is required");
  }

  const filters = parseListFilters(req.query);
  const returns = await executeReturnListQuery({
    $or: [{ vendorIds: vendorId }, { vendorId }],
  });

  const filtered = returns.filter((item) => {
    if (filters.status && item.status !== filters.status) return false;
    if (
      filters.orderId &&
      String(item.orderId?._id || item.orderId) !== String(filters.orderId)
    ) {
      return false;
    }
    return true;
  });

  const formatted = filtered.map(formatReturnRequest);
  return res.status(200).json({
    success: true,
    count: formatted.length,
    data: formatted,
  });
});

/**
 * @desc    Update return request status / note by vendor
 * @route   PATCH /api/vendor/returns/:returnId/status
 */
const updateVendorReturnStatus = asyncHandler(async (req, res) => {
  const vendorId = req.vendor?._id;
  if (!mongoose.Types.ObjectId.isValid(vendorId)) {
    throw new ApiError(400, "A valid vendorId is required");
  }

  const { returnId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(returnId)) {
    throw new ApiError(400, "A valid returnId is required");
  }

  const body = req.body || {};
  const nextStatus =
    body.status !== undefined ? String(body.status).trim().toLowerCase() : "";
  if (!["approved", "rejected", "pickup_scheduled", "completed"].includes(nextStatus)) {
    throw new ApiError(
      400,
      "status must be one of: approved, rejected, pickup_scheduled, completed"
    );
  }

  const rawNote = body.vendorNote ?? body.note;
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== "string") {
    throw new ApiError(400, "vendorNote must be a string");
  }
  const vendorNote =
    typeof rawNote === "string" && rawNote.trim() ? rawNote.trim() : null;
  if (vendorNote && vendorNote.length > 500) {
    throw new ApiError(400, "vendorNote must be 500 characters or fewer");
  }

  const returnDoc = await UserReturn.findOne({
    _id: returnId,
    $or: [{ vendorIds: vendorId }, { vendorId }],
  });
  if (!returnDoc) {
    throw new ApiError(404, "Return request not found");
  }

  returnDoc.status = nextStatus;
  if (vendorNote !== null) {
    returnDoc.vendorNote = vendorNote;
  }
  returnDoc.processedBy = vendorId;
  returnDoc.processedAt = new Date();
  await returnDoc.save();

  if (typeof returnDoc?.populate === "function") {
    await returnDoc.populate(RETURN_POPULATE);
  }

  return res.status(200).json({
    success: true,
    message: `Return request marked as ${nextStatus}`,
    data: formatReturnRequest(returnDoc),
  });
});

module.exports = {
  RETURN_STORAGE_DIR,
  createReturnRequest,
  getUserReturns,
  getUserReturnById,
  getReturnImage,
  getVendorReturns,
  updateVendorReturnStatus,
};
