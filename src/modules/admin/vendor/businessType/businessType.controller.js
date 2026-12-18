const BusinessType = require("./businessType.model");
const uploadToCloudinary = require("../../../../utils/uploadToCloudinary");

const resolveBaseUrl = (req) => {
  const configuredBaseUrl = String(process.env.BACKEND_URL || "").trim();
  if (configuredBaseUrl) return configuredBaseUrl.replace(/\/+$/, "");

  const host =
    req?.get?.("x-forwarded-host") ||
    req?.get?.("host") ||
    req?.headers?.["x-forwarded-host"] ||
    req?.headers?.host ||
    "";
  if (!host) return "";

  const proto =
    req?.get?.("x-forwarded-proto") ||
    req?.protocol ||
    "http";
  return `${String(proto).split(",")[0]}://${String(host).split(",")[0].trim()}`;
};

const toPublicUrl = (req, icon) => {
  if (!icon) return icon;
  const data = typeof icon.toObject === "function" ? icon.toObject() : { ...icon };

  if (typeof data.url === "string" && !/^https?:\/\//i.test(data.url)) {
    const baseUrl = resolveBaseUrl(req);
    const relativeUrl = data.url.replace(/\\/g, "/").replace(/^\/+/, "");
    data.url = baseUrl ? `${baseUrl}/${relativeUrl}` : `/${relativeUrl}`;
  }

  return data;
};

const formatBusinessType = (req, businessType) => {
  if (!businessType) return businessType;
  const data =
    typeof businessType.toObject === "function"
      ? businessType.toObject()
      : { ...businessType };
  data.icon = toPublicUrl(req, data.icon);
  delete data.__v;
  return data;
};

// 1. CREATE
exports.createBusinessType = async (req, res) => {
  try {
    const { name, desc, isActive } = req.body;

    // Check agar icon upload hua hai ya nahi
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please upload an icon image",
      });
    }

    // Name already exist to nahi karta
    const existingType = await BusinessType.findOne({
      name: { $regex: new RegExp(`^${name}$`, "i") },
    });

    if (existingType) {
      return res.status(400).json({
        success: false,
        message: "Business type with this name already exists",
      });
    }

    const uploaded = await uploadToCloudinary(req.file.buffer, "metkart/business-types");
    const iconData = {
      url: uploaded.url,
      public_id: uploaded.publicId,
    };

    const businessType = await BusinessType.create({
      name,
      desc,
      icon: iconData,
      isActive: isActive !== undefined ? isActive : true,
    });

    return res.status(201).json({
      success: true,
      message: "Business type created successfully",
      data: formatBusinessType(req, businessType),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to create business type",
    });
  }
};

// 2. READ ALL
exports.getAllBusinessTypes = async (req, res) => {
  try {
    const { isActive } = req.query;
    let filter = {};

    if (isActive !== undefined) {
      filter.isActive = isActive === "true";
    }

    const businessTypes = await BusinessType.find(filter).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: businessTypes.length,
      data: businessTypes.map((businessType) =>
        formatBusinessType(req, businessType)
      ),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch business types",
    });
  }
};

// 3. READ SINGLE
exports.getBusinessTypeById = async (req, res) => {
  try {
    const { id } = req.params;
    const businessType = await BusinessType.findById(id);

    if (!businessType) {
      return res.status(404).json({
        success: false,
        message: "Business type not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: formatBusinessType(req, businessType),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Error fetching business type",
    });
  }
};

// 4. UPDATE
exports.updateBusinessType = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, desc, isActive } = req.body;

    const existingBusinessType = await BusinessType.findById(id);
    if (!existingBusinessType) {
      return res.status(404).json({
        success: false,
        message: "Business type not found",
      });
    }

    let iconData = existingBusinessType.icon;

    if (req.file) {
      const uploaded = await uploadToCloudinary(
        req.file.buffer,
        "metkart/business-types"
      );
      iconData = {
        url: uploaded.url,
        public_id: uploaded.publicId,
      };
    }

    const updatedBusinessType = await BusinessType.findByIdAndUpdate(
      id,
      {
        name: name || existingBusinessType.name,
        desc: desc || existingBusinessType.desc,
        isActive: isActive !== undefined ? isActive : existingBusinessType.isActive,
        icon: iconData,
      },
      { new: true, runValidators: true }
    );

    return res.status(200).json({
      success: true,
      message: "Business type updated successfully",
      data: formatBusinessType(req, updatedBusinessType),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update business type",
    });
  }
};

// 5. DELETE
exports.deleteBusinessType = async (req, res) => {
  try {
    const { id } = req.params;
    const businessType = await BusinessType.findByIdAndDelete(id);

    if (!businessType) {
      return res.status(404).json({
        success: false,
        message: "Business type not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Business type deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to delete business type",
    });
  }
};