import { readFile } from "node:fs/promises";
import { extractCertificatePdf } from "./pdf-local";

type Input = { title?: string; institution?: string; performedAt?: string; modalityId?: string; declaredHours?: number; filePath: string; mimeType: string };
export type CertificateExtraction = { title: string; institution: string; performedAt: string; declaredHours: number | null; modalityId: string; report: string };
const modalityIds = ["programas-projetos", "anais-eventos", "revista-cientifica", "livro-capitulo", "publicacao-nao-cientifica", "palestrante", "eventos-ouvinte", "estagio", "defesas", "representacao", "outras"];

function log(event: string, details: Record<string, unknown> = {}) {
  console.info(JSON.stringify({ component: "ai", event, at: new Date().toISOString(), ...details }));
}

function emptyExtraction(report: string): CertificateExtraction {
  return { title: "", institution: "", performedAt: "", declaredHours: null, modalityId: "", report };
}

function parseExtraction(content: string): Omit<CertificateExtraction, "report"> {
  const json = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const parsed = JSON.parse(json) as Record<string, unknown>;
  return {
    title: typeof parsed.title === "string" ? parsed.title.slice(0, 180) : "",
    institution: typeof parsed.institution === "string" ? parsed.institution.slice(0, 180) : "",
    performedAt: typeof parsed.performedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.performedAt) ? parsed.performedAt : "",
    declaredHours: typeof parsed.declaredHours === "number" && Number.isFinite(parsed.declaredHours) && parsed.declaredHours > 0 ? parsed.declaredHours : null,
    modalityId: typeof parsed.modalityId === "string" && modalityIds.includes(parsed.modalityId) ? parsed.modalityId : ""
  };
}

