import { createApp } from "./app.js";
import { openDatabase } from "./db.js";

const secret = process.env.JWT_SECRET ?? "";
if (secret.length < 32) {
  throw new Error("Set JWT_SECRET to a random value of at least 32 characters.");
}

const db = openDatabase(process.env.CORE_API_DB_PATH ?? "./data/core.sqlite");
const app = createApp({
  db,
  jwtSecret: secret,
  bootstrapAdminKey: process.env.ADMIN_BOOTSTRAP_KEY,
});
const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, () => {
  console.log(`Digital banking API listening on port ${port}`);
});

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
