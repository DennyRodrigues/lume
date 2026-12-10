import express from "express";
import cors from "cors";
import path from "node:path";
import { submissionRouter } from "./modules/submissao";
import { evaluationRouter } from "./modules/avaliacao";
import { MODALITIES, REQUIRED_HOURS } from "./modules/carga-horaria";
import { authRouter, authenticate, ensureDemoAccounts } from "./modules/acesso";
const app = express();
const webDist = path.resolve(__dirname, "../../web/dist");
app.set("trust proxy", 1);
app.use(cors({ origin: process.env.WEB_ORIGIN || "http://localhost:5173", credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api/auth", authRouter);
app.use("/api", authenticate);
app.get("/api/rules", (_req, res) => res.json({ requiredHours: REQUIRED_HOURS, modalities: MODALITIES, resolution: "Resolução nº 03/2017 — Anexo A (vigência a confirmar com a coordenação)." }));
app.use("/api/activities", submissionRouter);
app.use("/api/reviews", evaluationRouter);
app.use(express.static(webDist));
app.get("*", (_req, res) => res.sendFile("index.html", { root: webDist }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  const details = error instanceof Error ? error.message : "Falha desconhecida.";
  res.status(500).json({ error: "Erro interno ao processar a solicitação.", ...(process.env.NODE_ENV !== "production" ? { details } : {}) });
});
async function start() {
  await ensureDemoAccounts();
  app.listen(Number(process.env.PORT || 3000), "0.0.0.0", () => console.log(`LUME API em :${process.env.PORT || 3000}`));
}
void start().catch(error => { console.error("Falha ao iniciar a API:", error); process.exitCode = 1; });
