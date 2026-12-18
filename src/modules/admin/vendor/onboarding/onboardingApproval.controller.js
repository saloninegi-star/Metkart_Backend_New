const mongoose = require("mongoose");
const Vendor = require("../../../vendor/auth/vendorAuth.model");
const BusinessType = require("../businessType/businessType.model");
const ProductCategory = require("../productCategory/productCategory.model");
const ShopType = require("../shopType/shopType.model");
const { validateOnboardingData } = require("../../../vendor/onboarding/onboarding.validation");

const ONBOARDING_TYPES = ["shopkeeper", "restaurant", "mechanic", "scrapVendor"];
const COMMON_EDITABLE_FIELDS = [
  "businessTypeId",
  "shopTypeId",
  "categoryId",
  "ownerFullName",
  "email",
  "mobileNumber",
  "whatsappUpdates",
  "primaryContactSameAsOwner",
  "primaryContactNumber",
  "location",
  "panNumber",
  "panFullName",
  "aadhaarNumber",
  "aadhaarFullName",
  "aadhaarAddress",
  "gstRegistered",
  "licenseRegistered",
  "bankAccountNumber",
  "ifscCode",
  "accountType",
  "termsAccepted",
];
const PROFILE_FIELDS_BY_TYPE = {
  shopkeeper: [...COMMON_EDITABLE_FIELDS, "shopkeeperName", "shopName"],
  restaurant: [
    ...COMMON_EDITABLE_FIELDS,
    "restaurantName",
    "cuisineTypes",
    "fssaiNumber",
    "fssaiLicenseNumber",
    "costForTwo",
    "diningAvailable",
  ],
  mechanic: [
    ...COMMON_EDITABLE_FIELDS,
    "garageName",
    "mechanicName",
    "serviceCategories",
    "servicesOffered",
    "supportedVehicles",
    "yearsExperience",
    "serviceCharge",
    "emergencyAvailable",
    "timing",
    "openTime",
    "closeTime",
    "openDays",
    "deviceType",
  ],
  scrapVendor: [
    ...COMMON_EDITABLE_FIELDS,
    "businessName",
    "scrapVendorName",
    "scrapCategories",
    "pickupAvailable",
  ],
};

