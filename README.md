# LUME ACC

V1 da plataforma de Atividades Complementares Curriculares do curso de Ciência da Computação da UNIFAP. Monólito modular com API Express, PostgreSQL/Prisma e interface React/Vite.

## Executar localmente

Requer Node.js 22+ e Docker. Para instalar dependências (se necessário), iniciar o banco, aplicar o schema e subir a interface e a API com um comando, execute na raiz:

```bash
npm start
```

Se `.env` não existir, o script cria uma cópia de `.env.example`. A interface fica em `http://localhost:5173` e a API em `http://localhost:3000`.

Ou inicie a aplicação e o banco com `docker compose up --build` (crie `.env` antes).

### Se a interface mostrar erro de conexão

Execute os comandos na raiz do projeto e mantenha `npm run dev` ativo: esse script inicia a API e a interface. Se iniciar apenas o Vite (`npm run dev --workspace web`), a API na porta 3000 também precisa estar rodando (`npm run dev:server`). Confirme a API em `http://localhost:3000/api/health`. Se o banco não estiver ativo, inicie-o com `docker compose up -d db` e aplique o schema com `npm run db:deploy`.

## Acesso e contas de teste

A API exige login e usa sessão HMAC assinada, com validade de 12 horas, em cookie `HttpOnly`, `SameSite=Lax` (e `Secure` em produção); papel e identidade são carregados da conta no servidor. Após 10 falhas de login, novas tentativas do IP são limitadas por 15 minutos. Em desenvolvimento, `DEMO_AUTH=true` provisiona quatro contas locais de teste:

| Perfil | E-mail | Senha |
|---|---|---|
| Estudante | `estudante@lume.test` | `EstudanteDemo2026!` |
| Coordenação | `coordenacao@lume.test` | `CoordenacaoDemo2026!` |
| Estudante 2 | `estudante2@lume.test` | `EstudanteDemo2#2026` |
| Coordenação 2 | `coordenacao2@lume.test` | `CoordenacaoDemo2#2026` |

As senhas podem ser substituídas pelas variáveis `DEMO_*_PASSWORD` correspondentes no `.env` ou nas variáveis de ambiente do deploy. `DEMO_AUTH=true` provisiona as quatro contas em desenvolvimento e no stage/demonstração, mesmo com `NODE_ENV=production`. Esse ambiente exige `SESSION_SECRET` aleatório de pelo menos 32 bytes. Na produção real, defina `DEMO_AUTH=false` e mantenha um `SESSION_SECRET` forte. A conexão real com SSO/IdP institucional da UNIFAP ainda depende dos dados de integração fornecidos pela instituição.

## Regras acadêmicas

O catálogo em `server/src/modules/carga-horaria/rules.ts` é a fonte única para cálculo e exibição. Valores sem teto no Anexo A são tratados sem limite acumulado próprio, e atividades submetidas/em análise não contam como aprovadas. A carga exigida é 210h. A vigência da Resolução 03/2017 deve ser confirmada pela coordenação antes do uso oficial.

## IA

PDFs são processados primeiro pela extração local de texto. Se algum campo não for identificado, a API envia o texto extraído ao provedor configurado; o arquivo não é enviado nessa etapa. Ollama está configurado apenas para desenvolvimento local (`http://localhost:11434/api/chat`, chave `ollama` e modelo escolhido). No Docker Compose de desenvolvimento, o endpoint interno é `http://ollama:11434/api/chat`; baixe o modelo com `docker compose exec ollama ollama pull gemma3:1b`. Em produção, configure `AI_API_URL`, `AI_API_KEY` e `AI_MODEL` como variáveis do serviço no Render para o provedor externo desejado. Para Gemini, use a URL de compatibilidade OpenAI do Google, sua chave de API e o identificador do modelo. Os resultados são sugestões revisáveis; a IA nunca aprova nem rejeita atividades.

## Módulos

`acesso`, `submissao`, `verificacao-ia`, `carga-horaria` e `avaliacao` exportam suas interfaces públicas em `index.ts`. O servidor compõe os módulos sem importar implementações internas de outro módulo.
