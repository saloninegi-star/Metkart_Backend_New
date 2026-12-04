const mongoose = require("mongoose");
const ApiError = require("../../../../utils/ApiError");
const asyncHandler = require("../../../../utils/async-handler");
const uploadToCloudinary = require("../../../../utils/uploadToCloudinary");
const Menu = require("../menu/menu.model");
const FoodRating = require("./rating.model");
const { MAX_FILES } = require("./rating.upload.middleware");

const RATING_LABELS = {
  1: "Poor (1/5)",
  2: "Fair (2/5)",
  3: "Good (3/5)",
  4: "Very Good (4/5)",
  5: "Exceptional (5/5)",
};

const SUGGESTED_TAGS = [
  "Great Taste",
  "Fresh & Hot",
  "Perfect Crust",
  "Good Portion",
  "Value for Money",
];

function parseRatingValue(raw) {
  if (raw === undefined || raw === null || raw === "") {
    throw new ApiError(400, "rating is required");
  }
  const num = typeof raw === "string" ? Number(raw.trim()) : raw;
  if (typeof num !== "number" || !Number.isInteger(num) || num < 1 || num > 5) {
    throw new ApiError(400, "rating must be a whole number between 1 and 5");
  }
  return num;
}

function parseOptionalTags(body) {
  const raw = body?.tags ?? body?.highlights ?? body?.whatWentGreat;
  if (raw === undefined || raw === null || raw === "") {
    return [];
  }

  let items = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        items = JSON.parse(trimmed);
      } catch {
        throw new ApiError(400, "tags must be a valid array of strings");
      }
    } else {
      items = trimmed.split(",").map((item) => item.trim());
    }
  }

  if (!Array.isArray(items) || items.some((item) => typeof item !== "string")) {
    throw new ApiError(400, "tags must be an array of strings");
  }

  const normalized = [];
  const seen = new Set();
  for (const item of items) {
    const clean = item.trim();
    if (!clean) continue;
    if (clean.length > 60) {
      throw new ApiError(400, "Each tag must be 60 characters or fewer");
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(clean);
    }
  }

  if (normalized.length > 10) {
    throw new ApiError(400, "You can select at most 10 tags");
  }

  return normalized;
}

function parseOptionalComment(body) {
  const raw = body?.comment ?? body?.review ?? body?.feedback;
  if (raw === undefined || raw === null) {
    return "";
  }
  if (typeof raw !== "string") {
    throw new ApiError(400, "comment must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed.length > 1000) {
    throw new ApiError(400, "comment must be 1000 characters or fewer");
  }
  return trimmed;
}

function collectUploadedFiles(req) {
  if (!req.files) return [];
  const list = Array.isArray(req.files)
    ? req.files
    : Object.values(req.files).flat();
  if (list.length > MAX_FILES) {
    throw new ApiError(400, `You can upload at most ${MAX_FILES} food photos`);
  }
  return list;
}

function computeRatingSummary(ratings) {
  const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;

  for (const item of ratings) {
    const score = Number(item.rating);
    if (score >= 1 && score <= 5) {
      breakdown[score] = (breakdown[score] || 0) + 1;
      sum += score;
    }
  }

  const totalRatings = ratings.length;
  const averageRating = totalRatings
    ? Number((sum / totalRatings).toFixed(1))
    : 0;

  return {
    averageRating,
    totalRatings,
    breakdown,
  };
}

function formatRating(doc) {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    ...obj,
    id: String(obj._id),
  };
}

/**
 * @desc    Submit a food dish rating (1 rating per user per dish; optional tags, comment & Cloudinary photos)
 * @route   POST /api/user/food/ratings
 * @route   POST /api/user/food/ratings/:productId
 */
