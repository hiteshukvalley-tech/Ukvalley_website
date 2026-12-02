import { MongoClient } from "mongodb";
// Safety: refuses the live database (MONGODB_DB "ukvalley") unless ALLOW_PROD_WRITE=1.
if ((process.env.MONGODB_DB || "ukvalley") === "ukvalley" && process.env.ALLOW_PROD_WRITE !== "1") {
  console.error("Refusing to write to the live database (MONGODB_DB=ukvalley). Set ALLOW_PROD_WRITE=1 to override.");
  process.exit(2);
}
const c = new MongoClient(process.env.MONGODB_URI); await c.connect();
const col = c.db(process.env.MONGODB_DB || undefined).collection("hireRoles");
const docs = await col.find({}, { projection: { _id: 1, order: 1, published: 1 } }).sort({ order: 1 }).toArray();
console.log(docs.map((d) => `${d.order}:${d._id}${d.published ? "" : " (draft)"}`).join("\n"));
await c.close();
