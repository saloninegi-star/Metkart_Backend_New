const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("stream");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const User = require("../src/modules/user/auth/user.model");
const Menu = require("../src/modules/user/food/menu/menu.model");
const FoodRating = require("../src/modules/user/food/rating/rating.model");
const cloudinarySdk = require("../src/config/cloudinary");
const uploadToCloudinary = require("../src/utils/uploadToCloudinary");

const JWT_SECRET = "test-secret-that-is-long-enough-for-this-test";

function makeApp() {
  return createApp({ jwtSecret: JWT_SECRET, corsOrigin: "*" });
}

function makeUserToken(userId = "507f1f77bcf86cd799439011", role = "user") {
  return jwt.sign({ id: userId, email: "user@example.com", role }, JWT_SECRET, {
    expiresIn: "1h",
  });
}

test("uploadToCloudinary validates config and uploads/deletes buffers via configured Cloudinary SDK", async () => {
  const originalUploadStream = cloudinarySdk.uploader.upload_stream;
  const originalDestroy = cloudinarySdk.uploader.destroy;
  const prevCfg = { ...cloudinarySdk.config() };

  cloudinarySdk.config({
    cloud_name: "demo-cloud",
    api_key: "123456",
    api_secret: "secret-xyz",
    secure: true,
  });

  let capturedOptions = null;
  let capturedBytes = null;
  cloudinarySdk.uploader.upload_stream = (options, cb) => {
    capturedOptions = options;
    const chunks = [];
    return new Writable({
      write(chunk, _enc, next) {
        chunks.push(chunk);
        next();
      },
      final(next) {
        capturedBytes = Buffer.concat(chunks).toString("utf8");
        cb(null, {
          secure_url: "https://res.cloudinary.com/demo-cloud/image/upload/v1/metkart/food-ratings/abc.png",
          public_id: "metkart/food-ratings/abc",
          width: 400,
          height: 300,
          format: "png",
          bytes: 16,
        });
        next();
      },
    });
  };

  let destroyedId = null;
  cloudinarySdk.uploader.destroy = async (publicId) => {
    destroyedId = publicId;
    return { result: "ok" };
  };

  try {
    const result = await uploadToCloudinary(
      Buffer.from("fake-image-bytes"),
      "metkart/food-ratings"
    );

    assert.equal(capturedOptions.folder, "metkart/food-ratings");
    assert.equal(capturedOptions.resource_type, "image");
    assert.equal(capturedBytes, "fake-image-bytes");
    assert.equal(
      result.url,
      "https://res.cloudinary.com/demo-cloud/image/upload/v1/metkart/food-ratings/abc.png"
    );
    assert.equal(result.publicId, "metkart/food-ratings/abc");
    assert.equal(result.public_id, "metkart/food-ratings/abc");

    await uploadToCloudinary.deleteFromCloudinary(result.publicId);
    assert.equal(destroyedId, "metkart/food-ratings/abc");
  } finally {
    cloudinarySdk.uploader.upload_stream = originalUploadStream;
    cloudinarySdk.uploader.destroy = originalDestroy;
    cloudinarySdk.config(prevCfg);
  }
});