const createFoodRating = asyncHandler(async (req, res) => {
  const paramProductId = req.params?.productId;
  const bodyProductId = req.body?.productId;
  if (paramProductId && bodyProductId && String(paramProductId) !== String(bodyProductId)) {
    throw new ApiError(400, "productId in URL params and request body must match");
  }

  const productId = paramProductId || bodyProductId;
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    throw new ApiError(400, "A valid productId is required");
  }

  const rating = parseRatingValue(req.body?.rating);
  const tags = parseOptionalTags(req.body);
  const comment = parseOptionalComment(req.body);
  const uploadedFiles = collectUploadedFiles(req);

  const menu = await Menu.findOne({
    "products._id": productId,
    isActive: true,
  });
  const dish = menu?.products?.find((item) => String(item._id) === String(productId));
  if (!menu || !dish) {
    throw new ApiError(404, "Food product not found");
  }

  const existingRating = await FoodRating.findOne({
    userId: req.user._id,
    productId,
  });
  if (existingRating) {
    throw new ApiError(409, "You have already rated this dish");
  }

  let uploadedImages = [];
  if (uploadedFiles.length > 0) {
    const rawUploads = await Promise.all(
      uploadedFiles.map((file) =>
        uploadToCloudinary.upload(file.buffer, "metkart/food-ratings")
      )
    );
    uploadedImages = rawUploads.map((uploaded, index) => ({
      url: uploaded.url,
      publicId: uploaded.publicId || uploaded.public_id,
      width: uploaded.width ?? null,
      height: uploaded.height ?? null,
      format: uploaded.format ?? null,
      bytes: uploaded.bytes ?? uploadedFiles[index]?.size ?? null,
    }));
  }

  let savedRating;
  try {
    savedRating = await FoodRating.create({
      userId: req.user._id,
      productId,
      menuId: menu._id,
      restaurantId: menu.restaurantId,
      dishName: dish.dishName || null,
      rating,
      ratingLabel: RATING_LABELS[rating],
      tags,
      comment,
      images: uploadedImages,
    });
  } catch (error) {
    if (uploadedImages.length > 0) {
      await Promise.allSettled(
        uploadedImages.map((img) => uploadToCloudinary.deleteFromCloudinary(img.publicId))
      );
    }
    if (error?.code === 11000) {
      throw new ApiError(409, "You have already rated this dish");
    }
    throw error;
  }

  if (typeof savedRating.populate === "function") {
    await savedRating.populate("userId", "fullName email");
  }

  const allProductRatings = await FoodRating.find({ productId });
  const summary = computeRatingSummary(allProductRatings);

  return res.status(201).json({
    success: true,
    message: "Food rating submitted successfully",
    data: formatRating(savedRating),
    summary,
  });
});

/**
 * @desc    Get all ratings and summary for a food product
 * @route   GET /api/user/food/ratings/:productId
 */
const getProductRatings = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    throw new ApiError(400, "A valid productId is required");
  }

  const ratings = await FoodRating.find({ productId })
    .sort({ createdAt: -1 })
    .populate("userId", "fullName email");

  return res.status(200).json({
    success: true,
    summary: computeRatingSummary(ratings),
    count: ratings.length,
    suggestedTags: SUGGESTED_TAGS,
    data: ratings.map(formatRating),
  });
});

/**
 * @desc    Get all food ratings and summary for a restaurant
 * @route   GET /api/user/food/ratings/restaurant/:restaurantId
 */
const getRestaurantRatings = asyncHandler(async (req, res) => {
  const { restaurantId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new ApiError(400, "A valid restaurantId is required");
  }

  const ratings = await FoodRating.find({ restaurantId })
    .sort({ createdAt: -1 })
    .populate("userId", "fullName email");

  return res.status(200).json({
    success: true,
    summary: computeRatingSummary(ratings),
    count: ratings.length,
    data: ratings.map(formatRating),
  });
});

module.exports = {
  RATING_LABELS,
  SUGGESTED_TAGS,
  createFoodRating,
  getProductRatings,
  getRestaurantRatings,
};
