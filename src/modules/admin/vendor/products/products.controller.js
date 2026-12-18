const Product = require("../../../vendor/products/product.model");
const { publicProduct } = require("../../../vendor/products/products.controller");

exports.listProducts = async (req, res, next) => {
  try {
    const stockStatus = req.query.stockStatus;
    const allowedStatuses = ["all", "in_stock", "low_stock", "out_of_stock"];

if (stockStatus !== undefined && !allowedStatuses.includes(stockStatus)) {
  return res.status(400).json({
    success: false,
    message: "Invalid stockStatus. Use all, in_stock, low_stock, or out_of_stock.",
  });
}
const query = {};

if (stockStatus === "out_of_stock") {
  query.availableQuantity = 0;
} else if (stockStatus === "low_stock") {
  query.availableQuantity = { $gt: 0, $lt: 5 };
} else if (stockStatus === "in_stock") {
  query.availableQuantity = { $gte: 5 };
}
    const products = await Product.find(query)
      .select("-images.path")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      message: "Products retrieved successfully",
      totalProducts: products.length,
      data: products.map(publicProduct),
    });
  } catch (error) {
    return next(error);
  }
};