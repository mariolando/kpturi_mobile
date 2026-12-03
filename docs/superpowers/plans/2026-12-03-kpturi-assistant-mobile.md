# KPTURI Assistente Mobile — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** App Capacitor (Android + iOS, celular e tablet) com o assistente de voz do totem, login por usuário/senha com isolamento por organização, microfone do aparelho e hub USB multicanal gravando a sessão — mais os acréscimos de servidor que isso exige.

**Architecture:** Duas frentes. (A) `regcam-transcription-server` ganha só acréscimos: isolamento por organização nas rotas do assistente, um router `mobile` (registro de aparelho, envio de áudio e status com JWT), refresh token por aparelho e entrada/encerramento de sessão por vários aparelhos. (B) Projeto novo `kpturi-assistant-mobile`: cópia adaptada do totem (Preact + Vite + TS) dentro do Capacitor, com um plugin nativo próprio `KpturiRecorder` (Kotlin + Swift) para gravar em segundo plano e ler canais de interfaces USB multicanal.

**Tech Stack:** FastAPI + SQLAlchemy + pytest (servidor); Preact 10, Vite 8, TypeScript, Capacitor 7, `@capacitor/filesystem`, `@capacitor/preferences`, `capacitor-secure-storage-plugin` (ou equivalente com Keychain/Keystore), `vosk-browser`, Vitest, oxlint; Kotlin (Android foreground service, AudioRecord, MediaCodec Opus) e Swift (AVAudioEngine, AVAudioConverter Opus).

**Spec:** `docs/superpowers/specs/2026-12-03-kpturi-assistant-mobile-design.md` (mesma pasta-raiz deste plano). Ler antes de qualquer task.

## Global Constraints

- Plataformas: Android 10 (API 29) ou superior e iOS 15 ou superior, em celular (em pé) e tablet (em pé e deitado).
- Texto sempre pelo teclado nativo do aparelho. Não portar `OnScreenKeyboard.tsx`.
- **A chave `TS_API_KEY` nunca vai para o app.** Toda chamada do app usa o JWT do usuário.
- Isolamento: admin vê todas as organizações. Usuário comum, só `user.organization_id`. Chave de API continua sem restrição, para o totem não quebrar.
- Vínculo de 1 usuário para 1 organização. Nenhuma tabela de vínculo N:N.
- Áudio enviado em Ogg/Opus, 16 kHz, mono por canal. O horário de cada trecho é o horário da gravação, não o do envio.
- No servidor, só acréscimos: nenhuma rota, coluna ou comportamento que já existe muda para quem usa chave de API. As migrações são `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` ou `create_all` de tabela nova.
- O totem `C:\Users\User\kpturi-rasp-assistant` é só lido, nunca alterado.
- Visual: tokens de cor, orb (`VoiceOrb.tsx`) e animações do totem, sem mudar as cores.
- Commits sem a linha `Co-Authored-By: Claude`. Um commit por task. O push é feito pelo usuário.
- Bundle id e application id: `br.com.kpturi.assistente`.
- Todos os textos para o usuário ficam em pt-BR.

## Review Focus

1. **Token que vence no meio da reunião:** a gravação continua, a fila renova o token sozinha e nenhum trecho se perde (Task 4 + Task 10).
2. **Usuário comum tentando sessão ou dispositivo de outra organização pelas rotas novas:** a resposta é 404, sem revelar que existe, e nada é gravado (Tasks 1, 2, 3).
3. **App fechado pelo sistema durante a gravação:** os trechos já gravados em disco são enviados na próxima abertura (Task 10).
4. **Sessão encerrada por outra pessoa enquanto este aparelho grava:** a gravação para, os pendentes são enviados e o app volta ao início. O servidor aceita trechos atrasados de sessão encerrada (Tasks 3, 5, 11).
5. **Interface USB desconectada no meio da reunião:** a gravação volta para o microfone interno sem parar a sessão, e a tela avisa (Task 13).

---

## Frente A — Servidor (`C:\Users\User\regcam-transcription-server`)

Testes: `cd regcam-transcription-server && pytest -q` (ou `~/bin/neo-test` se configurado para este repo). Helpers de teste em `tests/helpers_org.py`: `make_org`, `make_user`, `login`, `make_session`, `make_device`. Para testes com auth ligada, siga o padrão da fixture `world` em `tests/test_org_isolation.py`.

### Task 1: Isolamento por organização nas rotas do assistente

**Files:**
- Modify: `src/transcription_server/routers/assistant.py` (`_context`, `assistant_context`, `interpret`, `respond`, `turn`, `assistant_start`)
- Test: `tests/test_assistant_org_scope.py`

**Interfaces:**
- Produces: `_context(db, include_devices=True, caller=None) -> AssistantContext`, que filtra `organizations` (e `devices`) por `scope_org_id(caller)`.

