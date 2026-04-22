import crypto from "node:crypto";
import dotenv from "dotenv";
import express from "express";
import { ensureSchema, pool, query } from "./db.js";
import { sendText, updateEveryWebhooks } from "./zapi.js";

dotenv.config();

const app = express();
const port = Number(process.env.APP_PORT || 3000);
const internalApiKey = process.env.INTERNAL_API_KEY || "";
const webhookSecret = process.env.ZAPI_WEBHOOK_SECRET || "";

function normalizePhone(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function boolFromUnknown(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  return String(value).toLowerCase() === "true";
}

function clampLimit(rawLimit) {
  const parsed = Number(rawLimit || 100);
  if (!Number.isFinite(parsed) || parsed <= 0) return 100;
  if (parsed > 500) return 500;
  return parsed;
}

function normalizeReqHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = value;
  }
  return out;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function maskSecret(value, show = 4) {
  const raw = String(value || "");
  if (!raw) return "-";
  if (raw.length <= show) return "*".repeat(raw.length);
  const head = raw.slice(0, 2);
  const tail = raw.slice(-show);
  return `${head}${"*".repeat(Math.max(raw.length - 2 - show, 3))}${tail}`;
}

function sha256(inputBuffer) {
  return crypto.createHash("sha256").update(inputBuffer).digest("hex");
}

function secureCompare(a, b) {
  const aBuffer = Buffer.from(a);
  const bBuffer = Buffer.from(b);
  if (aBuffer.length !== bBuffer.length) return false;
  return crypto.timingSafeEqual(aBuffer, bBuffer);
}

function validateWebhookSignature(rawBody, signature) {
  if (!webhookSecret) return null;
  if (!signature) return false;

  const cleanSignature = String(signature).replace(/^sha256=/, "");
  const expectedSignature = crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");
  return secureCompare(cleanSignature, expectedSignature);
}

function readInternalKey(req) {
  return req.header("x-internal-key") || req.query.key || req.body?.key || "";
}

function requireInternalKey(req, res, next) {
  if (!internalApiKey) return next();
  const incoming = readInternalKey(req);
  if (incoming !== internalApiKey) {
    return res.status(401).json({ error: "Nao autorizado" });
  }
  return next();
}

function requireUiKey(req, res, next) {
  if (!internalApiKey) return next();
  const incoming = readInternalKey(req);
  if (incoming !== internalApiKey) {
    return res.status(401).send("Nao autorizado. Informe ?key=SUA_CHAVE na URL.");
  }
  return next();
}

async function listInstances() {
  const sql = `
    SELECT
      id,
      label,
      instance_id,
      instance_token,
      client_token,
      is_active,
      created_at,
      updated_at
    FROM zapi_instances
    ORDER BY is_active DESC, created_at DESC
  `;
  const result = await query(sql);
  return result.rows;
}

async function selectInstanceFromRequest(instanceDbIdRaw) {
  if (instanceDbIdRaw !== undefined && instanceDbIdRaw !== null && String(instanceDbIdRaw).trim() !== "") {
    const instanceDbId = Number(instanceDbIdRaw);
    if (!Number.isInteger(instanceDbId) || instanceDbId <= 0) {
      throw new Error("instanceDbId invalido.");
    }

    const byIdSql = `
      SELECT id, label, instance_id, instance_token, client_token, is_active
      FROM zapi_instances
      WHERE id = $1
      LIMIT 1
    `;
    const byIdResult = await query(byIdSql, [instanceDbId]);
    if (!byIdResult.rowCount) {
      throw new Error("Instancia informada nao encontrada.");
    }
    return byIdResult.rows[0];
  }

  const activeSql = `
    SELECT id, label, instance_id, instance_token, client_token, is_active
    FROM zapi_instances
    WHERE is_active = TRUE
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  `;
  const activeResult = await query(activeSql);
  if (activeResult.rowCount) {
    return activeResult.rows[0];
  }

  const fallbackId = process.env.ZAPI_INSTANCE_ID || "";
  const fallbackToken = process.env.ZAPI_INSTANCE_TOKEN || "";
  if (fallbackId && fallbackToken) {
    return {
      id: null,
      label: "env-default",
      instance_id: fallbackId,
      instance_token: fallbackToken,
      client_token: process.env.ZAPI_CLIENT_TOKEN || "",
      is_active: true
    };
  }

  throw new Error("Nenhuma instancia cadastrada. Cadastre em /instances.");
}