test("POST /api/user/food/ratings validates auth, productId, star rating, tags, comment, and photo mime types", async () => {
  const originalUserFindById = User.findById;
  const userId = "507f1f77bcf86cd799439011";
  const productId = "507f1f77bcf86cd799439051";

  User.findById = async () => ({ _id: userId, isVerified: true });

  try {
    const app = makeApp();

    // Missing token -> 401
    const noAuth = await request(app)
      .post("/api/user/food/ratings")
      .send({ productId, rating: 5 });
    assert.equal(noAuth.status, 401);

    // Vendor token -> 403
    const vendorAuth = await request(app)
      .post("/api/user/food/ratings")
      .set("Authorization", `Bearer ${makeUserToken(userId, "vendor")}`)
      .send({ productId, rating: 5 });
    assert.equal(vendorAuth.status, 403);

    // Invalid productId -> 400
    const badProductId = await request(app)
      .post("/api/user/food/ratings")
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .send({ productId: "not-an-id", rating: 5 });
    assert.equal(badProductId.status, 400);

    // Out of range / non-integer rating -> 400
    const badRating = await request(app)
      .post("/api/user/food/ratings")
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .send({ productId, rating: 6 });
    assert.equal(badRating.status, 400);

    const decimalRating = await request(app)
      .post("/api/user/food/ratings")
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .send({ productId, rating: 4.5 });
    assert.equal(decimalRating.status, 400);

    // Invalid photo mime types (PDF and SVG) rejected cleanly -> 400
    const badPdfRes = await request(app)
      .post(`/api/user/food/ratings/${productId}`)
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .field("rating", "5")
      .attach("images", Buffer.from("%PDF-1.4"), {
        filename: "doc.pdf",
        contentType: "application/pdf",
      });
    assert.equal(badPdfRes.status, 400);

    const badSvgRes = await request(app)
      .post(`/api/user/food/ratings/${productId}`)
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .field("rating", "5")
      .attach("images", Buffer.from("<svg></svg>"), {
        filename: "icon.svg",
        contentType: "image/svg+xml",
      });
    assert.equal(badSvgRes.status, 400);
  } finally {
    User.findById = originalUserFindById;
  }
});

