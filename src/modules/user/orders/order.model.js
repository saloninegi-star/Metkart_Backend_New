const mongoose = require("mongoose");

const orderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    productIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "VendorProduct",
          required: true,
        },
      ],
      required: true,
      validate: {
        validator(productIds) {
          return productIds.length > 0;
        },
        message: "At least one product is required",
      },
    },
    status: {
      type: String,
      enum: ["pending", "confirmed", "accepted", "cancelled", "rejected"],
      default: "pending",
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
    },
    vendorActionBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
    },
    vendorRespondedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    deliveryVertical: {
      type: String,
      enum: ["FOOD", "QUICK", "E_COM", "COURIER", "RETURN", "SCRAP", null],
      default: null,
    },
    paymentMode: {
      type: String,
      enum: ["PREPAID", "PAY_ON_DELIVERY"],
      default: "PREPAID",
    },
    collectibleAmount: {
      type: Number,
      default: 0,
    },
    deliveryStatus: {
      type: String,
      enum: ["UNASSIGNED", "OFFERED", "OUT_FOR_DELIVERY", "COMPLETED", "CANCELLED", null],
      default: "UNASSIGNED",
    },
    assignedRiderId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    assignmentId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    deliveryInstruction: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

orderSchema.index({ userId: 1, createdAt: -1 });

module.exports =
  mongoose.models.UserOrder || mongoose.model("UserOrder", orderSchema);
