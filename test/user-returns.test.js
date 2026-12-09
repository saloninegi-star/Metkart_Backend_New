const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const User = require("../src/modules/user/auth/user.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");
const Order = require("../src/modules/user/orders/order.model");
const Product = require("../src/modules/vendor/products/product.model");
const UserReturn = require("../src/modules/user/returns/return.model");
const { RETURN_STORAGE_DIR } = require("../src/modules/user/returns/returns.controller");

const JWT_SECRET = "test-secret-that-is-long-enough-for-this-test";

function makeApp() {
  return createApp({ jwtSecret: JWT_SECRET, corsOrigin: "*" });
}

function makeToken(id, role) {
  return jwt.sign({ id, email: `${role}@example.com`, role }, JWT_SECRET, {
    expiresIn: "1h",
  });
}

test("return routes enforce user and vendor bearer authentication and roles", async () => {
  const app = makeApp();
  const userId = "507f1f77bcf86cd799439011";
  const vendorId = "507f1f77bcf86cd799439021";

  // Missing tokens -> 401
  assert.equal((await request(app).post("/api/user/returns").send({})).status, 401);
  assert.equal((await request(app).get("/api/user/returns")).status, 401);
  assert.equal(
    (await request(app).patch("/api/user/returns/507f1f77bcf86cd799439099").send({})).status,
    401
  );
  assert.equal(
    (await request(app).delete("/api/user/returns/507f1f77bcf86cd799439099")).status,
    401
  );
  assert.equal((await request(app).get("/api/vendor/returns")).status, 401);
  assert.equal(
    (
      await request(app)
        .patch("/api/vendor/returns/507f1f77bcf86cd799439099/status")
        .send({})
    ).status,
    401
  );

  // Wrong roles -> 403
  assert.equal(
    (
      await request(app)
        .post("/api/user/returns")
        .set("Authorization", `Bearer ${makeToken(vendorId, "vendor")}`)
        .send({})
    ).status,
    403
  );
  assert.equal(
    (
      await request(app)
        .get("/api/vendor/returns")
        .set("Authorization", `Bearer ${makeToken(userId, "user")}`)
    ).status,
    403
  );
});