- [ ] **Step 1: Write the failing tests**
  - `test_context_user_sees_only_own_org`: dadas duas organizações, `GET /api/v1/assistant/context` com o token do operador da org A devolve `[o.id for o in organizations] == [orgA]`.
  - `test_context_admin_sees_all`: admin recebe as duas organizações.
  - `test_context_api_key_sees_all`: com a chave de API, recebe as duas (o totem não quebra).
  - `test_context_user_without_org_403`: usuário sem organização recebe 403 com `detail == "Usuário sem organização"`.
  - `test_interpret_cannot_pick_other_org`: com o Gemini mockado para devolver `organization_id=orgB`, o operador da org A recebe um `draft.organization_id` diferente de orgB. O fallback local também só vê a org A.
  - `test_start_rejects_other_org`: `POST /assistant/start` com `organization_id=orgB` pelo operador da org A devolve 404.
  - `test_transcribe_requires_auth`: com `api_key` configurada, `POST /assistant/transcribe` sem token devolve 401.
- [ ] **Step 2: Rodar `pytest tests/test_assistant_org_scope.py -q`** — espera-se FAIL nos testes de filtro.
- [ ] **Step 3: Implementar.** Acrescentar `caller: Caller` às rotas citadas e passar para `_context`, que aplica `scope_org_id(caller)` na query de `Organization`. Em `assistant_start`, chamar `assert_org_access(caller, body.organization_id)`. `transcribe` e `speak` ficam só com o `verify_any_auth` do router, que já existe.
- [ ] **Step 4: Rodar a suíte inteira `pytest -q`** — espera-se PASS, incluindo os testes antigos do totem.
- [ ] **Step 5: Commit** `feat(assistant): scope assistant routes to the caller's organization`

### Task 2: Aparelho móvel — tipo de dispositivo e registro com JWT

**Files:**
- Modify: `src/transcription_server/models.py` (`DeviceRegistry.kind`, `DeviceRegistry.owner_user_id`)
- Modify: `src/transcription_server/database.py` (ALTERs aditivos)
- Create: `src/transcription_server/routers/mobile.py` (router `prefix="/api/v1/mobile"`), registrado em `main.py`
- Test: `tests/test_mobile_devices.py`

**Interfaces:**
- Produces (todas exigem JWT via `get_current_user`; a chave de API devolve 403):
  - `POST /api/v1/mobile/devices/register` com body `{device_id: str, name: str, platform: "android"|"ios", organization_id?: str}`, que devolve `{device_id, organization_id}`. Cria ou atualiza o `DeviceRegistry` com `kind="mobile"`, `ip=""`, `port=0` e `organization_id = scope_org_id(user, body.organization_id)` (o admin precisa informar a organização).
  - `POST /api/v1/mobile/devices/{device_id}/mics` com body `{mic_id: str, name: str, owner_user_id?: str}`, que devolve `{device_id: "{device_id}:{mic_id}"}`. Cria o filho com `parent_device_id`, `kind="mobile_mic"` e `owner_user_id` (padrão: o usuário logado). O dono precisa ser da mesma organização; se não for, 422.
  - `PUT /api/v1/mobile/devices/{device_id}/mics/{mic_id}` com body `{name?, owner_user_id?}`.
  - `PUT /api/v1/mobile/devices/{device_id}/status`, que repassa para a mesma lógica de `devices.py` `PUT /{device_id}/status`.
  - `GET /api/v1/mobile/devices/{device_id}/commands/pending` e `POST .../commands/{command_id}/ack`, que repassam para a lógica de `devices.py`.
  - Todas usam `load_device(db, device_id, user)`, então dispositivo de outra organização devolve 404.
- Colunas novas: `kind VARCHAR NULL` (NULL significa os tipos antigos `pi` ou `hub`, sem backfill) e `owner_user_id VARCHAR NULL REFERENCES users(id)`.

- [ ] **Step 1: Write the failing tests:**
  - `test_register_mobile_user_org`: `organization_id` vem da org do usuário, `kind == "mobile"`.
  - `test_admin_must_pass_org`: admin sem org devolve 422; com org, cria na org informada.
  - `test_register_mic_owner_default_is_caller`
  - `test_mic_owner_other_org_422`
  - `test_other_org_device_404`
  - `test_api_key_rejected_403`
  - `test_portal_device_list_accepts_empty_ip`: `GET /api/v1/devices` como admin devolve o aparelho móvel sem erro.
- [ ] **Step 2: Rodar `pytest tests/test_mobile_devices.py -q`** — FAIL.
- [ ] **Step 3: Implementar.** Os modelos, os ALTERs em `database.py` (na mesma lista dos ALTERs existentes) e o router. Para status e comandos, extrair as funções internas de `devices.py` sem mudar a assinatura das rotas atuais.
- [ ] **Step 4: Rodar `pytest -q`** — PASS.
- [ ] **Step 5: Commit** `feat(mobile): register phones and their mics with the user's login`

