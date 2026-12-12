const RiderEarning = require("../../RiderEarning/RiderEarning");
const { RiderUser } = require("../models");
const UserOrder = require("../../user/orders/order.model");
const AppError = require("../lib/AppError");
const { calculateRiderPayout } = require("../../RiderEarning/utils/riderPayout");

async function createRiderEarning(req, res, next) {
  try {
    const { riderId } = req.params;
    const { orderId, distanceKm } = req.body;
    const [rider, order] = await Promise.all([
      RiderUser.exists({ _id: riderId }),
      UserOrder.exists({ _id: orderId }),
    ]);

    if (!rider) {
      throw new AppError("RIDER_NOT_FOUND", 404, "Rider not found");
    }
    if (!order) {
      throw new AppError("ORDER_NOT_FOUND", 404, "Order not found");
    }

    const amount = await calculateRiderPayout(distanceKm);
    const earning = await RiderEarning.create({
      rider: riderId,
      order: orderId,
      distanceKm,
      amount,
    });

    return res.status(201).json({
      success: true,
      data: earning,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createRiderEarning,
};
