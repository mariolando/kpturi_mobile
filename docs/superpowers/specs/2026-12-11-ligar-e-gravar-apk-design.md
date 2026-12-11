# Ligar e gravar (versão APK) — design

Data: 11/12/2026 · Repositórios: `kpturi-assistant-mobile` (principal) e `regcam-transcription-server` (ajuste pequeno)

## Por quê

Um cliente pediu para o app fazer uma ligação para um contato da agenda e gravá-la, para que a conversa apareça transcrita no portal como as reuniões. A ligação precisa ser **normal, de operadora**, sem serviço de telefonia de terceiros (Twilio, Zenvia etc.).

No Android 10 ou mais novo, um app comum recebe silêncio do microfone durante uma ligação. A forma conhecida de contornar isso é um **serviço de acessibilidade** ativo, como fazem os apps de gravação de chamadas. A Google Play proíbe esse uso, e o iOS não permite gravar de jeito nenhum. Por isso o recurso existe **só numa versão APK do Android, instalada direto nos celulares e fora da loja**.

## Objetivos

- Botão **"Ligar e gravar"** no app → escolher um contato da agenda (ou digitar um número) → ligação normal pelo discador do Android.
- Gravar a ligação **do atendimento até desligar**, sem o usuário precisar fazer mais nada.
- A gravação vira uma **sessão** no servidor e aparece transcrita no portal, com título "Ligação com <nome do contato>".
- Gravar **só as ligações iniciadas pelo botão do app**.

## Fora do escopo

- Gravar ligações recebidas, ou ligações feitas fora do botão do app.
- iPhone.
- A versão das lojas (Play e App Store). Ela não ganha o botão, a acessibilidade nem as permissões novas.
- Telefonia de terceiros, VoIP ou ligação pelo servidor.

## O que seria fracasso mesmo funcionando

- A versão da Play passar a declarar acessibilidade, `CALL_PHONE`, `READ_PHONE_STATE` ou `READ_CONTACTS`, o que arrisca a remoção da loja.
- Iniciar uma ligação acordar os Raspberry e os outros dispositivos da organização para gravar, como acontece hoje ao iniciar uma reunião.
- Perder a gravação por falta de internet. A gravação precisa ir para a fila em disco que já existe.
- Gravar sem o usuário saber. A notificação fixa de "gravando" aparece durante toda a ligação.

## Restrições

- O app é Capacitor 7 (Preact + Vite). A gravação nativa fica no plugin local `plugins/kpturi-recorder` (Kotlin, `RecorderService` com Opus, VAD e trechos). Os trechos sobem por `/mobile/audio/ingest` com a fila em disco (`uploadQueue`/`outbox`).
- Uma sessão nasce por `POST /assistant/start` (só exige título e organização) e termina por `POST /assistant/end/{id}`.
- `start_session` (`regcam-transcription-server/src/transcription_server/routers/sessions.py`) manda `start_session` para **todos** os dispositivos da organização. Para uma ligação isso não pode acontecer.
- O `regcam-transcription-server` tem alterações locais não commitadas em `schemas.py` e outros arquivos. Commitar só o que esta tarefa mexer.
- Android mínimo continua 10, como no app atual.

## Decisões tomadas

**Do usuário:**
- Ligação normal de operadora, sem empresa de telefonia.
- Só na versão APK.
- Só as ligações feitas pelo botão do app.

