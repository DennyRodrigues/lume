import { GoogleGenAI } from "@google/genai";
import { readFile } from "node:fs/promises";
import { extractCertificatePdf } from "./pdf-local";
import { MODALITIES, REQUIRED_HOURS } from "../carga-horaria";

type Input = { title?: string; institution?: string; performedAt?: string; modalityId?: string; declaredHours?: number; entryYear?: number; observations?: string; filePath: string; mimeType: string; signal?: AbortSignal };
export type CertificateExtraction = { title: string; institution: string; performedAt: string; declaredHours: number | null; modalityId: string; report: string };
const modalityIds = ["programas-projetos", "anais-eventos", "revista-cientifica", "livro-capitulo", "publicacao-nao-cientifica", "palestrante", "eventos-ouvinte", "estagio", "defesas", "representacao", "outras"];
const GEMINI_REQUEST_TIMEOUT_MS = 120_000;
const systemInstruction = "Extraia dados de certificados acadêmicos para sugerir o preenchimento do formulário. Nunca invente informações nem aprove ou rejeite atividades.";
const extractionSchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    institution: { type: "string" },
    performedAt: { type: "string" },
    declaredHours: { anyOf: [{ type: "number" }, { type: "null" }] },
    modalityId: { type: "string", enum: [...modalityIds, ""] },
    observations: { type: "string" }
  },
  required: ["title", "institution", "performedAt", "declaredHours", "modalityId", "observations"],
  additionalProperties: false
};

function log(event: string, details: Record<string, unknown> = {}) {
  console.info(JSON.stringify({ component: "ai", event, at: new Date().toISOString(), ...details }));
}

function emptyExtraction(report: string): CertificateExtraction {
  return { title: "", institution: "", performedAt: "", declaredHours: null, modalityId: "", report };
}

function parseExtraction(content: string): Omit<CertificateExtraction, "report"> & { observations: string } {
  const json = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const parsed = JSON.parse(json) as Record<string, unknown>;
  return {
    title: typeof parsed.title === "string" ? parsed.title.slice(0, 180) : "",
    institution: typeof parsed.institution === "string" ? parsed.institution.slice(0, 180) : "",
    performedAt: typeof parsed.performedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.performedAt) ? parsed.performedAt : "",
    declaredHours: typeof parsed.declaredHours === "number" && Number.isFinite(parsed.declaredHours) && parsed.declaredHours > 0 ? parsed.declaredHours : null,
    modalityId: typeof parsed.modalityId === "string" && modalityIds.includes(parsed.modalityId) ? parsed.modalityId : "",
    observations: typeof parsed.observations === "string" ? parsed.observations.slice(0, 3000) : ""
  };
}

export function buildRuleObservations(fields: { performedAt: string; modalityId: string; declaredHours: number | null; entryYear?: number }, studentNotes?: string) {
  const alerts: string[] = [];
  if (!fields.performedAt) alerts.push("Não foi possível confirmar a data de realização no certificado; confira manualmente.");
  else if (fields.entryYear && Number(fields.performedAt.slice(0, 4)) < fields.entryYear) alerts.push(`Possível não enquadramento: a atividade ocorreu antes do ingresso informado no curso (${fields.entryYear}).`);
  if (!fields.entryYear) alerts.push("Informe/confirme o ano de ingresso do estudante para validar o período da atividade.");
  const rule = MODALITIES.find(item => item.id === fields.modalityId);
  if (!rule) alerts.push("Não foi possível confirmar uma modalidade prevista nas regras da plataforma.");
  else {
    if (rule.hoursPerParticipation && fields.declaredHours !== null && fields.declaredHours > rule.hoursPerParticipation)
      alerts.push(`Confira a carga horária: a referência de “${rule.name}” indica ${rule.hoursPerParticipation}h por participação.`);
    if (rule.maxHours && fields.declaredHours !== null && fields.declaredHours > rule.maxHours)
      alerts.push(`A carga declarada excede o limite acumulado de ${rule.maxHours}h para “${rule.name}”.`);
    if (rule.note) alerts.push(`Atenção à regra de “${rule.name}”: ${rule.note}`);
  }
  const sections = [fields.entryYear ? `Ano de ingresso informado: ${fields.entryYear}.` : "", studentNotes?.trim() ? `Observações informadas pelo estudante: ${studentNotes.trim().slice(0, 1000)}` : "", alerts.length ? `Pontos para conferência: ${alerts.join(" ")}` : ""].filter(Boolean);
  return sections.join("\n");
}

