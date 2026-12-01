const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const User = require("../src/modules/user/auth/user.model");
const Product = require("../src/modules/vendor/products/product.model");
const Order = require("../src/modules/user/orders/order.model");
const Admin = require("../src/modules/admin/admin_auth/auth.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");

const jwtSecret = "test-secret-that-is-long-enough-for-this-test";
process.env.JWT_SECRET = jwtSecret;
const userId = "507f1f77bcf86cd799439011";
const productId = "507f1f77bcf86cd799439012";
const adminId = "507f1f77bcf86cd799439099";

function userToken(id = userId, role = "user") {
  return jwt.sign({ id, role }, jwtSecret, { expiresIn: "5m" });
}

function vendorToken(id = "507f1f77bcf86cd799439088", role = "vendor") {
  return jwt.sign({ id, email: "vendor@example.com", role }, jwtSecret, { expiresIn: "5m" });
}

function adminToken(id = adminId) {
  return jwt.sign({ id }, jwtSecret, { expiresIn: "5m" });
}

function makeApp() {
  return createApp({ jwtSecret, corsOrigin: "*" });
}

test("order creation requires a user bearer token", async () => {
  const response = await request(makeApp())
    .post("/api/user/orders")
    .send({ userId, productIds: [productId] });

  assert.equal(response.status, 401);
});

test("order creation rejects a body userId different from the token user", async () => {
  const originalFindById = User.findById;
  const otherUserId = "507f1f77bcf86cd799439013";
  User.findById = async () => ({ _id: userId, isVerified: true });

  try {
    const response = await request(makeApp())
      .post("/api/user/orders")
      .set("Authorization", `Bearer ${userToken()}`)
      .send({ userId: otherUserId, productIds: [productId] });

    assert.equal(response.status, 403);
    assert.equal(response.body.error.message, "You can only create orders for your own account");
  } finally {
    User.findById = originalFindById;
  }
});

test("verified user can create an order with published products", async () => {
  const originalFindById = User.findById;
  const originalProductFind = Product.find;
  const originalOrderCreate = Order.create;
  let savedOrder;
  let createOrderData;
  const userDetails = {
    _id: userId,
    fullName: "Test User",
    email: "test@example.com",
    mobileNumber: "5551234567",
    currentAddress: "1 Test Street",
  };
  const productDetails = {
    _id: productId,
    title: "Test Product",
    category: "Grocery",
    description: "A test product",
    weightVolume: "1 kg",
    price: 10,
    images: [],
  };
  User.findById = async () => ({ _id: userId, isVerified: true });
  Product.find = async (filter) => {
    assert.deepEqual(filter, {
      _id: { $in: [productId] },
      status: "published",
    });
    return [{ _id: productId, availableQuantity: 5 }];
  };
  Order.create = async (data) => {
    createOrderData = data;
    savedOrder = {
      _id: "order-1",
      status: "pending",
      ...data,
      async populate(populateOptions) {
        assert.deepEqual(populateOptions, [
          { path: "userId", select: "fullName email mobileNumber currentAddress" },
          {
            path: "productIds",
            select: "title category description weightVolume price images",
          },
        ]);
        this.userId = userDetails;
        this.productIds = [productDetails];
        return this;
      },
    };
    return savedOrder;
  };

  try {
    const response = await request(makeApp())
      .post("/api/user/orders")
      .set("Authorization", `Bearer ${userToken()}`)
      .send({ userId, productIds: [productId] });

    assert.equal(response.status, 201);
    assert.equal(response.body.success, true);
    assert.equal(response.body.data.status, "pending");
    assert.deepEqual(createOrderData.productIds, [productId]);
    assert.deepEqual(response.body.data.userId, userDetails);
    assert.deepEqual(response.body.data.productIds, [productDetails]);
  } finally {
    User.findById = originalFindById;
    Product.find = originalProductFind;
    Order.create = originalOrderCreate;
  }
});

test("order creation rejects empty or invalid product ID arrays", async () => {
  const originalFindById = User.findById;
  User.findById = async () => ({ _id: userId, isVerified: true });

  try {
    const emptyResponse = await request(makeApp())
      .post("/api/user/orders")
      .set("Authorization", `Bearer ${userToken()}`)
      .send({ userId, productIds: [] });
    assert.equal(emptyResponse.status, 400);

    const invalidIdResponse = await request(makeApp())
      .post("/api/user/orders")
      .set("Authorization", `Bearer ${userToken()}`)
      .send({ userId, productIds: ["not-an-id"] });
    assert.equal(invalidIdResponse.status, 400);
  } finally {
    User.findById = originalFindById;
  }
});

