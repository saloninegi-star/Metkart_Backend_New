const { createOfferSchema } = require("./offers.validation");
const offersService = require("./offers.service");

exports.createOffer = async (req, res) => {
  try {
    const parsed = createOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        })),
      });
    }

    const adminId = req.admin?.id || req.user?.id || null;
    const offer = await offersService.createOffer(adminId, parsed.data);

    return res.status(201).json({
      success: true,
      message: "Offer created successfully",
      data: offer,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : "Error creating offer",
      ...(error.statusCode ? {} : { error: error.message }),
    });
  }
};