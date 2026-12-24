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
async function deleteOffer(id) {
  const offer = await Offer.findByIdAndDelete(id);

  if (!offer) {
    const err = new Error("Offer not found");
    err.statusCode = 404;
    throw err;
  }

  return offer;
}

async function updateOffer(id, adminId, data) {
  const existingOffer = await Offer.findById(id);

  if (!existingOffer) {
    const err = new Error("Offer not found");
    err.statusCode = 404;
    throw err;
  }

  if (data.code) {
    const duplicate = await Offer.findOne({
      code: data.code.toUpperCase(),
      _id: { $ne: id },
    });

    if (duplicate) {
      const err = new Error("Offer code already exists");
      err.statusCode = 409;
      throw err;
    }
  }

  const updatedOffer = await Offer.findByIdAndUpdate(
    id,
    {
      ...data,
      ...(adminId ? { updatedBy: adminId } : {}),
    },
    { new: true, runValidators: true }
  );

  return updatedOffer;
}
module.exports = { createOffer, deleteOffer, updateOffer };