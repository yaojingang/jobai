import { createPool } from "./pool.js";
import { migrate } from "./migrate.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}
const db = createPool(url);
const ran = await migrate(db);
console.log(ran.length ? `已执行迁移：${ran.join(", ")}` : "数据库已是最新");
await db.end();
