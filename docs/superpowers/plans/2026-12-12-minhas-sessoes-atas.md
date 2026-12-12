# Minhas sessões, atas e inteiro teor no app — plano

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** No app (Android e iOS, variantes loja e apk), o menu ⋯ ganha "Minhas sessões". A lista mostra as sessões do usuário e, em cada uma, a **Ata** e o **Inteiro teor** em PDF, com os botões **Abrir** e **Compartilhar** (o arquivo PDF vai pelo menu de compartilhar do sistema).

**Architecture:** O servidor ganha `GET /mobile/sessions/mine`, que devolve as sessões e o link do PDF mais recente de cada tipo (`session_documents`: `pdf` = ata, `inteiro_teori` = inteiro teor). No app, o PDF é baixado para o cache (`Filesystem.downloadFile`) com um nome legível e depois entregue a `@capacitor/share` (compartilhar) ou a `@capacitor-community/file-opener` (abrir). Os dois plugins são oficiais ou da comunidade e funcionam em Android e iOS.

**Tech Stack:** FastAPI/pytest; Capacitor 7, Preact, Vitest.

**Decisões (aprovadas pelo usuário em 12/12/2026):**
- Compartilhar envia o arquivo PDF.
- Precisa funcionar em Android e iOS.

**Escolhas minhas:**
- "Sessões do usuário" são as que ele criou (`created_by_user_id`), mais as que têm segmentos de um microfone dele (`DeviceRegistry.owner_user_id`), mais as que o citam em `setup_participants`. Administrador vê todas as sessões da organização escolhida.
- O nome do arquivo segue o formato `Ata - <título> - DD-MM-AAAA.pdf` ou `Inteiro teor - <título> - DD-MM-AAAA.pdf`, sem caracteres inválidos e com no máximo 80 caracteres no título.
- A lista mostra 30 sessões por página, com o botão "Carregar mais". O limite da API é 100 por página.

## Tasks

### Task 1: Servidor — `GET /api/v1/mobile/sessions/mine`
- `regcam-transcription-server/src/transcription_server/routers/mobile.py`: modelos `MyDocOut{url, created_at}` e `MySessionOut{session_id, title, status, origem, started_at, ended_at, ata: MyDocOut|None, inteiro_teor: MyDocOut|None}`.
- A rota recebe `organization_id?`, `limit=30` (`le=100`) e `offset=0`, e devolve `{total, items}` ordenado por `created_at` desc.
- Testes em `tests/test_mobile_my_sessions.py`:
  - Um usuário comum vê a sessão que criou e a sessão com segmento do microfone dele.
  - Ele não vê a sessão de outra pessoa nem a de outra organização.
  - O admin vê todas as sessões da organização.
  - Os documentos vêm com o PDF mais recente de cada tipo, e `null` quando não existe.
- Commit `feat(mobile): minhas sessões com ata e inteiro teor`. Publicar com `scripts/deploy.sh`.

### Task 2: App — dados e ações dos documentos
- Instalar `@capacitor/share@7.0.4` e `@capacitor-community/file-opener@7.0.1` (no Windows), e depois `npx cap sync`.
- `src/lib/mySessions.ts` com:
  - `documentFileName(kind: 'ata'|'inteiro_teor', title: string, date: string|null): string`, uma função pura;
  - `createDocumentActions(deps)` com `share(doc, kind, title, date)` e `open(...)`. Ela baixa o arquivo para `Directory.Cache` e chama `Share.share({ files: [uri], title })` ou `FileOpener.open({ filePath: uri, contentType: 'application/pdf' })`.
  - `mobileApi.mySessions(offset)` em `meeting.ts`.
- Testes em `src/lib/__tests__/mySessions.test.ts`:
  - nome do arquivo com data e caracteres proibidos removidos;
  - título longo cortado;
  - `share` baixa com o nome certo e compartilha o URI baixado;
  - `open` abre o PDF;
  - falha no download lança uma mensagem legível.
- Commit `feat(app): ações de abrir e compartilhar ata e inteiro teor`.

### Task 3: App — tela "Minhas sessões"
- `src/components/MySessionsSheet.tsx`: lista paginada. Ao tocar num item, ele expande e mostra os dois documentos com os botões Abrir e Compartilhar. Sem PDF, mostra "gerando…" ou "sem documento", com o botão "Atualizar".
- `MoreMenu`: item `<FileText/> Minhas sessões`, sempre visível.
- `App.tsx`: estado `sessionsOpen`.
- Verificação: `tsc -b`, suíte vitest completa, lint e build. APK instalado no celular para teste manual.
- Commit `feat(app): tela Minhas sessões`.
