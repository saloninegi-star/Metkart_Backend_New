const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const OtherService = require("./otherServices.model");
const uploadToCloudinary = require("../../../utils/uploadToCloudinary");

const LOCAL_UPLOAD_DIR = path.join(process.cwd(), "uploads", "other-services");
const MIME_TO_EXT = new Map([
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);

function hasCloudinaryConfig() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseBoolean(value) {
  if (value === undefined) return undefined;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return null;
}

function extractUploadedFile(req) {
  if (req.file) return req.file;
  if (req.files && typeof req.files === "object") {
    return req.files.icon?.[0] || req.files.image?.[0] || null;
  }
  return null;
}

function resolveBaseUrl(req) {
  if (!req) return "";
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
}

function toPublicUrl(req, filePath) {
  if (!filePath || typeof filePath !== "string") return "";
  const trimmed = filePath.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const normalized = trimmed.replace(/\\/g, "/");
  const relativePath = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const baseUrl = resolveBaseUrl(req);
  return baseUrl ? `${baseUrl}${relativePath}` : relativePath;
}

function formatOtherService(req, service) {
  if (!service || typeof service !== "object") return service;
  const data =
    typeof service.toObject === "function" ? service.toObject() : { ...service };
  delete data.__v;
  delete data.iconPublicId;
  if (typeof data.icon === "string" && data.icon) {
    data.icon = toPublicUrl(req, data.icon);
  }
  return data;
}

async function storeServiceIcon(file) {
  if (!file) return { url: "", publicId: "" };

  if (hasCloudinaryConfig()) {
    const uploaded = await uploadToCloudinary.upload(
      file.buffer,
      "metkart/other-services"
    );
    return {
      url: uploaded.url,
      publicId: uploaded.publicId || uploaded.public_id || "",
    };
  }

  fs.mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true });
  const ext = MIME_TO_EXT.get((file.mimetype || "").toLowerCase()) || ".jpg";
  const filename = `service-${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`;
  const absolutePath = path.join(LOCAL_UPLOAD_DIR, filename);
  fs.writeFileSync(absolutePath, file.buffer);
  return {
    url: `/uploads/other-services/${filename}`,
    publicId: "",
  };
}

