# Publicação — KPTURI Assistente

App: **KPTURI Assistente** · id `br.com.kpturi.assistente` · versão `0.1.0` (build 1).
Android 10+ e iOS 15+, celular e tablet.

## Antes de cada versão

1. Aumentar a versão: `versionCode`/`versionName` em `android/app/build.gradle` e
   `CURRENT_PROJECT_VERSION`/`MARKETING_VERSION` no Xcode (alvo App → General).
2. `npm ci && npm run build && npx cap sync`.
3. Ícones e splash, se mudarem: `node scripts/make-resources.mjs` e
   `npx @capacitor/assets generate --android --ios --iconBackgroundColor "#f8f5ff" --iconBackgroundColorDark "#1c1530" --splashBackgroundColor "#f8f5ff" --splashBackgroundColorDark "#1c1530"`.

## Android (Google Play)

### Chave de assinatura (uma vez só)

```
keytool -genkeypair -v -keystore kpturi-release.jks -alias kpturi -keyalg RSA -keysize 2048 -validity 10000
```

- Guarde o `.jks` e as senhas em local seguro (cofre da empresa). **Sem essa chave não dá para atualizar o app.**
- Copie `android/keystore.properties.example` para `android/keystore.properties` e preencha. Esse arquivo e o `.jks` ficam fora do git.
- No Play Console, ative o **Play App Signing** (a Google guarda a chave final; a sua vira a chave de upload).

### Gerar o pacote

```
cd android
set JAVA_HOME=C:\Users\User\.jdks\jdk-21.0.13.1+2
gradlew.bat bundleLojaRelease
```

Sai em `android/app/build/outputs/bundle/lojaRelease/app-loja-release.aab`.

> Use sempre a variante **loja** na Play. A variante **apk** (abaixo) tem acessibilidade e permissões de ligação, que a Play recusa.

### Play Console — o que a revisão pede

- **Serviço em primeiro plano do tipo microfone** (Política → Conteúdo do app → Permissões de serviço em primeiro plano):
  - finalidade: gravar a reunião com a tela bloqueada, a pedido do usuário, com notificação fixa "KPTURI gravando reunião";
  - **vídeo** curto (YouTube não listado) mostrando: entrar, iniciar a reunião, bloquear a tela, a notificação aparecendo, desbloquear e encerrar.
- **Política de privacidade**: URL pública (a mesma do portal KPTURI, citando o app e a gravação de áudio).
- **Segurança dos dados (Data Safety)**:
  - coletados: gravações de áudio (Áudio → Gravações de voz ou som), nome e e-mail (Informações pessoais), identificador do aparelho (IDs do dispositivo);
  - finalidade: funcionalidade do app (atas e transcrição); não compartilhados com terceiros para publicidade;
  - criptografia em trânsito: sim (HTTPS); exclusão: pelo portal/administrador da organização.
- **Acesso ao app**: informar um usuário e senha de teste de uma organização de demonstração.
- Público-alvo: adultos (18+), uso profissional.

## Android — versão APK (Ligar e gravar), fora da loja

Mesmo app, com o botão **Ligar e gravar** no menu (escolhe um contato, liga pelo discador e grava a ligação como uma sessão). Mesmo `applicationId`: instala por cima da versão da loja e mantém o login.

```
npm run build && npx cap sync android
cd android
set JAVA_HOME=C:\Users\User\.jdks\jdk-21.0.13.1+2
gradlew.bat assembleApkRelease
```

Sai em `android/app/build/outputs/apk/apk/release/app-apk-release.apk` (assinado com a chave de `keystore.properties`). Sem a chave, para teste: `gradlew.bat assembleApkDebug` → `android/app/build/outputs/apk/apk/debug/app-apk-debug.apk`.

> Um APK de debug não atualiza um app instalado pela Play (assinaturas diferentes): desinstale antes.

No aparelho:
1. Instalar o APK (permitir "instalar apps desconhecidos" para o navegador/gerenciador de arquivos).
2. Entrar no app → menu **⋯** → **Ligar e gravar**. Na primeira vez o app pede a permissão de telefone e leva à tela de **Acessibilidade** do Android: *Apps instalados / Serviços instalados → KPTURI Assistente → Ativar*. No Android 13+ a opção vem cinza ("configuração restrita") num app instalado fora da loja: antes, em *Configurações → Apps → KPTURI Assistente → ⋮ → Permitir configurações restritas*.
3. Se a voz da outra pessoa sair baixa no aparelho, ligar **Configurações → Viva-voz automático nas ligações gravadas**.

Testar em cada modelo de aparelho que o cliente usa: a captura da voz do outro lado varia por marca/versão do Android.

## iOS (App Store) — precisa de um Mac

1. No Mac: `npm ci && npm run build && npx cap sync ios`, depois `cd ios/App && pod install`.
2. Abrir `ios/App/App.xcworkspace` no Xcode.
3. Alvo **App** → Signing & Capabilities: escolher o **Team** da conta Apple Developer da empresa; o bundle id já é `br.com.kpturi.assistente`.
4. Conferir em **Background Modes** a opção **Audio, AirPlay, and Picture in Picture** (já está no `Info.plist` como `UIBackgroundModes: audio`).
5. Rodar os testes nativos do gravador: esquema `KpturiRecorder` → Product → Test (`ios/PluginTests`).
6. Product → **Archive** → Distribute App → App Store Connect → Upload.
7. No App Store Connect:
   - **Notas para a revisão**: "O app grava reuniões institucionais (câmaras, conselhos, hospitais). O áudio em segundo plano é usado só durante uma reunião iniciada pelo usuário, para continuar gravando com a tela bloqueada. Usuário e senha de teste: …";
   - privacidade (App Privacy): Áudio (gravações), Nome, E-mail, Identificador do dispositivo — vinculados ao usuário, usados para a funcionalidade do app, sem rastreamento;
   - texto da permissão de microfone (já no `Info.plist`): "O KPTURI usa o microfone para ouvir seus comandos e gravar a reunião."

## Roteiro de teste no aparelho (antes de publicar)

- Login de usuário comum (entra direto na organização) e de admin (escolhe a organização).
- Gravação com a tela bloqueada por 10 minutos; conferir os trechos no portal.
- Desligar a internet no meio da reunião, religar e ver a fila esvaziar.
- Segundo celular entrando na sessão ("Entrar como microfone").
- Tentar encerrar pelo celular de quem não criou a sessão (deve recusar).
- Interface USB com 2 a 4 microfones: nome e dono por canal, automix e desconexão no meio da reunião.
- "Hey KPTURI" no modo Local, e o mesmo com o modo Servidor.
