import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, BookOpen, Check, ChevronDown, CircleHelp, Clock3, FileCheck2, FileUp, GraduationCap, LayoutDashboard, LogOut, Menu, Plus, Search, Settings2, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
const API = import.meta.env.VITE_API_URL ?? "";
async function readApiJson(response: Response): Promise<Record<string, unknown> | null> {
  const text = await response.text();
  if (!text.trim()) return null;
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; }
}
type Role = "ESTUDANTE" | "COORDENADOR";
type AuthUser = { id: string; email: string; displayName: string; role: Role };
type Item = { id: string; studentId: string; title: string; institution: string; performedAt: string; modalityId: string; declaredHours: number; certificatePath: string; status: "EM_ANALISE" | "APROVADA" | "REJEITADA"; aiReport?: string; approvedHours?: number; justification?: string };
type Rule = { id: string; name: string; hoursPerParticipation?: number; maxHours?: number; note?: string };
type RulesData = { requiredHours: number; modalities: Rule[]; resolution: string };
const statusText = { EM_ANALISE: "Em análise", APROVADA: "Aprovada", REJEITADA: "Rejeitada" };
function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const role: Role = user?.role || "ESTUDANTE";
  const [tab, setTab] = useState("painel");
  const [items, setItems] = useState<Item[]>([]);
  const [rules, setRules] = useState<RulesData>({ requiredHours: 210, modalities: [], resolution: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<Item | "new" | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const headers: Record<string, string> = {};
  async function refresh() {
    setLoading(true); setError("");
    try {
      const [activitiesResponse, rulesResponse] = await Promise.all([fetch(`${API}/api/activities`, { headers, credentials: "include" }), fetch(`${API}/api/rules`, { credentials: "include" })]);
      const [activities, rules] = await Promise.all([readApiJson(activitiesResponse), readApiJson(rulesResponse)]);
      if (!activitiesResponse.ok || !rulesResponse.ok) {
        const failedResponse = !activitiesResponse.ok ? activitiesResponse : rulesResponse;
        const payload = !activitiesResponse.ok ? activities : rules;
        const detail = payload?.details || payload?.error || "A resposta da API não foi válida.";
        throw new Error(`API respondeu HTTP ${failedResponse.status}: ${detail}`);
      }
      setItems(activities as unknown as Item[]); setRules(rules as unknown as RulesData);
    } catch (e) { setError(e instanceof Error ? e.message : "Falha de conexão."); } finally { setLoading(false); }
  }
  async function deleteActivity(item: Item) {
    if (!window.confirm(`Excluir a atividade “${item.title}”? Esta ação não pode ser desfeita.`)) return;
    try { const response = await fetch(`${API}/api/activities/${item.id}`, { method: "DELETE", headers, credentials: "include" }); if (!response.ok) { const payload = await response.json().catch(() => null); throw new Error(payload?.error || "Não foi possível excluir a atividade."); } await refresh(); } catch (e) { setError(e instanceof Error ? e.message : "Falha ao excluir atividade."); }
  }
  useEffect(() => {
    fetch(`${API}/api/auth/me`, { credentials: "include" }).then(async response => {
      if (response.ok) { const payload = await readApiJson(response); if (payload?.user) setUser(payload.user as AuthUser); }
    }).catch(() => undefined).finally(() => setAuthLoading(false));
  }, []);
  useEffect(() => { if (user) void refresh(); else setLoading(false); }, [user]);
  const stats = useMemo(() => {
    const declared = items.reduce((s, x) => s + x.declaredHours, 0);
    const pending = items.filter(x => x.status === "EM_ANALISE").reduce((s, x) => s + x.declaredHours, 0);
    const modalitySums = new Map<string, number>();
    for (const x of items) if (x.status === "APROVADA") modalitySums.set(x.modalityId, (modalitySums.get(x.modalityId) || 0) + (x.approvedHours || 0));
    const approved = Math.min(rules.requiredHours, rules.modalities.reduce((s, rule) => s + Math.min(modalitySums.get(rule.id) || 0, rule.maxHours ?? Infinity), 0));
    return { declared, pending, approved, remaining: Math.max(0, rules.requiredHours - approved) };
  }, [items, rules]);
  const nav = role === "ESTUDANTE" ? [{ id: "painel", label: "Visão geral", icon: LayoutDashboard }, { id: "atividades", label: "Minhas atividades", icon: Activity }, { id: "regras", label: "Regras de ACC", icon: BookOpen }] : [{ id: "painel", label: "Visão geral", icon: LayoutDashboard }, { id: "avaliacoes", label: "Avaliações", icon: FileCheck2 }, { id: "regras", label: "Regras de ACC", icon: BookOpen }];
  const pendingItems = items.filter(x => x.status === "EM_ANALISE");
  async function logout() { await fetch(`${API}/api/auth/logout`, { method: "POST", credentials: "include" }).catch(() => undefined); setUser(null); setItems([]); setTab("painel"); }
  if (authLoading) return <main className="login-page"><div className="login-card"><div className="brand-mark"><span /></div><p>Verificando sessão…</p></div></main>;
  if (!user) return <LoginPage onLogin={setUser}/>;
  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu ? "open" : ""}`}><div className="brand"><div className="brand-mark"><span /></div><div><b>lume</b><small>CIÊNCIA DA COMPUTAÇÃO</small></div><button className="icon-btn mobile-close" onClick={() => setMobileMenu(false)} aria-label="Fechar menu"><X size={18}/></button></div>
      <div className="workspace-label">ESPAÇO DE TRABALHO</div><div className="role-picker"><div className="avatar"><GraduationCap size={17}/></div><div><b>{role === "ESTUDANTE" ? "Área do estudante" : "Coordenação"}</b><small>{user.email}</small></div><ShieldCheck size={15}/></div>
      <div className="nav-label">MENU PRINCIPAL</div><nav>{nav.map(n => <button key={n.id} className={`nav-item ${tab === n.id ? "active" : ""}`} onClick={() => { setTab(n.id); setMobileMenu(false); }}><n.icon size={18}/>{n.label}{n.id === "avaliacoes" && pendingItems.length > 0 && <span className="nav-count">{pendingItems.length}</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><CircleHelp size={18}/></div><b>Precisa de ajuda?</b><p>Consulte as regras ou fale com a coordenação do curso.</p><button onClick={() => setTab("regras")}>Ver orientações <span>→</span></button></div><div className="profile"><div className="profile-avatar">{role === "ESTUDANTE" ? "ES" : "CC"}</div><div className="profile-text"><b>{user.displayName}</b><small>{role === "ESTUDANTE" ? "Estudante" : "Coordenação"}</small></div><button className="icon-btn" aria-label="Sair" title="Sair" onClick={() => void logout()}><LogOut size={16}/></button></div></div>
    </aside>
    {mobileMenu && <div className="scrim" onClick={() => setMobileMenu(false)}/>}
    <main className="main"><header className="topbar"><button className="icon-btn mobile-menu" onClick={() => setMobileMenu(true)} aria-label="Abrir menu"><Menu size={20}/></button><div className="breadcrumb">LUME <span>/</span> <b>{nav.find(n => n.id === tab)?.label || "Visão geral"}</b></div><div className="top-actions"><span className="semester">2026.2 <ChevronDown size={14}/></span><span className="top-divider"/><button className="icon-btn" aria-label="Buscar"><Search size={18}/></button><div className="top-avatar">{role === "ESTUDANTE" ? "ES" : "CC"}</div></div></header>
      <div className="content"><div className="page-heading"><div><div className="eyebrow">{role === "ESTUDANTE" ? "ESPAÇO DO ESTUDANTE" : "GESTÃO ACADÊMICA"}</div><h1>{tab === "regras" ? "Regras de ACC" : tab === "avaliacoes" ? "Avaliações" : tab === "atividades" ? "Minhas atividades" : role === "ESTUDANTE" ? "Olá, estudante 👋" : "Olá, coordenação 👋"}</h1><p>{tab === "regras" ? "Consulte os critérios de aproveitamento antes de cadastrar uma atividade." : "Acompanhe suas atividades complementares curriculares."}</p></div>{role === "ESTUDANTE" && tab !== "regras" && <button className="primary-btn" onClick={() => setModal("new")}><Plus size={17}/> Nova atividade</button>}</div>
      {error && <div className="error-banner">{error}<button onClick={() => void refresh()}>Tentar novamente</button></div>}
      {loading ? <div className="loading">Carregando informações…</div> : <>
        {tab === "regras" ? <Rules rules={rules}/> : tab === "avaliacoes" ? <CoordinatorReviews items={items} onOpen={setModal}/> : tab === "atividades" ? <ActivityTable items={items} onOpen={setModal} onDelete={role === "ESTUDANTE" ? deleteActivity : undefined}/> : <>
          {role === "ESTUDANTE" ? <StudentDashboard stats={stats} items={items} onTab={setTab} onOpen={setModal} onDelete={deleteActivity}/> : <CoordinatorDashboard items={items} pending={pendingItems} onTab={setTab} onOpen={setModal}/>}
        </>}
      </>}
      <footer>© 2026 LUME · Universidade Federal do Amapá <span>Resolução nº 03/2017 · Vigência a confirmar</span></footer></div>
    </main>
    {modal && <Modal item={modal} rules={rules} role={role} headers={headers} onClose={() => setModal(null)} onSaved={refresh}/>}
  </div>;
}
function LoginPage({ onLogin }: { onLogin: (user: AuthUser) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/api/auth/${mode === "register" ? "register" : "login"}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
        body: JSON.stringify(mode === "register" ? { displayName, email, password } : { email, password })
      });
      const payload = await readApiJson(response);
      if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : `A API respondeu HTTP ${response.status}.`);
      if (!payload?.user) throw new Error(`A API respondeu HTTP ${response.status}, mas não retornou os dados da sessão.`);
      onLogin(payload.user as AuthUser);
    } catch (e) { setError(e instanceof Error ? e.message : "Falha de conexão com a API."); }
    finally { setBusy(false); }
  }
  function changeMode() { setMode(mode === "login" ? "register" : "login"); setError(""); }
  return <main className="login-page"><section className="login-card"><div className="login-brand"><div className="brand-mark"><span /></div><div><b>lume</b><small>CIÊNCIA DA COMPUTAÇÃO · UNIFAP</small></div></div><div className="eyebrow">{mode === "login" ? "ACESSO À PLATAFORMA" : "CADASTRO DE DEMONSTRAÇÃO"}</div><h1>{mode === "login" ? "Entre na sua conta" : "Crie sua conta"}</h1><p className="login-intro">{mode === "login" ? "Acesse sua área de estudante ou coordenação com suas credenciais." : "Cadastro rápido para testar a área do estudante. Não precisa de SSO."}</p><form onSubmit={submit} className="login-form">{mode === "register" && <label>Nome<input autoComplete="name" type="text" value={displayName} onChange={event => setDisplayName(event.target.value)} required minLength={2} maxLength={80} autoFocus/> </label>}<label>E-mail<input autoComplete="email" type="email" value={email} onChange={event => setEmail(event.target.value)} required autoFocus={mode === "login"}/></label><label>Senha<input autoComplete={mode === "register" ? "new-password" : "current-password"} type="password" value={password} onChange={event => setPassword(event.target.value)} required minLength={mode === "register" ? 8 : undefined}/>{mode === "register" && <small className="login-hint">Pelo menos 8 caracteres.</small>}</label>{error && <div className="form-error">{error}</div>}<button className="primary-btn" disabled={busy}>{busy ? mode === "register" ? "Criando conta…" : "Entrando…" : mode === "register" ? "Criar conta" : "Entrar"}</button></form><button type="button" className="login-switch" onClick={changeMode}>{mode === "login" ? "Ainda não tem conta? Criar conta" : "Já tem uma conta? Entrar"}</button><small className="login-footnote">Contas de demonstração existentes continuam disponíveis para acesso.</small></section></main>;
}
function StudentDashboard({ stats, items, onTab, onOpen, onDelete }: { stats: { declared: number; pending: number; approved: number; remaining: number }; items: Item[]; onTab: (s: string) => void; onOpen: (x: Item | "new") => void; onDelete: (item: Item) => void }) {
  const pct = Math.min(100, Math.round(stats.approved / 210 * 100));
  return <><section className="hero-card"><div className="hero-copy"><div className="hero-tag"><Sparkles size={14}/> SUA JORNADA ACADÊMICA</div><h2>Cada experiência<br/>conta para o seu futuro.</h2><p>Registre suas atividades complementares e acompanhe seu progresso rumo à formação.</p><button className="hero-button" onClick={() => onOpen("new")}><Plus size={16}/> Cadastrar atividade</button></div><div className="progress-visual"><div className="progress-ring" style={{ "--progress": `${pct * 3.6}deg` } as React.CSSProperties}><div><b>{pct}<small>%</small></b><span>concluído</span></div></div><div className="progress-caption"><b>{stats.approved}h <span>de 210h</span></b><small>aprovadas pela coordenação</small></div></div><div className="hero-decoration decor-a"/><div className="hero-decoration decor-b"/></section>
    <section className="stat-grid"><Stat label="Horas aprovadas" value={`${stats.approved}h`} note="Contabilizadas" icon={Check} tone="green"/><Stat label="Em análise" value={`${stats.pending}h`} note="Aguardando avaliação" icon={Clock3} tone="amber"/><Stat label="Horas declaradas" value={`${stats.declared}h`} note="Total enviado" icon={FileUp} tone="blue"/><Stat label="Horas restantes" value={`${stats.remaining}h`} note="Para concluir o curso" icon={Activity} tone="violet"/></section>
    <section className="section-card"><div className="section-head"><div><h3>Atividades recentes</h3><p>Acompanhe o status das suas submissões.</p></div><button className="text-btn" onClick={() => onTab("atividades")}>Ver todas <span>→</span></button></div><ActivityTable items={items.slice(0, 4)} onOpen={onOpen} onDelete={onDelete}/></section>
    <section className="notice-card"><div className="notice-icon"><ShieldCheck size={20}/></div><div><b>Suas horas são validadas pela coordenação</b><p>O parecer automático da IA é apenas auxiliar. Somente atividades aprovadas pela coordenação contam para sua carga horária.</p></div><button className="icon-btn" onClick={() => onTab("regras")} aria-label="Consultar regras"><ChevronDown size={18}/></button></section></>;
}
function CoordinatorDashboard({ items, pending, onTab, onOpen }: { items: Item[]; pending: Item[]; onTab: (s: string) => void; onOpen: (x: Item | "new") => void }) {
  const approved = items.filter(x => x.status === "APROVADA").length;
  return <><section className="coord-hero"><div><div className="hero-tag"><ShieldCheck size={14}/> PAINEL DA COORDENAÇÃO</div><h2>Gestão de atividades<br/>com mais clareza.</h2><p>Analise os certificados, consulte os pareceres auxiliares e registre sua decisão.</p></div><div className="coord-illustration"><div className="coord-icon"><FileCheck2 size={36}/></div><div className="floating-chip"><span className="live-dot"/> Fila atualizada</div></div></section><section className="stat-grid three"><Stat label="Aguardando análise" value={`${pending.length}`} note="Submissões pendentes" icon={Clock3} tone="amber"/><Stat label="Atividades aprovadas" value={`${approved}`} note="Decisões registradas" icon={Check} tone="green"/><Stat label="Total recebido" value={`${items.length}`} note="Todas as submissões" icon={Activity} tone="blue"/></section><section className="section-card"><div className="section-head"><div><h3>Fila de avaliação</h3><p>Submissões aguardando decisão.</p></div><button className="text-btn" onClick={() => onTab("avaliacoes")}>Ver fila <span>→</span></button></div><ActivityTable items={pending.slice(0, 5)} coordinator onOpen={onOpen}/></section></>;
}
function Stat({ label, value, note, icon: Icon, tone }: { label: string; value: string; note: string; icon: typeof Activity; tone: string }) { return <article className="stat-card"><div className={`stat-icon ${tone}`}><Icon size={18}/></div><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></article>; }
function ActivityTable({ items, coordinator = false, onOpen, onDelete }: { items: Item[]; coordinator?: boolean; onOpen: (item: Item) => void; onDelete?: (item: Item) => void }) {
  if (!items.length) return <div className="empty-state"><div><FileCheck2 size={22}/></div><b>Nenhuma atividade por aqui</b><p>{coordinator ? "Novas submissões aparecerão nesta fila." : "Suas atividades cadastradas aparecerão aqui."}</p></div>;
  return <div className="table-wrap"><table><thead><tr>{coordinator && <th>ESTUDANTE</th>}<th>ATIVIDADE</th><th>MODALIDADE</th><th>HORAS</th><th>STATUS</th><th/></tr></thead><tbody>{items.map(item => <tr key={item.id}>{coordinator && <td><div className="student-cell"><span className="mini-avatar">ES</span><span><b>Estudante Demo</b><small>{item.studentId}</small></span></div></td>}<td><b className="activity-name">{item.title}</b><small className="institution">{item.institution} · {new Date(item.performedAt).toLocaleDateString("pt-BR")}</small></td><td><span className="modality-label">{item.modalityId.replace(/-/g, " ")}</span></td><td><b>{item.status === "APROVADA" ? item.approvedHours : item.declaredHours}h</b></td><td><span className={`status ${item.status.toLowerCase()}`}><i/>{statusText[item.status]}</span></td><td><button className="row-button" onClick={() => onOpen(item)}>{coordinator && item.status === "EM_ANALISE" ? "Avaliar" : "Detalhes"}<span>→</span></button>{onDelete && item.status === "EM_ANALISE" && <button className="icon-btn delete-activity" onClick={() => onDelete(item)} aria-label={`Excluir ${item.title}`} title="Excluir atividade"><Trash2 size={15}/></button>}</td></tr>)}</tbody></table></div>;
}
function CoordinatorReviews({ items, onOpen }: { items: Item[]; onOpen: (item: Item) => void }) {
  const [status, setStatus] = useState("TODOS");
  const [studentId, setStudentId] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const filtered = items.filter(item => (status === "TODOS" || item.status === status) && item.studentId.toLowerCase().includes(studentId.trim().toLowerCase()));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  return <section className="section-card coordinator-history"><div className="section-head"><div><h3>Solicitações de ACC</h3><p>Consulte pendências e decisões registradas.</p></div></div><div className="review-filters"><label>Filtrar por status<select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="TODOS">Todos</option><option value="EM_ANALISE">Pendentes</option><option value="APROVADA">Aprovadas</option><option value="REJEITADA">Rejeitadas</option></select></label><label>Buscar aluno pelo ID<input value={studentId} onChange={e => { setStudentId(e.target.value); setPage(1); }} placeholder="Ex.: estudante-demo"/></label></div><ActivityTable items={visible} coordinator onOpen={onOpen}/><div className="review-pagination"><span>{filtered.length ? `Mostrando ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filtered.length)} de ${filtered.length}` : "Nenhum resultado"}</span><div><button type="button" className="secondary-btn" disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Anterior</button><span>Página {page} de {pages}</span><button type="button" className="secondary-btn" disabled={page >= pages} onClick={() => setPage(value => Math.min(pages, value + 1))}>Próxima</button></div></div></section>;
}
function Rules({ rules }: { rules: RulesData }) { return <><div className="rules-summary"><div className="rules-summary-icon"><BookOpen size={21}/></div><div><b>{rules.requiredHours} horas complementares</b><p>Carga horária total exigida para integralização do curso.</p></div><span>RESOLUÇÃO 03/2017</span></div><section className="section-card rules-card"><div className="section-head"><div><h3>Modalidades e critérios de aproveitamento</h3><p>Referência: Anexo A da Resolução nº 03/2017, de 1º de dezembro de 2017.</p><a className="official-rules-link" href="https://www2.unifap.br/ccomputacao/atividades-complementares/" target="_blank" rel="noreferrer">Consultar resolução completa ↗</a></div></div><div className="rules-table"><div className="rules-row rules-header"><span>MODALIDADE DE ATIVIDADE</span><span>CRITÉRIO</span></div>{rules.modalities.map(r => <div className="rules-row" key={r.id}><span>{r.name}</span><b>{r.hoursPerParticipation ? `${r.hoursPerParticipation}h por participação${r.maxHours ? ` · máximo ${r.maxHours}h` : ""}` : `Limite acumulado: ${r.maxHours}h`}{r.note && <small>{r.note}</small>}</b></div>)}</div><div className="rules-warning"><ShieldCheck size={18}/><p><b>Confirme a vigência com a coordenação.</b> Esta plataforma usa a Resolução nº 03/2017 como referência; a coordenação deve confirmar se ela continua vigente e se os critérios estão atualizados.</p></div></section></>; }
function Modal({ item, rules, role, headers, onClose, onSaved }: { item: Item | "new"; rules: RulesData; role: Role; headers: Record<string, string>; onClose: () => void; onSaved: () => Promise<void> }) {
  const isNew = item === "new";
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [decision, setDecision] = useState("APROVADA"); const [hours, setHours] = useState(isNew ? "" : String(item.approvedHours ?? item.declaredHours)); const [justification, setJustification] = useState("");
  const [analyzing, setAnalyzing] = useState(false); const [analysisMessage, setAnalysisMessage] = useState(""); const [aiReport, setAiReport] = useState("");
  const [analysisCancelled, setAnalysisCancelled] = useState(false);
  const analysisController = useRef<AbortController | null>(null);
  useEffect(() => () => analysisController.current?.abort(), []);
  async function analyzeFile(file: File, form: HTMLFormElement) {
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    setAnalyzing(true); setAnalysisCancelled(false); setAnalysisMessage("Analisando certificado…"); setAiReport(""); setError("");
    const data = new FormData(); data.append("certificate", file);
    for (const name of ["title", "institution", "performedAt", "modalityId", "declaredHours", "entryYear", "observations"]) { const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null; if (field) data.append(name, field.value); }
    try {
      const response = await fetch(`${API}/api/activities/analyze`, { method: "POST", headers, credentials: "include", body: data, signal: controller.signal });
      const result = await readApiJson(response); if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Falha ao analisar certificado (HTTP ${response.status}).`); if (!result) throw new Error(`A API retornou uma resposta vazia ou inválida (HTTP ${response.status}).`);
      for (const [name, value] of Object.entries({ title: result.title, institution: result.institution, performedAt: result.performedAt, declaredHours: result.declaredHours, modalityId: result.modalityId })) {
        if (value === "" || value === null || value === undefined) continue;
        const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null; if (field && !field.value) { const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set; setter?.call(field, String(value)); field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true })); }
      }
      const report = typeof result.report === "string" && result.report ? result.report : "Análise concluída. Revise os campos sugeridos.";
      setAiReport(report); setAnalysisMessage(report);
    } catch (e) { if (!controller.signal.aborted) setAnalysisMessage(e instanceof Error ? e.message : "Não foi possível analisar o certificado."); }
    finally { if (analysisController.current === controller) { analysisController.current = null; setAnalyzing(false); } }
  }
  function cancelAnalysis() {
    analysisController.current?.abort();
    analysisController.current = null;
    setAnalyzing(false);
    setAnalysisCancelled(true);
    setAiReport("");
    setAnalysisMessage("Análise cancelada. Preencha os dados manualmente.");
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) { e.preventDefault(); setBusy(true); setError(""); const form = e.currentTarget;
    try { let response: Response;
      if (isNew) { const data = new FormData(form); if (aiReport) data.set("aiReport", aiReport); if (analysisCancelled) data.set("skipAiAnalysis", "true"); response = await fetch(`${API}/api/activities`, { method: "POST", headers, credentials: "include", body: data }); }
      else { response = await fetch(`${API}/api/reviews/${item.id}`, { method: "PATCH", headers: { ...headers, "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ decision, approvedHours: Number(hours), justification }) }); }
      const payload = await readApiJson(response); if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : `Não foi possível salvar (HTTP ${response.status}).`); await onSaved(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "Falha ao salvar."); } finally { setBusy(false); }
  }
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><section className="modal"><div className="modal-head"><div><div className="eyebrow">{isNew ? "NOVA SUBMISSÃO" : role === "COORDENADOR" && item.status === "EM_ANALISE" ? "AVALIAÇÃO DE ATIVIDADE" : "DETALHES DA ATIVIDADE"}</div><h2>{isNew ? "Cadastrar atividade" : item.title}</h2></div><button className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={19}/></button></div>
    {isNew ? <form onSubmit={submit} className="form-grid"><label className="file-field full">Certificado (PDF ou imagem)<input name="certificate" type="file" required accept="application/pdf,image/png,image/jpeg,image/webp" onChange={e => { const file = e.currentTarget.files?.[0]; if (file) void analyzeFile(file, e.currentTarget.form!); }}/><small>PDF, PNG, JPG ou WebP · até 10 MB</small></label><div className="form-note full auto-fill-hint"><Sparkles size={16}/> Ao anexar, tentaremos preencher automaticamente nome, instituição, data, modalidade e horas a partir do certificado. Revise os dados; PDFs escaneados podem exigir preenchimento manual.</div><label className="full">Observações para a análise (opcional)<textarea name="observations" maxLength={1000} placeholder="Ex.: informe se houve autorização prévia ou outros detalhes relevantes."/></label><label>Ano de ingresso no curso<input name="entryYear" type="number" required min="1950" max={new Date().getFullYear()} defaultValue="2024"/><small>Usado para conferir se a atividade ocorreu durante sua trajetória no curso.</small></label><label className="full">Nome da atividade<input name="title" required maxLength={180} placeholder="Ex.: Semana de Computação"/></label><label>Instituição responsável<input name="institution" required maxLength={180} placeholder="Ex.: UNIFAP"/></label><label>Data de realização<input name="performedAt" type="date" required/></label><label className="full">Modalidade de ACC<select name="modalityId" required defaultValue=""><option value="" disabled>Selecione a modalidade</option>{rules.modalities.map(r => <option key={r.id} value={r.id}>{r.name}{r.hoursPerParticipation ? ` (${r.hoursPerParticipation}h/participação)` : ""}</option>)}</select></label><label>Carga horária declarada<input name="declaredHours" type="number" min="1" max="1000" step="0.5" required placeholder="Ex.: 20"/></label>{analysisMessage && <div className="form-note full"><Sparkles size={16}/> <span>{analysisMessage}</span></div>}<div className="form-note full"><Sparkles size={16}/> O preenchimento automático é apenas uma sugestão. Revise os dados antes de enviar; a decisão final é sempre da coordenação.</div>{error && <div className="form-error full">{error}</div>}<div className="modal-footer full"><button type="button" className="secondary-btn" onClick={onClose}>Cancelar</button><button type={analyzing ? "button" : "submit"} className="primary-btn" disabled={busy} onClick={analyzing ? cancelAnalysis : undefined}>{analyzing ? "Cancelar análise" : busy ? "Enviando…" : "Enviar para análise"}</button></div></form> : <><div className="detail-meta"><span>{item.institution}</span><span>{new Date(item.performedAt).toLocaleDateString("pt-BR")}</span><span>{item.declaredHours}h declaradas</span><span className={`status ${item.status.toLowerCase()}`}><i/>{statusText[item.status]}</span></div><div className="document-view"><div><FileCheck2 size={30}/><b>Certificado anexado</b><small>Documento enviado com a submissão</small></div><CertificateLink itemId={item.id} headers={headers}/></div><div className="ai-report"><div className="ai-title"><Sparkles size={16}/> OBSERVAÇÕES DA IA</div><p>{item.aiReport || "Análise não disponível."}</p><small>A decisão de aprovação ou rejeição pertence exclusivamente à coordenação.</small></div>
      {role === "COORDENADOR" && item.status === "EM_ANALISE" ? <form onSubmit={submit} className="review-form"><div className="decision-options"><label className={decision === "APROVADA" ? "selected" : ""}><input type="radio" value="APROVADA" checked={decision === "APROVADA"} onChange={e => setDecision(e.target.value)}/><Check size={16}/> Aprovar</label><label className={decision === "REJEITADA" ? "selected reject-selected" : ""}><input type="radio" value="REJEITADA" checked={decision === "REJEITADA"} onChange={e => setDecision(e.target.value)}/><X size={16}/> Rejeitar</label></div>{decision === "APROVADA" && <label>Horas aproveitadas<input type="number" min="0.5" max={item.declaredHours} step="0.5" value={hours} onChange={e => setHours(e.target.value)} required/></label>}<label>Justificativa da decisão (opcional)<textarea value={justification} onChange={e => setJustification(e.target.value)} maxLength={1000} placeholder="Registre o motivo, se desejar…"/></label>{error && <div className="form-error">{error}</div>}<div className="modal-footer"><button type="button" className="secondary-btn" onClick={onClose}>Fechar</button><button className="primary-btn" disabled={busy}>{busy ? "Salvando…" : "Registrar decisão"}</button></div></form> : item.justification && <div className="ai-report"><div className="ai-title">JUSTIFICATIVA DA COORDENAÇÃO</div><p>{item.justification}</p></div>}</>}
  </section></div>;
}
function CertificateLink({ itemId, headers }: { itemId: string; headers: Record<string, string> }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    fetch(`${API}/api/activities/${itemId}/certificate`, { headers, credentials: "include" }).then(response => {
      if (!response.ok) throw new Error("download failed");
      return response.blob();
    }).then(blob => { objectUrl = URL.createObjectURL(blob); if (active) setUrl(objectUrl); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [itemId, headers]);
  return url ? <a href={url} target="_blank" rel="noreferrer">Abrir certificado ↗</a> : <small>{failed ? "Não foi possível abrir o documento." : "Carregando documento…"}</small>;
}
export default App;
