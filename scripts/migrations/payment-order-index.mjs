// Dry run by default. Use --apply to create the index declared by the Payment model.
import mongoose from "mongoose";

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is required.");
const dbName = process.env.MONGODB_DB_NAME?.trim() || "test";
try {
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  const payments = mongoose.connection.db.collection("payments");
  const indexes = await payments.indexes();
  if (indexes.some(i => Object.keys(i.key)[0] === "orderNumber" && !i.partialFilterExpression && !i.hidden)) {
    console.log("The payment order number index already exists.");
  } else if (process.argv.includes("--apply")) {
    await payments.createIndex({ orderNumber: 1 }, { name: "orderNumber_1" });
    console.log("Created payments.orderNumber_1");
  } else {
    console.log("Missing payments.orderNumber_1. No changes made.");
  }
  const plan = await payments.find({ orderNumber: "INDEX_CHECK_ONLY" }).limit(1).explain("executionStats");
  console.log("Documents examined for a missing order:", plan.executionStats.totalDocsExamined);
} catch (error) {
  console.error("Payment index check failed", error.name, error.code);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
