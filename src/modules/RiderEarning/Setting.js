const mongoose = require("mongoose");

const settingSchema = new mongoose.Schema({
  baseFare: { type: Number, default: 20 },
  perKmRate: { type: Number, default: 6 },
});
module.exports = mongoose.model("Setting", settingSchema);