function buildInstancesPage(instances, key, flashMessage = "", flashError = "") {
  const rows = instances
    .map((item) => {
      const badge = item.is_active
        ? "<span style=\"padding:2px 8px;border-radius:999px;background:#0b6b2e;color:#fff;font-size:12px;\">ATIVA</span>"
        : "<span style=\"padding:2px 8px;border-radius:999px;background:#636a73;color:#fff;font-size:12px;\">INATIVA</span>";

      return `
        <tr>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(item.id)}</td>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(item.label)}</td>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(item.instance_id)}</td>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(maskSecret(item.instance_token))}</td>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(maskSecret(item.client_token || ""))}</td>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${badge}</td>
          <td style="padding:8px;border-bottom:1px solid #e5e7eb;">
            <form method="post" action="/instances/${item.id}/activate" style="display:inline;">
              <input type="hidden" name="key" value="${escapeHtml(key)}" />
              <button type="submit" style="padding:6px 10px;">Definir ativa</button>
            </form>
          </td>
        </tr>
      `;
    })
    .join("");

  const safeMessage = flashMessage ? `<div style="background:#e6f4ea;color:#0b6b2e;padding:10px;border-radius:8px;margin:10px 0;">${escapeHtml(flashMessage)}</div>` : "";
  const safeError = flashError ? `<div style="background:#fde8e8;color:#9b1c1c;padding:10px;border-radius:8px;margin:10px 0;">${escapeHtml(flashError)}</div>` : "";

  return `<!doctype html>
<html lang="pt-br">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Painel de Instancias Z-API</title>
    <style>
      body { font-family: Arial, sans-serif; background: #f4f6f8; margin: 0; padding: 24px; color: #111827; }
      .wrap { max-width: 1100px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 20px; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
      h1 { margin-top: 0; }
      .grid { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }
      label { font-size: 13px; font-weight: 700; color: #374151; display: block; margin-bottom: 4px; }
      input[type="text"], input[type="password"] { width: 100%; padding: 10px; border: 1px solid #d1d5db; border-radius: 8px; box-sizing: border-box; }
      button { border: 0; background: #2563eb; color: #fff; border-radius: 8px; padding: 10px 14px; cursor: pointer; }
      button:hover { background: #1d4ed8; }
      table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 14px; }
      .small { color: #6b7280; font-size: 13px; }
      @media (max-width: 760px) { .grid { grid-template-columns: 1fr; } }
    </style>
  </head>
  <body>
    <div class="wrap">
      <h1>Painel de Instancias Z-API</h1>
      <p class="small">Use esta tela para adicionar quantas instancias quiser e definir qual fica ativa para envios e configuracao de webhook.</p>
      ${safeMessage}
      ${safeError}

      <h2>Adicionar nova instancia</h2>
      <form method="post" action="/instances">
        <input type="hidden" name="key" value="${escapeHtml(key)}" />
        <div class="grid">
          <div>
            <label>Nome da instancia</label>
            <input type="text" name="label" placeholder="ex: usa-vendas-01" required />
          </div>
          <div>
            <label>Instance ID</label>
            <input type="text" name="instanceId" placeholder="instance.id" required />
          </div>
          <div>
            <label>Instance Token</label>
            <input type="password" name="instanceToken" placeholder="token da instancia" required />
          </div>
          <div>
            <label>Client Token (opcional)</label>
            <input type="password" name="clientToken" placeholder="client token da conta" />
          </div>
        </div>
        <div style="margin:12px 0;">
          <label style="display:flex;align-items:center;gap:8px;font-weight:400;">
            <input type="checkbox" name="isActive" />
            Definir como instancia ativa
          </label>
        </div>
        <button type="submit">Salvar instancia</button>
      </form>

      <h2 style="margin-top:24px;">Instancias cadastradas</h2>
      <table>
        <thead>
          <tr>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">ID</th>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Nome</th>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Instance ID</th>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Instance Token</th>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Client Token</th>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Status</th>
            <th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb;">Acao</th>
          </tr>
        </thead>
        <tbody>
          ${rows || `<tr><td colspan="7" style="padding:12px;">Nenhuma instancia cadastrada ainda.</td></tr>`}
        </tbody>
      </table>
    </div>
  </body>
</html>`;
}

async function hasValidOptIn(phone) {
  const sql = `
    SELECT
      opted_in_at,
      opted_out_at,
      (opted_in_at IS NOT NULL AND (opted_out_at IS NULL OR opted_in_at > opted_out_at)) AS can_send
    FROM opt_in_contacts
    WHERE phone = $1
  `;
  const result = await query(sql, [phone]);
  if (!result.rowCount) return false;
  return Boolean(result.rows[0].can_send);
}