### Task 3: Envio de áudio com JWT

**Files:**
- Modify: `src/transcription_server/routers/audio.py` (extrair o corpo de `ingest_audio` para `async def ingest_core(audio, metadata, db, settings) -> IngestResponse`)
- Modify: `src/transcription_server/routers/mobile.py` (`POST /api/v1/mobile/audio/ingest`)
- Test: `tests/test_mobile_ingest.py`

**Interfaces:**
- Consumes: `kind`/`owner_user_id` (Task 2), `IngestMetadata` (sem mudança).
- Produces: `POST /api/v1/mobile/audio/ingest`, multipart com `audio` e `metadata`, igual ao `/audio/ingest`. Antes de chamar o `ingest_core`, confere três coisas:
  1. `meta.device_id` existe, é `kind in ("mobile","mobile_mic")` e é da organização do usuário. Se não for, 404.
  2. A sessão é da mesma organização. Se não for, 404.
  3. A sessão está em `active` ou em `ended` há no máximo 24 h, para aceitar a fila atrasada. Se não estiver, 409 `detail="Sessão não aceita mais áudio"`.

- [ ] **Step 1: Write the failing tests:**
  - `test_mobile_ingest_ok_returns_202`
  - `test_mobile_ingest_other_org_device_404`
  - `test_mobile_ingest_other_org_session_404`
  - `test_mobile_ingest_late_after_end_accepted`: sessão encerrada há 1 h.
  - `test_mobile_ingest_too_late_409`: sessão encerrada há 25 h.
  - `test_mobile_ingest_duplicate_returns_duplicate`
  - `test_api_key_ingest_unchanged`: o teste antigo de `test_audio_router.py` continua passando.
  - `test_ingest_accepts_ogg_16k_mono`: fixture Ogg/Opus gerada com ffmpeg no teste ou guardada em `tests/fixtures/`.
- [ ] **Step 2: Rodar** — FAIL.
- [ ] **Step 3: Implementar.** Extrair o `ingest_core` sem mudar o comportamento do `/audio/ingest` e criar a rota mobile com as três checagens.
- [ ] **Step 4: Rodar `pytest -q`** — PASS.
- [ ] **Step 5: Commit** `feat(mobile): accept session audio from logged-in phones`

### Task 4: Refresh token por aparelho

**Files:**
- Modify: `src/transcription_server/models.py` (classe `RefreshToken`, tabela `refresh_tokens`)
- Modify: `src/transcription_server/routers/auth.py`
- Modify: `src/transcription_server/routers/admin.py` (onde o usuário é bloqueado ou tem a senha trocada pelo admin)
- Test: `tests/test_refresh_tokens.py`

**Interfaces:**
- `RefreshToken(id, user_id, device_id, token_hash, created_at, expires_at, revoked_at NULL)`. Guarda o SHA-256 do token. Validade de 30 dias.
- `POST /api/v1/auth/login` aceita os campos opcionais `client: "mobile"` e `device_id: str`. Quando os dois vêm, a resposta ganha `refresh_token: str`. Sem eles, a resposta é idêntica à de hoje.
- `POST /api/v1/auth/refresh` com body `{refresh_token, device_id}` devolve `{access_token, refresh_token}`. Faz rotação: revoga o token usado e emite um novo. Devolve 401 se o token estiver revogado ou expirado, se o usuário estiver bloqueado ou inativo, ou se o `device_id` for diferente.
- `POST /api/v1/auth/logout` com body `{refresh_token}` revoga aquele token e devolve 204.
- `revoke_all_refresh_tokens(db, user_id) -> int` é chamada na troca de senha (`change-password`), no reset de senha (`reset-password`), quando o admin troca a senha e quando o admin bloqueia o usuário.

- [ ] **Step 1: Write the failing tests:**
  - `test_login_mobile_returns_refresh`
  - `test_login_web_unchanged`
  - `test_refresh_rotates`: o token antigo devolve 401 na segunda vez.
  - `test_refresh_wrong_device_401`
  - `test_refresh_expired_401`: com o relógio manipulado por `freezegun` ou com um `expires_at` no passado.
  - `test_blocked_user_refresh_401`
  - `test_change_password_revokes_all`
  - `test_logout_revokes`
- [ ] **Step 2: Rodar** — FAIL.
- [ ] **Step 3: Implementar.** Usar `secrets.token_urlsafe(48)` para gerar o token.
- [ ] **Step 4: Rodar `pytest -q`** — PASS.
- [ ] **Step 5: Commit** `feat(auth): per-device refresh tokens for the mobile app`

### Task 5: Vários aparelhos na mesma sessão