test("POST /api/user/returns handles optional image (JSON & multipart), validates ownership, order status, and duplicate returns", async () => {
  const originalUserFindById = User.findById;
  const originalOrderFindById = Order.findById;
  const originalProductFind = Product.find;
  const originalReturnFindOne = UserReturn.findOne;
  const originalReturnCreate = UserReturn.create;

  const userId = "507f1f77bcf86cd799439011";
  const otherUserId = "507f1f77bcf86cd799439012";
  const orderId = "507f1f77bcf86cd799439031";
  const cancelledOrderId = "507f1f77bcf86cd799439032";
  const otherOrderId = "507f1f77bcf86cd799439033";
  const missingOrderId = "507f1f77bcf86cd799439039";
  const productId = "507f1f77bcf86cd799439041";
  const vendorId = "507f1f77bcf86cd799439021";

  const createdLocalPaths = [];

  User.findById = async (id) =>
    String(id) === userId
      ? { _id: userId, isVerified: true, status: "active", deletedAt: null }
      : null;

  Order.findById = async (id) => {
    if (String(id) === orderId) {
      return {
        _id: orderId,
        userId,
        vendorId: null,
        vendorActionBy: null,
        productIds: [productId],
        status: "accepted",
      };
    }
    if (String(id) === cancelledOrderId) {
      return {
        _id: cancelledOrderId,
        userId,
        productIds: [productId],
        status: "cancelled",
      };
    }
    if (String(id) === otherOrderId) {
      return {
        _id: otherOrderId,
        userId: otherUserId,
        productIds: [productId],
        status: "accepted",
      };
    }
    return null;
  };

  Product.find = () => ({
    select: async () => [{ _id: productId, vendorId }],
  });

  let existingReturn = null;
  UserReturn.findOne = async () => existingReturn;

  UserReturn.create = async (payload) => {
    for (const img of payload.images || []) {
      if (img.path) createdLocalPaths.push(path.resolve(process.cwd(), img.path));
    }
    return {
      ...payload,
      createdAt: new Date("2026-12-09T07:00:00.000Z"),
      updatedAt: new Date("2026-12-09T07:00:00.000Z"),
      async populate() {
        return this;
      },
    };
  };

  try {
    const app = makeApp();
    const token = makeToken(userId, "user");

    // 1. Invalid orderid -> 400
    const badOrder = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ orderid: "invalid-id", reason: "Damaged box" });
    assert.equal(badOrder.status, 400);

    // 2. Missing reason -> 400
    const missingReason = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ orderid: orderId, reason: "   " });
    assert.equal(missingReason.status, 400);

    // 3. Cross-user userId in body -> 403
    const crossUser = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ userId: otherUserId, orderid: orderId, reason: "Damaged item" });
    assert.equal(crossUser.status, 403);

    // 4. Missing order -> 404
    const notFoundOrder = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ orderid: missingOrderId, reason: "Damaged item" });
    assert.equal(notFoundOrder.status, 404);

    // 5. Foreign user's order -> 403
    const foreignOrder = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ orderid: otherOrderId, reason: "Damaged item" });
    assert.equal(foreignOrder.status, 403);

    // 6. Cancelled order -> 409
    const cancelledRes = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ orderid: cancelledOrderId, reason: "Damaged item" });
    assert.equal(cancelledRes.status, 409);

    // 7. JSON request WITHOUT optional image (accepts lowercase `orderid`) -> 201
    const noImageRes = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({
        orderid: orderId,
        reason: "Received wrong size item",
      });
    assert.equal(noImageRes.status, 201);
    assert.equal(noImageRes.body.success, true);
    assert.equal(noImageRes.body.message, "Return request submitted successfully");
    assert.equal(noImageRes.body.data.orderId, orderId);
    assert.equal(noImageRes.body.data.vendorId, vendorId);
    assert.deepEqual(noImageRes.body.data.vendorIds, [vendorId]);
    assert.equal(noImageRes.body.data.reason, "Received wrong size item");
    assert.equal(noImageRes.body.data.image, null);
    assert.deepEqual(noImageRes.body.data.images, []);
    assert.equal(noImageRes.body.data.status, "requested");

    // 8. Multipart form-data WITH optional `image` file -> 201 (when Cloudinary env not set, stores locally)
    const oldCloud = process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    try {
      const withImageRes = await request(app)
        .post("/api/user/returns")
        .set("Authorization", `Bearer ${token}`)
        .field("orderid", orderId)
        .field("reason", "Packaging torn on delivery")
        .attach("image", Buffer.from("fake-png-bytes"), {
          filename: "damaged.png",
          contentType: "image/png",
        });

      assert.equal(withImageRes.status, 201);
      assert.equal(withImageRes.body.data.reason, "Packaging torn on delivery");
      assert.ok(withImageRes.body.data.image);
      assert.match(withImageRes.body.data.image, /^\/api\/user\/returns\/.*\/images\/.*\.png$/);
      assert.equal(withImageRes.body.data.images.length, 1);
    } finally {
      if (oldCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = oldCloud;
    }

    // 9. Duplicate active return -> 409
    existingReturn = { _id: "507f1f77bcf86cd799439051", status: "requested" };
    const dupRes = await request(app)
      .post("/api/user/returns")
      .set("Authorization", `Bearer ${token}`)
      .send({ orderid: orderId, reason: "Duplicate return attempt" });
    assert.equal(dupRes.status, 409);
  } finally {
    User.findById = originalUserFindById;
    Order.findById = originalOrderFindById;
    Product.find = originalProductFind;
    UserReturn.findOne = originalReturnFindOne;
    UserReturn.create = originalReturnCreate;

    for (const filePath of createdLocalPaths) {
      if (filePath.startsWith(`${RETURN_STORAGE_DIR}${path.sep}`) && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
  }
});