app.get("/health", async (_req, res) => {
  try {
    await query("SELECT 1");
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
});

app.post("/webhooks/zapi", express.raw({ type: "*/*", limit: "5mb" }), async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
  const rawText = rawBody.toString("utf8");
  let payload;

  try {
    payload = rawText ? JSON.parse(rawText) : {};
  } catch {
    return res.status(400).json({ ok: false, error: "JSON invalido no webhook" });
  }

  const eventType = payload.type || payload.event || "unknown";
  const dedupeKey = sha256(rawBody.length ? rawBody : Buffer.from(JSON.stringify(payload)));
  const signature = req.header("x-signature") || req.header("x-hub-signature-256") || "";
  const signatureValid = validateWebhookSignature(rawBody, signature);
  const headers = normalizeReqHeaders(req.headers);

  const insertSql = `
    INSERT INTO webhook_events (
      dedupe_key,
      event_type,
      instance_id,
      phone,
      zaap_id,
      message_id,
      payload,
      headers,
      signature_valid
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  `;

  const insertResult = await query(insertSql, [
    dedupeKey,
    eventType,
    payload.instanceId || null,
    payload.phone || null,
    payload.zaapId || null,
    payload.messageId || null,
    JSON.stringify(payload),
    JSON.stringify(headers),
    signatureValid
  ]);

  if (payload.zaapId || payload.messageId) {
    const updateSql = `
      UPDATE outbound_messages
      SET
        last_callback_type = $1,
        last_callback_payload = $2::jsonb,
        last_callback_at = NOW()
      WHERE zapi_zaap_id = $3 OR zapi_message_id = $4
    `;
    await query(updateSql, [eventType, JSON.stringify(payload), payload.zaapId || null, payload.messageId || null]);
  }

  return res.status(200).json({ ok: true, duplicate: insertResult.rowCount === 0 });
});

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

app.get("/instances", requireUiKey, async (req, res) => {
  const key = readInternalKey(req);
  const instances = await listInstances();
  return res.status(200).send(buildInstancesPage(instances, key, req.query.msg || "", req.query.err || ""));
});

app.post("/instances", requireUiKey, async (req, res) => {
  const key = readInternalKey(req);
  const label = String(req.body.label || "").trim();
  const instanceId = String(req.body.instanceId || "").trim();
  const instanceToken = String(req.body.instanceToken || "").trim();
  const clientToken = String(req.body.clientToken || "").trim();
  const isActive = boolFromUnknown(req.body.isActive, false);

  if (!label || !instanceId || !instanceToken) {
    return res.redirect(`/instances?key=${encodeURIComponent(key)}&err=${encodeURIComponent("Preencha nome, instance ID e token.")}`);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (isActive) {
      await client.query("UPDATE zapi_instances SET is_active = FALSE WHERE is_active = TRUE");
    }
    await client.query(
      `
      INSERT INTO zapi_instances (label, instance_id, instance_token, client_token, is_active, updated_at)
      VALUES ($1,$2,$3,$4,$5,NOW())
      `,
      [label, instanceId, instanceToken, clientToken || null, isActive]
    );
    await client.query("COMMIT");
    return res.redirect(`/instances?key=${encodeURIComponent(key)}&msg=${encodeURIComponent("Instancia cadastrada com sucesso.")}`);
  } catch (error) {
    await client.query("ROLLBACK");
    const message = error.message.includes("duplicate key")
      ? "Nome ou instance ID ja cadastrado."
      : `Erro ao salvar instancia: ${error.message}`;
    return res.redirect(`/instances?key=${encodeURIComponent(key)}&err=${encodeURIComponent(message)}`);
  } finally {
    client.release();
  }
});

app.post("/instances/:id/activate", requireUiKey, async (req, res) => {
  const key = readInternalKey(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.redirect(`/instances?key=${encodeURIComponent(key)}&err=${encodeURIComponent("ID invalido para ativacao.")}`);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE zapi_instances SET is_active = FALSE WHERE is_active = TRUE");
    const result = await client.query(
      "UPDATE zapi_instances SET is_active = TRUE, updated_at = NOW() WHERE id = $1 RETURNING id",
      [id]
    );
    if (!result.rowCount) {
      throw new Error("Instancia nao encontrada.");
    }
    await client.query("COMMIT");
    return res.redirect(`/instances?key=${encodeURIComponent(key)}&msg=${encodeURIComponent("Instancia ativa atualizada.")}`);
  } catch (error) {
    await client.query("ROLLBACK");
    return res.redirect(`/instances?key=${encodeURIComponent(key)}&err=${encodeURIComponent(error.message)}`);
  } finally {
    client.release();
  }
});

