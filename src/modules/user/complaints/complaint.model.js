const mongoose = require("mongoose");

const COMPLAINT_STATUSES = ["open", "in_review", "resolved", "rejected"];

const complaintSchema = new mongoose.Schema(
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
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    category: {
      type: String,
      trim: true,
      maxlength: 80,
      default: "general",
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: COMPLAINT_STATUSES,
      default: "open",
      index: true,
    },
    resolutionNote: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

complaintSchema.index({ userId: 1, createdAt: -1 });
complaintSchema.index({ vendorIds: 1, createdAt: -1 });

const UserComplaint =
  mongoose.models.UserComplaint ||
  mongoose.model("UserComplaint", complaintSchema);

module.exports = UserComplaint;
module.exports.COMPLAINT_STATUSES = COMPLAINT_STATUSES;
