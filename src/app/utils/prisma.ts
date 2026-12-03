import { PrismaClient } from "@prisma/client";
// loads .env (DATABASE_URL) for any entry point that uses Prisma
import "../config/index.js";

const prisma = new PrismaClient();

export default prisma;
