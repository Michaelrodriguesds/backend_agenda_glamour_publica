# Histórico de atualizações — BelaAgenda

Registro das melhorias do BelaAgenda (versão pública, vários negócios), da mais
recente para a mais antiga. Vale para os dois repositórios (backend Node e app Flutter).

O BelaAgenda nasceu do Glamour Agenda (app feito para um salão só). As melhorias
abaixo trazem para cá o que foi feito no Glamour, **adaptado para cada negócio ter
a sua realidade**: serviços, locais, cor, nome e prazos próprios.

| Data | Versão | O que mudou | Onde |
| --- | --- | --- | --- |
| 08/12/2026 | 2.4 | Login com a digital no site/app instalado pelo navegador (passkeys): servidor guarda só a chave pública | Backend + App |
| 17/11/2026 | 2.3.1 | Novo ícone de agenda (calendário) no site, no app instalado, no Android e na loja; nome "BelaAgenda" na aba do navegador | App |
| 17/11/2026 | 2.3 | Painel admin: excluir usuário inativo (com todos os dados) e gerar senha temporária quando o e-mail de recuperação não chega | Backend |
| 09/11/2026 | 2.2.1 | Corrige números do calendário invisíveis no estilo Claro; seletores de data/hora seguem o estilo; texto fraco do estilo Rosa mais legível | App |
| 07/11/2026 | 2.2 | Relatos de erro/melhoria dos usuários para o admin, aviso de manutenção/atualização para todos, botão Sair no painel | Backend + App |
| 06/11/2026 | 2.1 | Desempenho, layout para tablet/PC, estilos com a cor da marca, aba Clientes & Marketing, testes automáticos | Backend + App |
| — | 2.0 | Versão multi-negócio: cadastro, teste grátis, bloqueio e liberação manual, configuração do negócio | Backend + App |

---

## 2.4 — 08/12/2026 (backend)

**Login com a digital (passkeys / WebAuthn).** Novas rotas em `/api/auth/passkey/*`
(cadastrar, entrar, listar, remover). Só a **chave pública** fica no banco
(`passkeys` no usuário, até 5 aparelhos); nenhuma senha é guardada no aparelho.
O desafio é assinado e vale 5 min, uma única vez. A digital é sempre exigida
(`userVerification: required`). Redefinir a senha (código por e-mail ou senha
temporária do admin) apaga as digitais cadastradas.

**Variáveis no Render:** `WEBAUTHN_RP_ID` (domínio do site, ex.: `agendaglamour.netlify.app`)
e `WEBAUTHN_ORIGINS` (endereço completo, ex.: `https://agendaglamour.netlify.app`).
Se o endereço do site mudar, ajuste as duas — digitais antigas deixam de valer.

**Testes:** 22 novos (`test/passkey.test.js`, com leitor de digital simulado):
site falso, digital não conferida, replay, aparelho clonado, desafio trocado etc.

---

## 2.3 — 17/11/2026

**Pedido:** poder excluir do painel usuários que não usam mais o app; contornar o
e-mail de recuperação que não chega enquanto não há domínio verificado no Resend.

- **Excluir (`DELETE /api/admin/users/:businessId?confirm=ID`):** só vale para usuário
  **bloqueado/vencido** (com acesso ativo = 409, "bloqueie antes") e exige o próprio ID em
  `confirm`. Apaga agendamentos, notas, preferências de clientes, lembretes, relatos e a conta —
  sempre filtrando pelo dono, nunca afeta outro negócio. Sem volta. No painel: botão **Excluir**
  (só aparece nos bloqueados) e o navegador pede para digitar o ID.
- **Senha temporária (`PATCH /api/admin/users/:businessId/reset-password`):** gera 10 caracteres
  aleatórios (sem 0/O/1/l/I), grava só o hash, cancela código pendente e mostra a senha UMA vez
  (copiada, se o navegador deixar). Passe ao cliente por WhatsApp.
- Testes: `npm test` = 91 (11 novos); `npm run test:admin-users` = 21 ponta a ponta com banco de teste.
- O repositório do app ganhou de volta `build_flutter.sh` e `netlify.toml` (já existiam no GitHub).

---

## 2.2 — 07/11/2026

**Pedido:** o usuário poder relatar erros/melhorias ao admin; o admin poder avisar
todos os usuários de manutenção/atualização; botão de sair no painel.

- **Relatos:** app → menu ⋮ do Início (e tela de bloqueio) → "Enviar relato". Rota
  `POST /api/feedback` (só login, sem checkTrial: quem está bloqueado também pode pedir ajuda;
  10 por hora por IP). O negócio/ID/e-mail vêm do banco, nunca do corpo. Model `Feedback`.
- **Painel `/admin`:** abas Clientes, **Mensagens** (novos/lidos/resolvidos, apagar, bolinha de novas) e
  **Aviso aos usuários** (tipo + texto até 300, pré-visualização, publicar/desligar). Botão **Sair** fixo no topo.
- **Aviso global:** `GET /api/status` (público, cache de 15 s, nunca derruba o app) devolve `{announcement}`.
  O admin liga/desliga em `PUT /api/admin/announcement`. App: faixa no topo (Início e Login), consulta ao abrir,
  a cada 5 min e ao voltar do segundo plano; o "X" fecha até o texto mudar. Model `Announcement` (1 documento).
- Rotas admin novas: `GET/PATCH/DELETE /api/admin/feedback[/:id]`, `GET/PUT /api/admin/announcement`.
- Testes: `npm test` agora tem 80 testes (16 novos); `npm run test:feedback` roda o ponta a ponta contra um servidor real de teste.

---

