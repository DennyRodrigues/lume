import { PDFParse } from "pdf-parse";

export type LocalPdfExtraction = {
  title: string;
  institution: string;
  performedAt: string;
  declaredHours: number | null;
  modalityId: string;
  report: string;
  text: string;
};

function extractFields(text: string): Omit<LocalPdfExtraction, "report" | "text"> {
  const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const findLabel = (labels: RegExp) => lines.find(line => labels.test(line))?.replace(/^.*?[:\-]\s*/, "").trim() || "";
  const normalizedText = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const title = findLabel(/^(atividade|evento|curso|nome da atividade|titulo)\s*[:\-]/i);
  const institution = findLabel(/^(instituicao|organizacao|promovido por|responsavel)\s*[:\-]/i);
  const dateText = text.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\b/);
  const candidate = dateText ? `${dateText[3]}-${dateText[2].padStart(2, "0")}-${dateText[1].padStart(2, "0")}` : "";
  const performedAt = candidate && !Number.isNaN(Date.parse(`${candidate}T00:00:00Z`)) && new Date(`${candidate}T00:00:00Z`).toISOString().slice(0, 10) === candidate ? candidate : "";
  const hoursMatch = text.match(/(?:carga hor[aá]ria|\btotal de horas|\bhora[s]?\b)\s*[:\-]?\s*(\d+(?:[,.]\d+)?)\s*(?:h(?:oras?)?)?/i);
  const hours = hoursMatch ? Number(hoursMatch[1].replace(",", ".")) : null;
  const modalityId = /estagio/.test(normalizedText) ? "estagio" : /palestrante|ministrou|ministrante/.test(normalizedText) ? "palestrante" : /defesa|banca examinadora/.test(normalizedText) ? "defesas" : /congresso|seminario|simposio|conferencia/.test(normalizedText) ? "eventos-ouvinte" : /extensao|pesquisa|projeto institucional/.test(normalizedText) ? "programas-projetos" : "";
  return { title, institution, performedAt, declaredHours: hours && Number.isFinite(hours) ? hours : null, modalityId };
}

export async function extractCertificatePdf(file: Buffer): Promise<LocalPdfExtraction> {
  console.info(JSON.stringify({ component: "pdf-local", event: "parse_started", bytes: file.byteLength }));
  let text: string;
  let pages = 0;
  const parser = new PDFParse({ data: file });
  try {
    const parsed = await parser.getText();
    text = parsed.text;
    pages = parsed.pages.length;
    console.info(JSON.stringify({ component: "pdf-local", event: "parse_succeeded", pages, textCharacters: text.length }));
  } catch (error) {
    console.error(JSON.stringify({
      component: "pdf-local",
      event: "parse_failed",
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    }));
    throw error;
  } finally {
    await parser.destroy();
  }
  const fields = extractFields(text);
  const count = Object.values(fields).filter(value => value !== "" && value !== null).length;
  const report = !text.trim() ? "Este PDF parece escaneado ou não contém texto selecionável. Preencha os campos manualmente; OCR poderá ser adicionado em etapa futura." : count ? `Leitura local do PDF concluída: ${count} campo(s) identificado(s). Confira os dados antes de enviar; campos não encontrados devem ser preenchidos manualmente.` : "PDF lido, mas não foi possível identificar os campos automaticamente. Preencha-os manualmente.";
  return { ...fields, report, text };
}
