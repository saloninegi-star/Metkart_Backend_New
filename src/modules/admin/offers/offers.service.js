const Offer = require("./offer.model");

async function createOffer(adminId, data) {
  if (data.code) {
    const existing = await Offer.findOne({ code: data.code.toUpperCase() });
    if (existing) {
      const err = new Error("Offer code already exists");
      err.statusCode = 409;
      throw err;
    }
  }

  const offer = await Offer.create({
    ...data,
    createdBy: adminId,
  });

  return offer;
}

module.exports = { createOffer };