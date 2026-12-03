# KPTURI Assistente Mobile — Design

Data: 2026-12-03
Status: aguardando aprovação

## 1. Intenção

Levar o assistente de voz do totem (`C:\Users\User\kpturi-rasp-assistant`) para o celular: **o mesmo uso do totem, só que de bolso**. A diferença principal é que o celular é pessoal, então a pessoa **entra com usuário e senha**, e o acesso a organizações, sessões e dispositivos segue **as mesmas regras de vínculo do portal** (`C:\Users\User\kpturi`).

O microfone do celular grava a reunião como mais um microfone da sessão. Com uma interface de áudio USB multicanal, o celular também funciona como **hub** de vários microfones, como o totem faz com microfones USB.

## 2. Objetivos

1. App Capacitor para **Android e iOS**, com o mesmo visual do totem: cores, orb animado, estados e legenda da conversa. O layout é adaptado para celular em pé.
2. **Login com e-mail e senha**, usando o `/api/v1/auth/login` que já existe. Inclui sair, troca de senha e "esqueci a senha", que já existem no servidor.
3. **Vínculo 1 usuário → 1 organização**, como é hoje. O usuário comum entra direto na organização dele. O **admin** escolhe entre todas.
4. **Tudo o que o totem faz** também funciona no app:
   - conversa por voz com "Hey KPTURI", criação e início de sessão por voz, rascunho, confirmação, sessão em andamento e encerramento;
   - ativação local e comandos rápidos (Vosk), com o botão para trocar entre Local e Servidor;
   - respostas por voz, seguindo os ajustes de escuta e voz do card "Assistente de voz" do portal;
   - tipo de sessão automático, detectado pela fala;
   - controle dos microfones da organização: lista, nível, quem está falando, mutar e ligar, renomear, comandos por voz de microfone;
   - painel de admin, equivalente ao `AdminDialog` e ao `HubSettings` do totem;
   - fila de envio offline, equivalente ao `uploadQueue` e ao `outbox`.
5. **Microfone do celular como microfone da sessão**, vinculado ao usuário logado para a biometria.
6. **Gravação com a tela bloqueada e o app em segundo plano**, sem perder áudio.
7. **Hub multicanal:** com uma interface de áudio USB de 2 ou mais entradas, cada canal vira um microfone separado da sessão. O automix, a atenuação de quem perdeu a vez e o envio por microfone funcionam como no `micHub.ts` do totem.
8. **Vários celulares na mesma sessão:** cada pessoa entra com o próprio login e o celular dela vira um microfone da mesma reunião.
9. **Pronto para as lojas:** ícones, splash, textos de permissão, assinatura, builds de release e checklist de publicação na Play Store e na App Store.

## 3. Fora do escopo e o que não pode acontecer

- **Fora do escopo:**
  - vários vínculos de organização por usuário (o usuário pediu 1 para 1);
  - mudanças no portal, a não ser para mostrar o celular como dispositivo, se isso for necessário;
  - modelos locais de IA no lugar do Gemini;
  - o teclado na tela do totem, porque no celular se usa o teclado do sistema.
- **Não pode acontecer** (seria falha, mesmo que o app funcione):
  - **a chave fixa de API (`TS_API_KEY`) dentro do app**, porque qualquer pessoa extrairia a chave do pacote;
  - um usuário comum ver ou mexer em organização, sessão ou dispositivo que não é da organização dele;
  - perder áudio quando a tela apaga, quando a rede cai ou quando o token expira no meio da reunião;
  - mexer no totem (`kpturi-rasp-assistant`), que é do usuário, ou apagar e renomear qualquer coisa que já existe no servidor ou no portal; mudanças nesses projetos só acrescentam;
  - commit com "Co-Authored-By: Claude".

## 4. O que já existe (verificado no código em 03/12)

- **Totem:** Preact 10 + Vite 8 + TypeScript + `vosk-browser`, com lint pelo oxlint.
  - Lógica separada em hooks: `useSpeech`, `useListening`, `useLocalVoice`, `useMeeting`, `useKboxSetup`.
  - Bibliotecas em `src/lib`: `micHub.ts` (1086 linhas), `uploadQueue.ts`, `outbox.ts`, `localIntents.ts`, `localVoice.ts`, `api.ts`.
  - A autenticação usa `VITE_KPTURI_TOKEN`, um token fixo do build.
- **Servidor (`regcam-transcription-server`, FastAPI):**
  - `verify_any_auth` aceita a chave de API ou o JWT do usuário.
  - O isolamento por organização usa `is_org_restricted`, `scope_org_id`, `assert_org_access`, `load_session` e `load_device` em `deps.py`. O admin vê tudo, o usuário comum só a própria organização, e a chave de API não tem restrição.
  - O JWT expira em 480 min (`jwt_expire_minutes`) e **não existe refresh token**.
  - `/api/v1/assistant/*`:
    - `start`, `end` e `session` já recebem o `Caller`;
    - **`context`, `interpret`, `respond`, `turn`, `transcribe` e `speak` não filtram pelo usuário**, e o `context` devolve todas as organizações.
  - `/api/v1/audio/ingest` (multipart com `audio` e `metadata`) aceita **só a chave de API**.
  - `/api/v1/devices/{device_id}/mics/register`: o hub registra cada microfone físico usando a chave de API. O hub precisa estar cadastrado no portal antes.
  - Os comandos de dispositivo (`/devices/{id}/commands`) e o status (`/devices/{id}/status`) também existem.
  - O link remoto de convidado (`remote_audio.py`) envia áudio por WebSocket com autenticação própria do link.