function normalizeOnboardingType(type) {
  const normalized = String(type || "").toLowerCase();
  if (normalized === "mechanics") return "mechanic";
  if (normalized === "scrapvendor") return "scrapVendor";
  return ONBOARDING_TYPES.find((value) => value.toLowerCase() === normalized);
}
function withFileUrls(req, files = []) {
  const baseUrl = `${req.protocol}://${req.get("host")}`;
  return files.map((file) => {
    const f = typeof file.toObject === "function" ? file.toObject() : file;
    return {
      ...f,
      url: f.path ? `${baseUrl}/${String(f.path).replace(/\\/g, "/")}` : null,
    };
  });
}
exports.getAllOnboarding = async (req, res) => {
  try {
    const requestedType = req.query.type || req.query.businessType;
    const onboardingType = requestedType
      ? normalizeOnboardingType(requestedType)
      : null;

    if (requestedType && !onboardingType) {
      return res.status(400).json({
        success: false,
        message: `Invalid onboarding type. Use one of: ${ONBOARDING_TYPES.join(", ")}`,
      });
    }

    const filter = { onboardingType: { $in: ONBOARDING_TYPES } };
    if (onboardingType) filter.onboardingType = onboardingType;

    const vendors = await Vendor.find(filter)
      .select(
        "email onboardingType onboardingData onboardingFiles onboardingStatus onboardingReason status isProfileComplete createdAt updatedAt"
      )
      .sort({ createdAt: -1 });
    const records = vendors.map((vendor) =>
      typeof vendor.toObject === "function" ? vendor.toObject() : vendor
    );
    const categoryIds = [
      ...new Set(
        records
          .map((record) => record.onboardingData?.categoryId)
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map(String)
      ),
    ];
    const businessTypeIds = [
      ...new Set(
        records
          .map((record) => record.onboardingData?.businessTypeId)
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map(String)
      ),
    ];
    const shopTypeIds = [
      ...new Set(
        records
          .map((record) => record.onboardingData?.shopTypeId)
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map(String)
      ),
    ];
    const [businessTypes, categories, shopTypes] = await Promise.all([
      businessTypeIds.length
        ? BusinessType.find({ _id: { $in: businessTypeIds } }).select("_id name")
        : [],
      categoryIds.length
        ? ProductCategory.find({ _id: { $in: categoryIds } }).select(
          "_id productCategoryName"
        )
        : [],
      shopTypeIds.length
        ? ShopType.find({ _id: { $in: shopTypeIds } }).select("_id name")
        : [],
    ]);
    const businessTypesById = new Map(
      businessTypes.map((businessType) => [String(businessType._id), businessType.name])
    );
    const categoriesById = new Map(
      categories.map((category) => [String(category._id), category.productCategoryName])
    );
    const shopTypesById = new Map(
      shopTypes.map((shopType) => [String(shopType._id), shopType.name])
    );
    const countsByType = Object.fromEntries(
      ONBOARDING_TYPES.map((type) => [type, 0])
    );

    for (const record of records) {
      const type = record.onboardingType;
      if (Object.hasOwn(countsByType, type)) countsByType[type] += 1;
    }

    return res.status(200).json({
      success: true,
      count: vendors.length,
      selectedType: onboardingType,
      countsByType,
      data: records.map((record) => {
        const form = record.onboardingData || {};
        const businessTypeId = String(form.businessTypeId || "");
        const categoryId = String(form.categoryId || "");
        const shopTypeId = String(form.shopTypeId || "");
        return {
          id: String(record._id),
          vendorId: String(record._id),
          type: record.onboardingType,
          status: record.onboardingStatus === "approved" ? 1 : 0,
          onboardingStatus: record.onboardingStatus,
          reason: record.onboardingReason ?? null,
          vendorStatus: record.status,
          isProfileComplete: record.isProfileComplete,
          email: record.email,
          form: {
            ...form,
            businessTypeName:
              businessTypesById.get(businessTypeId) ?? form.businessTypeName ?? null,
            shopTypeName:
              shopTypesById.get(shopTypeId) ?? form.shopTypeName ?? null,
            productCategoryName:
              categoriesById.get(categoryId) ??
              form.productCategoryName ??
              null,
          },
          files: withFileUrls(req, record.onboardingFiles),
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        };
      }),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching vendor onboardings",
      error: error.message,
    });
  }
};

function getApprovalAction(action, status) {
  return action || (
    status === 1 || status === "1"
      ? "approve"
      : status === 0 || status === "0"
        ? "reject"
        : null
  );
}

function validateApprovalAction(action, reason) {
  const normalizedReason = typeof reason === "string" ? reason.trim() : "";
  if (!["approve", "reject", "block"].includes(action)) {
    return { error: "Action must be approve, reject, or block" };
  }
  if (["reject", "block"].includes(action) && !normalizedReason) {
    return { error: "A reason is required to reject or block a vendor" };
  }
  return { normalizedReason };
}

function applyApprovalAction(vendor, action, reason) {
  if (action === "approve") {
    vendor.onboardingStatus = "approved";
    vendor.status = "active";
    vendor.onboardingReason = null;
  } else if (action === "reject") {
    vendor.onboardingStatus = "rejected";
    vendor.onboardingReason = reason;
  } else {
    vendor.onboardingStatus = "blocked";
    vendor.status = "blocked";
    vendor.onboardingReason = reason;
  }
}

function mergeDetails(vendor, field, updates) {
  const current =
    typeof vendor[field]?.toObject === "function"
      ? vendor[field].toObject()
      : { ...(vendor[field] || {}) };
  vendor[field] = { ...current, ...updates };
}

