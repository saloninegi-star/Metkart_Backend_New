const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const User = require("../src/modules/user/auth/user.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");
const Order = require("../src/modules/user/orders/order.model");
const Product = require("../src/modules/vendor/products/product.model");
const UserComplaint = require("../src/modules/user/complaints/complaint.model");

const JWT_SECRET = "test-secret-that-is-long-enough-for-this-test";

function makeApp() {
  return createApp({ jwtSecret: JWT_SECRET, corsOrigin: "*" });
}

function makeToken(id, role) {
  return jwt.sign({ id, email: `${role}@example.com`, role }, JWT_SECRET, {
    expiresIn: "1h",
  });
}

test("complaint routes enforce user and vendor bearer authentication and roles", async () => {
  const app = makeApp();
  const userId = "507f1f77bcf86cd799439011";
  const vendorId = "507f1f77bcf86cd799439021";

  // Missing tokens -> 401
  assert.equal((await request(app).post("/api/user/complaints").send({})).status, 401);
  assert.equal((await request(app).get("/api/user/complaints")).status, 401);
  assert.equal((await request(app).get("/api/vendor/complaints")).status, 401);
  assert.equal(
    (await request(app).patch("/api/vendor/complaints/507f1f77bcf86cd799439099/resolve").send({})).status,
    401
  );

  // Wrong roles -> 403
  assert.equal(
    (
      await request(app)
        .post("/api/user/complaints")
        .set("Authorization", `Bearer ${makeToken(vendorId, "vendor")}`)
        .send({})
    ).status,
    403
  );
  assert.equal(
    (
      await request(app)
        .get("/api/vendor/complaints")
        .set("Authorization", `Bearer ${makeToken(userId, "user")}`)
    ).status,
    403
  );
});

test("POST /api/user/complaints validates input, ownership, duplicates, and resolves vendorIds from products", async () => {
  const originalUserFindById = User.findById;
  const originalOrderFindById = Order.findById;
  const originalProductFind = Product.find;
  const originalComplaintFindOne = UserComplaint.findOne;
  const originalComplaintCreate = UserComplaint.create;

  const userId = "507f1f77bcf86cd799439011";
  const otherUserId = "507f1f77bcf86cd799439012";
  const orderId = "507f1f77bcf86cd799439031";
  const otherOrderId = "507f1f77bcf86cd799439032";
  const missingOrderId = "507f1f77bcf86cd799439039";
  const productId = "507f1f77bcf86cd799439041";
  const vendorId = "507f1f77bcf86cd799439021";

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
    if (String(id) === otherOrderId) {
      return {
        _id: otherOrderId,
        userId: otherUserId,
        productIds: [productId],
        status: "pending",
      };
    }
    return null;
  };

  Product.find = () => ({
    select: async () => [{ _id: productId, vendorId }],
  });

  let activeDuplicate = null;
  UserComplaint.findOne = async () => activeDuplicate;

  UserComplaint.create = async (payload) => ({
    _id: "507f1f77bcf86cd799439051",
    ...payload,
    createdAt: new Date("2026-12-08T10:00:00.000Z"),
    updatedAt: new Date("2026-12-08T10:00:00.000Z"),
    async populate() {
      return this;
    },
  });

  try {
    const app = makeApp();
    const token = makeToken(userId, "user");

    // 1. Invalid order_id -> 400
    const badOrder = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({
        order_id: "not-an-object-id",
        title: "Packaging issue reported",
        description: "Customer reported mild curry spillage during transport.",
      });
    assert.equal(badOrder.status, 400);

    // 2. Missing title/description -> 400
    const missingDesc = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({ order_id: orderId, title: "Packaging issue reported" });
    assert.equal(missingDesc.status, 400);

    // 3. Cross-user userId body -> 403
    const mismatchUser = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({
        userId: otherUserId,
        order_id: orderId,
        title: "Packaging issue reported",
        description: "Mild spillage",
      });
    assert.equal(mismatchUser.status, 403);

    // 4. Missing order -> 404
    const notFoundOrder = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({
        order_id: missingOrderId,
        title: "Packaging issue reported",
        description: "Mild spillage",
      });
    assert.equal(notFoundOrder.status, 404);

    // 5. Another user's order -> 403
    const foreignOrder = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({
        order_id: otherOrderId,
        title: "Packaging issue reported",
        description: "Mild spillage",
      });
    assert.equal(foreignOrder.status, 403);

    // 6. Valid creation with order_id -> 201 and auto-resolved vendorId
    const created = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({
        order_id: orderId,
        title: "Packaging issue reported",
        category: "packaging",
        description: "Customer reported mild curry spillage during transport.",
      });

    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.data.order_id, orderId);
    assert.equal(created.body.data.userId, userId);
    assert.equal(created.body.data.vendorId, vendorId);
    assert.deepEqual(created.body.data.vendorIds, [vendorId]);
    assert.equal(created.body.data.title, "Packaging issue reported");
    assert.equal(created.body.data.status, "open");
    assert.equal(created.body.data.orderReference, "#439031");

    // 7. Duplicate active complaint -> 409
    activeDuplicate = { _id: "507f1f77bcf86cd799439051", status: "open" };
    const duplicateRes = await request(app)
      .post("/api/user/complaints")
      .set("Authorization", `Bearer ${token}`)
      .send({
        order_id: orderId,
        title: "Packaging issue reported",
        description: "Duplicate attempt",
      });
    assert.equal(duplicateRes.status, 409);
  } finally {
    User.findById = originalUserFindById;
    Order.findById = originalOrderFindById;
    Product.find = originalProductFind;
    UserComplaint.findOne = originalComplaintFindOne;
    UserComplaint.create = originalComplaintCreate;
  }
});

