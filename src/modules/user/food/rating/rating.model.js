const mongoose = require("mongoose");

const ratingImageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    format: { type: String, default: null },
    bytes: { type: Number, default: null },
  },
  { _id: false }
);

const foodRatingSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    menuId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Menu",
      required: true,
    },
    restaurantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    dishName: {
      type: String,
      trim: true,
      default: null,
    },
    rating: {
      type: Number,
      required: [true, "Rating is required"],
      min: [1, "Rating must be at least 1"],
      max: [5, "Rating must be at most 5"],
    },
    ratingLabel: {
      type: String,
      trim: true,
      default: null,
    },
    tags: {
      type: [String],
      default: [],
    },
    comment: {
      type: String,
      trim: true,
      maxlength: [1000, "Comment must be 1000 characters or fewer"],
      default: "",
    },
    images: {
      type: [ratingImageSchema],
      default: [],
    },
  },
  { timestamps: true }
);

// Enforce strictly one rating per user per food dish
foodRatingSchema.index({ userId: 1, productId: 1 }, { unique: true });
foodRatingSchema.index({ productId: 1, createdAt: -1 });
foodRatingSchema.index({ restaurantId: 1, createdAt: -1 });

module.exports =
  mongoose.models.FoodRating || mongoose.model("FoodRating", foodRatingSchema);
