const mongoose = require("mongoose");

const RETURN_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "pickup_scheduled",
  "completed",
];

const returnImageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true },
    publicId: { type: String, default: null },
    filename: { type: String, default: null },
    path: { type: String, default: null },
    mimeType: { type: String, default: null },
    size: { type: Number, default: null },
  },
  { _id: false }
);

const returnSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "UserOrder",
      required: true,
      index: true,
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
      index: true,
    },
    vendorIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Vendor",
        },
      ],
      default: [],
      index: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    image: {
      type: String,
      trim: true,
      default: null,
    },
    images: {
      type: [returnImageSchema],
      default: [],
    },
    status: {
      type: String,
      enum: RETURN_STATUSES,
      default: "requested",
      index: true,
    },
    vendorNote: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

returnSchema.index({ userId: 1, createdAt: -1 });
returnSchema.index({ vendorIds: 1, createdAt: -1 });

const UserReturn =
  mongoose.models.UserReturn || mongoose.model("UserReturn", returnSchema);

module.exports = UserReturn;
module.exports.RETURN_STATUSES = RETURN_STATUSES;
