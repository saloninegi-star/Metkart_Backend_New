const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const { createApp } = require("../src/app");
const { deliveryEnv } = require("../src/modules/delivery/config/env");
const RiderEarning = require("../src/modules/RiderEarning/RiderEarning");
const Setting = require("../src/modules/RiderEarning/Setting");
const UserOrder = require("../src/modules/user/orders/order.model");
const { RiderUser } = require("../src/modules/delivery/models");
const {
  createRiderEarning,
  updateRiderEarningSettings,
} = require("../src/modules/delivery/admin/earning.controller");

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

test("admin updates rider payout settings for future earnings", async () => {
  const originalFindOneAndUpdate = Setting.findOneAndUpdate;
  const originalFindOne = Setting.findOne;
  let updateQuery;
  let updateDocument;
  let updateOptions;

  Setting.findOneAndUpdate = async (filter, update, options) => {
    updateQuery = filter;
    updateDocument = update;
    updateOptions = options;
    return { baseFare: 30, perKmRate: 8 };
  };
  Setting.findOne = async () => ({ baseFare: 30, perKmRate: 8 });

  const res = createResponse();
  let nextError;
  try {
    await updateRiderEarningSettings(
      { body: { baseFare: 30, perKmRate: 8 } },
      res,
      (error) => {
        nextError = error;
      }
    );

    assert.equal(nextError, undefined);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(updateQuery, {});
    assert.deepEqual(updateDocument, { $set: { baseFare: 30, perKmRate: 8 } });
    assert.deepEqual(updateOptions, {
      new: true,
      upsert: true,
      setDefaultsOnInsert: true,
      runValidators: true,
    });
    assert.deepEqual(res.body, {
      success: true,
      data: { baseFare: 30, perKmRate: 8 },
    });

    const { calculateRiderPayout } = require("../src/modules/RiderEarning/utils/riderPayout");
    assert.equal(await calculateRiderPayout(2), 46);
  } finally {
    Setting.findOneAndUpdate = originalFindOneAndUpdate;
    Setting.findOne = originalFindOne;
  }
});

test("admin payout settings API requires admin auth and updates provided rates", async () => {
  const originalFindOneAndUpdate = Setting.findOneAndUpdate;
  const updatedSettings = { baseFare: 30, perKmRate: 8 };
  Setting.findOneAndUpdate = async () => updatedSettings;

  const app = createApp({
    jwtSecret: "test-secret-that-is-long-enough-for-this-test",
    jwtExpiresIn: "7d",
    corsOrigin: "*",
  });
  const adminToken = jwt.sign(
    { id: "admin-test", role: "ADMIN" },
    deliveryEnv.JWT_SECRET
  );

  try {
    const unauthenticated = await request(app)
      .patch("/api/v1/admin/earnings/settings")
      .send({ baseFare: 30 });
    assert.equal(unauthenticated.status, 401);

    const invalid = await request(app)
      .patch("/api/v1/admin/earnings/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ perKmRate: -1 });
    assert.equal(invalid.status, 422);

    const response = await request(app)
      .patch("/api/v1/admin/earnings/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ baseFare: 30, perKmRate: 8 });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      success: true,
      data: updatedSettings,
    });
  } finally {
    Setting.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