## 5. Como vai ser construído (decidido)

### 5.1 Projeto
- Pasta nova em **`C:\Users\User\kpturi-assistant-mobile`**, com git próprio.
- O código do totem é **copiado e adaptado**. Não haverá pacote compartilhado com o totem agora.
- Stack: **Preact + Vite + TypeScript + Capacitor**, com as plataformas `android/` e `ios/`.
- Mesmo design: tokens de cor, orb e animações do totem, com layout para celular em pé. Paisagem funciona em tablet.

### 5.2 Login e sessão
- Tela de login com e-mail e senha. Depois do login, chama `/auth/me` para obter o papel e a organização.
- O token fica num **armazenamento seguro** (Keychain no iOS, Keystore/EncryptedSharedPreferences no Android), por plugin Capacitor.
- **Expiração do token:**
  - a reunião não pode parar por causa do token;
  - o servidor ganha um **refresh token** só para o mobile (ver 5.5);
  - a fila de envio renova o token sozinha;
  - se não der para renovar, o áudio continua guardado no aparelho e é enviado depois do novo login.
- Usuário **bloqueado** ou sem organização vê uma mensagem clara e não entra.
- O **admin** vê um seletor de organização, que pode ser trocado fora de uma sessão.

### 5.3 Microfone do celular e gravação em segundo plano
- A gravação usa um **plugin nativo** (Swift e Kotlin), porque o `getUserMedia` do WebView para em segundo plano:
  - **Android:** foreground service do tipo `microphone`, com notificação "Gravando reunião";
  - **iOS:** `UIBackgroundModes: audio`, com `AVAudioSession` e `AVAudioEngine`.
- Formato de envio: **Ogg/Opus, 16 kHz, mono**, o mesmo da Raspberry, em trechos fechados por silêncio com VAD.
- O que vem do totem:
  - os valores atuais do `micHub` (commit `dc53e90`, com 48 kbps e junção de pausas curtas) são o ponto de partida;
  - os ajustes de escuta do portal (`voice_tuning`) valem também no celular.
- **Fila offline em disco:** o trecho é gravado no aparelho antes do envio, com novas tentativas e backoff, e sobrevive ao app ser fechado. Segue a lógica de `uploadQueue.ts` e as correções feitas na Raspberry (envio que nunca desiste por erro de rede, escrita atômica).
- Cada celular é um **dispositivo** da organização. No primeiro login, ele se registra com um `device_id` estável, e cada microfone dele se registra como filho, do mesmo jeito que os microfones do hub do totem. O usuário logado é o **dono** do microfone do celular, para a biometria.

### 5.4 Hub multicanal
- Interface de áudio USB class-compliant, ligada no USB-C ou num adaptador.
- O plugin nativo abre o dispositivo com N canais e separa cada canal num fluxo próprio. Cada canal vira um microfone filho registrado, com nome editável e dono que pode ser escolhido entre os usuários da organização.
- Automix e atenuação portados do `micHub.ts` para o código nativo, ou para TS/WebAudio se os canais chegarem ao WebView sem perda; o builder decide depois de medir.
- O app detecta quantos canais o aparelho entrega:
  - se o Android só entregar 2 canais, ou misturar tudo em estéreo, a tela avisa e usa o que tiver;
  - sem interface ligada, usa o microfone do próprio celular.
- Os controles do totem continuam iguais: nível por microfone, mutar, desligar, renomear e comandos por voz de microfone.

### 5.5 Mudanças no servidor (só acréscimos)
1. **Isolamento por organização nas rotas do assistente:**
   - `context`, `interpret`, `respond`, `turn`, `transcribe` e `speak` passam a usar o `Caller`;
   - para usuário comum, o `context` devolve só a organização dele e o `interpret`/`respond` só aceitam essa organização;
   - a chave de API continua sem restrição, para o totem não quebrar.
2. **Envio de áudio com login:**
   - rota nova `POST /api/v1/audio/ingest-user` (ou aceitar JWT no `/ingest`; o builder escolhe), no mesmo formato multipart;
   - o servidor confere que o dispositivo e a sessão são da organização do usuário;
   - o `/ingest` atual com chave de API continua igual.
3. **Registro do celular com login:**
   - variantes com JWT de `mics/register`, `status` e `commands` para dispositivos do tipo `mobile`, que nascem na organização do usuário;
   - para o admin, o dispositivo nasce na organização escolhida.
4. **Refresh token:**
   - `POST /auth/refresh` com token de longa duração (30 dias, que pode ser revogado);
   - o refresh é recusado se o usuário for bloqueado.
5. Testes novos para todas as regras de isolamento, como os que já existem em `deps.py`.
6. Deploy no Swarm, como o anterior: backup do banco antes, build, atualização só do `app_transcription-server`, e conferência do log ao subir.