function applyProfileUpdates(vendor, vendorType, updates) {
  const currentData = vendor.onboardingData || {};
  vendor.onboardingData = {
    ...currentData,
    ...updates,
    ...(updates.location
      ? { location: { ...(currentData.location || {}), ...updates.location } }
      : {}),
  };

  for (const field of [
    "ownerFullName",
    "email",
    "mobileNumber",
    "whatsappUpdates",
    "primaryContactSameAsOwner",
    "primaryContactNumber",
    "panNumber",
    "panFullName",
    "gstRegistered",
    "bankAccountNumber",
    "ifscCode",
    "accountType",
    "termsAccepted",
  ]) {
    if (updates[field] !== undefined) vendor[field] = updates[field];
  }
  if (updates.ownerFullName !== undefined) {
    vendor.fullName = updates.ownerFullName;
  }
  if (updates.location) {
    const currentLocation =
      typeof vendor.location?.toObject === "function"
        ? vendor.location.toObject()
        : { ...(vendor.location || {}) };
    vendor.location = { ...currentLocation, ...updates.location };
  }
  if (updates.panNumber !== undefined || updates.panFullName !== undefined) {
    const currentPan =
      typeof vendor.panDetails?.toObject === "function"
        ? vendor.panDetails.toObject()
        : { ...(vendor.panDetails || {}) };
    vendor.panDetails = {
      ...currentPan,
      ...(updates.panNumber !== undefined ? { panNumber: updates.panNumber } : {}),
      ...(updates.panFullName !== undefined ? { fullName: updates.panFullName } : {}),
    };
  }
  if (
    updates.aadhaarNumber !== undefined ||
    updates.aadhaarFullName !== undefined ||
    updates.aadhaarAddress !== undefined
  ) {
    const currentAadhaar =
      typeof vendor.aadhaarDetails?.toObject === "function"
        ? vendor.aadhaarDetails.toObject()
        : { ...(vendor.aadhaarDetails || {}) };
    vendor.aadhaarDetails = {
      ...currentAadhaar,
      ...(updates.aadhaarNumber !== undefined
        ? { aadhaarNumber: updates.aadhaarNumber }
        : {}),
      ...(updates.aadhaarFullName !== undefined
        ? { fullName: updates.aadhaarFullName }
        : {}),
      ...(updates.aadhaarAddress !== undefined
        ? { businessAddress: updates.aadhaarAddress }
        : {}),
    };
  }
  if (updates.gstRegistered !== undefined) {
    const currentGst =
      typeof vendor.gstDetails?.toObject === "function"
        ? vendor.gstDetails.toObject()
        : { ...(vendor.gstDetails || {}) };
    vendor.gstDetails = { ...currentGst, isRegistered: updates.gstRegistered };
  }
  if (
    updates.bankAccountNumber !== undefined ||
    updates.ifscCode !== undefined ||
    updates.accountType !== undefined
  ) {
    const currentBank =
      typeof vendor.bankDetails?.toObject === "function"
        ? vendor.bankDetails.toObject()
        : { ...(vendor.bankDetails || {}) };
    vendor.bankDetails = {
      ...currentBank,
      ...(updates.bankAccountNumber !== undefined
        ? { accountNumber: updates.bankAccountNumber }
        : {}),
      ...(updates.ifscCode !== undefined ? { ifscCode: updates.ifscCode } : {}),
      ...(updates.accountType !== undefined
        ? { accountType: updates.accountType }
        : {}),
    };
  }

  const typeFields = {
    shopkeeper: {
      shopkeeperDetails: ["shopkeeperName", "shopName"],
    },
    restaurant: {
      restaurantDetails: [
        "restaurantName",
        "cuisineTypes",
        "fssaiNumber",
        "fssaiLicenseNumber",
        "costForTwo",
        "diningAvailable",
      ],
    },
    mechanic: {
      mechanicDetails: [
        "garageName",
        "mechanicName",
        "serviceCategories",
        "servicesOffered",
        "yearsExperience",
        "serviceCharge",
        "emergencyAvailable",
        "supportedVehicles",
        "timing",
        "deviceType",
      ],
    },
    scrapVendor: {
      scrapVendorDetails: [
        "businessName",
        "scrapVendorName",
        "scrapCategories",
        "pickupAvailable",
      ],
    },
  };
  for (const [detailField, fields] of Object.entries(typeFields[vendorType] || {})) {
    const detailUpdates = Object.fromEntries(
      fields.filter((field) => updates[field] !== undefined)
        .map((field) => [field, updates[field]])
    );
    if (Object.keys(detailUpdates).length) {
      mergeDetails(vendor, detailField, detailUpdates);
    }
  }
  if (vendorType === "mechanic" && updates.licenseRegistered !== undefined) {
    const currentDetails =
      typeof vendor.mechanicDetails?.toObject === "function"
        ? vendor.mechanicDetails.toObject()
        : { ...(vendor.mechanicDetails || {}) };
    vendor.mechanicDetails = {
      ...currentDetails,
      licenseDetails: {
        ...(currentDetails.licenseDetails || {}),
        isRegistered: updates.licenseRegistered,
      },
    };
  }
}

