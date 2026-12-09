import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { deleteCertificate, isRemoteStorageConfigured, persistCertificate, readCertificate } from "../server/src/shared/certificate-storage";

async function main() {
  if (!isRemoteStorageConfigured()) {
    console.error("FALHOU: informe SUPABASE_S3_ACCESS_KEY_ID e SUPABASE_S3_SECRET_ACCESS_KEY. A chave da Data API não é a credencial S3 do bucket.");
    process.exitCode = 1;
    return;
  }

  const id = randomUUID();
  const filePath = path.join(tmpdir(), `lume-storage-check-${id}.pdf`);
  const expected = Buffer.from(`LUME Storage S3 check ${id}`);
  let reference: string | undefined;

  try {
    await writeFile(filePath, expected, { flag: "wx" });
    reference = await persistCertificate(filePath, "lume-health-check", "application/pdf");
    console.log("OK: upload S3 funcionou.");

    const downloaded = await readCertificate(reference);
    if (!downloaded.equals(expected)) throw new Error("o conteúdo lido não corresponde ao enviado");
    console.log("OK: leitura S3 funcionou.");

    await deleteCertificate(reference);
    reference = undefined;
    console.log("OK: exclusão S3 funcionou; o objeto temporário foi removido.");
    console.log("Validação concluída: credenciais e operações S3 estão funcionando.");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "erro desconhecido";
    console.error(`FALHOU: ${reason}. Confira endpoint, região, bucket e credenciais S3.`);
    process.exitCode = 1;
  } finally {
    if (reference) {
      try { await deleteCertificate(reference); }
      catch { console.error("AVISO: não consegui limpar o objeto temporário; remova o arquivo lume-health-check no bucket."); }
    }
    await unlink(filePath).catch(() => undefined);
  }
}

main();
