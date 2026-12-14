# PRO FINANCES — Execução Local + Sincronização PC & Notebook

Sistema pessoal de controle financeiro e **Uber Hub** (React 18 + Vite + Tailwind + Express 5 + SQLite) com arquitetura de **execução 100% em disco local**, **sincronização atômica via Google Drive Desktop** e **launcher desktop sem janela de terminal**.

---

## Como instalar em um computador novo (PC ou Notebook)

1. Instale o **Node.js LTS** e o **Git** (e deixe o **Google Drive Desktop** conectado).
2. Clone o repositório:
   ```bat
   git clone https://github.com/daviramos97/PRO-FINANCES.git
   cd PRO-FINANCES
   ```
3. Execute **`setup.bat`** (duplo clique):
   - Instala `node_modules`
   - Compila o frontend (`dist/`)
   - Cria o arquivo `.env` local a partir de `.env.example` (nunca versionado no Git)
   - Cria o atalho **`PRO Finances`** na Área de Trabalho com ícone próprio
4. Abra o arquivo **`.env`** gerado na pasta do projeto e ajuste conforme a máquina:
   - **`DATA_DIR`**: caminho da pasta `FINANÇAS PRO DATABASE` no Google Drive Desktop daquela máquina (ex.: `G:\Meu Drive\FINANÇAS PRO DATABASE`)
   - **`WINDOW_MODE`**: `fullscreen` (ideal para monitor grande no PC) ou `maximized` (ideal para Notebook mantendo barra do Windows, bateria e Wi-Fi visíveis)
5. Dê duplo clique no atalho **`PRO Finances`** na Área de Trabalho!

---

## Como atualizar o código em qualquer máquina

Execute **`atualizar.bat`** (duplo clique):
- Executa `git pull --ff-only`
- Lista os commits aplicados
- Só executa `npm install` se `package.json` / `package-lock.json` tiverem mudado
- Só recompila `dist/` se o frontend tiver mudado
- Migrações SQL (`server/migrations/0001_...sql`, etc.) são aplicadas automaticamente ao abrir

---

## Garantias de integridade e sincronização

- **Banco sempre local:** em `MODO=prod`, o SQLite trabalha exclusivamente em `%LOCALAPPDATA%\PRO_Finances\trabalho\database.sqlite` (nunca aberto diretamente no Google Drive).
- **Snapshot atômico:** todo envio ao Drive usa **SQLite Online Backup API** + `PRAGMA journal_mode=DELETE` + `PRAGMA quick_check == "ok"` + substituição atômica (`.tmp` + rename).
- **Auto-sync em segundo plano:** debounce de **15s** após escritas, retry automático de **30s** se o Drive estiver offline e heartbeat da trava a cada **60s**.
- **Backups diários:** primeiro envio de cada dia gera `DATA_DIR\backups\pro_finances_AAAA-MM-DD.db` com rotação automática mantendo os **30 dias mais recentes**.
- **Trava de uso compartilhado (`pro_finances.lock`):** evita edição simultânea entre PC e Notebook, ignorando travas obsoletas de processos encerrados na mesma máquina e respeitando TTL de 5 minutos para outra máquina (com opção *"Abrir mesmo assim (forçar)"*).
- **Resolução de conflito:** se a cópia local estiver à frente do Drive (`local.sync_seq > drive.sync_seq`), exibe diálogo comparativo e sempre salva a cópia descartada antes em `DATA_DIR\backups\conflito_<origem>_<timestamp>.db`.
- **Modo Dev isolado:** defina `MODO=dev` no `.env` (ou rode `MODO=dev npm run dev`) para trabalhar em `./dados_dev/database.sqlite` sem tocar no Google Drive.