**Files:**
- Modify: `src/transcription_server/models.py` (`RecordingSession.created_by_user_id VARCHAR NULL`), `database.py` (ALTER)
- Modify: `src/transcription_server/routers/assistant.py` (`assistant_start` grava o `created_by_user_id` quando há usuário; `assistant_end` confere quem pode encerrar)
- Modify: `src/transcription_server/routers/mobile.py`
- Test: `tests/test_mobile_sessions.py`

**Interfaces:**
- `GET /api/v1/mobile/sessions/active` devolve `[{session_id, title, tipo, tipo_auto, started_at, created_by_name, can_end: bool}]`, só da organização do usuário (admin: da organização informada em `?organization_id=`).
- `POST /api/v1/mobile/sessions/{session_id}/join` com body `{device_id}` devolve `{session_id, status}`. Exige a sessão `active` na mesma organização e o aparelho da organização. Grava o vínculo do aparelho e dos microfones na sessão pelo mesmo mecanismo que o totem usa hoje para os microfones do hub. Se esse mecanismo não existir, a ingestão por `session_id` já basta, e o `join` só valida e devolve.
- `GET /api/v1/mobile/sessions/{session_id}/status` devolve `{status, tipo, tipo_auto, tipo_confidence}`. O app consulta a cada 5 s.
- Regra de encerramento: para JWT de usuário comum, `assistant_end` só aceita se `created_by_user_id == user.id`, ou se `created_by_user_id` for NULL (sessões antigas). Admin e chave de API sempre podem. Fora disso, devolve 403 `"Só quem criou a sessão pode encerrar"`. O portal continua encerrando pelas rotas próprias, que não mudam.

- [ ] **Step 1: Write the failing tests:**
  - `test_active_lists_only_own_org`
  - `test_join_other_org_404`
  - `test_join_ended_409`
  - `test_end_by_non_creator_403`
  - `test_end_by_creator_ok`
  - `test_end_by_admin_ok`
  - `test_end_by_api_key_ok`
  - `test_legacy_session_without_creator_endable`
- [ ] **Step 2: Rodar** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `pytest -q`** — PASS.
- [ ] **Step 5: Commit** `feat(mobile): join running sessions from several phones`

### Task 6: Deploy do servidor

- [ ] **Step 1:** Rodar `pytest -q` completo e confirmar zero falhas.
- [ ] **Step 2:** Fazer backup do banco no servidor: `pg_dump | gzip > ~/backups/transcriptions-$(date +%Y%m%d-%H%M).sql.gz`, no container do Postgres do stack `app`.
- [ ] **Step 3:** Levar os commits ao servidor (o `git pull` do Bitbucket funciona lá), fazer o build da imagem e atualizar só o `app_transcription-server`, como no deploy de 20/11.
- [ ] **Step 4:** Conferir no log da subida que não há erro, que as tabelas e colunas novas foram criadas e que `GET /api/v1/assistant/context` com a chave de API do totem continua devolvendo todas as organizações.
- [ ] **Step 5:** Avisar o usuário. O deploy depende de credenciais de SSH que ele precisa fornecer nesta sessão, porque não ficaram salvas.

---

## Frente B — App (`C:\Users\User\kpturi-assistant-mobile`)

Comandos (rodar numa cópia em disco Linux se o `node_modules` vier do Windows, como na sessão anterior): `npm run build`, `npm run lint`, `npm test` (Vitest), `npx cap sync`, `cd android && ./gradlew assembleDebug`.

### Task 7: Esqueleto do projeto

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig*.json`, `capacitor.config.ts`, `index.html`, `src/` (copiado do totem), `android/`, `ios/`, `.gitignore`, `.gitattributes` (`* text=auto eol=lf`), `vitest.config.ts`
- Delete do que foi copiado (é arquivo novo deste projeto, não do totem): `src/components/OnScreenKeyboard.tsx`, `src/lib/useAutoUpdate.ts`, `src/hooks/useKboxSetup.ts` e o `SetupPanel.tsx` do KBOX, porque o app não é quiosque.

**Interfaces:**
- Produces: `capacitor.config.ts` com `appId: "br.com.kpturi.assistente"` e `appName: "KPTURI Assistente"`. A variável `VITE_KPTURI_API` aponta para a API (padrão `https://api.kpturi.com.br/api/v1`; o builder confirma o host real no `.env` do totem). **Sem** `VITE_KPTURI_TOKEN`.

- [ ] **Step 1:** `git init`, copiar o `src/`, o `public/` (inclusive `public/models/` do Vosk) e as configurações do totem. Fixar `"preact": "^10.25.4"`, `"vosk-browser": "^0.0.8"` e Capacitor 7.
- [ ] **Step 2:** Escrever o teste `src/lib/__tests__/smoke.test.ts`, que importa `localIntents` e confere `matchLocalIntent("iniciar")?.kind === "start"`. Usar o nome real da função exportada por `localIntents.ts`.
- [ ] **Step 3:** Rodar `npm test`, `npm run build` e `npm run lint` — PASS.
- [ ] **Step 4:** Rodar `npx cap add android`, `npx cap add ios` e `npx cap sync`, sem erro.
- [ ] **Step 5:** Commit `chore: scaffold Capacitor app from the kiosk assistant`.

