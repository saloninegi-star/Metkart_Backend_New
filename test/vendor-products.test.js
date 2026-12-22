const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const Product = require("../src/modules/vendor/products/product.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");
const ProductCategory = require("../src/modules/admin/vendor/productCategory/productCategory.model");
const uploadToCloudinary = require("../src/utils/uploadToCloudinary");
const adminProductsController = require("../src/modules/admin/vendor/products/products.controller");
const {
  createProduct,
  deleteProduct,
  toggleProductStock,
  updateProduct,
} = require("../src/modules/vendor/products/products.controller");

function responseRecorder() {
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

test("vendor product mutations require a bearer token", async () => {
  const app = createApp({
    jwtSecret: "test-secret-that-is-long-enough-for-this-test",
    corsOrigin: "*",
  });
  const protectedRoutes = [
    ["post", "/api/vendor/products"],
    ["put", "/api/vendor/products/product-1"],
    ["patch", "/api/vendor/products/product-1/stock"],
    ["put", "/api/vendor/products/product-1/stock"],
    ["patch", "/api/vendor/products/product-1/in-stock"],
    ["delete", "/api/vendor/products/product-1"],
  ];

  for (const [method, route] of protectedRoutes) {
    const response = await request(app)[method](route);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${route}`);
  }
});

test("product images are publicly accessible", async () => {
  const originalFindOne = Product.findOne;
  Product.findOne = async (query) => {
    assert.deepEqual(query, { _id: "product-1" });
    return null;
  };

  try {
    const response = await request(
      createApp({
        jwtSecret: "test-secret-that-is-long-enough-for-this-test",
        corsOrigin: "*",
      })
    ).get("/api/vendor/products/product-1/images/image.webp");

    assert.equal(response.status, 404);
  } finally {
    Product.findOne = originalFindOne;
  }
});

test("create product saves Figma fields and sets the first image as cover", async () => {
  const originalCreate = Product.create;
  const originalUpload = uploadToCloudinary.upload;
  const vendorId = "507f1f77bcf86cd799439011";
  Product.create = async (data) => ({ _id: "product-1", ...data });
  uploadToCloudinary.upload = async (buffer, folder) => {
    assert.ok(Buffer.isBuffer(buffer));
    assert.equal(folder, "metkart/vendor-products");
    return {
      url: "https://res.cloudinary.com/metkart/image/upload/cover.webp",
      publicId: "metkart/vendor-products/cover",
      bytes: buffer.length,
    };
  };
  const res = responseRecorder();

  try {
    await createProduct(
      {
        vendor: { _id: vendorId },
        body: {
          title: "Organic Honey",
          category: "Grocery",
          description: "Raw local honey",
          weightVolume: "500g",
          expiryDate: "2027-01-15",
          price: "450",
          availableQuantity: "10",
        },
        files: [
          {
            originalname: "cover.webp",
            buffer: Buffer.from("image"),
            mimetype: "image/webp",
            size: 20,
          },
        ],
      },
      res,
      (error) => {
        throw error;
      }
    );

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.vendorId, vendorId);
    assert.equal(res.body.data.status, "draft");
    assert.equal(res.body.data.title, "Organic Honey");
    assert.equal(res.body.data.images[0].isCover, true);
    assert.equal(
      res.body.data.images[0].url,
      "https://res.cloudinary.com/metkart/image/upload/cover.webp"
    );
    assert.equal(res.body.data.images[0].publicId, undefined);
  } finally {
    Product.create = originalCreate;
    uploadToCloudinary.upload = originalUpload;
  }
});

test("create product resolves categoryId to its category name", async () => {
  const originalCreate = Product.create;
  const originalFindById = ProductCategory.findById;
  const categoryId = "507f1f77bcf86cd799439011";
  const vendorId = "507f1f77bcf86cd799439012";
  ProductCategory.findById = async (id) => {
    assert.equal(id, categoryId);
    return {
      _id: categoryId,
      productCategoryName: "Grains",
      isActive: true,
    };
  };
  Product.create = async (data) => ({ _id: "product-1", ...data });
  const res = responseRecorder();

  try {
    await createProduct(
      {
        vendor: { _id: vendorId },
        body: {
          title: "Organic Rice",
          categoryId,
          description: "Premium rice",
          weightVolume: "5kg",
          price: "500",
          availableQuantity: "20",
        },
        files: [],
      },
      res,
      (error) => {
        throw error;
      }
    );

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.categoryId, categoryId);
    assert.equal(res.body.data.category, "Grains");
  } finally {
    Product.create = originalCreate;
    ProductCategory.findById = originalFindById;
  }
});

test("admin product listing returns Cloudinary image URLs and keeps legacy image routes", async () => {
  const originalFind = Product.find;
  const cloudinaryProduct = {
    _id: "product-cloud",
    vendorId: "vendor-1",
    title: "Cloudinary product",
    images: [
      {
        filename: "cloud.webp",
        url: "https://res.cloudinary.com/metkart/image/upload/cloud.webp",
        publicId: "metkart/vendor-products/cloud",
        mimeType: "image/webp",
        size: 20,
      },
    ],
  };
  const legacyProduct = {
    _id: "product-local",
    vendorId: "vendor-1",
    title: "Legacy product",
    images: [
      {
        filename: "local.webp",
        path: "storage/vendor-products/local.webp",
        mimeType: "image/webp",
        size: 20,
      },
    ],
  };
  Product.find = () => ({
    select() {
      return this;
    },
    sort() {
      return [cloudinaryProduct, legacyProduct];
    },
  });
  const res = responseRecorder();

  try {
    await adminProductsController.listProducts({}, res, (error) => {
      throw error;
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.message, "Products retrieved successfully");
    assert.equal(res.body.totalProducts, 2);
    assert.equal(
      res.body.data[0].images[0].url,
      "https://res.cloudinary.com/metkart/image/upload/cloud.webp"
    );
    assert.equal(
      res.body.data[1].images[0].url,
      "/api/vendor/products/product-local/images/local.webp"
    );
  } finally {
    Product.find = originalFind;
  }
});

test("publishing a product requires at least three images", async () => {
  const originalCreate = Product.create;
  Product.create = async () => {
    throw new Error("A product missing the image requirement must not be stored");
  };
  const res = responseRecorder();
  let nextError;

  try {
    await createProduct(
      {
        vendor: { _id: "507f1f77bcf86cd799439011" },
        body: {
          title: "Organic Honey",
          category: "Grocery",
          description: "Raw local honey",
          weightVolume: "500g",
          price: "450",
          availableQuantity: "10",
          status: "published",
        },
        files: [],
      },
      res,
      (error) => {
        nextError = error;
      }
    );

    assert.equal(res.statusCode, null);
    assert.equal(nextError.statusCode, 400);
    assert.equal(nextError.message, "At least 3 product images are required to publish");
  } finally {
    Product.create = originalCreate;
  }
});

test("update and delete only target the authenticated vendor's product", async () => {
  const originalFindOne = Product.findOne;
  const originalFindOneAndDelete = Product.findOneAndDelete;
  const vendorId = "507f1f77bcf86cd799439011";
  const queries = [];
  Product.findOne = async (query) => {
    queries.push(query);
    return null;
  };
  Product.findOneAndDelete = async (query) => {
    queries.push(query);
    return null;
  };

  try {
    for (const handler of [updateProduct, deleteProduct]) {
      let nextError;
      const res = responseRecorder();
      await handler(
        {
          vendor: { _id: vendorId },
          params: { productId: "another-vendor-product" },
          body: {},
          files: [],
        },
        res,
        (error) => {
          nextError = error;
        }
      );
      assert.equal(nextError.statusCode, 404);
      assert.equal(nextError.message, "Product not found");
    }

    assert.deepEqual(queries, [
      { _id: "another-vendor-product", vendorId },
      { _id: "another-vendor-product", vendorId },
    ]);
  } finally {
    Product.findOne = originalFindOne;
    Product.findOneAndDelete = originalFindOneAndDelete;
  }
});

test("update changes supplied product fields without changing vendor ownership", async () => {
  const originalFindOne = Product.findOne;
  const vendorId = "507f1f77bcf86cd799439011";
  const product = {
    _id: "product-1",
    vendorId,
    title: "Old title",
    category: "Grocery",
    description: "Description",
    weightVolume: "500g",
    price: 450,
    availableQuantity: 10,
    images: [],
    status: "draft",
    async save() {},
  };
  Product.findOne = async (query) => {
    assert.deepEqual(query, { _id: "product-1", vendorId });
    return product;
  };
  const res = responseRecorder();

  try {
    await updateProduct(
      {
        vendor: { _id: vendorId },
        params: { productId: "product-1" },
        body: { title: "Updated honey" },
        files: [],
      },
      res,
      (error) => {
        throw error;
      }
    );

    assert.equal(res.statusCode, 200);
    assert.equal(product.title, "Updated honey");
    assert.equal(product.vendorId, vendorId);
  } finally {
    Product.findOne = originalFindOne;
  }
});

test("delete removes the vendor-owned product and confirms deletion", async () => {
  const originalFindOneAndDelete = Product.findOneAndDelete;
  const vendorId = "507f1f77bcf86cd799439011";
  Product.findOneAndDelete = async (query) => {
    assert.deepEqual(query, { _id: "product-1", vendorId });
    return { _id: "product-1", images: [] };
  };
  const res = responseRecorder();

  try {
    await deleteProduct(
      {
        vendor: { _id: vendorId },
        params: { productId: "product-1" },
      },
      res,
      (error) => {
        throw error;
      }
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data, { id: "product-1" });
  } finally {
    Product.findOneAndDelete = originalFindOneAndDelete;
  }
});

test("admin can delete any vendor product and confirms deletion", async () => {
  const originalFindByIdAndDelete = Product.findByIdAndDelete;
  Product.findByIdAndDelete = async (productId) => {
    assert.equal(productId, "507f1f77bcf86cd799439012");
    return { _id: "507f1f77bcf86cd799439012", images: [] };
  };
  const res = responseRecorder();

  try {
    await adminProductsController.deleteProduct(
      { params: { productId: "507f1f77bcf86cd799439012" } },
      res,
      (error) => {
        throw error;
      }
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.message, "Product deleted successfully");
    assert.deepEqual(res.body.data, { id: "507f1f77bcf86cd799439012" });
  } finally {
    Product.findByIdAndDelete = originalFindByIdAndDelete;
  }
});

test("public product listing includes vendor-created drafts", async () => {
  const originalFind = Product.find;
  const draftProduct = {
    _id: "product-1",
    vendorId: "507f1f77bcf86cd799439011",
    title: "Organic Honey",
    status: "draft",
    images: [],
  };
  Product.find = (query) => ({
    sort: async (sortOrder) => {
      assert.deepEqual(query, {});
      assert.deepEqual(sortOrder, { createdAt: -1 });
      return [draftProduct];
    },
  });

  try {
    const response = await request(
      createApp({
        jwtSecret: "test-secret-that-is-long-enough-for-this-test",
        corsOrigin: "*",
      })
    )
      .get("/api/vendor/products");

    assert.equal(response.status, 200);
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0].title, "Organic Honey");
    assert.equal(response.body.data[0].status, "draft");
  } finally {
    Product.find = originalFind;
  }
});

test("createProduct sets inStock based on payload or availableQuantity and updateProduct supports inStock", async () => {
  const originalCreate = Product.create;
  const originalFindOne = Product.findOne;
  const vendorId = "507f1f77bcf86cd799439011";
  Product.create = async (data) => ({ _id: "product-1", ...data });

  try {
    const resCreate = responseRecorder();
    await createProduct(
      {
        vendor: { _id: vendorId },
        body: {
          title: "Paneer Butter Masala",
          category: "Main Course",
          description: "Rich tomato gravy",
          weightVolume: "300g",
          price: "240",
          availableQuantity: "12",
          inStock: "false",
        },
        files: [],
      },
      resCreate,
      (error) => {
        throw error;
      }
    );
    assert.equal(resCreate.statusCode, 201);
    assert.equal(resCreate.body.data.inStock, false);

    const existing = {
      _id: "product-1",
      vendorId,
      title: "Paneer Butter Masala",
      category: "Main Course",
      description: "Rich tomato gravy",
      weightVolume: "300g",
      price: 240,
      availableQuantity: 12,
      inStock: false,
      images: [],
      status: "draft",
      async save() {},
    };
    Product.findOne = async () => existing;

    const resUpdate = responseRecorder();
    await updateProduct(
      {
        vendor: { _id: vendorId },
        params: { productId: "product-1" },
        body: { inStock: "true" },
        files: [],
      },
      resUpdate,
      (error) => {
        throw error;
      }
    );
    assert.equal(resUpdate.statusCode, 200);
    assert.equal(resUpdate.body.data.inStock, true);
  } finally {
    Product.create = originalCreate;
    Product.findOne = originalFindOne;
  }
});

test("PATCH /api/vendor/products/:productId/stock toggles and sets inStock with vendor ownership and validation", async () => {
  const originalVendorFindById = Vendor.findById;
  const originalProductFindOne = Product.findOne;
  const secret = process.env.JWT_SECRET || "your_metkart_jwt_secret_key";
  const vendorId = "507f1f77bcf86cd799439011";

  let saveCount = 0;
  const product = {
    _id: "507f1f77bcf86cd799439055",
    vendorId,
    title: "Paneer Butter Masala",
    category: "Main Course",
    description: "Rich gravy",
    weightVolume: "300g",
    price: 240,
    availableQuantity: 15,
    inStock: true,
    images: [],
    status: "published",
    async save() {
      saveCount += 1;
      return this;
    },
  };

  Vendor.findById = async () => ({
    _id: vendorId,
    email: "vendor@example.com",
    isEmailVerified: true,
    status: "active",
  });
  Product.findOne = async (query) => {
    if (query._id === product._id && String(query.vendorId) === vendorId) {
      return product;
    }
    return null;
  };

  try {
    const token = jwt.sign(
      { id: vendorId, email: "vendor@example.com", role: "vendor" },
      secret
    );
    const app = createApp({ jwtSecret: secret, corsOrigin: "*" });

    // 1. Explicit false sets out of stock
    const outRes = await request(app)
      .patch(`/api/vendor/products/${product._id}/stock`)
      .set("Authorization", `Bearer ${token}`)
      .send({ inStock: false });
    assert.equal(outRes.status, 200);
    assert.equal(outRes.body.success, true);
    assert.equal(outRes.body.message, "Product marked as out of stock");
    assert.equal(outRes.body.data.inStock, false);
    assert.equal(saveCount, 1);

    // 2. Empty body flips back to true
    const flipRes = await request(app)
      .patch(`/api/vendor/products/${product._id}/stock`)
      .set("Authorization", `Bearer ${token}`)
      .send({});
    assert.equal(flipRes.status, 200);
    assert.equal(flipRes.body.message, "Product marked as in stock");
    assert.equal(flipRes.body.data.inStock, true);
    assert.equal(saveCount, 2);

    // 3. PUT /in-stock or /stock with explicit boolean works
    const putRes = await request(app)
      .put(`/api/vendor/products/${product._id}/stock`)
      .set("Authorization", `Bearer ${token}`)
      .send({ inStock: false });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.body.data.inStock, false);

    // 4. Invalid boolean or unsupported field -> 400
    const badBoolRes = await request(app)
      .patch(`/api/vendor/products/${product._id}/stock`)
      .set("Authorization", `Bearer ${token}`)
      .send({ inStock: "maybe" });
    assert.equal(badBoolRes.status, 400);

    const badFieldRes = await request(app)
      .patch(`/api/vendor/products/${product._id}/stock`)
      .set("Authorization", `Bearer ${token}`)
      .send({ price: 999 });
    assert.equal(badFieldRes.status, 400);

    // 5. Non-existent or other vendor's product -> 404
    const notFoundRes = await request(app)
      .patch("/api/vendor/products/other-vendor-product/stock")
      .set("Authorization", `Bearer ${token}`)
      .send({ inStock: true });
    assert.equal(notFoundRes.status, 404);
  } finally {
    Vendor.findById = originalVendorFindById;
    Product.findOne = originalProductFindOne;
  }
});

test("GET /api/vendor/products supports optional inStock query filter", async () => {
  const originalFind = Product.find;
  const queries = [];
  Product.find = (query) => {
    queries.push(query);
    return {
      sort: async () => [],
    };
  };

  try {
    const app = createApp({
      jwtSecret: "test-secret-that-is-long-enough-for-this-test",
      corsOrigin: "*",
    });

    const resTrue = await request(app).get("/api/vendor/products?inStock=true");
    assert.equal(resTrue.status, 200);
    assert.deepEqual(queries[0], { inStock: true });

    const resFalse = await request(app).get("/api/vendor/products?inStock=false");
    assert.equal(resFalse.status, 200);
    assert.deepEqual(queries[1], { inStock: false });

    const resInvalid = await request(app).get("/api/vendor/products?inStock=invalid");
    assert.equal(resInvalid.status, 400);
  } finally {
    Product.find = originalFind;
  }
});