app.post("/contacts/opt-in", requireInternalKey, async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!phone) {
    return res.status(400).json({ error: "Campo phone e obrigatorio" });
  }

  const source = req.body.source || "manual";
  const metadata = req.body.metadata || {};

  const sql = `
    INSERT INTO opt_in_contacts (phone, opted_in_at, source, metadata, updated_at)
    VALUES ($1, NOW(), $2, $3::jsonb, NOW())
    ON CONFLICT (phone)
    DO UPDATE SET
      opted_in_at = NOW(),
      opted_out_at = NULL,
      source = EXCLUDED.source,
      metadata = EXCLUDED.metadata,
      updated_at = NOW()
    RETURNING phone, opted_in_at, opted_out_at, source, metadata
  `;

  const result = await query(sql, [phone, source, JSON.stringify(metadata)]);
  return res.status(200).json({ ok: true, contact: result.rows[0] });
});

app.post("/contacts/opt-out", requireInternalKey, async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!phone) {
    return res.status(400).json({ error: "Campo phone e obrigatorio" });
  }

  const reason = req.body.reason || "requested";
  const metadata = { reason, when: new Date().toISOString() };

  const sql = `
    INSERT INTO opt_in_contacts (phone, opted_out_at, source, metadata, updated_at)
    VALUES ($1, NOW(), 'opt_out', $2::jsonb, NOW())
    ON CONFLICT (phone)
    DO UPDATE SET
      opted_out_at = NOW(),
      metadata = opt_in_contacts.metadata || EXCLUDED.metadata,
      updated_at = NOW()
    RETURNING phone, opted_in_at, opted_out_at, source, metadata
  `;

  const result = await query(sql, [phone, JSON.stringify(metadata)]);
  return res.status(200).json({ ok: true, contact: result.rows[0] });
});

app.get("/contacts/:phone/status", requireInternalKey, async (req, res) => {
  const phone = normalizePhone(req.params.phone);
  const sql = `
    SELECT
      phone,
      opted_in_at,
      opted_out_at,
      source,
      metadata,
      (opted_in_at IS NOT NULL AND (opted_out_at IS NULL OR opted_in_at > opted_out_at)) AS can_send
    FROM opt_in_contacts
    WHERE phone = $1
  `;
  const result = await query(sql, [phone]);
  if (!result.rowCount) {
    return res.status(404).json({ found: false });
  }
  return res.status(200).json({ found: true, ...result.rows[0] });
});

