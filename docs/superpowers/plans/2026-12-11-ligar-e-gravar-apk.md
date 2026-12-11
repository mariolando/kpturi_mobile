# Ligar e gravar (APK) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Na variante Android `apk`, um botão "Ligar e gravar" escolhe um contato, liga pelo discador e grava a ligação como uma sessão que segue o fluxo normal (transcrição, ata, Autentique).

**Architecture:** O servidor ganha `notify_devices=false` no `/assistant/start` e a coluna `sessions.origem`. Com isso, uma ligação não acorda nem encerra os dispositivos da organização. O plugin de gravação existente ganha um modo ligação (fonte `VOICE_RECOGNITION`). Um plugin novo, `KpturiCall`, existe **só** no flavor `apk` (`android/app/src/apk/`), junto com o serviço de acessibilidade e as permissões de ligação. O JS liga o botão quando `Capacitor.isPluginAvailable('KpturiCall')`.

**Tech Stack:** FastAPI + SQLAlchemy + pytest; Capacitor 7, Preact, Vitest; Kotlin (Android, minSdk 29, targetSdk 35).

**Spec:** `docs/superpowers/specs/2026-12-11-ligar-e-gravar-apk-design.md`

**Execução:** nativa (eu implemento, revisão única no fim). Decisão delegada pelo usuário.

## Global Constraints

- A variante `loja` não pode ter `CALL_PHONE`, `READ_PHONE_STATE`, `READ_CONTACTS` nem `BIND_ACCESSIBILITY_SERVICE` no manifesto final.
- As duas variantes usam o mesmo `applicationId` `br.com.kpturi.assistente`.
- Gravar só as ligações iniciadas pelo botão.
- O título da sessão é `Ligação com <nome>`, ou `Ligação com <número>` sem nome.
- O fim da ligação segue o fluxo completo: n8n, ata e Autentique. Só os comandos aos dispositivos são suprimidos.
- Migrações de banco só de adição.
- Commits por tarefa, sem linha de coautor, com `--no-verify`. Commitar só os arquivos da tarefa (o `regcam-transcription-server` tem alterações locais alheias).
- Se a chamada não ficar ativa em 60 s, a sessão é encerrada.

## Review Focus

1. Sem internet ao tocar "Ligar e gravar": a criação da sessão falha. O app oferece "Ligar sem gravar" e não fica preso. (Teste na Task 4.)
2. O usuário desiste na tela do seletor de contatos: nada é criado no servidor. (Task 4.)
3. Acessibilidade desligada: o app não liga gravando sem ela. Mostra o passo a passo. (Task 4.)
4. Ligação não atendida ou cancelada antes de `OFFHOOK`: a sessão é encerrada em 60 s ou no `IDLE`. (Task 3 em Kotlin e Task 4 em JS.)
5. App morto durante a ligação: os trechos já gravados são recuperados pelo `recoverOrphanSegments` existente. A sessão fica aberta até o encerramento remoto ou manual. É aceito, mas precisa ser registrado na revisão.

---

### Task 1: Servidor — `notify_devices` e `sessions.origem`

**Files:**
- Modify: `regcam-transcription-server/src/transcription_server/models.py` (`RecordingSession`: `origem: Mapped[Optional[str]]`)
- Modify: `regcam-transcription-server/src/transcription_server/database.py` (lista de migrações: `"ALTER TABLE sessions ADD COLUMN IF NOT EXISTS origem TEXT"`)
- Modify: `regcam-transcription-server/src/transcription_server/routers/sessions.py` (`start_session`, `end_session`)
- Modify: `regcam-transcription-server/src/transcription_server/routers/assistant.py` (`AssistantStartRequest`, `assistant_start`)
- Test: `regcam-transcription-server/tests/test_call_sessions.py`