test("order creation rejects unavailable products", async () => {
  const originalFindById = User.findById;
  const originalProductFind = Product.find;
  const originalOrderCreate = Order.create;
  User.findById = async () => ({ _id: userId, isVerified: true });
  Product.find = async () => [];
  Order.create = async () => {
    throw new Error("An unavailable product must not create an order");
  };

  try {
    const response = await request(makeApp())
      .post("/api/user/orders")
      .set("Authorization", `Bearer ${userToken()}`)
      .send({ userId, productIds: [productId] });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.message, "One or more products are unavailable");
  } finally {
    User.findById = originalFindById;
    Product.find = originalProductFind;
    Order.create = originalOrderCreate;
  }
});

test("get orders by userId does NOT require a bearer token", async () => {
  const originalOrderFind = Order.find;
  Order.find = () => ({
    sort: () => ({
      populate: async () => [],
    }),
  });

  try {
    const response = await request(makeApp()).get(`/api/user/orders/${userId}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.count, 0);
  } finally {
    Order.find = originalOrderFind;
  }
});

test("get orders by userId rejects invalid userId format", async () => {
  const invalidIdResponse = await request(makeApp()).get("/api/user/orders/invalid-id");
  assert.equal(invalidIdResponse.status, 400);
});

test("can get orders by userId without authentication", async () => {
  const originalOrderFind = Order.find;

  const mockOrders = [
    {
      _id: "order-1",
      userId: {
        _id: userId,
        fullName: "Test User",
        email: "test@example.com",
      },
      productIds: [
        {
          _id: productId,
          title: "Test Product",
          price: 10,
        },
      ],
      status: "pending",
      createdAt: new Date(),
    },
  ];

  Order.find = () => ({
    sort: () => ({
      populate: async () => mockOrders,
    }),
  });

  try {
    const response = await request(makeApp()).get(`/api/user/orders/${userId}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.count, 1);
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0]._id, "order-1");
  } finally {
    Order.find = originalOrderFind;
  }
});

test("admin all orders route requires an admin token", async () => {
  const userAllResponse = await request(makeApp()).get("/api/user/orders/all");
  assert.equal(userAllResponse.status, 401);
});

test("GET /api/vendor/orders requires a vendor bearer token and does not accept vendorId param", async () => {
  const noTokenRes = await request(makeApp()).get("/api/vendor/orders");
  assert.equal(noTokenRes.status, 401);

  const userRoleRes = await request(makeApp())
    .get("/api/vendor/orders")
    .set("Authorization", `Bearer ${userToken()}`);
  assert.equal(userRoleRes.status, 403);

  const vendorId = "507f1f77bcf86cd799439088";
  const oldRouteRes = await request(makeApp()).get(`/api/user/orders/vendor/${vendorId}`);
  assert.equal(oldRouteRes.status, 404);

  const paramOnNewRouteRes = await request(makeApp())
    .get(`/api/vendor/orders/${vendorId}`)
    .set("Authorization", `Bearer ${vendorToken(vendorId)}`);
  assert.equal(paramOnNewRouteRes.status, 404);
});

