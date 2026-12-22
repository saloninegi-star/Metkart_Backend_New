const mongoose = require("mongoose");
const User = require("../../user/auth/user.model");
// Ye fields admin ko bhi response me nahi bhejne
const HIDDEN_FIELDS = "-passwordHash -otp -otpExpiresAt -otpAttempts -otpLockedUntil";

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// GET /api/admin/customers
exports.getCustomers = async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const { search, status, isVerified } = req.query;

    const filter = { deletedAt: null };

    if (status === "active" || status === "blocked") filter.status = status;
    if (isVerified === "true" || isVerified === "false") {
      filter.isVerified = isVerified === "true";
    }

    if (search) {
      const regex = new RegExp(escapeRegex(String(search).trim()), "i");
      filter.$or = [{ fullName: regex }, { email: regex }, { mobileNumber: regex }];
    }

    const [customers, total] = await Promise.all([
      User.find(filter)
        .select(HIDDEN_FIELDS)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    return res.json({
      success: true,
      data: customers,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    return next(err);
  }
};

// GET /api/admin/customers/:id
exports.getCustomerById = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid customer id" });
    }

    const customer = await User.findOne({ _id: id, deletedAt: null })
      .select(HIDDEN_FIELDS)
      .lean();

    if (!customer) {
      return res.status(404).json({ success: false, message: "Customer not found" });
    }

    return res.json({ success: true, data: customer });
  } catch (err) {
    return next(err);
  }
};