test("user submits Figma rating with optional tags/comment/Cloudinary photos and enforces 1 rating per dish", async () => {
  const originalUserFindById = User.findById;
  const originalMenuFindOne = Menu.findOne;
  const originalFindOne = FoodRating.findOne;
  const originalCreate = FoodRating.create;
  const originalFind = FoodRating.find;
  const originalUpload = uploadToCloudinary.upload;
  const originalDelete = uploadToCloudinary.deleteFromCloudinary;

  const userId = "507f1f77bcf86cd799439011";
  const secondUserId = "507f1f77bcf86cd799439012";
  const productId = "507f1f77bcf86cd799439051";
  const menuId = "507f1f77bcf86cd799439052";
  const restaurantId = "507f1f77bcf86cd799439053";

  const ratingsStore = [];
  let uploadCalls = 0;

  User.findById = async (id) => ({
    _id: id,
    fullName: "Priya Verma",
    email: "priya@example.com",
    isVerified: true,
  });

  Menu.findOne = async () => ({
    _id: menuId,
    restaurantId,
    isActive: true,
    products: [{ _id: productId, dishName: "Margherita Pizza" }],
  });

  FoodRating.findOne = async ({ userId: uId, productId: pId }) =>
    ratingsStore.find(
      (r) => String(r.userId) === String(uId) && String(r.productId) === String(pId)
    ) || null;

  FoodRating.create = async (payload) => {
    const doc = {
      _id: `507f1f77bcf86cd79943910${ratingsStore.length + 1}`,
      ...payload,
      createdAt: new Date(),
      async populate() {
        this.userId = { _id: payload.userId, fullName: "Priya Verma", email: "priya@example.com" };
        return this;
      },
      toObject() {
        return { ...this };
      },
    };
    ratingsStore.push({ ...doc, userId: payload.userId });
    return doc;
  };

  FoodRating.find = (filter) => {
    const filtered = ratingsStore.filter((item) => {
      if (filter.productId && String(item.productId) !== String(filter.productId)) return false;
      if (filter.restaurantId && String(item.restaurantId) !== String(filter.restaurantId)) return false;
      return true;
    });
    return {
      sort: () => ({
        populate: async () => filtered,
      }),
      then: (resolve, reject) => Promise.resolve(filtered).then(resolve, reject),
    };
  };

  uploadToCloudinary.upload = async (_buffer, folder) => {
    uploadCalls += 1;
    return {
      url: `https://res.cloudinary.com/demo/image/upload/v1/${folder}/photo-${uploadCalls}.png`,
      public_id: `${folder}/photo-${uploadCalls}`,
      publicId: `${folder}/photo-${uploadCalls}`,
      format: "png",
    };
  };
  uploadToCloudinary.deleteFromCloudinary = async () => ({ result: "ok" });

  try {
    const app = makeApp();

    // 1. User 1 submits rating with only required fields via JSON (tags, comment, images omitted)
    const minimalRes = await request(app)
      .post("/api/user/food/ratings")
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .send({ productId, rating: 5 });

    assert.equal(minimalRes.status, 201);
    assert.equal(minimalRes.body.success, true);
    assert.equal(minimalRes.body.data.rating, 5);
    assert.equal(minimalRes.body.data.ratingLabel, "Exceptional (5/5)");
    assert.equal(minimalRes.body.data.dishName, "Margherita Pizza");
    assert.deepEqual(minimalRes.body.data.tags, []);
    assert.equal(minimalRes.body.data.comment, "");
    assert.deepEqual(minimalRes.body.data.images, []);
    assert.equal(minimalRes.body.summary.averageRating, 5);
    assert.equal(minimalRes.body.summary.totalRatings, 1);
    assert.equal(uploadCalls, 0);

    // 2. Same user cannot rate the same dish a second time -> 409 (and Cloudinary is NOT called)
    const duplicateRes = await request(app)
      .post(`/api/user/food/ratings/${productId}`)
      .set("Authorization", `Bearer ${makeUserToken(userId)}`)
      .field("rating", "4")
      .attach("images", Buffer.from("png-bytes"), {
        filename: "extra.png",
        contentType: "image/png",
      });

    assert.equal(duplicateRes.status, 409);
    assert.match(duplicateRes.body.error.message, /already rated/i);
    assert.equal(uploadCalls, 0);

    // 3. Second user submits full Figma rating (tags + comment + Cloudinary food photo)
    const fullRes = await request(app)
      .post(`/api/user/food/ratings/${productId}`)
      .set("Authorization", `Bearer ${makeUserToken(secondUserId)}`)
      .field("rating", "4")
      .field("tags", JSON.stringify(["Great Taste", "Fresh & Hot"]))
      .field("comment", "Crispy wood-fired crust and generous toppings!")
      .attach("images", Buffer.from("fake-png-data"), {
        filename: "pizza.png",
        contentType: "image/png",
      });

    assert.equal(fullRes.status, 201);
    assert.equal(uploadCalls, 1);
    assert.equal(fullRes.body.data.rating, 4);
    assert.equal(fullRes.body.data.ratingLabel, "Very Good (4/5)");
    assert.deepEqual(fullRes.body.data.tags, ["Great Taste", "Fresh & Hot"]);
    assert.equal(fullRes.body.data.comment, "Crispy wood-fired crust and generous toppings!");
    assert.equal(fullRes.body.data.images.length, 1);
    assert.match(fullRes.body.data.images[0].url, /^https:\/\/res\.cloudinary\.com\//);
    assert.equal(fullRes.body.data.images[0].publicId, "metkart/food-ratings/photo-1");
    assert.equal(fullRes.body.summary.averageRating, 4.5);
    assert.equal(fullRes.body.summary.totalRatings, 2);

    // 4. GET product ratings & GET restaurant ratings return summary + reviews
    const getProdRes = await request(app).get(`/api/user/food/ratings/${productId}`);
    assert.equal(getProdRes.status, 200);
    assert.equal(getProdRes.body.count, 2);
    assert.equal(getProdRes.body.summary.averageRating, 4.5);
    assert.equal(getProdRes.body.summary.breakdown["5"], 1);
    assert.equal(getProdRes.body.summary.breakdown["4"], 1);

    const getRestRes = await request(app).get(`/api/user/food/ratings/restaurant/${restaurantId}`);
    assert.equal(getRestRes.status, 200);
    assert.equal(getRestRes.body.count, 2);
  } finally {
    User.findById = originalUserFindById;
    Menu.findOne = originalMenuFindOne;
    FoodRating.findOne = originalFindOne;
    FoodRating.create = originalCreate;
    FoodRating.find = originalFind;
    uploadToCloudinary.upload = originalUpload;
    uploadToCloudinary.deleteFromCloudinary = originalDelete;
  }
});