test("User and Vendor can GET complaints and Vendor can resolve complaint with note", async () => {
  const originalUserFindById = User.findById;
  const originalVendorFindById = Vendor.findById;
  const originalProductFind = Product.find;
  const originalOrderCountDocuments = Order.countDocuments;
  const originalComplaintFind = UserComplaint.find;
  const originalComplaintFindOne = UserComplaint.findOne;

  const userId = "507f1f77bcf86cd799439011";
  const vendorId = "507f1f77bcf86cd799439021";
  const orderId = "507f1f77bcf86cd799439031";
  const complaintId = "507f1f77bcf86cd799439051";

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
  Product.find = () => ({
    select: async () => [{ _id: "507f1f77bcf86cd799439041", vendorId }],
  });
  Order.countDocuments = async () => 10;

  let savedComplaint = {
    _id: complaintId,
    userId: { _id: userId, fullName: "Aman", email: "aman@example.com" },
    orderId: { _id: orderId, status: "accepted", productIds: [], createdAt: new Date() },
    vendorId: { _id: vendorId, ownerFullName: "Vendor Owner" },
    vendorIds: [vendorId],
    title: "Packaging issue reported",
    category: "packaging",
    description: "Customer reported mild curry spillage during transport.",
    status: "open",
    resolutionNote: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    async save() {
      return this;
    },
    async populate() {
      return this;
    },
  };

  UserComplaint.find = (query) => ({
    sort() {
      return this;
    },
    async populate() {
      if (query.userId && String(query.userId) !== userId) return [];
      return [savedComplaint];
    },
  });

  UserComplaint.findOne = (query) => {
    const matches = String(query._id) === complaintId;
    const result = matches ? savedComplaint : null;
    if (!result) {
      return {
        populate: async () => null,
        then: (resolve) => resolve(null),
      };
    }
    return Object.assign(Promise.resolve(result), {
      populate: async () => result,
    });
  };

  try {
    const app = makeApp();
    const userToken = makeToken(userId, "user");
    const vendorToken = makeToken(vendorId, "vendor");

    // 1. User GET /api/user/complaints
    const userListRes = await request(app)
      .get("/api/user/complaints")
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(userListRes.status, 200);
    assert.equal(userListRes.body.count, 1);
    assert.equal(userListRes.body.data[0].title, "Packaging issue reported");
    assert.equal(userListRes.body.data[0].user.fullName, "Aman");
    assert.equal(Object.hasOwn(userListRes.body.data[0].user, "email"), false);

    // 2. User GET single complaint
    const singleRes = await request(app)
      .get(`/api/user/complaints/${complaintId}`)
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(singleRes.status, 200);
    assert.equal(singleRes.body.data.id, complaintId);

    // 3. Invalid filter rejected -> 400
    const badFilter = await request(app)
      .get("/api/user/complaints?status=invalid")
      .set("Authorization", `Bearer ${userToken}`);
    assert.equal(badFilter.status, 400);

    // 4. Vendor GET /api/vendor/complaints (with monthly summary banner stats)
    const vendorListRes = await request(app)
      .get("/api/vendor/complaints")
      .set("Authorization", `Bearer ${vendorToken}`);
    assert.equal(vendorListRes.status, 200);
    assert.equal(vendorListRes.body.count, 1);
    assert.equal(vendorListRes.body.summary.totalOrdersThisMonth, 10);
    assert.equal(vendorListRes.body.summary.complainedOrdersThisMonth, 1);
    assert.equal(vendorListRes.body.summary.complaintFreePercent, 90);
    assert.equal(vendorListRes.body.summary.openCount, 1);

    // 5. Vendor resolves complaint with resolutionNote
    const resolveRes = await request(app)
      .patch(`/api/vendor/complaints/${complaintId}/resolve`)
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({
        status: "resolved",
        resolutionNote: "Resolved with ₹40 coupon",
      });
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.data.status, "resolved");
    assert.equal(resolveRes.body.data.resolutionNote, "Resolved with ₹40 coupon");
    assert.ok(resolveRes.body.data.resolvedAt);
  } finally {
    User.findById = originalUserFindById;
    Vendor.findById = originalVendorFindById;
    Product.find = originalProductFind;
    Order.countDocuments = originalOrderCountDocuments;
    UserComplaint.find = originalComplaintFind;
    UserComplaint.findOne = originalComplaintFindOne;
  }
});
