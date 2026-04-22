# Z-API VPS Collector (Node + Postgres)

Base pronta para rodar em VPS, enviar mensagens com Z-API e registrar:

- Requisicao enviada para a Z-API
- Resposta da Z-API (`status`, `headers`, `body`, latencia)
- Webhooks recebidos (payload bruto, headers, deduplicacao e validacao opcional de assinatura)

Uso recomendado somente com contatos com consentimento (opt-in).

## 1) Preparar ambiente

1. Copie `app/.env.example` para `app/.env`.
2. Ajuste credenciais de banco.
3. Defina `INTERNAL_API_KEY` para proteger endpoints internos.
4. (Opcional) Defina `ZAPI_WEBHOOK_SECRET` para validar assinatura no webhook.
5. (Opcional) Preencha `ZAPI_INSTANCE_ID` e `ZAPI_INSTANCE_TOKEN` como fallback.

## 2) Subir com Docker

```bash
docker compose up -d --build
```

Healthcheck local:

```bash
curl http://localhost:3000/health
```

## 3) Tela para cadastrar varias instancias

Abra no navegador:

- Com chave: `http://SEU_HOST:3000/instances?key=SUA_CHAVE_INTERNA`
- Sem chave configurada: `http://SEU_HOST:3000/instances`

Na tela voce consegue:

- Adicionar novas instancias (nome + instance ID + instance token + client token opcional)
- Definir qual instancia fica ativa
- Manter varias instancias cadastradas para usar sempre que precisar

## 4) Configurar webhook na Z-API

Pela API local:

```bash
curl --request POST \
  --url http://localhost:3000/zapi/configure-webhooks \
  --header "Content-Type: application/json" \
  --header "x-internal-key: SUA_CHAVE_INTERNA" \
  --data '{
    "baseUrl": "https://seu-dominio.com",
    "notifySentByMe": true,
    "instanceDbId": 1
  }'
```

Isso chama o endpoint oficial `update-every-webhooks` e aponta tudo para:

`https://seu-dominio.com/webhooks/zapi`

Se `instanceDbId` nao for enviado, usa a instancia ativa.

## 5) Opt-in / Opt-out

Registrar opt-in:

```bash
curl --request POST \
  --url http://localhost:3000/contacts/opt-in \
  --header "Content-Type: application/json" \
  --header "x-internal-key: SUA_CHAVE_INTERNA" \
  --data '{
    "phone": "15551234567",
    "source": "landing-page",
    "metadata": { "campaign": "abril-2026" }
  }'
```

Registrar opt-out:

```bash
curl --request POST \
  --url http://localhost:3000/contacts/opt-out \
  --header "Content-Type: application/json" \
  --header "x-internal-key: SUA_CHAVE_INTERNA" \
  --data '{
    "phone": "15551234567",
    "reason": "SAIR"
  }'
```

## 6) Enviar texto

```bash
curl --request POST \
  --url http://localhost:3000/messages/send-text \
  --header "Content-Type: application/json" \
  --header "x-internal-key: SUA_CHAVE_INTERNA" \
  --data '{
    "phone": "15551234567",
    "message": "Ola! Confirmando seu agendamento.",
    "campaignId": "campanha-001",
    "requireOptIn": true,
    "instanceDbId": 1
  }'
```

Se `requireOptIn=true`, o envio so ocorre para contato com opt-in valido.
Se `instanceDbId` nao for enviado, usa a instancia ativa.

## 7) Consultar retornos

Ultimos envios:

```bash
curl --request GET \
  --url "http://localhost:3000/events/outbound?limit=50" \
  --header "x-internal-key: SUA_CHAVE_INTERNA"
```

Ultimos webhooks:

```bash
curl --request GET \
  --url "http://localhost:3000/events/webhooks?limit=50" \
  --header "x-internal-key: SUA_CHAVE_INTERNA"
```

Detalhe de envio por `requestId`:

```bash
curl --request GET \
  --url "http://localhost:3000/events/outbound/UUID_AQUI" \
  --header "x-internal-key: SUA_CHAVE_INTERNA"
```

Detalhe de webhook por `id`:

```bash
curl --request GET \
  --url "http://localhost:3000/events/webhooks/123" \
  --header "x-internal-key: SUA_CHAVE_INTERNA"
```

## 8) Notas de deploy

- A documentacao da Z-API informa que webhook precisa estar em HTTPS.
- Em VPS, use dominio + proxy TLS (ex.: Nginx/Caddy) na frente da API.
- Nao exponha a porta do Postgres publicamente.
- Mantenha backups do volume `postgres_data`.

### Deploy rapido Ubuntu 24.04

Script pronto no repositorio:

- `infra/deploy/ubuntu-24.sh`

Executar na VPS:

```bash
git clone https://github.com/jeffersonadware/disparadador.git
cd disparadador
chmod +x infra/deploy/ubuntu-24.sh

DOMAIN=api.seudominio.com \
INTERNAL_API_KEY='sua-chave-forte' \
DB_PASSWORD='sua-senha-db-forte' \
bash infra/deploy/ubuntu-24.sh
```

Depois do deploy:

- Painel de instancias: `https://SEU_DOMINIO/instances?key=SUA_CHAVE`
- Healthcheck: `https://SEU_DOMINIO/health`

## Referencias da doc Z-API

- Webhooks (introducao): https://developer.z-api.io/en/webhooks/introduction
- Atualizar todos os webhooks: https://developer.z-api.io/en/webhooks/update-every-webhooks
- On receive: https://developer.z-api.io/en/webhooks/on-message-received
- Send text: https://developer.z-api.io/message/send-text
- Seguranca (ID e Token): https://developer.z-api.io/en/security/introduction