### Task 8: Login, sessão segura e organização

**Files:**
- Create: `src/lib/auth.ts`, `src/lib/secureStore.ts`, `src/components/LoginScreen.tsx`, `src/components/OrgPicker.tsx`, `src/components/ForgotPassword.tsx`
- Modify: `src/lib/api.ts` (o `authHeaders()` passa a usar o access token do `auth.ts`; acrescentar o retry em 401)
- Test: `src/lib/__tests__/auth.test.ts`

**Interfaces:**
- `secureStore`: `get(key): Promise<string|null>`, `set(key, value)` e `remove(key)`, usando Keychain e Keystore. No navegador de desenvolvimento, usa `localStorage`.
- `auth.ts`:
  - `login(username, password): Promise<Me>`, que chama `/auth/login` com `client:"mobile"` e o `device_id` de `getDeviceId()`;
  - `logout(): Promise<void>`;
  - `getAccessToken(): Promise<string|null>`;
  - `refresh(): Promise<boolean>`: uma única chamada por vez (mutex) e `false` se der 401;
  - `getDeviceId(): Promise<string>`: um UUID criado uma vez e guardado no `secureStore`;
  - `me(): Promise<Me>`.
- `Me = {id, name, role, organization_id: string|null}`.
- `currentOrg(): string|null` (do `Me`; para o admin, a escolha guardada em Preferences) e `setAdminOrg(id)`.
- `api.ts`: toda chamada que recebe 401 tenta `refresh()` uma vez e repete. Se ainda falhar, dispara o evento `auth:expired`.

- [ ] **Step 1: Write the failing tests** (com o `fetch` mockado):
  - `refresh is single-flight`: duas chamadas paralelas fazem uma requisição.
  - `401 then refresh then retry succeeds`
  - `refresh 401 emits auth:expired`
  - `login sends client mobile and device_id`
  - `user without org shows error`: a mensagem é "Usuário sem organização. Fale com o administrador."
- [ ] **Step 2: Rodar `npm test`** — FAIL.
- [ ] **Step 3: Implementar.** Fazer a tela de login no visual do totem, com "Esqueci a senha" chamando `/auth/forgot-password`. Para o admin, o `OrgPicker` aparece depois do login e pode ser trocado no menu "Mais" quando não há sessão em andamento. O usuário bloqueado vê a mensagem do servidor.
- [ ] **Step 4: Rodar `npm test`, `npm run build` e `npm run lint`** — PASS.
- [ ] **Step 5: Commit** `feat(auth): login, secure token storage and organization`

### Task 9: Layout responsivo de celular e tablet

**Files:**
- Modify: `src/App.css`, `src/index.css`, `src/App.tsx`, `src/components/{HomeScreen,Topbar,DraftPanel,RunningScreen,ConversationPanel,MicDock,MoreMenu,AdminDialog,HubSettings}.tsx`
- Test: `scripts/screens.mjs` (Playwright com Chromium já instalado; gera prints em 390×844, 820×1180 e 1180×820)

**Interfaces:**
- Breakpoints:
  - `<600px`: celular em pé, uma coluna, orb no topo e chips em rolagem horizontal;
  - `600–1023px` em pé: tablet;
  - `≥1024px` ou tablet deitado: duas colunas, como o totem.
- Usar `env(safe-area-inset-*)` em todas as bordas. Alvos de toque com no mínimo 48px.
- Todo campo de texto usa `<input>`/`<textarea>` nativos com `inputmode` e `enterkeyhint` adequados. Nenhum teclado próprio.