function assessmentPrompt(input: Input, documentText: string) {
  const rules = MODALITIES.map(rule => ({ modalityId: rule.id, name: rule.name, hoursPerParticipation: rule.hoursPerParticipation ?? null, maxHours: rule.maxHours ?? null, note: rule.note ?? null }));
  return `Extraia os dados e avalie se o certificado parece se enquadrar nas regras abaixo. Responda somente JSON com title, institution, performedAt (YYYY-MM-DD), declaredHours (número ou null), modalityId (um dos ids permitidos ou string vazia) e observations (observações objetivas para a coordenação). Considere apenas evidências no certificado; nunca invente dados. Verifique especialmente se a atividade ocorreu no ano de ingresso informado pelo estudante ou depois dele, modalidade compatível, carga horária e requisitos/limites das regras. O regulamento de atividades complementares da UNIFAP considera atividades a partir do ingresso no curso; o ano informado é ${input.entryYear ?? "desconhecido"}. Não aprove nem rejeite: a decisão cabe à coordenação. Observações fornecidas pelo estudante são contexto, não prova: ${JSON.stringify(input.observations?.slice(0, 1000) || "")}. Campos preenchidos no formulário: ${JSON.stringify({ title: input.title, institution: input.institution, performedAt: input.performedAt, modalityId: input.modalityId, declaredHours: input.declaredHours })}. Carga total exigida: ${REQUIRED_HOURS}h. Regras de modalidade: ${JSON.stringify(rules)}. IDs permitidos: ${modalityIds.join(", ")}. Texto do certificado: ${documentText.slice(0, 24000)}`;
}

function isGeminiUrl(url: string) {
  return new URL(url).hostname === "generativelanguage.googleapis.com";
}

function publicEndpoint(url: string) {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

function errorStatus(error: unknown) {
  if (typeof error === "object" && error !== null && "status" in error && typeof error.status === "number") return error.status;
  return undefined;
}

async function generateGeminiJson(model: string, apiKey: string, prompt: string, attachment?: { mimeType: string; data: string }, signal?: AbortSignal) {
  if (!apiKey) throw new Error("AI_API_KEY ausente para o Gemini.");
  const ai = new GoogleGenAI({ apiKey });
  const startedAt = Date.now();
  const deadline = startedAt + GEMINI_REQUEST_TIMEOUT_MS;
  const inputMode = attachment?.mimeType === "application/pdf" ? "pdf" : attachment ? "image" : "text";
  log("gemini_sdk_request_started", {
    model,
    inputMode,
    promptCharacters: prompt.length,
    attachmentBytes: attachment ? Math.floor(attachment.data.length * 3 / 4) : 0,
    timeoutMs: GEMINI_REQUEST_TIMEOUT_MS
  });
  for (let attempt = 0; ; attempt++) {
    try {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw Object.assign(new Error("Gemini request timed out"), { status: 504 });
      const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(remainingMs)]) : AbortSignal.timeout(remainingMs);
      const response = await ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: [
          { type: "text", text: prompt },
          ...(attachment ? [{ type: attachment.mimeType === "application/pdf" ? "document" as const : "image" as const, data: attachment.data, mime_type: attachment.mimeType }] : [])
        ],
        response_format: { type: "text", mime_type: "application/json", schema: extractionSchema }
      }, { timeout_ms: remainingMs, signal: requestSignal });
      if (!response.output_text?.trim()) throw new Error("Gemini retornou uma resposta vazia.");
      log("gemini_sdk_request_succeeded", {
        status: 200,
        model,
        inputMode,
        durationMs: Date.now() - startedAt,
        outputCharacters: response.output_text.length,
        retries: attempt
      });
      return response.output_text.trim();
    } catch (error) {
      if (signal?.aborted) throw error;
      const status = errorStatus(error);
      if (Date.now() >= deadline) {
        log("gemini_sdk_request_timeout", { model, inputMode, timeoutMs: GEMINI_REQUEST_TIMEOUT_MS, durationMs: Date.now() - startedAt, attempt: attempt + 1 });
        throw Object.assign(new Error("Gemini request timed out after 120 seconds"), { status: 504 });
      }
      if (status !== 503 || attempt >= 2) {
        log("gemini_sdk_request_failed", {
          status: status ?? null,
          model,
          inputMode,
          durationMs: Date.now() - startedAt,
          attempt: attempt + 1,
          errorName: error instanceof Error ? error.name : "UnknownError"
        });
        throw error;
      }
      const delayMs = 1000 * 2 ** attempt;
      if (Date.now() + delayMs >= deadline) {
        log("gemini_sdk_request_timeout", { model, inputMode, timeoutMs: GEMINI_REQUEST_TIMEOUT_MS, durationMs: Date.now() - startedAt, attempt: attempt + 1 });
        throw Object.assign(new Error("Gemini request timed out after 120 seconds"), { status: 504 });
      }
      log("retry_scheduled", { provider: "gemini", status: 503, attempt: attempt + 1, delayMs });
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}

