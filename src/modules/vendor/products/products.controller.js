const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const ApiError = require("../../../utils/ApiError");
const uploadToCloudinary = require("../../../utils/uploadToCloudinary");
const Product = require("./product.model");
const ProductCategory = require("../../admin/vendor/productCategory/productCategory.model");
const storageDirectory = path.resolve(process.cwd(), "storage", "vendor-products");

const editableFields = new Set([
  "title",
  "category",
  "categoryId",
  "description",
  "weightVolume",
  "expiryDate",
  "price",
  "availableQuantity",
  "inStock",
  "status",
]);

function parseBooleanFlag(rawValue, fieldName) {
  if (typeof rawValue === "boolean") {
    return rawValue;
  }
  if (typeof rawValue === "string") {
    const normalized = rawValue.trim().toLowerCase();
    if (["true", "1", "yes"].includes(normalized)) return true;
    if (["false", "0", "no"].includes(normalized)) return false;
  }
  throw new ApiError(400, `${fieldName} must be a boolean`);
}

function removeFile(filePath) {
  if (typeof filePath !== "string" || !filePath) return;
  const resolvedPath = path.resolve(filePath);
  if (
    resolvedPath.startsWith(`${storageDirectory}${path.sep}`) &&
    fs.existsSync(resolvedPath)
  ) {
    fs.unlinkSync(resolvedPath);
  }
}

async function removeCloudinaryImages(images) {
  const publicIds = images.map((image) => image.publicId).filter(Boolean);
  await Promise.all(publicIds.map((publicId) => uploadToCloudinary.deleteFromCloudinary(publicId)));
}

async function cleanupUploadedImages(images, originalError) {
  try {
    await removeCloudinaryImages(images);
    return originalError;
  } catch (cleanupError) {
    return new AggregateError(
      [originalError, cleanupError],
      "Product image operation failed and Cloudinary cleanup was unsuccessful"
    );
  }
}

async function imageMetadata(files) {
  const images = [];
  try {
    for (const file of files) {
      const uploaded = await uploadToCloudinary.upload(
        file.buffer,
        "metkart/vendor-products"
      );
      images.push({
        filename: path.basename(file.originalname || uploaded.publicId),
        url: uploaded.url,
        publicId: uploaded.publicId,
        mimeType: file.mimetype,
        size: uploaded.bytes || file.size,
      });
    }
    return images;
  } catch (error) {
    if (!images.length) throw error;
    throw await cleanupUploadedImages(images, error);
  }
}

async function removeProductImages(images) {
  for (const image of images) removeFile(image.path);
  await removeCloudinaryImages(images);
}

function publicProduct(product) {
  const value = typeof product.toObject === "function" ? product.toObject() : product;
  const inStock =
    typeof value.inStock === "boolean"
      ? value.inStock
      : value.availableQuantity !== undefined
        ? Number(value.availableQuantity) > 0
        : true;
  return {
    ...value,
    id: String(value._id),
    vendorId: String(value.vendorId),
    inStock,
    images: (value.images || []).map((image, index) => ({
      filename: image.filename,
      mimeType: image.mimeType,
      size: image.size,
      isCover: index === 0,
      url:
        image.url ||
        `/api/vendor/products/${value._id}/images/${encodeURIComponent(image.filename)}`,
    })),
  };
}

exports.publicProduct = publicProduct;
exports.removeProductImages = removeProductImages;