test("User and Vendor can GET return requests and Vendor can update return status", async () => {
  const originalUserFindById = User.findById;
  const originalVendorFindById = Vendor.findById;
  const originalReturnFind = UserReturn.find;
  const originalReturnFindOne = UserReturn.findOne;

  const userId = "507f1f77bcf86cd799439011";
  const vendorId = "507f1f77bcf86cd799439021";
  const orderId = "507f1f77bcf86cd799439031";
  const returnId = "507f1f77bcf86cd799439061";

  User.findById = async () => ({
    _id: userId,
    isVerified: true,
    status: "active",
    deletedAt: null,
  });
  Vendor.findById = async () => ({
    _id: vendorId,
    email: "vendor@example.com",
    isEmailVerified: true,
    status: "active",
  });

  const savedReturn = {
    _id: returnId,
    userId: { _id: userId, fullName: "Aman", email: "aman@example.com" },
    orderId: {
      _id: orderId,
      status: "accepted",
      productIds: [
        {
          _id: "507f1f77bcf86cd799439041",
          title: "Organic Honey",
          category: "Grocery",
          description: "Raw honey",
          weightVolume: "500g",
          price: 450,
          inStock: true,
          vendorId,
          images: [{ filename: "honey.jpg", mimeType: "image/jpeg", size: 100 }],
        },
      ],
      createdAt: new Date(),
    },
    vendorId: { _id: vendorId, ownerFullName: "Vendor Owner" },
    vendorIds: [vendorId],
    reason: "Item defective",
    image: "https://cdn.example.com/return.jpg",
    images: [{ url: "https://cdn.example.com/return.jpg", mimeType: "image/jpeg", size: 1200 }],
    status: "requested",
    vendorNote: null,
    processedBy: null,
    processedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    async save() {
      return this;
    },
    async populate() {
      return this;
    },
  };

  UserReturn.find = () => ({
    sort() {
      return this;
    },
    async populate() {
      return [savedReturn];
    },
  });

  UserReturn.findOne = (query) => {
    const matched = String(query._id) === returnId ? savedReturn : null;
    if (!matched) {
      return Object.assign(Promise.resolve(null), {
        populate: async () => null,
      });
    }
    return Object.assign(Promise.resolve(matched), {
      populate: async () => matched,
    });
  };

  try {
    const app = makeApp();
    const userToken = makeToken(userId, "user");
    const vendorToken = makeToken(vendorId, "vendor");

    // 1. User GET /api/user/returns (populated order.products + single top-level status)
    const userList = await request(app)
      .get("/api/user/returns")
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(userList.status, 200);
    assert.equal(userList.body.count, 1);
    assert.equal(userList.body.data[0].reason, "Item defective");
    assert.equal(userList.body.data[0].image, "https://cdn.example.com/return.jpg");
    assert.equal(userList.body.data[0].status, "requested");
    assert.equal(userList.body.data[0].order.orderStatus, "accepted");
    assert.equal(Object.hasOwn(userList.body.data[0].order, "status"), false);
    assert.equal(userList.body.data[0].order.products.length, 1);
    assert.equal(userList.body.data[0].order.products[0].title, "Organic Honey");
    assert.equal(userList.body.data[0].order.products[0].price, 450);

    // 2. User GET single return
    const single = await request(app)
      .get(`/api/user/returns/${returnId}`)
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(single.status, 200);
    assert.equal(single.body.data.id, returnId);
    assert.equal(single.body.data.order.products[0].title, "Organic Honey");

    // 3. Invalid status query rejected -> 400
    const badFilter = await request(app)
      .get("/api/user/returns?status=invalid")
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(badFilter.status, 400);

    // 4. Vendor GET /api/vendor/returns
    const vendorList = await request(app)
      .get("/api/vendor/returns")
      .set("Authorization", `Bearer ${vendorToken}`);
    assert.equal(vendorList.status, 200);
    assert.equal(vendorList.body.count, 1);
    assert.equal(vendorList.body.data[0].orderId, orderId);

    // 5. User PATCH /api/user/returns/:returnId updates reason & image while status is 'requested'
    const updateRes = await request(app)
      .patch(`/api/user/returns/${returnId}`)
      .set("Authorization", `Bearer ${userToken}`)
      .send({ reason: "Wrong color delivered", removeImage: true });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.reason, "Wrong color delivered");
    assert.equal(updateRes.body.data.image, null);

    // 6. Vendor updates return status -> 200
    const approveRes = await request(app)
      .patch(`/api/vendor/returns/${returnId}/status`)
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ status: "approved", vendorNote: "Pickup scheduled tomorrow" });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.data.status, "approved");
    assert.equal(approveRes.body.data.vendorNote, "Pickup scheduled tomorrow");
    assert.ok(approveRes.body.data.processedAt);

    // 7. User cannot update or delete after vendor processed -> 409
    const lateUpdate = await request(app)
      .put(`/api/user/returns/${returnId}`)
      .set("Authorization", `Bearer ${userToken}`)
      .send({ reason: "Late edit" });
    assert.equal(lateUpdate.status, 409);

    const lateDelete = await request(app)
      .delete(`/api/user/returns/${returnId}`)
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(lateDelete.status, 409);

    // 8. User DELETE /api/user/returns/:returnId succeeds when status is 'requested'
    savedReturn.status = "requested";
    let deletedCalled = false;
    savedReturn.deleteOne = async () => {
      deletedCalled = true;
    };
    const deleteRes = await request(app)
      .delete(`/api/user/returns/${returnId}`)
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(deleteRes.status, 200);
    assert.equal(deletedCalled, true);
    assert.equal(deleteRes.body.data.id, returnId);

    // 9. Invalid vendor status update -> 400
    const badStatus = await request(app)
      .patch(`/api/vendor/returns/${returnId}/status`)
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ status: "requested" });
    assert.equal(badStatus.status, 400);
  } finally {
    User.findById = originalUserFindById;
    Vendor.findById = originalVendorFindById;
    UserReturn.find = originalReturnFind;
    UserReturn.findOne = originalReturnFindOne;
  }
});