function extractionPrompt(input: Input, documentText: string) {
  return assessmentPrompt(input, documentText);
}

async function requestCompatibleModel(url: string, apiKey: string, model: string, prompt: string, image?: { mimeType: string; data: string }, signal?: AbortSignal) {
  const isOllama = new URL(url).pathname.endsWith("/api/chat");
  const body = isOllama
    ? { model, stream: false, format: extractionSchema, messages: [
        { role: "system", content: `${systemInstruction} Retorne somente JSON conforme o formato solicitado.` },
        { role: "user", content: prompt, ...(image ? { images: [image.data] } : {}) }
      ] }
    : { model, response_format: { type: "json_object" }, messages: [
        { role: "system", content: `${systemInstruction} Retorne somente JSON.` },
        { role: "user", content: image ? [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.data}` } }] : prompt }
      ] };
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey || "ollama"}` },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000)
    });
    if (response.status === 503 && attempt < 2) {
      const delayMs = 1000 * 2 ** attempt;
      log("retry_scheduled", { provider: isOllama ? "ollama" : "openai_compatible", status: 503, attempt: attempt + 1, delayMs });
      await new Promise(resolve => setTimeout(resolve, delayMs));
      continue;
    }
    if (!response.ok) throw Object.assign(new Error(`AI provider returned HTTP ${response.status}`), { status: response.status });
    const data = await response.json() as { message?: { content?: string }; choices?: Array<{ message?: { content?: string } }> };
    const content = isOllama ? data.message?.content : data.choices?.[0]?.message?.content;
    if (!content) throw new Error("O provedor não retornou texto.");
    return content;
  }
}

async function analyzePdfWithProvider(text: string, input: Input): Promise<CertificateExtraction | null> {
  const { AI_API_URL, AI_API_KEY, AI_MODEL } = process.env;
  if (!AI_API_URL || !AI_MODEL || !text.trim()) return null;
  const gemini = isGeminiUrl(AI_API_URL);
  const ollama = new URL(AI_API_URL).pathname.endsWith("/api/chat");
  log("provider_request_started", { provider: gemini ? "gemini_sdk" : ollama ? "ollama" : "openai_compatible", endpoint: publicEndpoint(AI_API_URL), model: AI_MODEL, textCharacters: text.length });
  try {
    const prompt = extractionPrompt(input, text);
    const content = gemini
      ? await generateGeminiJson(AI_MODEL, AI_API_KEY || "", prompt, undefined, input.signal)
      : await requestCompatibleModel(AI_API_URL, AI_API_KEY || "", AI_MODEL, prompt, undefined, input.signal);
    const fields = parseExtraction(content);
    log("provider_request_succeeded", { provider: gemini ? "gemini_sdk" : ollama ? "ollama" : "openai_compatible", model: AI_MODEL, extractedFields: Object.keys(fields).filter(key => fields[key as keyof typeof fields] !== "" && fields[key as keyof typeof fields] !== null) });
    return { ...fields, report: fields.observations || "A IA não identificou alertas específicos. Confira o certificado e as regras antes de enviar." };
  } catch (error) {
    log("provider_request_error", { provider: gemini ? "gemini_sdk" : ollama ? "ollama" : "openai_compatible", model: AI_MODEL, status: errorStatus(error), errorName: error instanceof Error ? error.name : "UnknownError", ...(!gemini ? { message: error instanceof Error ? error.message : "unknown_error" } : {}) });
    return null;
  }
}