async function analyzePdfWithProvider(text: string, input: Input): Promise<CertificateExtraction | null> {
  const { AI_API_URL, AI_API_KEY, AI_MODEL } = process.env;
  if (!AI_API_URL || !AI_MODEL || !text.trim()) return null;
  const configuredUrl = new URL(AI_API_URL);
  const isGemini = configuredUrl.hostname === "generativelanguage.googleapis.com";
  const isOllama = configuredUrl.pathname.endsWith("/api/chat");
  const endpoint = isGemini ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(AI_MODEL)}:generateContent` : AI_API_URL;
  const prompt = `Extraia title, institution, performedAt no formato YYYY-MM-DD, declaredHours como número ou null, e modalityId. modalityId permitido: ${modalityIds.join(", ")}. Se não houver evidência clara, use string vazia. Nunca invente dados. Contexto preenchido pelo estudante: ${JSON.stringify({ title: input.title, institution: input.institution, performedAt: input.performedAt, declaredHours: input.declaredHours })}\nTexto extraído localmente do PDF:\n${text.slice(0, 24000)}`;
  const schema = { type: "object", properties: { title: { type: "string" }, institution: { type: "string" }, performedAt: { type: "string" }, declaredHours: { type: ["number", "null"] }, modalityId: { type: "string", enum: [...modalityIds, ""] } }, required: ["title", "institution", "performedAt", "declaredHours", "modalityId"], additionalProperties: false };
  log("provider_request_started", { provider: isOllama ? "ollama" : isGemini ? "gemini" : "openai_compatible", endpoint, model: AI_MODEL, textCharacters: text.length });
  try {
    const body = isGemini
      ? { systemInstruction: { parts: [{ text: "Extraia informações de certificados. Não aprove nem rejeite atividades." }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json" } }
      : isOllama
        ? { model: AI_MODEL, stream: false, format: schema, messages: [{ role: "system", content: "Extraia dados de certificados acadêmicos. Retorne somente JSON conforme o formato solicitado." }, { role: "user", content: prompt }] }
        : { model: AI_MODEL, response_format: { type: "json_object" }, messages: [{ role: "system", content: "Extraia dados de certificados acadêmicos. Retorne somente JSON." }, { role: "user", content: prompt }] };
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", ...(isGemini ? { "x-goog-api-key": AI_API_KEY || "" } : { Authorization: `Bearer ${AI_API_KEY || "ollama"}` }) }, signal: AbortSignal.timeout(120_000), body: JSON.stringify(body) });
    if (!response.ok) { log("provider_request_failed", { provider: isOllama ? "ollama" : isGemini ? "gemini" : "openai_compatible", status: response.status, model: AI_MODEL }); return null; }
    const result = await response.json() as { message?: { content?: string }; choices?: Array<{ message?: { content?: string } }>; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const content = isGemini ? result.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("") : isOllama ? result.message?.content : result.choices?.[0]?.message?.content;
    if (!content) { log("provider_response_invalid", { model: AI_MODEL }); return null; }
    const fields = parseExtraction(content);
    log("provider_request_succeeded", { provider: isOllama ? "ollama" : isGemini ? "gemini" : "openai_compatible", model: AI_MODEL, extractedFields: Object.keys(fields).filter(key => fields[key as keyof typeof fields] !== "" && fields[key as keyof typeof fields] !== null) });
    return { ...fields, report: `Campos complementados pelo provedor configurado (${isOllama ? "modelo local" : "modelo externo"}) após a extração local. Revise as sugestões antes de enviar.` };
  } catch (error) {
    log("provider_request_error", { model: AI_MODEL, errorName: error instanceof Error ? error.name : "UnknownError", message: error instanceof Error ? error.message : "unknown_error" });
    return null;
  }
}

export async function analyzeCertificate(input: Input): Promise<CertificateExtraction> {
  const { AI_API_URL, AI_API_KEY, AI_MODEL } = process.env;
  if (input.mimeType !== "application/pdf" && (!AI_API_URL || !AI_API_KEY || !AI_MODEL)) {
    log("skipped", { reason: "missing_configuration" });
    return emptyExtraction("Análise automática indisponível. Conferência manual do certificado necessária.");
  }

  try {
    const bytes = await readFile(input.filePath);
    if (input.mimeType === "application/pdf") {
      const result = await extractCertificatePdf(bytes);
      log("pdf_local_extraction", { bytes: bytes.byteLength, report: result.report });
      const { text, ...localResult } = result;
      const requiredFieldsFound = Boolean(localResult.title && localResult.institution && localResult.performedAt && localResult.declaredHours !== null && localResult.modalityId);
      log("pdf_local_assessment", { requiredFieldsFound, textCharacters: text.length, fallbackConfigured: Boolean(AI_API_URL && AI_MODEL) });
      if (requiredFieldsFound || !text.trim()) return localResult;
      const localModelResult = await analyzePdfWithProvider(text, input);
      if (!localModelResult) return localResult;
      return {
        title: localModelResult.title || localResult.title,
        institution: localModelResult.institution || localResult.institution,
        performedAt: localModelResult.performedAt || localResult.performedAt,
        declaredHours: localModelResult.declaredHours ?? localResult.declaredHours,
        modalityId: localModelResult.modalityId || localResult.modalityId,
        report: localModelResult.report
      };
    }

    const configuredUrl = new URL(AI_API_URL);
    const isGemini = configuredUrl.hostname === "generativelanguage.googleapis.com";
    const isOllama = configuredUrl.pathname.endsWith("/api/chat");
    let document: string;
    document = `data:${input.mimeType};base64,${bytes.toString("base64")}`;

    const modalities = ["programas-projetos", "anais-eventos", "revista-cientifica", "livro-capitulo", "publicacao-nao-cientifica", "palestrante", "eventos-ouvinte", "estagio", "defesas", "representacao", "outras"];
    const context = { fieldsAlreadyEntered: { title: input.title, institution: input.institution, performedAt: input.performedAt, declaredHours: input.declaredHours }, allowedModalityIds: modalities };
    const prompt = input.mimeType === "application/pdf"
      ? [{ type: "text", text: `Extraia do texto do certificado os dados solicitados. Responda SOMENTE JSON com title, institution, performedAt (YYYY-MM-DD), declaredHours (número ou null), modalityId (um id permitido ou string vazia). Não invente campos ausentes; use strings vazias e null. Sugira modalidade apenas se o certificado der evidência. Contexto: ${JSON.stringify(context)}\nTexto do PDF:\n${document}` }]
      : [{ type: "text", text: `Extraia do certificado os dados solicitados. Responda SOMENTE JSON com title, institution, performedAt (YYYY-MM-DD), declaredHours (número ou null), modalityId (um id permitido ou string vazia). Não invente campos ausentes; use strings vazias e null. Sugira modalidade apenas se o certificado der evidência. Contexto: ${JSON.stringify(context)}` }, { type: "image_url", image_url: { url: document } }];

    const userPrompt = input.mimeType === "application/pdf"
      ? `Leia o certificado PDF anexado e extraia os dados solicitados. Responda SOMENTE JSON com title, institution, performedAt (YYYY-MM-DD), declaredHours (número ou null), modalityId (um id permitido ou string vazia). Não invente campos ausentes; use strings vazias e null. Sugira modalidade apenas se o certificado der evidência. Contexto: ${JSON.stringify(context)}`
      : `Extraia do certificado os dados solicitados. Responda SOMENTE JSON com title, institution, performedAt (YYYY-MM-DD), declaredHours (número ou null), modalityId (um id permitido ou string vazia). Não invente campos ausentes; use strings vazias e null. Sugira modalidade apenas se o certificado der evidência. Contexto: ${JSON.stringify(context)}`;

    const started = Date.now();
    log("request_started", { endpoint: AI_API_URL.replace(/\?.*$/, ""), model: AI_MODEL, mimeType: input.mimeType, bytes: bytes.byteLength });
    const requestUrl = isGemini
      ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(AI_MODEL)}:generateContent`
      : AI_API_URL;
    const requestBody = JSON.stringify(isGemini
      ? {
          systemInstruction: { parts: [{ text: "Você extrai informações de certificados acadêmicos para auxiliar o preenchimento de formulários. Os dados são sugestões e podem estar ausentes. Nunca aprove ou rejeite a atividade." }] },
          contents: [{ role: "user", parts: [
            { text: userPrompt },
            ...(input.mimeType === "application/pdf" || input.mimeType.startsWith("image/")
              ? [{ inlineData: { mimeType: input.mimeType, data: bytes.toString("base64") } }]
              : [])
          ] }],
          generationConfig: { responseMimeType: "application/json" }
        }
      : isOllama
        ? { model: AI_MODEL, stream: false, format: { type: "object", properties: { title: { type: "string" }, institution: { type: "string" }, performedAt: { type: "string" }, declaredHours: { type: ["number", "null"] }, modalityId: { type: "string", enum: [...modalityIds, ""] } }, required: ["title", "institution", "performedAt", "declaredHours", "modalityId"], additionalProperties: false }, messages: [{ role: "system", content: "Extraia dados acadêmicos. Retorne JSON estrito; nunca aprove nem rejeite atividades." }, { role: "user", content: userPrompt, ...(input.mimeType.startsWith("image/") ? { images: [bytes.toString("base64")] } : {}) }] }
        : { model: AI_MODEL, response_format: { type: "json_object" }, messages: [{ role: "system", content: "Você extrai informações de certificados acadêmicos para auxiliar o preenchimento de formulários. Os dados são sugestões e podem estar ausentes. Nunca aprove ou rejeite a atividade." }, { role: "user", content: prompt }] });
    let response: Response;
    for (let attempt = 0; ; attempt++) {
      response = await fetch(requestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(isGemini ? { "x-goog-api-key": AI_API_KEY } : { Authorization: `Bearer ${AI_API_KEY || "ollama"}` }) },
        body: requestBody
      });
      if (response.status !== 503 || attempt >= 2) break;
      const delayMs = 1000 * 2 ** attempt;
      log("retry_scheduled", { status: response.status, attempt: attempt + 1, delayMs });
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    const durationMs = Date.now() - started;
    if (!response.ok) {
      log("request_failed", { status: response.status, durationMs });
      return emptyExtraction(`Análise automática falhou (HTTP ${response.status}). Confira manualmente o certificado.`);
    }
    const body = await response.json() as {
      message?: { content?: string };
      choices?: Array<{ message?: { content?: string } }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = isGemini
      ? body.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim()
      : isOllama ? body.message?.content : body.choices?.[0]?.message?.content;
    if (!raw) {
      log("response_invalid", { status: response.status, durationMs, reason: "empty_content" });
      return emptyExtraction("A IA não retornou dados extraídos. Confira manualmente o certificado.");
    }
    const extracted = parseExtraction(raw);
    const differences: string[] = [];
    if (input.title && extracted.title && input.title.trim().toLowerCase() !== extracted.title.trim().toLowerCase()) differences.push("título");
    if (input.institution && extracted.institution && input.institution.trim().toLowerCase() !== extracted.institution.trim().toLowerCase()) differences.push("instituição");
    if (input.performedAt && extracted.performedAt && input.performedAt !== extracted.performedAt) differences.push("data");
    if (input.declaredHours && extracted.declaredHours && input.declaredHours !== extracted.declaredHours) differences.push("carga horária");
    const report = `Dados sugeridos a partir do certificado. Confira antes de enviar.${differences.length ? ` Divergências em relação ao formulário: ${differences.join(", ")}.` : " Nenhuma divergência encontrada nos campos comparáveis."}`;
    log("request_succeeded", { status: response.status, durationMs, extractedFields: Object.keys(extracted).filter(key => extracted[key as keyof typeof extracted] !== "" && extracted[key as keyof typeof extracted] !== null), differences: differences.length });
    return { ...extracted, report };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown_error";
    log("analysis_error", { mimeType: input.mimeType, errorName: error instanceof Error ? error.name : "UnknownError", message: reason, stack: error instanceof Error ? error.stack : undefined });
    return emptyExtraction(input.mimeType === "application/pdf"
      ? "Não foi possível ler este PDF. Tente abrir e salvar novamente como PDF com texto selecionável, ou preencha os campos manualmente."
      : "Não foi possível analisar a imagem automaticamente. Confira manualmente.");
  }
}