**Interfaces:**
- Produces: `POST /api/v1/assistant/start` com o body `{"draft": {...}, "notify_devices": false}`. A sessão é criada com `origem='ligacao'`. Sem o campo, o comportamento é o atual.
- Em `sessions.py`, extrair `def _start_session(session_id, db, caller, body, notify_devices: bool = True) -> SessionOut`. A rota `start_session` chama esse helper com `True`. Assim o FastAPI não transforma o parâmetro em query string. Com `notify_devices=False`, pular o laço de dispositivos inteiro (comandos e `_snapshot_device_assignment`) e gravar `sess.origem = "ligacao"`.
- Em `end_session`, pular o laço de `DeviceCommand` quando `sess.origem == "ligacao"`. `_schedule_n8n_after_end` continua sendo chamado.

- [ ] **Step 1: Testes que falham** em `tests/test_call_sessions.py`, seguindo `test_assistant_start.py` (fixtures `client` e `auth_headers`). Criar uma organização e um `DeviceRegistry` dessa organização.
  - `test_call_start_does_not_command_devices`: com `notify_devices: False`, o status é 201, há 0 `DeviceCommand` para o dispositivo e `RecordingSession.origem == "ligacao"`.
  - `test_regular_start_still_commands_devices`: sem o campo, existe um `DeviceCommand` com `command == "start_session"`.
  - `test_call_end_skips_devices_but_runs_n8n`: fazer monkeypatch de `sessions._schedule_n8n_after_end` para registrar as chamadas. Depois de `/assistant/end/{id}`, há 0 `DeviceCommand` com `command == "end_session"` e o n8n foi chamado uma vez com o id da sessão.
- [ ] **Step 2:** `cd regcam-transcription-server && python -m pytest tests/test_call_sessions.py -q` → FAIL.
- [ ] **Step 3:** Implementar conforme as Interfaces acima.
- [ ] **Step 4:** Rodar `pytest tests/test_call_sessions.py tests/test_assistant_start.py tests/test_n8n_on_end.py tests/test_mobile_sessions.py -q` → PASS.
- [ ] **Step 5:** Commit: `git add` dos 5 arquivos, com a mensagem `feat(sessions): ligação gravada não aciona os dispositivos da organização`.

### Task 2: Plugin de gravação — modo ligação

**Files:**
- Modify: `plugins/kpturi-recorder/android/src/main/java/br/com/kpturi/recorder/RecorderService.kt` (`RecorderOptions.callMode: Boolean = false`; na criação do `AudioRecord`, usar `if (opts.callMode) VOICE_RECOGNITION else MIC`; se o `AudioRecord` não inicializar com `VOICE_RECOGNITION`, tentar de novo com `MIC`; no modo ligação, forçar `multichannel=false`)
- Modify: `plugins/kpturi-recorder/android/src/main/java/br/com/kpturi/recorder/KpturiRecorderPlugin.kt` (ler `callMode`)
- Modify: `src/plugins/kpturiRecorder/definitions.ts` (`RecorderStartOptions.callMode?: boolean`)
- Modify: `src/lib/meetingRecorder.ts` (`begin(id, opts: { onEnded; onError?; callMode?: boolean })`. Com `callMode`, não usar o hub e passar `callMode: true` ao `recorder.start`)
- Test: `src/lib/__tests__/meetingRecorder.test.ts`

**Interfaces:**
- Produces: `meeting.begin(sessionId, { onEnded, onError, callMode: true })`.

- [ ] **Step 1:** Escrever o teste `begin with callMode starts the recorder in call mode without the hub`, usando o recorder falso já existente no arquivo. As opções gravadas do `start` têm `callMode: true` e `multichannel: false`, mesmo com `hub` retornando um hub.
- [ ] **Step 2:** `npx vitest run src/lib/__tests__/meetingRecorder.test.ts` → FAIL.
- [ ] **Step 3:** Implementar o TS e o Kotlin.
- [ ] **Step 4:** O vitest passa (PASS). No Windows, `gradlew.bat :kpturi-recorder:testDebugUnitTest` também passa, o que garante que o Kotlin compila.
- [ ] **Step 5:** Commit: `feat(recorder): modo ligação (fonte VOICE_RECOGNITION)`.

### Task 3: Flavor `apk` e plugin nativo `KpturiCall`

