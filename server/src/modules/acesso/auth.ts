import { Router, type Request, type Response, type NextFunction } from "express";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { prisma } from "../../shared/database";

export type UserRole = "ESTUDANTE" | "COORDENADOR";
export type SessionUser = { id: string; email: string; displayName: string; role: UserRole };
export type AuthenticatedRequest = Request & { user: SessionUser };
const COOKIE = "lume_session";
const SESSION_SECONDS = 60 * 60 * 12;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
export const authRouter = Router();

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (secret && Buffer.byteLength(secret) >= 32 && !secret.startsWith("replace-with-")) return secret;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET precisa ter ao menos 32 bytes em produção.");
  return "lume-local-development-session-secret-do-not-use-in-production";
}

function passwordHash(password: string, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function passwordMatches(password: string, stored: string) {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex || !/^[a-f\d]{128}$/i.test(expectedHex)) return false;
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, Buffer.from(expectedHex, "hex"));
}
const DUMMY_PASSWORD_HASH = passwordHash("invalid-user-password-padding", "00000000000000000000000000000000");

function setSessionCookie(res: Response, user: SessionUser) {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS })).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${payload}.${signature}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}${secure}`);
}

function clearSessionCookie(res: Response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function getCookie(req: Request, name: string) {
  const prefix = `${name}=`;
  return req.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
}

function decodeSession(token?: string): SessionUser | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = createHmac("sha256", sessionSecret()).update(payload).digest();
  let received: Buffer;
  try { received = Buffer.from(signature, "base64url"); } catch { return null; }
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionUser & { exp?: number };
    if (!value.id || !value.email || !value.exp || value.exp < Date.now() / 1000 || !["ESTUDANTE", "COORDENADOR"].includes(value.role)) return null;
    return { id: value.id, email: value.email, displayName: value.displayName, role: value.role };
  } catch { return null; }
}

function publicUser(user: { id: string; email: string; displayName: string; role: UserRole }): SessionUser {
  return { id: user.id, email: user.email, displayName: user.displayName, role: user.role };
}

function isLoginRateLimited(ip: string) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) { loginAttempts.delete(ip); return false; }
  return entry.count >= 10;
}

function recordLoginFailure(ip: string) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
  else entry.count += 1;
}

function clientIp(req: Request) { return req.ip || req.socket.remoteAddress || "unknown"; }

export async function ensureDemoAccounts() {
  if (process.env.NODE_ENV === "production") sessionSecret();
  if (process.env.DEMO_AUTH !== "true") return;
  const accounts = [
    { email: process.env.DEMO_STUDENT_EMAIL || "estudante@lume.test", displayName: "Estudante de teste", role: "ESTUDANTE" as const, password: process.env.DEMO_STUDENT_PASSWORD || "EstudanteDemo2026!" },
    { email: process.env.DEMO_COORDINATOR_EMAIL || "coordenacao@lume.test", displayName: "Coordenação de teste", role: "COORDENADOR" as const, password: process.env.DEMO_COORDINATOR_PASSWORD || "CoordenacaoDemo2026!" },
    { email: process.env.DEMO_STUDENT_2_EMAIL || "estudante2@lume.test", displayName: "Estudante de teste 2", role: "ESTUDANTE" as const, password: process.env.DEMO_STUDENT_2_PASSWORD || "EstudanteDemo2#2026" },
    { email: process.env.DEMO_COORDINATOR_2_EMAIL || "coordenacao2@lume.test", displayName: "Coordenação de teste 2", role: "COORDENADOR" as const, password: process.env.DEMO_COORDINATOR_2_PASSWORD || "CoordenacaoDemo2#2026" },
    { email: process.env.DEMO_STUDENT_3_EMAIL || "estudante3@lume.test", displayName: "Estudante de teste 3", role: "ESTUDANTE" as const, password: process.env.DEMO_STUDENT_3_PASSWORD || "EstudanteDemo3#2026" }
  ];
  const demoUsers = new Map<string, { id: string; role: UserRole }>();
  for (const account of accounts) {
    const user = await prisma.user.upsert({
      where: { email: account.email.toLowerCase() },
      create: { email: account.email.toLowerCase(), displayName: account.displayName, role: account.role, passwordHash: passwordHash(account.password) },
      update: { displayName: account.displayName, role: account.role, passwordHash: passwordHash(account.password), active: true }
    });
    demoUsers.set(account.email.toLowerCase(), user);
    if (account.role === "ESTUDANTE") await prisma.activity.updateMany({ where: { studentId: "estudante-demo" }, data: { studentId: user.id } });
    if (account.role === "COORDENADOR") await prisma.activity.updateMany({ where: { reviewedBy: "coordenacao-demo" }, data: { reviewedBy: user.id } });
  }
  const student1 = demoUsers.get((process.env.DEMO_STUDENT_EMAIL || "estudante@lume.test").toLowerCase())!;
  const student2 = demoUsers.get((process.env.DEMO_STUDENT_2_EMAIL || "estudante2@lume.test").toLowerCase())!;
  const samples = [
    { id: "demo-student-1-week-computing", studentId: student1.id, title: "Semana de Computação", institution: "Universidade Federal do Amapá - UNIFAP", performedAt: new Date("2025-11-18T12:00:00.000Z"), modalityId: "eventos-ouvinte", declaredHours: 20, certificatePath: "certificado-semana-computacao.pdf" },
    { id: "demo-student-1-cloud-course", studentId: student1.id, title: "Fundamentos de Computação em Nuvem", institution: "Instituto Norte de Tecnologia", performedAt: new Date("2025-03-07T12:00:00.000Z"), modalityId: "programas-projetos", declaredHours: 32, certificatePath: "certificado-curso-nuvem.pdf" },
    { id: "demo-student-2-systems-congress", studentId: student2.id, title: "Congresso de Sistemas e Computação", institution: "Sociedade de Tecnologia do Norte", performedAt: new Date("2024-09-12T12:00:00.000Z"), modalityId: "eventos-ouvinte", declaredHours: 8, certificatePath: "certificado-congresso-sistemas.pdf" },
    { id: "demo-student-2-security-talk", studentId: student2.id, title: "Palestra sobre Segurança da Informação", institution: "Centro de Estudos em Tecnologia", performedAt: new Date("2023-06-05T12:00:00.000Z"), modalityId: "palestrante", declaredHours: 2, certificatePath: "certificado-palestra-seguranca.pdf" }
  ];
  for (const sample of samples) {
    await prisma.activity.upsert({
      where: { id: sample.id },
      create: { ...sample, certificatePath: path.resolve(__dirname, "../../../../docs/certificados", sample.certificatePath), status: "EM_ANALISE", aiReport: "Certificado de demonstração. A coordenação deve conferir o documento e registrar sua decisão." },
      update: {}
    });
  }
  console.info("Cinco contas locais de teste e quatro submissões de demonstração foram provisionadas.");
}

authRouter.post("/login", async (req, res, next) => {
  try {
    const ip = clientIp(req);
    if (isLoginRateLimited(ip)) return res.status(429).json({ error: "Muitas tentativas de login. Aguarde 15 minutos e tente novamente." });
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!email || !password || password.length > 200) { recordLoginFailure(ip); return res.status(400).json({ error: "Informe e-mail e senha." }); }
    const user = await prisma.user.findUnique({ where: { email } });
    const match = passwordMatches(password, user?.passwordHash || DUMMY_PASSWORD_HASH);
    if (!user || !user.active || !match) { recordLoginFailure(ip); return res.status(401).json({ error: "E-mail ou senha inválidos." }); }
    loginAttempts.delete(ip);
    const sessionUser = publicUser(user);
    setSessionCookie(res, sessionUser);
    res.json({ user: sessionUser });
  } catch (error) { next(error); }
});

authRouter.post("/register", async (req, res, next) => {
  try {
    const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim().replace(/\s+/g, " ").slice(0, 80) : "";
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (displayName.length < 2) return res.status(400).json({ error: "Informe seu nome (pelo menos 2 caracteres)." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Informe um e-mail válido." });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "A senha deve ter entre 8 e 200 caracteres." });
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) return res.status(409).json({ error: "Este e-mail já possui uma conta. Entre ou use outro e-mail." });
    const user = await prisma.user.create({ data: { email, displayName, role: "ESTUDANTE", passwordHash: passwordHash(password) } });
    const sessionUser = publicUser(user);
    setSessionCookie(res, sessionUser);
    return res.status(201).json({ user: sessionUser });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return res.status(409).json({ error: "Este e-mail já possui uma conta. Entre ou use outro e-mail." });
    return next(error);
  }
});

authRouter.post("/logout", (_req, res) => { clearSessionCookie(res); res.status(204).end(); });
authRouter.get("/me", authenticate, (req, res) => res.json({ user: (req as AuthenticatedRequest).user }));

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const tokenUser = decodeSession(getCookie(req, COOKIE));
    if (!tokenUser) return res.status(401).json({ error: "Sessão ausente ou expirada. Entre novamente." });
    const user = await prisma.user.findUnique({ where: { id: tokenUser.id } });
    if (!user || !user.active) { clearSessionCookie(res); return res.status(401).json({ error: "Conta desativada ou inexistente." }); }
    (req as AuthenticatedRequest).user = publicUser(user);
    next();
  } catch (error) { next(error); }
}

export function requireRole(role: UserRole) { return (req: Request, res: Response, next: NextFunction) => (req as AuthenticatedRequest).user?.role === role ? next() : res.status(403).json({ error: "Acesso não autorizado." }); }
