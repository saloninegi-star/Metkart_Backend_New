const test = require("node:test");
const assert = require("node:assert/strict");
const RiderEarning = require("../src/modules/RiderEarning/RiderEarning");
const Setting = require("../src/modules/RiderEarning/Setting");
const UserOrder = require("../src/modules/user/orders/order.model");
const { RiderUser } = require("../src/modules/delivery/models");
const { createRiderEarning } = require("../src/modules/delivery/admin/earning.controller");

function createResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("admin creates a rider earning for an order", async () => {
  const originalRiderExists = RiderUser.exists;
  const originalOrderExists = UserOrder.exists;
  const originalCreate = RiderEarning.create;
  const originalSettingFindOne = Setting.findOne;
  const riderId = "507f1f77bcf86cd799439011";
  const orderId = "507f1f77bcf86cd799439012";
  let createdPayload;

  RiderUser.exists = async (filter) => {
    assert.deepEqual(filter, { _id: riderId });
    return { _id: riderId };
  };
  UserOrder.exists = async (filter) => {
    assert.deepEqual(filter, { _id: orderId });
    return { _id: orderId };
  };
  RiderEarning.create = async (payload) => {
    createdPayload = payload;
    return { _id: "507f1f77bcf86cd799439013", ...payload, status: "pending" };
  };
  Setting.findOne = async () => ({ baseFare: 20, perKmRate: 6 });

  const res = createResponse();
  let nextError;
  try {
    await createRiderEarning(
      {
        params: { riderId },
        body: { orderId, distanceKm: 12.5 },
      },
      res,
      (error) => {
        nextError = error;
      }
    );

    assert.equal(nextError, undefined);
    assert.equal(res.statusCode, 201);
    assert.deepEqual(createdPayload, {
      rider: riderId,
      order: orderId,
      distanceKm: 12.5,
      amount: 95,
    });
    assert.equal(res.body.data.status, "pending");
  } finally {
    RiderUser.exists = originalRiderExists;
    UserOrder.exists = originalOrderExists;
    RiderEarning.create = originalCreate;
    Setting.findOne = originalSettingFindOne;
  }
});

test("admin rider earning rejects an unknown rider", async () => {
  const originalRiderExists = RiderUser.exists;
  const originalOrderExists = UserOrder.exists;
  const originalSettingFindOne = Setting.findOne;
  RiderUser.exists = async () => null;
  UserOrder.exists = async () => ({ _id: "507f1f77bcf86cd799439012" });
  Setting.findOne = async () => ({ baseFare: 20, perKmRate: 6 });

  const res = createResponse();
  let nextError;
  try {
    await createRiderEarning(
      {
        params: { riderId: "507f1f77bcf86cd799439011" },
        body: {
          orderId: "507f1f77bcf86cd799439012",
          distanceKm: 10,
        },
      },
      res,
      (error) => {
        nextError = error;
      }
    );

    assert.equal(res.statusCode, null);
    assert.equal(nextError.code, "RIDER_NOT_FOUND");
    assert.equal(nextError.httpStatus, 404);
  } finally {
    RiderUser.exists = originalRiderExists;
    UserOrder.exists = originalOrderExists;
    Setting.findOne = originalSettingFindOne;
  }
});