**Files:**
- Modify: `android/app/build.gradle` (`flavorDimensions "dist"`; `productFlavors { loja { dimension "dist" }; apk { dimension "dist" } }`; `testImplementation` já existe)
- Create: `android/app/src/apk/AndroidManifest.xml`. Permissões: `CALL_PHONE` e `READ_PHONE_STATE`. Serviço `.call.KpturiAccessibilityService`, com `android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"`, `exported=false`, o intent-filter `android.accessibilityservice.AccessibilityService` e meta-data `@xml/kpturi_accessibility`.
- Create: `android/app/src/apk/res/xml/kpturi_accessibility.xml` (`accessibilityEventTypes="typeWindowStateChanged"`, `canRetrieveWindowContent="false"`, `accessibilityFeedbackType="feedbackGeneric"`, `description="@string/kpturi_accessibility_desc"`)
- Create: `android/app/src/apk/res/values/strings.xml` (`kpturi_accessibility_desc`: "Permite ao KPTURI gravar as ligações que você inicia pelo botão Ligar e gravar.")
- Create: `android/app/src/apk/java/br/com/kpturi/assistente/call/KpturiAccessibilityService.kt` (vazio: `onAccessibilityEvent` e `onInterrupt` sem fazer nada)
- Create: `android/app/src/apk/java/br/com/kpturi/assistente/call/CallStateTracker.kt` (Kotlin puro, sem Android)
- Create: `android/app/src/apk/java/br/com/kpturi/assistente/call/KpturiCallPlugin.kt`
- Create: `android/app/src/apk/java/br/com/kpturi/assistente/FlavorPlugins.kt` com `object FlavorPlugins { val list = listOf(KpturiCallPlugin::class.java) }`, e `android/app/src/loja/java/br/com/kpturi/assistente/FlavorPlugins.kt` com `listOf()`
- Modify: `android/app/src/main/java/br/com/kpturi/assistente/MainActivity.java` (antes de `super.onCreate`, chamar `registerPlugin` para cada item de `FlavorPlugins.list`)
- Test: `android/app/src/testApk/java/br/com/kpturi/assistente/call/CallStateTrackerTest.kt`

**Interfaces:**
- `class CallStateTracker(private val timeoutMs: Long = 60_000)`, com `fun onDialed(nowMs: Long)`, `fun onPhoneState(state: Int, nowMs: Long): Event?` e `fun onTick(nowMs: Long): Event?`. Os estados usam os valores de `TelephonyManager`: `IDLE=0`, `RINGING=1`, `OFFHOOK=2`. `enum class Event { ACTIVE, ENDED, TIMEOUT }`.
  - Depois de `onDialed`: o primeiro `OFFHOOK` gera `ACTIVE`, e só uma vez.
  - `IDLE` depois de `ACTIVE` gera `ENDED`.
  - `IDLE` antes de `ACTIVE` é ignorado. O Android costuma mandar um `IDLE` inicial ao registrar o callback.
  - `onTick` 60 s depois de `onDialed`, sem `ACTIVE`, gera `TIMEOUT`.
  - Sem `onDialed`, nada é emitido. Isso garante que só as ligações do botão são gravadas.
- Plugin `KpturiCall` (nome do `@CapacitorPlugin`), com aliases de permissão `phone` (`CALL_PHONE` e `READ_PHONE_STATE`):
  - `status() → { accessibility: boolean, phone: 'granted'|'denied'|'prompt' }`. A acessibilidade é lida em `Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES`, procurando `packageName/` + a classe do serviço.
  - `requestPhonePermission() → { phone }`.
  - `openAccessibilitySettings()`.
  - `pickContact() → { name: string, number: string } | { cancelled: true }`, via `ACTION_PICK` com `ContactsContract.CommonDataKinds.Phone.CONTENT_URI`, usando `startActivityForResult` e `@ActivityCallback`.
  - `dial({ number, speaker: boolean })`: registra o callback de telefonia e o `CallStateTracker` (`onTick` a cada 1 s com `Handler`) e dispara `ACTION_CALL` com `tel:`. Com `speaker`, ao receber `ACTIVE`, chama `AudioManager.setSpeakerphoneOn(true)` (com `mode IN_CALL`).
  - Eventos `callState` `{ state: 'active'|'ended'|'timeout' }`. Depois de `ended` ou `timeout`, remove o callback.
  - Nos dois flavors, `MainActivity` usa `FlavorPlugins.list`.