## 2.1 — 06/11/2026

**Pedido:** deixar o BelaAgenda igual ao Glamour em desempenho, estilo e área de
marketing, **mantendo o fluxo do plano** (cadastro → teste grátis → bloqueio →
liberação pelo painel) e deixando cada negócio adaptar o app à própria realidade.

### O que NÃO mudou (de propósito)
- Cadastro, login, esqueci a senha, teste de 30 dias, tela de bloqueio com o ID,
  painel `/admin` (liberar +30 dias / bloquear), onboarding.
- Agendamentos, notas, disponibilidade e estatísticas que já existiam.
- Nenhum dado existente é apagado ou alterado. Só entram **2 coleções novas**
  (`clientpreferences` e `reminderlogs`) e **3 campos opcionais** na configuração
  do negócio (`ownerName` e `services[].returnDays`; quem não preencher continua igual).

### Desempenho
- **App abre mais rápido:** a primeira tela aparece na hora; datas, cache, internet
  e estilo salvo carregam **em paralelo** (antes era um de cada vez, com a tela branca).
- **Abas preguiçosas:** Calendário, Estatísticas, Notas e Clientes só são criadas
  (e só buscam dados) quando a pessoa abre a aba pela 1ª vez. Antes, as 5 abas
  buscavam tudo ao mesmo tempo assim que o app abria.
- **Início usa o cache** de agendamentos (mesma fonte do Calendário) e atualiza sozinho
  depois de editar algo em outra tela.
- **Cache com invalidação central:** salvou/apagou um agendamento → as telas que
  dependem dele recarregam; o resto continua no cache.
- **Tela Clientes:** antes baixava até 5000 agendamentos inteiros para somar no
  celular; agora a nova rota `GET /api/clients` soma no banco e devolve uma linha
  por cliente. Ficha da cliente usa `clientExact` (abrir "Ana" não traz "Ana Paula").
- **Gráfico do ano (Estatísticas):** a rota `/api/stats/trend` fazia até
  **36 consultas** (3 por mês); agora são **2 agregações** para o ano inteiro.
- **Formulário:** com 1 local só, deixa de fazer a 2ª busca de horários (que só
  serve para avisar sobre o outro local).

### Bugs corrigidos (vindos do Glamour)
- Agendamento "sumia" do calendário quando havia mais de 2 no mesmo horário
  (2 vagas por local = até 4 no horário): agora todos aparecem.
- No formulário, o horário avisa **+N em dourado** quando há agendamento no outro local.

### Tablet e PC
- Telas largas (≥ 800 px): menu lateral no lugar da barra de baixo, largura máxima
  de 1100 px, cards do Início em uma linha, calendário e horários lado a lado.
- Login, cadastro, esqueci a senha, bloqueio, configurações e formulários com
  largura de cartão. **No celular nada muda.**

### Estilos + cor da marca
- Botão 🎨 no Início: 6 estilos (Rosé = o original, Lavanda, Oceano, Esmeralda,
  Champanhe, Claro).
- **Chave "Usar a cor da minha marca"** (ligada por padrão): os botões e destaques
  usam a cor escolhida no cadastro do negócio. Antes essa cor só aparecia em
  parte do app (botões e barra); agora vale para todos os destaques.
- A cor é **ajustada automaticamente** só quando não dá leitura no estilo (ex.:
  amarelo-claro no fundo branco), mantendo o tom. A cor padrão (#B47FD4) fica igual.
- Estilo e chave ficam salvos no aparelho; a cor da marca continua salva no negócio.

### Saudação com o nome
- "Bom dia / Boa tarde / Boa noite, Ana! 🌸" no Início.
- Novo campo **"Seu nome (opcional)"** nas Configurações do negócio. Sem nome,
  usa a primeira parte do e-mail ("ana.souza@…" → "Ana").

### Aba Clientes & Marketing (custo zero, sem API paga de WhatsApp)
- Estatísticas ganhou as abas **Financeiro | Clientes & Marketing**.
- **Para enviar hoje:** agendadas para amanhã e clientes na hora de refazer, com
  "Copiar mensagem" (texto pronto, **assinado com o nome do negócio**) e "Enviei".
- **Dias para retorno por serviço:** cada negócio informa nos próprios serviços
  (Configurações → 🔁). Serviço sem prazo não gera lembrete. Sem nenhum prazo,
  a aba mostra onde configurar.
- **Movimento da semana, Suas clientes (fiéis, sumidas, novas) e Campanha sugerida.**
- Ficha da cliente: chaves "Recebe lembrete do agendamento / de retorno".
- **Cada negócio só vê os próprios dados** (todas as consultas filtram pelo dono da
  conta) e conta bloqueada recebe `403 TRIAL_EXPIRED`, como nas outras abas.

### Organização e testes
- Backend: `server.js` separado em `src/app.js` (rotas) + `server.js` (banco e
  porta), para testar sem banco real. **64 testes automáticos** (Jest + Supertest,
  banco simulado), incluindo "negócio A não vê dados do B" e "conta bloqueada não acessa".
  Os testes ponta a ponta antigos continuam em `npm run test:functional`.
- App: testes de estilos/cor da marca, saudação e marketing (`flutter test`).
- `build/` deixou de ir para o GitHub (estava comentado no `.gitignore`).

---

## Pendências e ideias
- Medir a velocidade antes/depois com números (ainda não medido).
- Cadastro de telefone da cliente (botão abriria o WhatsApp direto, ainda grátis).
- Mensagens editáveis por negócio (hoje os textos são iguais para todos, só a assinatura muda).
- Testes rodando sozinhos a cada push (GitHub Actions).