export async function analyzeCertificate(input: Input): Promise<CertificateExtraction> {
  const { AI_API_URL, AI_API_KEY, AI_MODEL } = process.env;
  if (!AI_API_URL || !AI_API_KEY || !AI_MODEL) {
    log("skipped", { reason: "missing_configuration" });
    if (input.mimeType !== "application/pdf") {
      const fallback = emptyExtraction("Análise automática indisponível. Conferência manual do certificado necessária.");
      fallback.report = [fallback.report, buildRuleObservations({ performedAt: input.performedAt || "", modalityId: input.modalityId || "", declaredHours: input.declaredHours ?? null, entryYear: input.entryYear }, input.observations)].filter(Boolean).join("\n");
      return fallback;
    }
  }

  try {
    const bytes = await readFile(input.filePath);
    if (input.mimeType === "application/pdf") {
      const result = await extractCertificatePdf(bytes);
      log("pdf_local_extraction", { bytes: bytes.byteLength, report: result.report });
      const { text, ...localResult } = result;
      const requiredFieldsFound = Boolean(localResult.title && localResult.institution && localResult.performedAt && localResult.declaredHours !== null && localResult.modalityId);
      log("pdf_local_assessment", { requiredFieldsFound, textCharacters: text.length, fallbackConfigured: Boolean(AI_API_URL && AI_API_KEY && AI_MODEL) });
      if (!text.trim() || !AI_API_URL || !AI_MODEL || !AI_API_KEY) {
        const observations = buildRuleObservations({ ...localResult, entryYear: input.entryYear }, input.observations);
        return { ...localResult, report: [localResult.report, observations].filter(Boolean).join("\n") };
      }
      const aiResult = await analyzePdfWithProvider(text, input);
      if (!aiResult) {
        const observations = buildRuleObservations({ ...localResult, entryYear: input.entryYear }, input.observations);
        return { ...localResult, report: [localResult.report, observations].filter(Boolean).join("\n") };
      }
      const finalFields = {
        title: aiResult.title || localResult.title,
        institution: aiResult.institution || localResult.institution,
        performedAt: aiResult.performedAt || localResult.performedAt,
        declaredHours: aiResult.declaredHours ?? localResult.declaredHours,
        modalityId: aiResult.modalityId || localResult.modalityId
      };
      return {
        ...finalFields,
        report: [aiResult.report, buildRuleObservations({ ...finalFields, entryYear: input.entryYear }, input.observations)].filter(Boolean).join("\n")
      };
    }

    const gemini = isGeminiUrl(AI_API_URL!);
    const ollama = new URL(AI_API_URL!).pathname.endsWith("/api/chat");
    const prompt = assessmentPrompt(input, "O certificado está anexado à solicitação; use-o como fonte das evidências.");
    const started = Date.now();
    log("request_started", { provider: gemini ? "gemini_sdk" : ollama ? "ollama" : "openai_compatible", endpoint: publicEndpoint(AI_API_URL!), model: AI_MODEL, mimeType: input.mimeType, bytes: bytes.byteLength });
    const raw = gemini
      ? await generateGeminiJson(AI_MODEL!, AI_API_KEY!, prompt, { mimeType: input.mimeType, data: bytes.toString("base64") }, input.signal)
      : await requestCompatibleModel(AI_API_URL!, AI_API_KEY || "", AI_MODEL!, prompt, input.mimeType.startsWith("image/") ? { mimeType: input.mimeType, data: bytes.toString("base64") } : undefined, input.signal);
    const durationMs = Date.now() - started;
    const extracted = parseExtraction(raw);
    const differences: string[] = [];
    if (input.title && extracted.title && input.title.trim().toLowerCase() !== extracted.title.trim().toLowerCase()) differences.push("título");
    if (input.institution && extracted.institution && input.institution.trim().toLowerCase() !== extracted.institution.trim().toLowerCase()) differences.push("instituição");
    if (input.performedAt && extracted.performedAt && input.performedAt !== extracted.performedAt) differences.push("data");
    if (input.declaredHours && extracted.declaredHours && input.declaredHours !== extracted.declaredHours) differences.push("carga horária");
    const report = [extracted.observations, differences.length ? `Divergências com o formulário: ${differences.join(", ")}.` : "", buildRuleObservations({ ...extracted, entryYear: input.entryYear }, input.observations)].filter(Boolean).join("\n") || "A IA não identificou alertas específicos. Confira o certificado e as regras antes de enviar.";
    log("request_succeeded", { provider: gemini ? "gemini_sdk" : ollama ? "ollama" : "openai_compatible", status: 200, durationMs, extractedFields: Object.keys(extracted).filter(key => extracted[key as keyof typeof extracted] !== "" && extracted[key as keyof typeof extracted] !== null), differences: differences.length });
    return { ...extracted, report };
  } catch (error) {
    const status = errorStatus(error);
    const reason = error instanceof Error ? error.message : "unknown_error";
    const gemini = AI_API_URL ? isGeminiUrl(AI_API_URL) : false;
    log("analysis_error", { mimeType: input.mimeType, provider: gemini ? "gemini_sdk" : undefined, status, errorName: error instanceof Error ? error.name : "UnknownError", ...(!gemini ? { message: reason } : {}) });
    const fallback = emptyExtraction(status ? `Análise automática falhou (HTTP ${status}). Confira manualmente o certificado.` : input.mimeType === "application/pdf"
      ? "Não foi possível ler este PDF. Tente abrir e salvar novamente como PDF com texto selecionável, ou preencha os campos manualmente."
      : "Não foi possível analisar a imagem automaticamente. Confira manualmente.");
    fallback.report = [fallback.report, buildRuleObservations({ performedAt: input.performedAt || "", modalityId: input.modalityId || "", declaredHours: input.declaredHours ?? null, entryYear: input.entryYear }, input.observations)].filter(Boolean).join("\n");
    return fallback;
  }
}