app.post("/messages/send-text", requireInternalKey, async (req, res) => {
  const requestId = crypto.randomUUID();
  const phone = normalizePhone(req.body.phone);
  const message = String(req.body.message || "").trim();
  const requireOptIn = boolFromUnknown(req.body.requireOptIn, true);
  const campaignId = req.body.campaignId || null;
  const metadata = req.body.metadata || {};
  let selectedInstance;

  if (!phone || !message) {
    return res.status(400).json({ error: "Campos obrigatorios: phone e message" });
  }

  try {
    selectedInstance = await selectInstanceFromRequest(req.body.instanceDbId);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  if (requireOptIn) {
    const canSend = await hasValidOptIn(phone);
    if (!canSend) {
      return res.status(403).json({
        error: "Contato sem opt-in valido. Nao enviar mensagem.",
        phone
      });
    }
  }

  const outgoingPayload = {
    phone,
    message
  };

  if (req.body.delayMessage !== undefined) {
    outgoingPayload.delayMessage = Number(req.body.delayMessage);
  }
  if (req.body.delayTyping !== undefined) {
    outgoingPayload.delayTyping = Number(req.body.delayTyping);
  }
  if (req.body.messageId) {
    outgoingPayload.messageId = String(req.body.messageId);
  }

  const startedAt = Date.now();
  let zapiResponse;
  let failureMessage = null;

  try {
    zapiResponse = await sendText(outgoingPayload, {
      instanceId: selectedInstance.instance_id,
      instanceToken: selectedInstance.instance_token,
      clientToken: selectedInstance.client_token || ""
    });
  } catch (error) {
    failureMessage = error.message;
    zapiResponse = {
      status: 502,
      headers: {},
      body: { error: "Falha ao comunicar com Z-API", details: error.message }
    };
  }

  const latencyMs = Date.now() - startedAt;
  const responseBody = zapiResponse.body || {};

  const insertSql = `
    INSERT INTO outbound_messages (
      request_id,
      phone,
      message,
      zapi_instance_db_id,
      zapi_instance_label,
      zapi_instance_id,
      campaign_id,
      metadata,
      http_status,
      latency_ms,
      request_headers,
      request_body,
      response_headers,
      response_body,
      error,
      zapi_zaap_id,
      zapi_message_id
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15,$16,$17
    )
  `;

  await query(insertSql, [
    requestId,
    phone,
    message,
    selectedInstance.id,
    selectedInstance.label,
    selectedInstance.instance_id,
    campaignId,
    JSON.stringify(metadata),
    zapiResponse.status,
    latencyMs,
    JSON.stringify({ "client-token-present": Boolean(selectedInstance.client_token) }),
    JSON.stringify(outgoingPayload),
    JSON.stringify(zapiResponse.headers || {}),
    JSON.stringify(responseBody),
    failureMessage,
    responseBody.zaapId || null,
    responseBody.messageId || responseBody.id || null
  ]);

  const httpStatusToClient = zapiResponse.status >= 500 ? 502 : zapiResponse.status;
  return res.status(httpStatusToClient).json({
    ok: zapiResponse.status >= 200 && zapiResponse.status < 300,
    requestId,
    statusFromZapi: zapiResponse.status,
    latencyMs,
    instanceUsed: {
      id: selectedInstance.id,
      label: selectedInstance.label,
      instanceId: selectedInstance.instance_id
    },
    zapi: responseBody
  });
});

app.post("/zapi/configure-webhooks", requireInternalKey, async (req, res) => {
  const baseUrl = String(req.body.baseUrl || "").trim().replace(/\/+$/, "");
  const notifySentByMe = boolFromUnknown(req.body.notifySentByMe, true);
  let selectedInstance;

  if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
    return res.status(400).json({ error: "baseUrl precisa comecar com https://" });
  }

  try {
    selectedInstance = await selectInstanceFromRequest(req.body.instanceDbId);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const webhookUrl = `${baseUrl}/webhooks/zapi`;
  const result = await updateEveryWebhooks(webhookUrl, notifySentByMe, {
    instanceId: selectedInstance.instance_id,
    instanceToken: selectedInstance.instance_token,
    clientToken: selectedInstance.client_token || ""
  });

  return res.status(result.status).json({
    ok: result.status >= 200 && result.status < 300,
    webhookUrl,
    instanceUsed: {
      id: selectedInstance.id,
      label: selectedInstance.label,
      instanceId: selectedInstance.instance_id
    },
    zapi: result.body
  });
});

app.get("/events/outbound", requireInternalKey, async (req, res) => {
  const limit = clampLimit(req.query.limit);
  const sql = `
    SELECT
      request_id,
      created_at,
      phone,
      zapi_instance_db_id,
      zapi_instance_label,
      zapi_instance_id,
      campaign_id,
      http_status,
      latency_ms,
      zapi_zaap_id,
      zapi_message_id,
      last_callback_type,
      last_callback_at
    FROM outbound_messages
    ORDER BY created_at DESC
    LIMIT $1
  `;
  const result = await query(sql, [limit]);
  return res.status(200).json({ items: result.rows });
});

app.get("/events/webhooks", requireInternalKey, async (req, res) => {
  const limit = clampLimit(req.query.limit);
  const sql = `
    SELECT
      id,
      received_at,
      event_type,
      phone,
      instance_id,
      zaap_id,
      message_id,
      signature_valid
    FROM webhook_events
    ORDER BY received_at DESC
    LIMIT $1
  `;
  const result = await query(sql, [limit]);
  return res.status(200).json({ items: result.rows });
});

app.get("/events/outbound/:requestId", requireInternalKey, async (req, res) => {
  const sql = `
    SELECT *
    FROM outbound_messages
    WHERE request_id = $1::uuid
    LIMIT 1
  `;
  const result = await query(sql, [req.params.requestId]);
  if (!result.rowCount) {
    return res.status(404).json({ found: false });
  }
  return res.status(200).json({ found: true, item: result.rows[0] });
});

app.get("/events/webhooks/:id", requireInternalKey, async (req, res) => {
  const sql = `
    SELECT *
    FROM webhook_events
    WHERE id = $1
    LIMIT 1
  `;
  const result = await query(sql, [Number(req.params.id)]);
  if (!result.rowCount) {
    return res.status(404).json({ found: false });
  }
  return res.status(200).json({ found: true, item: result.rows[0] });
});

let server;

async function start() {
  await ensureSchema();
  server = app.listen(port, () => {
    console.log(`API online na porta ${port}`);
  });
}

const shutdown = async () => {
  if (!server) {
    await pool.end();
    process.exit(0);
    return;
  }

  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
};

start().catch(async (error) => {
  console.error("Falha ao iniciar API:", error.message);
  await pool.end();
  process.exit(1);
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
