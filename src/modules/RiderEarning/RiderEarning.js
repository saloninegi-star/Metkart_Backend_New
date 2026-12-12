const mongoose = require("mongoose");

const riderEarningSchema = new mongoose.Schema(
  {
    rider: { type: mongoose.Schema.Types.ObjectId, ref: "RiderUser", required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "UserOrder", required: true },
    distanceKm: { type: Number, required: true, min: 0 },
    amount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ["pending", "paid"], default: "pending" },
    paidAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model("RiderEarning", riderEarningSchema);