exports.updateVendor = async (req, res) => {
  try {
    const { vendorId } = req.params;
    const body = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({ success: false, message: "Invalid vendor ID" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ success: false, message: "Request body must be a JSON object" });
    }

    const unsupportedBodyFields = Object.keys(body).filter(
      (field) => field !== "form"
    );
    if (unsupportedBodyFields.length) {
      return res.status(400).json({
        success: false,
        message: `Unsupported fields: ${unsupportedBodyFields.join(", ")}`,
      });
    }

    const hasForm = body.form !== undefined;
    if (!hasForm) {
      return res.status(400).json({
        success: false,
        message: "Provide vendor form fields",
      });
    }
    if (hasForm && (!body.form || typeof body.form !== "object" || Array.isArray(body.form))) {
      return res.status(400).json({ success: false, message: "form must be a JSON object" });
    }

    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res.status(404).json({ success: false, message: "Vendor not found" });
    }

    const vendorType = vendor.onboardingType || vendor.roleType;
    let profileUpdates = null;
    if (hasForm) {
      const formFields = Object.keys(body.form);
      if (!formFields.length) {
        return res.status(400).json({ success: false, message: "Provide at least one vendor form field" });
      }
      if (!vendorType || !PROFILE_FIELDS_BY_TYPE[vendorType]) {
        return res.status(409).json({
          success: false,
          message: "Vendor onboarding has not been started",
        });
      }
      const unsupportedFields = formFields.filter(
        (field) => !PROFILE_FIELDS_BY_TYPE[vendorType].includes(field)
      );
      if (unsupportedFields.length) {
        return res.status(400).json({
          success: false,
          message: `Unsupported ${vendorType} profile fields: ${unsupportedFields.join(", ")}`,
        });
      }
      const validated = validateOnboardingData(vendorType, body.form, {}, false);
      if (validated.errors.length) {
        return res.status(400).json({
          success: false,
          message: "Vendor profile data is invalid",
          errors: validated.errors,
        });
      }
      profileUpdates = validated.value;
      if (profileUpdates.email) {
        const normalizedEmail = profileUpdates.email.toLowerCase();
        const existingVendor = await Vendor.findOne({
          email: normalizedEmail,
          _id: { $ne: vendor._id },
        });
        if (existingVendor) {
          return res.status(409).json({
            success: false,
            message: "Email is already in use",
          });
        }
        profileUpdates.email = normalizedEmail;
      }
    }

    if (profileUpdates) {
      applyProfileUpdates(vendor, vendorType, profileUpdates);
      for (const field of ["businessTypeId", "shopTypeId", "categoryId"]) {
        if (profileUpdates[field] !== undefined) {
          vendor[field] = profileUpdates[field];
        }
      }
      if (profileUpdates.categoryId !== undefined) {
        vendor.productCategoryId = profileUpdates.categoryId;
      }
    }

    const form = vendor.onboardingData || {};
    const businessTypeId = String(form.businessTypeId || vendor.businessTypeId || "");
    const shopTypeId = String(form.shopTypeId || vendor.shopTypeId || "");
    const categoryId = String(
      form.categoryId || vendor.categoryId || vendor.productCategoryId || ""
    );
    const [businessType, shopType, category] = await Promise.all([
      mongoose.Types.ObjectId.isValid(businessTypeId)
        ? BusinessType.findById(businessTypeId).select("_id name")
        : null,
      mongoose.Types.ObjectId.isValid(shopTypeId)
        ? ShopType.findById(shopTypeId).select("_id name businessType_id")
        : null,
      mongoose.Types.ObjectId.isValid(categoryId)
        ? ProductCategory.findById(categoryId).select("_id productCategoryName shopTypeId")
        : null,
    ]);

    if (businessTypeId && !businessType) {
      return res.status(400).json({
        success: false,
        message: "Invalid businessTypeId",
      });
    }
    if (shopTypeId && !shopType) {
      return res.status(400).json({
        success: false,
        message: "Invalid shopTypeId",
      });
    }
    if (categoryId && !category) {
      return res.status(400).json({
        success: false,
        message: "Invalid categoryId",
      });
    }
    if (
      businessType &&
      shopType &&
      String(shopType.businessType_id) !== businessTypeId
    ) {
      return res.status(400).json({
        success: false,
        message: "shopTypeId does not belong to businessTypeId",
      });
    }
    if (
      shopType &&
      category &&
      String(category.shopTypeId) !== shopTypeId
    ) {
      return res.status(400).json({
        success: false,
        message: "categoryId does not belong to shopTypeId",
      });
    }

    await vendor.save();

    return res.status(200).json({
      success: true,
      message: "Vendor updated successfully",
      data: {
        vendorId: String(vendor._id),
        form: {
          ...form,
          businessTypeName: businessType?.name ?? form.businessTypeName ?? null,
          shopTypeName: shopType?.name ?? form.shopTypeName ?? null,
          productCategoryName:
            category?.productCategoryName ?? form.productCategoryName ?? null,
        },
        onboardingStatus: vendor.onboardingStatus,
        reason: vendor.onboardingReason ?? null,
        vendorStatus: vendor.status,
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email is already in use",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Error updating vendor",
      error: error.message,
    });
  }
};

