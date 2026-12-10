import { Router } from "express";
import multer from "multer";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { prisma } from "../../shared/database";
import { currentUser, requireRole } from "../acesso";
import { modality } from "../carga-horaria";
import { analyzeCertificate, buildRuleObservations } from "../verificacao-ia";
import { deleteCertificate, persistCertificate, readCertificate } from "../../shared/certificate-storage";
const uploadDir = process.env.UPLOAD_DIR || "uploads";
mkdirSync(uploadDir, { recursive: true });
const upload = multer({ dest: uploadDir, limits: { fileSize: 10 * 1024 * 1024 }, fileFilter: (_req, file, cb) => cb(null, ["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(file.mimetype)) });
function certificateMimeType(bytes: Buffer): { mime: string; extension: string } | null {
  if (bytes.subarray(0, 5).toString() === "%PDF-") return { mime: "application/pdf", extension: "pdf" };
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: "image/png", extension: "png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: "image/jpeg", extension: "jpg" };
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return { mime: "image/webp", extension: "webp" };
  return null;
}
export const submissionRouter = Router();
submissionRouter.get("/", (req, res, next) => { const user = currentUser(req); prisma.activity.findMany({ where: user.role === "COORDENADOR" ? {} : { studentId: user.id }, orderBy: { createdAt: "desc" } }).then(rows => res.json(rows)).catch(next); });
submissionRouter.post("/analyze", requireRole("ESTUDANTE"), upload.single("certificate"), async (req, res, next) => {
  const controller = new AbortController();
  req.on("aborted", () => controller.abort());
  try {
    if (!req.file) return res.status(400).json({ error: "Anexe um PDF ou imagem válido (máximo 10 MB)." });
    console.info(JSON.stringify({ component: "submission", event: "certificate_received", mimeType: req.file.mimetype, bytes: req.file.size }));
    const result = await analyzeCertificate({ title: req.body.title, institution: req.body.institution, performedAt: req.body.performedAt, modalityId: req.body.modalityId, declaredHours: Number(req.body.declaredHours) || undefined, entryYear: Number(req.body.entryYear) || undefined, observations: typeof req.body.observations === "string" ? req.body.observations.slice(0, 1000) : undefined, filePath: req.file.path, mimeType: req.file.mimetype, signal: controller.signal });
    console.info(JSON.stringify({ component: "submission", event: "certificate_analysis_finished", mimeType: req.file.mimetype, extractedFields: ["title", "institution", "performedAt", "declaredHours", "modalityId"].filter(field => result[field as keyof typeof result] !== "" && result[field as keyof typeof result] !== null), observationsGenerated: Boolean(result.report) }));
    if (!req.aborted) res.json(result);
  } catch (error) { next(error); }
  finally { if (req.file) await rm(req.file.path, { force: true }).catch(() => undefined); }
});
submissionRouter.get("/:id/certificate", async (req, res, next) => {
  try {
    const user = currentUser(req);
    const activity = await prisma.activity.findUnique({ where: { id: req.params.id } });
    if (!activity || (user.role !== "COORDENADOR" && activity.studentId !== user.id)) return res.status(404).json({ error: "Certificado não encontrado." });
    const certificate = await readCertificate(activity.certificatePath);
    const type = certificateMimeType(certificate);
    if (!type) return res.status(415).json({ error: "Formato do certificado não reconhecido." });
    res.set({ "Content-Type": type.mime, "Content-Disposition": `inline; filename="certificado.${type.extension}"`, "X-Content-Type-Options": "nosniff" }).send(certificate);
  } catch (error) { next(error); }
});
submissionRouter.delete("/:id", requireRole("ESTUDANTE"), async (req, res, next) => {
  try {
    const user = currentUser(req);
    const activityId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const activity = await prisma.activity.findUnique({ where: { id: activityId } });
    if (!activity || activity.studentId !== user.id) return res.status(404).json({ error: "Atividade não encontrada." });
    if (activity.status !== "EM_ANALISE") return res.status(409).json({ error: "Somente atividades pendentes podem ser excluídas." });
    await prisma.activity.delete({ where: { id: activity.id } });
    await deleteCertificate(activity.certificatePath).catch(error => console.error(JSON.stringify({ component: "storage", event: "certificate_delete_failed", activityId: activity.id, message: error instanceof Error ? error.message : "unknown_error" })));
    res.status(204).end();
  } catch (error) { next(error); }
});
submissionRouter.post("/", requireRole("ESTUDANTE"), upload.single("certificate"), async (req, res, next) => {
  let storedReference: string | undefined;
  let keepLocalFile = false;
  try {
    const { title, institution, performedAt, modalityId, declaredHours } = req.body;
    const hours = Number(declaredHours);
    const entryYear = Number(req.body.entryYear);
    const date = new Date(performedAt);
    if (!Number.isInteger(entryYear) || entryYear < 1950 || entryYear > new Date().getFullYear()) return res.status(400).json({ error: "Informe um ano de ingresso válido para conferir o período da atividade." });
    if (!title?.trim() || !institution?.trim() || !performedAt || Number.isNaN(date.getTime()) || !modality(modalityId) || !Number.isFinite(hours) || hours <= 0 || !req.file) return res.status(400).json({ error: "Informe todos os dados e anexe PDF ou imagem (máximo 10 MB)." });
    const suppliedReport = typeof req.body.aiReport === "string" ? req.body.aiReport.slice(0, 5000) : "";
    const skipAiAnalysis = req.body.skipAiAnalysis === "true";
    const studentObservations = typeof req.body.observations === "string" ? req.body.observations.trim().slice(0, 1000) : "";
    const manualRuleObservations = buildRuleObservations({ performedAt: req.body.performedAt, modalityId, declaredHours: hours, entryYear }, studentObservations);
    const baseReport = skipAiAnalysis
      ? "Análise automática cancelada pelo estudante. Certificado para conferência manual da coordenação."
      : suppliedReport || (await analyzeCertificate({ title, institution, performedAt, modalityId, declaredHours: hours, entryYear, observations: studentObservations, filePath: req.file.path, mimeType: req.file.mimetype })).report;
    const currentRuleNotes = manualRuleObservations.split("\n").filter(note => note && !baseReport.includes(note));
    const report = [baseReport, ...currentRuleNotes].filter(Boolean).join("\n").slice(0, 5000);
    storedReference = await persistCertificate(req.file.path, currentUser(req).id, req.file.mimetype);
    const updated = await prisma.activity.create({ data: { studentId: currentUser(req).id, title: title.trim(), institution: institution.trim(), performedAt: date, modalityId, declaredHours: hours, certificatePath: storedReference, aiReport: report, aiAnalyzedAt: new Date() } });
    keepLocalFile = storedReference === req.file.path;
    res.status(201).json(updated);
  } catch (error) {
    if (storedReference && storedReference !== req.file?.path) await deleteCertificate(storedReference).catch(() => undefined);
    next(error);
  } finally {
    if (req.file && !keepLocalFile) await rm(req.file.path, { force: true }).catch(() => undefined);
  }
});