function parseProductData(body, partial) {
  const data = body || {};
  const unknownFields = Object.keys(data).filter((key) => !editableFields.has(key));
  if (unknownFields.length) {
    throw new ApiError(400, `Unsupported product fields: ${unknownFields.join(", ")}`);
  }

  const result = {};
  for (const key of ["title", "description", "weightVolume"]) {
    if (data[key] === undefined) {
      if (!partial) throw new ApiError(400, `${key} is required`);
      continue;
    }
    if (typeof data[key] !== "string" || !data[key].trim()) {
      throw new ApiError(400, `${key} must be a non-empty string`);
    }
    result[key] = data[key].trim();
  }

  if (data.category !== undefined) {
    if (typeof data.category !== "string" || !data.category.trim()) {
      throw new ApiError(400, "category must be a non-empty string");
    }
    result.category = data.category.trim();
  } else if (data.categoryId === undefined && !partial) {
    throw new ApiError(400, "category or categoryId is required");
  }

  if (data.categoryId !== undefined) {
    if (typeof data.categoryId !== "string" || !mongoose.Types.ObjectId.isValid(data.categoryId)) {
      throw new ApiError(400, "categoryId must be a valid category ID");
    }
    result.categoryId = data.categoryId;
  }

  if (data.expiryDate !== undefined) {
    if (data.expiryDate === "") {
      result.expiryDate = null;
    } else {
      const expiryDate = new Date(data.expiryDate);
      if (!Number.isFinite(expiryDate.getTime())) {
        throw new ApiError(400, "expiryDate must be a valid date");
      }
      result.expiryDate = expiryDate;
    }
  }

  for (const key of ["price", "availableQuantity"]) {
    if (data[key] === undefined) {
      if (!partial) throw new ApiError(400, `${key} is required`);
      continue;
    }
    const numberValue =
      typeof data[key] === "string" && data[key].trim() !== ""
        ? Number(data[key])
        : data[key];
    if (
      typeof numberValue !== "number" ||
      !Number.isFinite(numberValue) ||
      numberValue < 0 ||
      (key === "availableQuantity" && !Number.isInteger(numberValue))
    ) {
      throw new ApiError(
        400,
        key === "price"
          ? "price must be a non-negative number"
          : "availableQuantity must be a non-negative integer"
      );
    }
    result[key] = numberValue;
  }

  if (data.inStock !== undefined) {
    result.inStock = parseBooleanFlag(data.inStock, "inStock");
  } else if (!partial) {
    result.inStock = result.availableQuantity > 0;
  }

  if (data.status !== undefined) {
    if (!["draft", "published"].includes(data.status)) {
      throw new ApiError(400, "status must be draft or published");
    }
    result.status = data.status;
  } else if (!partial) {
    result.status = "draft";
  }

  return result;
}

async function resolveProductCategory(data) {
  if (data.categoryId) {
    const category = await ProductCategory.findById(data.categoryId);
    if (!category || !category.isActive) {
      throw new ApiError(404, "Product category not found or inactive");
    }
    data.categoryId = String(category._id);
    data.category = category.productCategoryName;
    return data;
  }

  if (typeof data.category === "string") {
    if (mongoose.Types.ObjectId.isValid(data.category)) {
      const category = await ProductCategory.findById(data.category);
      if (!category || !category.isActive) {
        throw new ApiError(404, "Product category not found or inactive");
      }
      data.categoryId = String(category._id);
      data.category = category.productCategoryName;
      return data;
    }
  }

  return data;
}

function validatePublishedImages(status, images) {
  if (status === "published" && images.length < 3) {
    throw new ApiError(400, "At least 3 product images are required to publish");
  }
}

exports.listProducts = async (req, res, next) => {
  try {
    const query = {};
    if (req.query?.inStock !== undefined && req.query.inStock !== "") {
      query.inStock = parseBooleanFlag(req.query.inStock, "inStock");
    }
    const products = await Product.find(query).sort({ createdAt: -1 });
    return res.status(200).json({
      success: true,
      data: products.map(publicProduct),
    });
  } catch (error) {
    return next(error);
  }
};

exports.createProduct = async (req, res, next) => {
  let uploadedImages = [];
  try {
    const data = await resolveProductCategory(parseProductData(req.body, false));
    const files = req.files || [];
    validatePublishedImages(data.status, files);
    uploadedImages = await imageMetadata(files);
    const product = await Product.create({
      ...data,
      vendorId: req.vendor._id,
      images: uploadedImages,
    });
    return res.status(201).json({ success: true, data: publicProduct(product) });
  } catch (error) {
    return next(
      uploadedImages.length
        ? await cleanupUploadedImages(uploadedImages, error)
        : error
    );
  }
};