exports.setOnboardingStatus = async (req, res) => {
  try {
    const { vendorId } = req.params;
    const { action, status, reason } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vendor ID",
      });
    }

    const approvalAction = getApprovalAction(action, status);
    const validation = validateApprovalAction(approvalAction, reason);
    if (validation.error) {
      return res.status(400).json({
        success: false,
        message: validation.error,
      });
    }
    const normalizedReason = validation.normalizedReason;

    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    if (!vendor.onboardingType) {
      return res.status(409).json({
        success: false,
        message: "Vendor onboarding has not been started",
      });
    }

    const onboardingData = vendor.onboardingData || {};
    const businessTypeId = onboardingData.businessTypeId;
    const businessType =
      businessTypeId && mongoose.Types.ObjectId.isValid(businessTypeId)
        ? await BusinessType.findById(businessTypeId).select("name")
        : null;

    applyApprovalAction(vendor, approvalAction, normalizedReason);
    await vendor.save();

    return res.status(200).json({
      success: true,
      message: {
        approve: "Vendor onboarding approved",
        reject: "Vendor onboarding rejected",
        block: "Vendor blocked",
      }[approvalAction],
      data: {
        vendorId: String(vendor._id),
        action: approvalAction,
        status: approvalAction === "approve" ? 1 : 0,
        onboardingStatus: vendor.onboardingStatus,
        reason: vendor.onboardingReason ?? null,
        vendorStatus: vendor.status,
        businessTypeId: businessTypeId ? String(businessTypeId) : null,
        businessTypeName: businessType?.name ?? null,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error updating vendor onboarding status",
      error: error.message,
    });
  }
};

exports.deleteVendor = async (req, res) => {
  try {
    const { vendorId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vendor ID",
      });
    }

    const vendor = await Vendor.findByIdAndDelete(vendorId);

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Vendor deleted successfully",
      data: {
        vendorId: String(vendor._id),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error deleting vendor",
      error: error.message,
    });
  }
};

exports.updateKycDocumentStatus = async (req, res) => {
  try {
    const { vendorId } = req.params;
    const { fieldName, url, status, reason } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(vendorId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vendor ID",
      });
    }

    if (!fieldName) {
      return res.status(400).json({
        success: false,
        message: "fieldName is required",
      });
    }

    if (!["verified", "rejected", "pending"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be verified, rejected, or pending",
      });
    }

    if (status === "rejected" && !reason?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Reason is required when rejecting a document",
      });
    }

    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: "Vendor not found",
      });
    }

    const file = (vendor.onboardingFiles || []).find(
      (item) =>
        item.fieldName === fieldName &&
        (!url || item.url === url)
    );

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "Document not found",
      });
    }
file.verificationStatus = status;
file.verificationReason =
  status === "rejected" ? reason?.trim() || null : null;
file.verifiedAt = status === "pending" ? null : new Date();

    await vendor.save();

    return res.status(200).json({
      success: true,
      message: "KYC document status updated successfully",
      data: {
        vendorId: String(vendor._id),
        fieldName,
         url,
        status,
        reason: file.verificationReason,
        verifiedAt: file.verifiedAt,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error updating KYC document status",
      error: error.message,
    });
  }
};