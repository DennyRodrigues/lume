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

## Armazenamento persistente de certificados

O armazenamento local (`uploads/`) é adequado para desenvolvimento, mas não persiste em reinicializações/redeploys do Render Free. Para o stage, a API pode salvar novos uploads em um bucket do Supabase Storage. O plano Free inclui 1 GB de arquivos e 5 GB de transferência; projetos gratuitos podem pausar após sete dias com pouca atividade, e podem ser retomados no painel.

1. Crie um projeto Supabase Free e um bucket **público** chamado `acc-certificates`. A aplicação continua servindo os certificados pela rota autenticada, mas arquivos do bucket público também podem ser lidos diretamente por quem obtiver a URL do objeto.
2. No painel, abra **Storage → Configuration → S3**, habilite S3 e gere as credenciais. Copie também o endpoint e a região indicados pelo painel.
3. Nas variáveis do serviço no Render, configure `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_REGION`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY` e `SUPABASE_STORAGE_BUCKET=acc-certificates`. O Access Key ID e a Secret Access Key são as credenciais S3 do bucket; não são as chaves da Data API.
4. Guarde a Secret Access Key somente no servidor; não a coloque no Vite, navegador ou Git. Faça redeploy. Novos certificados serão enviados ao Supabase e continuarão sendo entregues pela rota autenticada da aplicação. Sem as duas credenciais S3, o desenvolvimento usa disco local.

Para validar localmente as credenciais, o bucket e as operações de upload/leitura/exclusão, execute `npm run check:storage`. O script cria um pequeno objeto temporário com nome aleatório e o remove ao final; ele não imprime as chaves.

Os PDFs de demonstração versionados em `docs/certificados/` continuam servidos do próprio deploy. Referências a uploads locais já existentes não são migradas automaticamente: para preservá-los, migre os arquivos e atualize seus `certificatePath` no banco antes de remover o serviço antigo. Supabase Storage oferece [1 GB no Free](https://supabase.com/docs/guides/storage/pricing), e projetos com pouca atividade podem ser pausados após sete dias conforme a [política de pausa](https://supabase.com/docs/guides/platform/free-project-pausing).

## Acesso e contas de teste

A API exige login e usa sessão HMAC assinada, com validade de 12 horas, em cookie `HttpOnly`, `SameSite=Lax` (e `Secure` em produção); papel e identidade são carregados da conta no servidor. Após 10 falhas de login, novas tentativas do IP são limitadas por 15 minutos. Com `DEMO_AUTH=true`, são provisionadas cinco contas de teste:

| Perfil | E-mail | Senha |
|---|---|---|
| Estudante | `estudante@lume.test` | `EstudanteDemo2026!` |
| Coordenação | `coordenacao@lume.test` | `CoordenacaoDemo2026!` |
| Estudante 2 | `estudante2@lume.test` | `EstudanteDemo2#2026` |
| Coordenação 2 | `coordenacao2@lume.test` | `CoordenacaoDemo2#2026` |
| Estudante 3 | `estudante3@lume.test` | `EstudanteDemo3#2026` |

As contas Estudante 1 e 2 começam com duas submissões pendentes cada, usando certificados de exemplo em `docs/certificados/`; Estudante 3 começa sem atividades. As submissões de exemplo são criadas só uma vez e preservam decisões posteriores da coordenação. As senhas podem ser substituídas pelas variáveis `DEMO_*_PASSWORD` correspondentes no `.env` ou nas variáveis de ambiente do deploy. `DEMO_AUTH=true` provisiona as cinco contas em desenvolvimento e no stage/demonstração, mesmo com `NODE_ENV=production`. Esse ambiente exige `SESSION_SECRET` aleatório de pelo menos 32 bytes. Na produção real, defina `DEMO_AUTH=false` e mantenha um `SESSION_SECRET` forte. A conexão real com SSO/IdP institucional da UNIFAP ainda depende dos dados de integração fornecidos pela instituição.

## Regras acadêmicas

O catálogo em `server/src/modules/carga-horaria/rules.ts` é a fonte única para cálculo e exibição. Valores sem teto no Anexo A são tratados sem limite acumulado próprio, e atividades submetidas/em análise não contam como aprovadas. A carga exigida é 210h. A vigência da Resolução 03/2017 deve ser confirmada pela coordenação antes do uso oficial.

## IA

PDFs são processados primeiro pela extração local de texto. Se algum campo não for identificado, a API envia o texto extraído ao provedor configurado; o arquivo não é enviado nessa etapa. Ollama está configurado apenas para desenvolvimento local (`http://localhost:11434/api/chat`, chave `ollama` e modelo escolhido). No Docker Compose de desenvolvimento, o endpoint interno é `http://ollama:11434/api/chat`; baixe o modelo com `docker compose exec ollama ollama pull gemma3:1b`. A integração Gemini usa o SDK oficial `@google/genai`; configure `AI_API_URL=https://generativelanguage.googleapis.com`, `AI_API_KEY` e `AI_MODEL` nas variáveis do serviço no Render. Os demais provedores podem usar a API compatível com OpenAI configurada em `AI_API_URL`. Os resultados são sugestões revisáveis; a IA nunca aprova nem rejeita atividades.

## Módulos

`acesso`, `submissao`, `verificacao-ia`, `carga-horaria` e `avaliacao` exportam suas interfaces públicas em `index.ts`. O servidor compõe os módulos sem importar implementações internas de outro módulo.
