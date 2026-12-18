const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const ShopType = require("./shopType.model");
const BusinessType = require("../businessType/businessType.model"); // Path verify kar lijiye
const uploadToCloudinary = require("../../../../utils/uploadToCloudinary");

// Helper: Check karein ki Cloudinary env vars configured hain ya nahi
const hasCloudinaryConfig = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );

// Helper: Disk se purani file delete karne ke liye
const deleteFileFromDisk = (filePath) => {
  if (!filePath || filePath.startsWith("http")) return;
  const relative = filePath.replace(/^[/\\]+/, "");
  const fullPath = path.isAbsolute(filePath) && fs.existsSync(filePath)
    ? filePath
    : path.join(process.cwd(), relative);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
};

// Helper: Uploaded icon ko Cloudinary (or fallback local disk) par store karne ke liye
const uploadShopTypeIcon = async (file) => {
  if (!file) {
    return { icon: "", iconPublicId: null, localFilePath: null };
  }

  if (Buffer.isBuffer(file.buffer)) {
    if (hasCloudinaryConfig()) {
      const uploaded = await uploadToCloudinary.upload(file.buffer, "metkart/shoptypes");
      return {
        icon: uploaded.url,
        iconPublicId: uploaded.publicId || uploaded.public_id || null,
        localFilePath: null,
      };
    }

    const uploadDir = path.join(process.cwd(), "uploads", "shoptypes");
    fs.mkdirSync(uploadDir, { recursive: true });
    const ext = path.extname(file.originalname || "") || ".png";
    const filename = `shoptype-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    const fullPath = path.join(uploadDir, filename);
    fs.writeFileSync(fullPath, file.buffer);
    return {
      icon: `/uploads/shoptypes/${filename}`,
      iconPublicId: null,
      localFilePath: fullPath,
    };
  }

  if (file.path) {
    return {
      icon: file.path.startsWith("http")
        ? file.path
        : `/uploads/shoptypes/${file.filename}`,
      iconPublicId: null,
      localFilePath: file.path,
    };
  }

  return { icon: "", iconPublicId: null, localFilePath: null };
};

// Helper: Cloudinary ya disk se purana/orphan icon safely delete karne ke liye
const cleanupShopTypeIcon = async ({ icon = "", iconPublicId = null, localFilePath = null } = {}) => {
  if (iconPublicId) {
    try {
      await uploadToCloudinary.deleteFromCloudinary(iconPublicId);
    } catch {
      // Ignore Cloudinary cleanup errors so main operation isn't blocked
    }
  }
  if (localFilePath) {
    deleteFileFromDisk(localFilePath);
  } else if (icon) {
    deleteFileFromDisk(icon);
  }
};

// Helper: Request se base URL (protocol + host) resolve karne ke liye
const resolveBaseUrl = (req) => {
  if (!req) return "";
  const configuredBaseUrl = String(process.env.BACKEND_URL || "").trim();
  if (configuredBaseUrl) {
    return configuredBaseUrl.replace(/\/+$/, "");
  }

  const rawHost =
    (typeof req.get === "function"
      ? req.get("x-forwarded-host") || req.get("host")
      : req.headers?.["x-forwarded-host"] || req.headers?.host) || "";
  const host = String(rawHost).split(",")[0].trim();
  if (!host) return "";

  const rawProto =
    (typeof req.get === "function"
      ? req.get("x-forwarded-proto")
      : req.headers?.["x-forwarded-proto"]) ||
    req.protocol ||
    "http";
  const proto = String(rawProto).split(",")[0].trim() || "http";
  return `${proto}://${host}`;
};

// Helper: Relative upload path ko full accessible URL mein convert karne ke liye
const toPublicUrl = (req, filePath) => {
  if (!filePath || typeof filePath !== "string") return filePath;
  const trimmed = filePath.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const normalized = trimmed.replace(/\\/g, "/");
  const relativePath = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const baseUrl = resolveBaseUrl(req);
  return baseUrl ? `${baseUrl}${relativePath}` : relativePath;
};

// Helper: BusinessType response object ko clean format karne ke liye
const formatBusinessType = (req, businessType) => {
  if (!businessType || typeof businessType !== "object") return businessType;
  const data =
    typeof businessType.toObject === "function"
      ? businessType.toObject()
      : { ...businessType };
  delete data.__v;

  if (typeof data.icon === "string") {
    data.icon = toPublicUrl(req, data.icon);
  } else if (data.icon && typeof data.icon === "object") {
    data.icon = {
      ...data.icon,
      ...(typeof data.icon.url === "string"
        ? { url: toPublicUrl(req, data.icon.url) }
        : {}),
    };
  }
  return data;
};

// Helper: ShopType response object se internal __v hatane aur full image URLs lagane ke liye
const formatShopType = (req, shopType, { omitBusinessTypeId = false } = {}) => {
  if (!shopType || typeof shopType !== "object") return shopType;
  const data =
    typeof shopType.toObject === "function"
      ? shopType.toObject()
      : { ...shopType };
  delete data.__v;
  delete data.iconPublicId;

  if (typeof data.icon === "string" && data.icon) {
    data.icon = toPublicUrl(req, data.icon);
  }

  if (omitBusinessTypeId) {
    delete data.businessType_id;
  } else if (
    data.businessType_id &&
    typeof data.businessType_id === "object" &&
    ("icon" in data.businessType_id || "name" in data.businessType_id)
  ) {
    data.businessType_id = formatBusinessType(req, data.businessType_id);
  }

  return data;
};

// 1. CREATE Shop Type (businessTypeId URL Params se)
// POST /api/admin/shopkeeper/shoptype/:businessTypeId
const createShopType = async (req, res) => {
  let uploadedIcon = null;
  try {
    const { businessTypeId } = req.params; // <-- URL Params se nikala
    const { name, subtitle, isActive } = req.body;

    // Params validation
    if (!businessTypeId || !mongoose.Types.ObjectId.isValid(businessTypeId)) {
      if (req.file?.path) deleteFileFromDisk(req.file.path);
      return res.status(400).json({
        success: false,
        message: "Valid businessTypeId is required in URL params",
      });
    }

    // Body validation
    if (!name || (subtitle !== undefined && typeof subtitle !== "string")) {
      if (req.file?.path) deleteFileFromDisk(req.file.path);
      return res.status(400).json({
        success: false,
        message: "Name is required and subtitle must be text when provided",
      });
    }

    // Check agar valid BusinessType exist karta hai DB mein
    const businessTypeExists = await BusinessType.findById(businessTypeId);
    if (!businessTypeExists) {
      if (req.file?.path) deleteFileFromDisk(req.file.path);
      return res.status(404).json({
        success: false,
        message: "Business Type not found with this ID",
      });
    }

    // Check duplicate name under the SAME business type
    const existing = await ShopType.findOne({
      businessType_id: businessTypeId,
      name: { $regex: new RegExp(`^${name.trim()}$`, "i") },
    });

    if (existing) {
      if (req.file?.path) deleteFileFromDisk(req.file.path);
      return res.status(409).json({
        success: false,
        message: "Shop type with this name already exists in this business type",
      });
    }

    // Icon upload (Cloudinary when configured, else local disk fallback)
    uploadedIcon = await uploadShopTypeIcon(req.file);

    const activeStatus =
      isActive !== undefined
        ? isActive === "true" || isActive === true
        : true;

    const shopType = await ShopType.create({
      businessType_id: businessTypeId,
      name: name.trim(),
      ...(subtitle !== undefined ? { subtitle: subtitle.trim() } : {}),
      icon: uploadedIcon.icon,
      ...(uploadedIcon.iconPublicId ? { iconPublicId: uploadedIcon.iconPublicId } : {}),
      isActive: activeStatus,
      createdBy: req.admin?._id,
    });

    return res.status(201).json({
      success: true,
      message: "Shop type created successfully",
      data: formatShopType(req, shopType),
    });
  } catch (error) {
    if (uploadedIcon) {
      await cleanupShopTypeIcon(uploadedIcon);
    } else if (req.file?.path) {
      deleteFileFromDisk(req.file.path);
    }
    return res.status(500).json({
      success: false,
      message: "Error creating shop type",
      error: error.message,
    });
  }
};

// 2. GET All Shop Types by Business Type ID (Params se)
// GET /api/admin/shopkeeper/shoptype/by-business/:businessTypeId
const getShopTypesByBusinessType = async (req, res) => {
  try {
    const { businessTypeId } = req.params;
    const { isActive } = req.query;

    if (!mongoose.Types.ObjectId.isValid(businessTypeId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid businessTypeId in URL",
      });
    }

    const businessType = await BusinessType.findById(businessTypeId);
    if (!businessType) {
      return res.status(404).json({
        success: false,
        message: "Business type not found",
      });
    }

    const filter = { businessType_id: businessTypeId };

    if (isActive !== undefined) {
      filter.isActive = isActive === "true" || isActive === true;
    }

    const shopTypes = await ShopType.find(filter).sort({ createdAt: -1 });
    const shopTypeData = shopTypes.map((shopType) =>
      formatShopType(req, shopType, { omitBusinessTypeId: true })
    );

    return res.status(200).json({
      success: true,
      businessType: formatBusinessType(req, {
        _id: businessType._id,
        name: businessType.name,
        desc: businessType.desc,
        icon: businessType.icon,
        isActive: businessType.isActive,
      }),
      count: shopTypeData.length,
      data: shopTypeData,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching shop types",
      error: error.message,
    });
  }
};