test("admin can get all orders", async () => {
  const originalAdminFind = Admin.findById;
  const originalOrderFind = Order.find;
  Admin.findById = () => ({
    select: async () => ({ _id: adminId, isActive: true }),
  });

  const mockOrders = [
    {
      _id: "order-101",
      userId: { _id: userId, fullName: "Asha" },
      productIds: [{ _id: productId, title: "Product A", price: 20 }],
      status: "pending",
    },
  ];

  Order.find = () => ({
    sort: () => ({
      populate: async () => mockOrders,
    }),
  });

  try {
    const response = await request(makeApp())
      .get("/api/user/orders/all")
      .set("Authorization", `Bearer ${adminToken()}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.count, 1);
    assert.equal(response.body.data[0]._id, "order-101");
  } finally {
    Admin.findById = originalAdminFind;
    Order.find = originalOrderFind;
  }
});

test("authenticated vendor gets their orders via GET /api/vendor/orders using token vendorId", async () => {
  const originalVendorFindById = Vendor.findById;
  const originalProductFind = Product.find;
  const originalOrderFind = Order.find;
  const vendorId = "507f1f77bcf86cd799439088";
  let queriedVendorId = null;

  Vendor.findById = async (id) => ({
    _id: id,
    email: "vendor@example.com",
    isEmailVerified: true,
    status: "active",
    deletedAt: null,
  });

  Product.find = (filter) => {
    queriedVendorId = String(filter.vendorId);
    return {
      select: async () => [{ _id: productId }],
    };
  };

  const mockOrders = [
    {
      _id: "order-201",
      userId: { _id: userId, fullName: "Asha" },
      productIds: [{ _id: productId, title: "Product A", price: 20, vendorId }],
      status: "pending",
    },
  ];

  Order.find = () => ({
    sort: () => ({
      populate: async () => mockOrders,
    }),
  });

  try {
    const response = await request(makeApp())
      .get("/api/vendor/orders")
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.count, 1);
    assert.equal(response.body.data[0]._id, "order-201");
    assert.equal(queriedVendorId, vendorId);
  } finally {
    Vendor.findById = originalVendorFindById;
    Product.find = originalProductFind;
    Order.find = originalOrderFind;
  }
});

test("vendor accept/reject order validates auth, orderId, userId, action, ownership, and status transitions", async () => {
  const originalVendorFindById = Vendor.findById;
  const originalOrderFindById = Order.findById;
  const originalProductFindOne = Product.findOne;

  const vendorId = "507f1f77bcf86cd799439088";
  const orderId = "507f1f77bcf86cd799439077";
  const otherUserId = "507f1f77bcf86cd799439091";

  Vendor.findById = async (id) => ({
    _id: id,
    email: "vendor@example.com",
    isEmailVerified: true,
    status: "active",
    deletedAt: null,
  });

  try {
    // 1. Auth checks: 401 without token, 403 with user role
    const noTokenRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .send({ userId, action: "accept" });
    assert.equal(noTokenRes.status, 401);

    const wrongRoleRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${userToken()}`)
      .send({ userId, action: "accept" });
    assert.equal(wrongRoleRes.status, 403);

    const removedDecisionRoute = await request(makeApp())
      .post("/api/vendor/orders/decision")
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ orderId, userId, action: "accept" });
    assert.equal(removedDecisionRoute.status, 404);

    // 2. Payload validation: invalid orderId / userId / action / mismatched orderId
    const badOrderId = await request(makeApp())
      .patch("/api/vendor/orders/not-an-id/status")
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "accept" });
    assert.equal(badOrderId.status, 400);

    const missingUserId = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ action: "accept" });
    assert.equal(missingUserId.status, 400);

    const badAction = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "shipped" });
    assert.equal(badAction.status, 400);

    const mismatchOrderId = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ orderId: "507f1f77bcf86cd799439078", userId, action: "accept" });
    assert.equal(mismatchOrderId.status, 400);

    // 3. Order not found -> 404
    Order.findById = async () => null;
    const missingOrderRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "accept" });
    assert.equal(missingOrderRes.status, 404);

    // 4. Order belongs to another userId -> 400
    Order.findById = async () => ({
      _id: orderId,
      userId: otherUserId,
      productIds: [productId],
      status: "pending",
    });
    const wrongUserRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "accept" });
    assert.equal(wrongUserRes.status, 400);
    assert.match(wrongUserRes.body.error.message, /does not belong to the specified userId/i);

    // 5. Vendor does not own any product in the order -> 403
    Order.findById = async () => ({
      _id: orderId,
      userId,
      productIds: [productId],
      status: "pending",
    });
    Product.findOne = () => ({ select: async () => null });
    const notOwnerRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "accept" });
    assert.equal(notOwnerRes.status, 403);

    // 6. Vendor accepts pending order -> status becomes accepted (200)
    let savedRecord;
    const pendingOrder = {
      _id: orderId,
      userId,
      productIds: [productId],
      status: "pending",
      vendorActionBy: null,
      vendorRespondedAt: null,
      rejectionReason: null,
      async save() {
        savedRecord = this;
        return this;
      },
      async populate() {
        return this;
      },
    };
    Order.findById = async () => pendingOrder;
    Product.findOne = () => ({ select: async () => ({ _id: productId }) });

    const acceptRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "accept" });

    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.success, true);
    assert.equal(acceptRes.body.message, "Order accepted successfully");
    assert.equal(acceptRes.body.data.status, "accepted");
    assert.equal(String(savedRecord.vendorActionBy), vendorId);
    assert.ok(savedRecord.vendorRespondedAt instanceof Date);
    assert.equal(savedRecord.rejectionReason, null);

    // 7. Re-responding to non-pending order returns 409
    const duplicateDecisionRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({ userId, action: "reject" });
    assert.equal(duplicateDecisionRes.status, 409);

    // 8. Vendor rejects another pending order with optional reason
    const rejectableOrder = {
      _id: orderId,
      userId,
      productIds: [productId],
      status: "pending",
      vendorActionBy: null,
      vendorRespondedAt: null,
      rejectionReason: null,
      async save() {
        return this;
      },
      async populate() {
        return this;
      },
    };
    Order.findById = async () => rejectableOrder;

    const rejectRes = await request(makeApp())
      .patch(`/api/vendor/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${vendorToken(vendorId)}`)
      .send({
        userId,
        status: "rejected",
        rejectionReason: "Out of stock",
      });

    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.success, true);
    assert.equal(rejectRes.body.message, "Order rejected successfully");
    assert.equal(rejectRes.body.data.status, "rejected");
    assert.equal(rejectRes.body.data.rejectionReason, "Out of stock");
  } finally {
    Vendor.findById = originalVendorFindById;
    Order.findById = originalOrderFindById;
    Product.findOne = originalProductFindOne;
  }
});
