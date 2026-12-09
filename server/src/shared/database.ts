import dotenv from "dotenv";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
export const prisma = new PrismaClient();