// 3. GET Single Shop Type By ID
// GET /api/admin/shopkeeper/shoptype/:id
const getShopTypeById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Shop Type ID",
      });
    }

    const shopType = await ShopType.findById(id).populate(
      "businessType_id",
      "name desc icon isActive"
    );

    if (!shopType) {
      return res.status(404).json({
        success: false,
        message: "Shop type not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: formatShopType(req, shopType),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching shop type",
      error: error.message,
    });
  }
};

// 4. UPDATE Shop Type
// PUT /api/admin/shopkeeper/shoptype/:id
const updateShopType = async (req, res) => {
  let uploadedIcon = null;
  try {
    const { id } = req.params;
    const { name, subtitle, isActive } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      if (req.file?.path) deleteFileFromDisk(req.file.path);
      return res.status(400).json({
        success: false,
        message: "Invalid Shop Type ID",
      });
    }

    const shopType = await ShopType.findById(id);
    if (!shopType) {
      if (req.file?.path) deleteFileFromDisk(req.file.path);
      return res.status(404).json({
        success: false,
        message: "Shop type not found",
      });
    }

    if (name && name.trim() !== shopType.name) {
      const duplicate = await ShopType.findOne({
        _id: { $ne: id },
        businessType_id: shopType.businessType_id,
        name: { $regex: new RegExp(`^${name.trim()}$`, "i") },
      });

      if (duplicate) {
        if (req.file?.path) deleteFileFromDisk(req.file.path);
        return res.status(409).json({
          success: false,
          message: "Another shop type with this name already exists in this business type",
        });
      }
      shopType.name = name.trim();
    }

    if (subtitle !== undefined) shopType.subtitle = subtitle.trim();
    if (isActive !== undefined) {
      shopType.isActive = isActive === "true" || isActive === true;
    }

    const previousIcon = shopType.icon;
    const previousIconPublicId = shopType.iconPublicId;

    if (req.file) {
      uploadedIcon = await uploadShopTypeIcon(req.file);
      shopType.icon = uploadedIcon.icon;
      shopType.iconPublicId = uploadedIcon.iconPublicId;
    }

    await shopType.save();

    if (req.file && (previousIcon || previousIconPublicId)) {
      await cleanupShopTypeIcon({
        icon: previousIcon,
        iconPublicId: previousIconPublicId,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Shop type updated successfully",
      data: formatShopType(req, shopType),
    });
  } catch (error) {
    if (uploadedIcon) {
      await cleanupShopTypeIcon(uploadedIcon);
    } else if (req.file?.path) {
      deleteFileFromDisk(req.file.path);
    }
    return res.status(500).json({
      success: false,
      message: "Error updating shop type",
      error: error.message,
    });
  }
};