- [ ] **Step 1:** Escrever `CallStateTrackerTest` com os casos:
  - `dial → OFFHOOK → IDLE` gera `[ACTIVE, ENDED]`;
  - `IDLE` inicial seguido de `OFFHOOK` gera `ACTIVE`;
  - `onTick(dialed + 60_000)` sem `OFFHOOK` gera `TIMEOUT`;
  - `onTick(dialed + 59_999)` gera `null`;
  - `OFFHOOK` sem `onDialed` gera `null`;
  - um segundo `OFFHOOK` gera `null`.
- [ ] **Step 2:** No Windows, `gradlew.bat :app:testApkDebugUnitTest` → FAIL (classe inexistente).
- [ ] **Step 3:** Implementar todos os arquivos.
- [ ] **Step 4:** `gradlew.bat :app:testApkDebugUnitTest` → PASS. Depois rodar `gradlew.bat :app:processLojaReleaseManifest :app:processApkReleaseManifest` e verificar com grep: o manifesto final da `loja` não tem `CALL_PHONE` nem `BIND_ACCESSIBILITY_SERVICE`, e o da `apk` tem os dois.
- [ ] **Step 5:** Commit: `feat(android): variante apk com acessibilidade e plugin KpturiCall`.

### Task 4: Orquestração JS da ligação gravada

**Files:**
- Create: `src/plugins/kpturiCall/definitions.ts`, `src/plugins/kpturiCall/index.ts` (`registerPlugin<KpturiCallPlugin>('KpturiCall')`, sem implementação web)
- Modify: `src/lib/api.ts` (`assistantStart(draft, opts?: { notifyDevices?: boolean })` envia `notify_devices` quando o valor for informado)
- Create: `src/lib/callRecording.ts`
- Test: `src/lib/__tests__/callRecording.test.ts`

**Interfaces:**
- `export function callRecordingAvailable(): boolean` retorna `Capacitor.isPluginAvailable('KpturiCall')`.
- `export function createCallRecorder(deps: CallDeps)`. `CallDeps`:
  - `call: Pick<KpturiCallPlugin, 'status'|'pickContact'|'dial'|'addListener'>`
  - `startSession(title: string): Promise<string>` (`session_id`)
  - `meeting: Pick<MeetingRecorder, 'begin'|'end'>`
  - `org(): string | null`
  - `speaker(): boolean`
- O retorno tem:
  - `pick(): Promise<Contact | null>`
  - `start(contact: Contact, on: { state(s: CallUiState): void }): Promise<StartResult>`
  - `dialOnly(number: string)`
- `type Contact = { name: string; number: string }`
- `type StartResult = 'started' | 'needs-accessibility' | 'needs-permission' | 'no-org' | 'session-failed'`
- `type CallUiState = 'dialing' | 'recording' | 'finishing' | 'done' | 'not-answered'`
- Ordem do `start`:
  1. Conferir `status()`. Sem acessibilidade, retorna `needs-accessibility`. Com `phone` diferente de `granted`, retorna `needs-permission`.
  2. Sem `org()`, retorna `no-org`.
  3. `startSession('Ligação com ' + (name || number))`. Se lançar erro, retorna `session-failed`.
  4. `meeting.begin(id, { callMode: true, onEnded })`.
  5. Registrar o listener `callState` e chamar `dial({ number, speaker: speaker() })`.
  6. Com `active`, o estado vira `recording`. Com `ended`, vira `finishing`, depois `meeting.end(id)` e então `done`. Com `timeout`, chamar `meeting.end(id)` e o estado vira `not-answered`.
- Em `src/lib/meeting.ts`, exportar `callRecorder = createCallRecorder({...})` com `startSession: (t) => kpturiApi.assistantStart({ ...initialDraft(), title: t, organization_id: currentOrg() }, { notifyDevices: false }).then(r => r.session_id)`. Confirmar o nome do helper de draft vazio em `appHelpers.ts`. A preferência `speaker` vem de `Preferences` (chave `call.speaker`, padrão `false`).