exports.updateProduct = async (req, res, next) => {
  let saved = false;
  let uploadedImages = [];
  try {
    const product = await Product.findOne({
      _id: req.params.productId,
      vendorId: req.vendor._id,
    });
    if (!product) throw new ApiError(404, "Product not found");

    const data = await resolveProductCategory(parseProductData(req.body, true));
    const files = req.files || [];
    const hasUploadedImages = files.length > 0;
    validatePublishedImages(
      data.status || product.status,
      hasUploadedImages ? files : product.images
    );
    if (hasUploadedImages) uploadedImages = await imageMetadata(files);
    const previousImages = hasUploadedImages ? [...(product.images || [])] : [];

    Object.assign(product, data);
    if (hasUploadedImages) product.images = uploadedImages;
    await product.save();
    saved = true;

    if (hasUploadedImages) await removeProductImages(previousImages);
    return res.status(200).json({ success: true, data: publicProduct(product) });
  } catch (error) {
    return next(
      !saved && uploadedImages.length
        ? await cleanupUploadedImages(uploadedImages, error)
        : error
    );
  }
};

exports.toggleProductStock = async (req, res, next) => {
  try {
    const body = req.body;
    if (body !== undefined && (body === null || typeof body !== "object" || Array.isArray(body))) {
      throw new ApiError(400, "Request body must be a JSON object");
    }

    const keys = body ? Object.keys(body) : [];
    const unknownFields = keys.filter((key) => key !== "inStock");
    if (unknownFields.length) {
      throw new ApiError(400, `Unsupported stock toggle fields: ${unknownFields.join(", ")}`);
    }

    const product = await Product.findOne({
      _id: req.params.productId,
      vendorId: req.vendor._id,
    });
    if (!product) throw new ApiError(404, "Product not found");

    const currentStock =
      typeof product.inStock === "boolean"
        ? product.inStock
        : product.availableQuantity !== undefined
          ? Number(product.availableQuantity) > 0
          : true;

    const nextStock =
      body && Object.hasOwn(body, "inStock") && body.inStock !== undefined
        ? parseBooleanFlag(body.inStock, "inStock")
        : !currentStock;

    product.inStock = nextStock;
    await product.save();

    return res.status(200).json({
      success: true,
      message: nextStock ? "Product marked as in stock" : "Product marked as out of stock",
      data: publicProduct(product),
    });
  } catch (error) {
    return next(error);
  }
};

exports.deleteProduct = async (req, res, next) => {
  try {
    const product = await Product.findOneAndDelete({
      _id: req.params.productId,
      vendorId: req.vendor._id,
    });
    if (!product) throw new ApiError(404, "Product not found");

    await removeProductImages(product.images || []);
    return res.status(200).json({
      success: true,
      message: "Product deleted successfully",
      data: { id: String(product._id) },
    });
  } catch (error) {
    return next(error);
  }
};

exports.getProductImage = async (req, res, next) => {
  try {
    const product = await Product.findOne({ _id: req.params.productId });
    if (!product) throw new ApiError(404, "Product not found");

    const image = (product.images || []).find(
      (item) => item.filename === path.basename(req.params.filename)
    );
    if (!image) throw new ApiError(404, "Product image not found");

    if (image.url) return res.redirect(image.url);

    if (!image.path) throw new ApiError(404, "Product image not found");
    const filePath = path.resolve(process.cwd(), image.path);
    if (!filePath.startsWith(`${storageDirectory}${path.sep}`) || !fs.existsSync(filePath)) {
      throw new ApiError(404, "Product image not found");
    }
    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) return next(error);
      return undefined;
    });
  } catch (error) {
    return next(error);
  }
};