// 5. DELETE Shop Type
// DELETE /api/admin/shopkeeper/shoptype/:id
const deleteShopType = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Shop Type ID",
      });
    }

    const shopType = await ShopType.findByIdAndDelete(id);
    if (!shopType) {
      return res.status(404).json({
        success: false,
        message: "Shop type not found",
      });
    }

    if (shopType.icon || shopType.iconPublicId) {
      await cleanupShopTypeIcon({
        icon: shopType.icon,
        iconPublicId: shopType.iconPublicId,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Shop type deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error deleting shop type",
      error: error.message,
    });
  }
};

// 6. GET ALL Shop Types (with optional isActive and businessTypeId filters)
// GET /api/admin/vendor/shoptype
const getAllShopTypes = async (req, res) => {
  try {
    const { isActive, businessTypeId } = req.query;
    const filter = {};

    if (businessTypeId) {
      if (!mongoose.Types.ObjectId.isValid(businessTypeId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid businessTypeId in query params",
        });
      }
      filter.businessType_id = businessTypeId;
    }

    if (isActive !== undefined) {
      filter.isActive = isActive === "true" || isActive === true;
    }

    const shopTypes = await ShopType.find(filter)
      .populate("businessType_id", "name desc icon isActive")
      .sort({ createdAt: -1 });

    const shopTypeData = shopTypes.map((shopType) =>
      formatShopType(req, shopType)
    );

    return res.status(200).json({
      success: true,
      count: shopTypeData.length,
      data: shopTypeData,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching shop types",
      error: error.message,
    });
  }
};

module.exports = {
  createShopType,
  getAllShopTypes,
  getShopTypesByBusinessType,
  getShopTypeById,
  updateShopType,
  deleteShopType,
};