- [ ] **Step 1:** Testes em `callRecording.test.ts`, com fakes:
  - acessibilidade desligada → `needs-accessibility` e `startSession` não é chamado;
  - `startSession` rejeita → `session-failed` e `dial` não é chamado;
  - caminho feliz: título `Ligação com Maria`, `begin` com `callMode: true` e, depois de emitir `ended`, `meeting.end` chamado com o id e estados `['dialing','recording','finishing','done']`;
  - `timeout` → `meeting.end` chamado e último estado `not-answered`;
  - contato sem nome → título `Ligação com 11999990000`;
  - `pick` cancelado → `null`.
- [ ] **Step 2:** `npx vitest run src/lib/__tests__/callRecording.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Os testes passam (PASS), e `npx tsc -b` não dá erro.
- [ ] **Step 5:** Commit: `feat(call): orquestração do Ligar e gravar`.

### Task 5: Tela "Ligar e gravar"

**Files:**
- Create: `src/components/CallSheet.tsx` (folha no estilo de `MicCheckSheet`)
- Modify: `src/components/MoreMenu.tsx` (prop `onCall?: () => void`; item `<Phone size={18} /> Ligar e gravar`, visível com `!running && onCall`)
- Modify: `src/components/AppSettings.tsx` (chave "Viva-voz automático nas ligações gravadas", ligada a `Preferences` `call.speaker`, mostrada só se `callRecordingAvailable()`)
- Modify: `src/App.tsx` (estado `callOpen`, passar `onCall={callRecordingAvailable() ? () => setCallOpen(true) : undefined}`)

**Comportamento da `CallSheet`:**
- **Passo 1:** botões "Escolher contato" e um campo "ou digite o número".
- **Retornos de `start`:**
  - `needs-accessibility` → mostra o passo a passo ("Toque em Abrir configurações → Apps instalados / Serviços instalados → KPTURI Assistente → Ativar") e o botão `openAccessibilitySettings`. Ao voltar para o app (evento `resume` de `@capacitor/app`), confere de novo.
  - `needs-permission` → chama `requestPhonePermission` e tenta outra vez.
  - `session-failed` → "Não consegui criar a gravação (sem internet?)" com os botões "Ligar sem gravar" (`dialOnly`) e "Cancelar".
  - `no-org` → "Escolha a organização antes."
- **Durante a ligação:** "Gravando ligação com <nome>". Em `done`: "Ligação gravada. A transcrição aparece no portal." Em `not-answered`: "Ligação não atendida; nada foi gravado."

- [ ] **Step 1:** Implementar.
- [ ] **Step 2:** `npm run build` passa, assim como `npx vitest run` (suíte completa, uma vez) e `npm run lint`.
- [ ] **Step 3:** Commit: `feat(call): tela Ligar e gravar no menu`.

### Task 6: Gerar o APK e documentar

**Files:**
- Modify: `docs/PUBLICACAO.md` (seção "Versão APK (Ligar e gravar)": `gradlew.bat assembleApkRelease`, saída em `android/app/build/outputs/apk/apk/release/`, instalação fora da loja e ativação da acessibilidade. Atualizar o comando da Play para `bundleLojaRelease`.)

- [ ] **Step 1:** No Windows (`cmd.exe`): `npm run build && npx cap sync android`, depois `cd android && set JAVA_HOME=C:\Users\User\.jdks\jdk-21.0.13.1+2 && gradlew.bat assembleApkRelease`. Se não existir `keystore.properties`, gerar `assembleApkDebug` e informar isso ao usuário.
- [ ] **Step 2:** Conferir que o `.apk` existe e, com `aapt dump permissions` ou com o manifesto mesclado, que tem `CALL_PHONE`.
- [ ] **Step 3:** Commit: `docs: publicação da versão APK`.
- [ ] **Step 4:** Revisão final do branch (um revisor) e relatório ao usuário, lembrando do teste manual em dois aparelhos.