async function cleanupServiceIcon(iconUrl, publicId) {
  if (publicId && hasCloudinaryConfig()) {
    try {
      await uploadToCloudinary.deleteFromCloudinary(publicId);
    } catch {
      // Ignore cleanup errors
    }
    return;
  }

  if (!iconUrl || typeof iconUrl !== "string" || iconUrl.startsWith("http")) {
    return;
  }
  const normalized = iconUrl.replace(/^\/+/, "");
  const fullPath = path.resolve(process.cwd(), normalized);
  if (fullPath.startsWith(`${LOCAL_UPLOAD_DIR}${path.sep}`) && fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

/**
 * Create a new Other Service (Admin token required)
 * POST /api/admin/other-services
 */
const createOtherService = async (req, res) => {
  let uploadedIcon = null;
  try {
    const body = req.body || {};
    const { name, isActive } = body;
    const rawDescription = body.description ?? body.desc ?? body.subtitle;

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Service name is required",
      });
    }

    if (rawDescription !== undefined && typeof rawDescription !== "string") {
      return res.status(400).json({
        success: false,
        message: "Description must be text when provided",
      });
    }

    const parsedActive = parseBoolean(isActive);
    if (isActive !== undefined && parsedActive === null) {
      return res.status(400).json({
        success: false,
        message: "isActive must be a boolean",
      });
    }

    const trimmedName = name.trim();
    const existing = await OtherService.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(trimmedName)}$`, "i") },
    });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: "Other service with this name already exists",
      });
    }

    const file = extractUploadedFile(req);
    if (file) {
      uploadedIcon = await storeServiceIcon(file);
    } else if (typeof body.icon === "string" && body.icon.trim()) {
      uploadedIcon = { url: body.icon.trim(), publicId: "" };
    }

    const service = await OtherService.create({
      name: trimmedName,
      ...(rawDescription !== undefined ? { description: rawDescription.trim() } : {}),
      icon: uploadedIcon?.url || "",
      iconPublicId: uploadedIcon?.publicId || "",
      isActive: parsedActive !== undefined ? parsedActive : true,
      createdBy: req.admin?._id,
    });

    return res.status(201).json({
      success: true,
      message: "Other service created successfully",
      data: formatOtherService(req, service),
    });
  } catch (error) {
    if (uploadedIcon?.url || uploadedIcon?.publicId) {
      await cleanupServiceIcon(uploadedIcon.url, uploadedIcon.publicId);
    }
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Other service with this name already exists",
      });
    }
    return res.status(error.statusCode || 500).json({
      success: false,
      message: "Error creating other service",
      error: error.message,
    });
  }
};

/**
 * Get all Other Services
 * GET /api/admin/other-services
 */
const getAllOtherServices = async (req, res) => {
  try {
    const { isActive } = req.query || {};
    const filter = {};

    const parsedActive = parseBoolean(isActive);
    if (isActive !== undefined) {
      if (parsedActive === null) {
        return res.status(400).json({
          success: false,
          message: "isActive query parameter must be true or false",
        });
      }
      filter.isActive = parsedActive;
    }

    const services = await OtherService.find(filter).sort({ createdAt: -1 });
    const data = services.map((service) => formatOtherService(req, service));

    return res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching other services",
      error: error.message,
    });
  }
};

/**
 * Get single Other Service by ID
 * GET /api/admin/other-services/:id
 */
const getOtherServiceById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Other Service ID",
      });
    }

    const service = await OtherService.findById(id);
    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Other service not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: formatOtherService(req, service),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching other service",
      error: error.message,
    });
  }
};

/**
 * Update an Other Service by ID (Admin token required)
 * PUT /api/admin/other-services/:id
 */
const updateOtherService = async (req, res) => {
  let newlyUploadedIcon = null;
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Other Service ID",
      });
    }

    const service = await OtherService.findById(id);
    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Other service not found",
      });
    }

    const body = req.body || {};
    const { name, isActive } = body;
    const rawDescription = body.description ?? body.desc ?? body.subtitle;

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Service name must be a non-empty string",
        });
      }
      const trimmedName = name.trim();
      if (trimmedName !== service.name) {
        const duplicate = await OtherService.findOne({
          _id: { $ne: id },
          name: { $regex: new RegExp(`^${escapeRegex(trimmedName)}$`, "i") },
        });
        if (duplicate) {
          return res.status(409).json({
            success: false,
            message: "Another service with this name already exists",
          });
        }
        service.name = trimmedName;
      }
    }

    if (rawDescription !== undefined) {
      if (typeof rawDescription !== "string") {
        return res.status(400).json({
          success: false,
          message: "Description must be text when provided",
        });
      }
      service.description = rawDescription.trim();
    }

    if (isActive !== undefined) {
      const parsedActive = parseBoolean(isActive);
      if (parsedActive === null) {
        return res.status(400).json({
          success: false,
          message: "isActive must be a boolean",
        });
      }
      service.isActive = parsedActive;
    }

    const oldIconUrl = service.icon;
    const oldIconPublicId = service.iconPublicId;
    const file = extractUploadedFile(req);

    if (file) {
      newlyUploadedIcon = await storeServiceIcon(file);
      service.icon = newlyUploadedIcon.url;
      service.iconPublicId = newlyUploadedIcon.publicId;
    } else if (typeof body.icon === "string" && body.icon.trim()) {
      service.icon = body.icon.trim();
      service.iconPublicId = "";
    }

    await service.save();

    if (newlyUploadedIcon && (oldIconUrl || oldIconPublicId)) {
      await cleanupServiceIcon(oldIconUrl, oldIconPublicId);
    }

    return res.status(200).json({
      success: true,
      message: "Other service updated successfully",
      data: formatOtherService(req, service),
    });
  } catch (error) {
    if (newlyUploadedIcon?.url || newlyUploadedIcon?.publicId) {
      await cleanupServiceIcon(newlyUploadedIcon.url, newlyUploadedIcon.publicId);
    }
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Another service with this name already exists",
      });
    }
    return res.status(error.statusCode || 500).json({
      success: false,
      message: "Error updating other service",
      error: error.message,
    });
  }
};

/**
 * Delete an Other Service by ID (Admin token required)
 * DELETE /api/admin/other-services/:id
 */
const deleteOtherService = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Other Service ID",
      });
    }

    const service = await OtherService.findByIdAndDelete(id);
    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Other service not found",
      });
    }

    if (service.icon || service.iconPublicId) {
      await cleanupServiceIcon(service.icon, service.iconPublicId);
    }

    return res.status(200).json({
      success: true,
      message: "Other service deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error deleting other service",
      error: error.message,
    });
  }
};

module.exports = {
  createOtherService,
  getAllOtherServices,
  getOtherServiceById,
  updateOtherService,
  deleteOtherService,
};