**Minhas (podem ser revistas):**
1. **Variante de build.** Criar um `productFlavor` Android: `loja` (padrão, igual a hoje) e `apk` (com o recurso). O manifesto, o serviço de acessibilidade e as permissões ficam só em `src/apk/` da variante. Na web, o botão só aparece quando o lado nativo responde que o recurso existe (uma chamada do plugin, por exemplo `callRecording.isAvailable()`). Usar o mesmo `applicationId` nas duas variantes, para o APK atualizar por cima e manter o login.
2. **Escolha do contato** pelo seletor de contatos do Android (`ACTION_PICK` em `ContactsContract`). Ele não exige a permissão `READ_CONTACTS`. Também dá para digitar o número.
3. **Discagem** com `ACTION_CALL` (permissão `CALL_PHONE`). Assim a ligação sai direto e o app sabe que foi ele que ligou.
4. **Início e fim da gravação:** acompanhar o estado da chamada (`TelephonyCallback` no Android 12+ e `PhoneStateListener` antes disso, com `READ_PHONE_STATE`). Na prática o Android não informa a um app comum quando a outra pessoa atende uma ligação feita. Então a gravação começa quando a chamada fica ativa (`OFFHOOK`) e termina quando volta para `IDLE`. O toque de chamada entra na gravação, o que não atrapalha a transcrição.
5. **Captura:** o `RecorderService` existente, com um modo "ligação" que usa a fonte de áudio `VOICE_RECOGNITION` (com `MIC` como alternativa) e só um canal. O serviço de acessibilidade do KPTURI só precisa estar ativo. Ele não lê a tela (`accessibilityEventTypes` mínimos e `canRetrieveWindowContent=false`).
6. **Viva-voz:** uma opção nas configurações, "ligar viva-voz automaticamente nas ligações gravadas", desligada por padrão. Serve para aparelhos em que a voz do outro lado fica baixa.
7. **Sessão:** ao tocar "Ligar e gravar", o app chama `/assistant/start` com título "Ligação com <nome>" (ou o número) e a organização atual. Quando a ligação acaba, chama `/assistant/end`. Os trechos sobem pela fila que já existe com o `device_id` do próprio celular (o mesmo `phoneId` que o `meetingRecorder` usa), num canal só e com `speaker_name` vazio. A separação de vozes fica com o servidor.
   - **Verificação obrigatória:** confirmar que a separação de vozes do servidor funciona com áudio de um canal só vindo de um único dispositivo. Se não funcionar, a transcrição sai como uma única voz, o que é aceitável numa primeira versão, mas precisa ser avisado.
   - **Serviço em primeiro plano:** a gravação começa quando o app ainda está na frente (antes de disparar `ACTION_CALL`), com a captura parada até a chamada ficar ativa. Assim evitamos a restrição do Android 12+ a iniciar serviço em primeiro plano estando em segundo plano.
8. **Ajuste no servidor:** um campo novo, opcional, no início da sessão: `notify_devices: bool = True` em `AssistantStartRequest`, fora do `draft`, repassado para `start_session`. O app manda `false` nas ligações. O padrão mantém o comportamento atual.
   - **No início,** com `false`, o servidor não envia `start_session` nem `set_mic_enabled` aos dispositivos da organização e também não faz o `_snapshot_device_assignment` deles.
   - **No fim,** a mesma ligação também **não** pode mandar `end_session` aos dispositivos. Para isso a sessão precisa guardar que é uma ligação: uma coluna nova, opcional, na sessão (por exemplo `origem = 'ligacao'`), criada com migração só de adição (não apagar nem alterar o que existe). A coluna também ajuda o portal a identificar ligações.
   - **Depois de encerrar, a ligação segue o fluxo completo de uma reunião (decisão do usuário):** webhook do n8n, ata ou inteiro teor, e Autentique. O `tipo` continua `auto`, detectado pela fala.
9. **Primeiro uso:** se a acessibilidade estiver desligada, o app mostra um passo a passo e abre `Settings.ACTION_ACCESSIBILITY_SETTINGS`. Também pede `CALL_PHONE`, `READ_PHONE_STATE`, microfone e notificação antes da primeira ligação.
10. **Falhas:**
    - Se não houver organização escolhida ou o login tiver caído, o app não liga e explica o motivo.
    - Se a sessão não puder ser criada (sem internet), o app pergunta se o usuário quer ligar sem gravar.
    - Se a ligação não chegar a ficar ativa em 60 segundos, o app encerra a sessão vazia.
11. **Distribuição:** o APK é gerado com `gradlew assembleApkRelease`, usando a mesma chave de assinatura. Os passos vão para `docs/PUBLICACAO.md`.

## Deixado para quem for construir

- Nomes de classes e arquivos, e onde o botão entra na tela inicial (seguir o visual atual).
- Detalhes do pedido de permissões, reaproveitando o padrão do plugin.
- Valores do VAD no modo ligação.
- Se o modo ligação vira um método novo do plugin ou uma opção do `start` existente.

## Validação

- Testes unitários do que já tem esse padrão: a lógica do estado da chamada (início, fim e limite de 60 s) em Kotlin puro, e o flag do servidor com pytest.
- `assembleLojaRelease` gera um manifesto **sem** as permissões novas e sem o serviço de acessibilidade. Conferir o manifesto final gerado.
- Teste manual em pelo menos dois aparelhos de marcas diferentes, ouvindo as duas vozes na gravação e na transcrição do portal. Isso é obrigatório antes de entregar ao cliente, porque a qualidade varia por aparelho.