### 5.6 Lojas
- Bundle id e application id: `br.com.kpturi.assistente` (ajustável).
- Ícone e splash a partir dos assets do totem.
- Textos de permissão em pt-BR: microfone, gravação em segundo plano, notificação.
- Android: AAB assinado. iOS: projeto pronto para Archive no Xcode.
- Checklist de publicação nas duas lojas, incluindo a declaração do foreground service de microfone na Play Store e a justificativa do background audio na App Store.
- **O envio para as lojas depende das contas do cliente** (Google Play Console e Apple Developer) e de um Mac para o build iOS.

### 5.7 Aparelhos e teclado (pedido do usuário)
- O app roda em **celular e tablet**, com layout responsivo:
  - celular: em pé;
  - tablet: em pé e deitado, com layout de duas colunas parecido com o totem.
- Texto sempre pelo **teclado nativo do aparelho**. O teclado na tela do totem não é portado.
- Versões mínimas (decisão do Claude): **Android 10 (API 29)** e **iOS 15**.

### 5.8 Decisões do Claude depois da revisão (o usuário pode mudar)
1. **Dono do microfone:**
   - o microfone do celular registra como dono **o usuário logado no momento**;
   - se outra pessoa fizer login no mesmo aparelho, o dono passa a ser ela, e o vínculo que vale para cada trecho é o da hora da gravação (a biometria já usa o vínculo da hora da sessão);
   - os canais do hub multicanal têm dono escolhido na tela, entre os usuários da organização;
   - um usuário pode ter vários aparelhos.
2. **`transcribe` e `speak`:** basta exigir login válido (JWT ou chave de API). As rotas que recebem organização ou sessão checam o isolamento. Usuário comum sem organização recebe 403 "Usuário sem organização", e o app mostra isso na entrada.
3. **Vários celulares na mesma sessão:**
   - o app mostra as **sessões em andamento da organização**, e qualquer usuário da organização pode entrar como microfone;
   - também dá para entrar por voz ("entrar na sessão em andamento");
   - quando a sessão é encerrada por quem a criou, ou pelo portal, os demais celulares param de gravar, terminam de enviar o que têm e voltam à tela inicial;
   - só quem criou a sessão, ou o admin, pode encerrar.
4. **Tipo de dispositivo:**
   - `DeviceRegistry` ganha um campo de tipo (`kind`: `pi`, `hub`, `mobile`), com padrão para os registros que já existem;
   - para `mobile`, `ip` e `port` ficam vazios, e o builder confere que o portal aceita isso sem quebrar;
   - os microfones do celular aparecem no portal como filhos dele, ao lado dos outros.
5. **Refresh token:**
   - tabela própria com um registro por aparelho, guardando só o hash do token, com rotação a cada uso e validade de 30 dias;
   - o logout revoga o token do aparelho;
   - troca de senha, reset de senha e bloqueio revogam todos os tokens do usuário;
   - a migração só acrescenta.
6. **Sem rede:**
   - a gravação continua e o áudio fica na fila;
   - comandos de reunião (encerrar, pausar) entram numa fila de comandos com horário, como o `outbox` do totem, e são enviados quando a rede volta;
   - "Hey KPTURI" e os comandos rápidos funcionam no modo Local (Vosk);
   - o que depende do Gemini avisa "sem conexão".
7. **Vosk no celular:**
   - é opcional;
   - se o modelo não carregar, ou se o aparelho for lento demais, o app cai sozinho no modo Servidor, como o totem já faz.
8. **Ordem dos trechos:** o `/ingest` já recebe o horário de cada trecho nos metadados, com correção por `clock_offset_ms`. O celular envia o horário da gravação, não o do envio, então os trechos que chegam atrasados ficam no lugar certo.

## 6. O que fica com o builder

- Os plugins Capacitor a usar, de terceiros ou próprios, para armazenamento seguro, gravação e USB.
- A divisão em telas e componentes do layout de celular, desde que o visual siga o do totem.
- Onde roda o automix: nativo ou WebAudio.
- O tamanho exato dos trechos, o backoff e os limites da fila, partindo dos valores do totem e da Raspberry.
- Os nomes das rotas novas do servidor, desde que nada do que existe mude de comportamento.
- A ordem das entregas, desde que o login, o isolamento no servidor e o envio de áudio com login venham antes do hub.

## 7. Verificação esperada

- Testes do servidor passando, incluindo os de isolamento novos.
- Build web, lint e `npx cap sync` limpos; build de debug Android gerado. No iOS, só sync, porque não há Mac aqui.
- **Não testado aqui, e precisa ser dito na entrega:**
  - aparelho real;
  - gravação com a tela bloqueada;
  - interface USB multicanal;
  - lojas.
- Ao entregar, listar para o usuário o roteiro de teste no aparelho.

## 8. Regras do usuário que valem aqui

- Não commitar com coautor Claude.
- O push é feito pelo usuário (GitHub Desktop ou Bitbucket); os deploys no servidor seguem o fluxo da sessão anterior.
- Não apagar nada que já existe.
- O totem não é alterado.