- [ ] **Step 1:** Escrever o `scripts/screens.mjs`, que abre `npm run preview` com a API mockada e salva as prints de login, início, rascunho, sessão em andamento e microfones nos três tamanhos, em `C:\Users\User\Downloads\kpturi-mobile-prints\`.
- [ ] **Step 2:** Ajustar o CSS e os componentes até nenhuma tela ter rolagem horizontal nem corte. O script também falha se `document.documentElement.scrollWidth > innerWidth`.
- [ ] **Step 3:** Rodar `node scripts/screens.mjs` — PASS, sem estouro horizontal.
- [ ] **Step 4:** Commit `feat(ui): phone and tablet layouts with native keyboard`.

### Task 10: Fila de envio em disco e fila de comandos

**Files:**
- Create: `src/lib/diskQueue.ts` (substitui o `uploadQueue.ts` copiado), `src/lib/commandOutbox.ts` (substitui o `outbox.ts`)
- Test: `src/lib/__tests__/diskQueue.test.ts`, `src/lib/__tests__/commandOutbox.test.ts`

**Interfaces:**
- `diskQueue`:
  - `enqueue(item: {filePath: string, metadata: IngestMetadata}): Promise<void>`: guarda um índice JSON em `Directory.Data/queue/index.json` com escrita atômica (grava em `.tmp` e renomeia);
  - `start(): void` e `stop(): void`;
  - `pending(): Promise<number>`.
- O envio vai para `POST /mobile/audio/ingest`, com estas regras:
  - **erro de rede, 5xx, 408 ou 429:** nova tentativa com backoff exponencial de 2 s até 300 s, sem limite de tentativas;
  - **401:** chama `auth.refresh()` e, se não conseguir, pausa até o próximo login;
  - **202 ou duplicate:** apaga o arquivo e a entrada;
  - **404 ou 409:** move para `queue/rejected/` e registra no log, sem apagar.
- `commandOutbox`: `push(cmd: {kind: "end"|"pause"|"resume", session_id, at: string})` e `flush()`, com a mesma regra de nova tentativa.

- [ ] **Step 1: Write the failing tests** (Filesystem e `fetch` mockados):
  - `keeps retrying on network error without dropping`
  - `401 refresh then success removes file`
  - `409 moves to rejected not deleted`
  - `index survives restart`: recria o módulo e `pending()` mantém o valor.
  - `outbox sends end after reconnect`
- [ ] **Step 2: Rodar `npm test`** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `npm test`** — PASS.
- [ ] **Step 5: Commit** `feat(queue): disk-backed audio queue and command outbox`

### Task 11: Plugin nativo `KpturiRecorder` (microfone do aparelho, segundo plano)

**Files:**
- Create: `plugins/kpturi-recorder/` (plugin Capacitor local: `src/definitions.ts`, `src/web.ts`, `android/src/main/java/br/com/kpturi/recorder/*.kt`, `ios/Plugin/*.swift`)
- Modify: `android/app/src/main/AndroidManifest.xml` (`RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `POST_NOTIFICATIONS`, `<service android:foregroundServiceType="microphone">`), `ios/App/App/Info.plist` (`NSMicrophoneUsageDescription` em pt-BR, `UIBackgroundModes: [audio]`)
- Test: `plugins/kpturi-recorder/android/src/test/...VadSegmenterTest.kt` e `ios/PluginTests/VadSegmenterTests.swift`

**Interfaces (`definitions.ts`):**
```ts
export interface RecorderStartOptions {
  sessionId: string; deviceId: string;          // device_id do aparelho (Task 2)
  vad: { speechRms: number; minPeakRms: number; silenceMs: number; maxSegmentMs: number };
  bitrate: number;                              // padrão 32000
  multichannel: boolean;                        // false nesta task; Task 13 usa true
}
export interface SegmentReady { channel: number; filePath: string; startedAt: string; durationSeconds: number; sampleRate: 16000; channels: 1; pcmSizeBytes: number }
export interface LevelEvent { channel: number; rms: number; speaking: boolean }
export interface KpturiRecorderPlugin {
  start(o: RecorderStartOptions): Promise<{ channels: number; inputName: string }>;
  stop(): Promise<void>;
  listInputs(): Promise<{ inputs: { id: string; name: string; channels: number }[] }>;
  addListener(e: 'segment', cb: (s: SegmentReady) => void): Promise<PluginListenerHandle>;
  addListener(e: 'level', cb: (l: LevelEvent) => void): Promise<PluginListenerHandle>;
  addListener(e: 'inputChanged', cb: (i: { inputName: string; channels: number }) => void): Promise<PluginListenerHandle>;
}
```
- Como funciona:
  - captura a 48 kHz (ou na taxa nativa), reamostra para 16 kHz mono por canal, e o VAD fecha os trechos;
  - cada trecho é codificado em Opus e salvo em Ogg, no diretório de dados do app, com escrita atômica;
  - Android: `AudioRecord` + `MediaCodec` (`audio/opus`, API 29+), dentro de um foreground service do tipo `microphone`, com a notificação "KPTURI gravando reunião";
  - iOS: `AVAudioSession(.playAndRecord, .mixWithOthers)` + `AVAudioEngine` + `AVAudioConverter` (Opus);
  - o empacotamento em Ogg é do builder (biblioteca ou muxer mínimo próprio). O teste do servidor da Task 3 com Ogg 16 kHz mono serve de referência.
- O `web.ts` implementa a mesma interface com `getUserMedia` e `MediaRecorder`, para desenvolvimento no navegador.

- [ ] **Step 1: Write the failing unit tests do segmentador VAD**, em Kotlin e em Swift:
  - silêncio puro não gera trecho;
  - fala de 3 s seguida de silêncio maior que `silenceMs` gera exatamente 1 trecho;
  - fala contínua maior que `maxSegmentMs` é cortada em vários trechos;
  - o `startedAt` do segundo trecho é igual ao do primeiro mais a duração mais o silêncio.
- [ ] **Step 2: Rodar `./gradlew :kpturi-recorder:test`** — FAIL. Os testes Swift só rodam num Mac; anotar isso.
- [ ] **Step 3: Implementar** o segmentador, a captura, o encoder, o service, o `Info.plist` e o manifesto.
- [ ] **Step 4: Rodar `./gradlew :kpturi-recorder:test` e `./gradlew assembleDebug`** — PASS.
- [ ] **Step 5: Commit** `feat(recorder): native background recording plugin`

### Task 12: Reunião no app (iniciar, entrar, gravar, encerrar)

**Files:**
- Modify: `src/hooks/useMeeting.ts`, `src/hooks/useListening.ts`, `src/lib/useMicLevel.ts` (o nível vem do evento `level` do plugin quando o app é nativo), `src/components/RunningScreen.tsx`, `src/components/HomeScreen.tsx`
- Create: `src/components/ActiveSessions.tsx`, `src/lib/meetingRecorder.ts`
- Test: `src/lib/__tests__/meetingRecorder.test.ts`

**Interfaces:**
- `meetingRecorder`:
  - `begin(sessionId): Promise<void>`: registra o aparelho e o microfone (Tasks 2 e 8), chama `KpturiRecorder.start` com o `voice_tuning` do `/assistant/context`, liga o evento `segment` ao `diskQueue.enqueue` e começa a consultar `/mobile/sessions/{id}/status` a cada 5 s;
  - `finish(): Promise<void>`: para o gravador e mantém a fila enviando.
- Quando o status vier `ended` (encerrado por outra pessoa ou pelo portal), chama `finish()`, mostra "Sessão encerrada por {quem}" e volta ao início.
- O botão "Encerrar sessão" aparece só se `can_end`. Se faltar rede, vai para o `commandOutbox`.
- `ActiveSessions` lista as sessões de `/mobile/sessions/active` com o botão "Entrar como microfone". O comando de voz "entrar na sessão em andamento" é um intent novo em `localIntents.ts`: com uma sessão ativa, entra direto; com várias, abre a lista.
- O "Hey KPTURI" e o `useListening` só rodam com o app em primeiro plano (pausam em `App.addListener('appStateChange')`). A gravação da reunião continua em segundo plano.

- [ ] **Step 1: Write the failing tests** (plugin e API mockados):
  - `begin registers device then starts recorder with voice_tuning`
  - `segment event enqueues with recording startedAt`
  - `status ended triggers finish and keeps queue`
  - `end offline goes to outbox`
  - `intent 'entrar na sessão em andamento' maps to join`
- [ ] **Step 2: Rodar `npm test`** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `npm test`, `npm run build` e `npm run lint`** — PASS.
- [ ] **Step 5: Commit** `feat(meeting): start, join and record sessions from the phone`

### Task 13: Hub USB multicanal

**Files:**
- Modify: o plugin `KpturiRecorder` (modo `multichannel: true`, separação de canais, evento `inputChanged`)
- Create: `src/lib/mobileHub.ts` (automix e atenuação portados de `micHub.ts`, rodando sobre os eventos `level` e `segment`), `src/components/HubChannels.tsx` (nome e dono por canal)
- Test: `src/lib/__tests__/mobileHub.test.ts`, mais testes nativos de separação de canais

**Interfaces:**
- Com `multichannel: true`, o plugin abre a entrada USB escolhida em `listInputs()` com todos os canais e emite `segment` e `level` com `channel` igual a 0..N-1. Cada canal tem o seu VAD.
- `mobileHub`:
  - `setup(channels: number): Promise<void>`: registra os microfones `ch{n}` pela Task 2, com o nome e o dono escolhidos no `HubChannels`;
  - `onSegment(s): IngestMetadata | null`: aplica o automix e devolve `null` para trecho atenuado ou suprimido, com a mesma regra do `micHub.ts`;
  - `onLevel(l)`: atualiza quem está falando.
- O automix roda em TS, sobre os eventos. Se a medição mostrar perda de eventos com 4 canais, o builder move para o nativo e registra a decisão no commit.
- Se o aparelho entregar menos canais que a interface (o Android que mistura tudo em estéreo), a tela mostra "Este aparelho só separa {n} canais desta interface".
- Se a interface for desconectada (`inputChanged`), a gravação continua no microfone interno como canal 0 e aparece um aviso.
- Os controles do `MicDock` e do `HubSettings` (mutar, desligar, renomear, comandos de voz de microfone) passam a agir sobre os canais.

- [ ] **Step 1: Write the failing tests:**
  - `automix keeps loudest and suppresses bleed`: com os valores de exemplo do `micHub.ts`.
  - `muted channel produces no segment`
  - `usb unplug falls back to channel 0 and keeps session`
  - `fewer channels than expected shows warning`
  - nativos: `deinterleave 4ch buffer yields 4 mono buffers`
- [ ] **Step 2: Rodar** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `npm test` e `./gradlew :kpturi-recorder:test`** — PASS.
- [ ] **Step 5: Commit** `feat(hub): multichannel USB interface as a mic hub`

### Task 14: Voz local, ajustes do portal e assistente completo no aparelho

**Files:**
- Modify: `src/lib/localVoice.ts`, `src/hooks/useLocalVoice.ts`, `src/hooks/useSpeech.ts`, `src/components/Topbar.tsx`
- Test: `src/lib/__tests__/localVoiceFallback.test.ts`, mais os testes de `localIntents` copiados de `scripts/test-localIntents.ts` para Vitest

**Interfaces:**
- O Vosk carrega `public/models/` do pacote do app. Passa para o modo Servidor se o modelo falhar ao carregar ou se a primeira inferência demorar mais de 1500 ms. O botão Local/Servidor do totem é mantido.
- O áudio da escuta em primeiro plano vem do `getUserMedia` do WebView fora da reunião. Durante a reunião, vem do evento `level`/PCM do plugin, se o builder expuser isso, para não abrir o microfone duas vezes. Se não expuser, a escuta de comandos durante a reunião fica desligada e a tela mostra "Comandos de voz pausados durante a gravação".
- Respostas por voz e `voice_tuning` seguem o portal, como no totem.

- [ ] **Step 1: Write the failing tests:**
  - `slow first inference falls back to server`
  - `model load error falls back to server`
  - os 52 casos de `test-localIntents.ts` passando no Vitest.
- [ ] **Step 2: Rodar** — FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar `npm test` e `npm run build`** — PASS.
- [ ] **Step 5: Commit** `feat(voice): local wake word and commands on the device`

### Task 14b: Controle dos microfones da organização

**Files:**
- Modify: `src/components/DeviceTree.tsx`, `src/components/MicDock.tsx`, `src/lib/devices.ts`
- Test: `src/lib/__tests__/devices.test.ts`; no servidor, `tests/test_mobile_devices.py::test_user_lists_only_own_org_devices` e `::test_user_command_other_org_device_404`

**Interfaces:**
- O app lista os dispositivos da organização (Raspberries, hub do totem, outros celulares) com nível, status e quem está falando, pelas rotas de `devices.py` que já existem com JWT. O servidor já filtra por `load_device` e `scope_org_id`; os testes acima confirmam.
- Mutar, ligar, desligar e renomear um microfone de outro aparelho é feito por `POST /api/v1/devices/{device_id}/commands`, com o mesmo formato de comando que o portal usa.
- Se alguma dessas rotas não aceitar JWT de usuário comum, o builder acrescenta a variante em `/api/v1/mobile/...`, com `load_device`, sem mudar a rota original.

- [ ] **Step 1:** Escrever os testes do servidor e o `devices.test.ts` (`lists org devices`, `mute sends command`, `other org device hidden`).
- [ ] **Step 2:** Rodar — FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar `pytest -q` e `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(devices): control the organization's mics from the phone`, um commit em cada repo.

### Task 15: Pronto para as lojas

**Files:**
- Create: `resources/icon.png` e `resources/splash.png` (a partir dos assets do totem), `docs/PUBLICACAO.md`
- Modify: `android/app/build.gradle` (`versionCode`/`versionName`, `signingConfigs` lendo `keystore.properties`, que fica fora do git), `ios/App/App.xcodeproj` (bundle id, versão)

- [ ] **Step 1:** Gerar ícones e splash com `npx @capacitor/assets generate`.
- [ ] **Step 2:** Configurar a assinatura Android com `keystore.properties` (o modelo `keystore.properties.example` vai para o git; o arquivo real e o `.jks` não) e rodar `./gradlew bundleRelease` com uma keystore de teste — PASS.
- [ ] **Step 3:** Escrever o `docs/PUBLICACAO.md`:
  - Play Console: declaração do foreground service de microfone com vídeo, política de privacidade e Data Safety;
  - App Store: justificativa do background audio e textos de permissão;
  - passo a passo do Archive no Xcode, num Mac.
- [ ] **Step 4:** Commit `chore(release): icons, signing and store checklist`.

---

## Entrega final

- Rodar `pytest -q` no servidor e `npm test && npm run build && npm run lint && npx cap sync && ./gradlew assembleDebug` no app.
- Passar ao usuário o roteiro de teste no aparelho:
  - login de usuário comum e de admin;
  - gravação com a tela bloqueada por 10 min;
  - internet desligada no meio da reunião;
  - segundo celular entrando na sessão;
  - encerramento por quem não criou a sessão;
  - interface USB com 2 a 4 microfones;
  - "Hey KPTURI" no modo Local.
- Dizer o que **não foi testado aqui**: aparelho real, iOS (sem Mac), interface USB real e lojas.
