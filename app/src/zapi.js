import dotenv from "dotenv";

dotenv.config();

const zapiBaseUrl = process.env.ZAPI_BASE_URL || "https://api.z-api.io";
const defaultInstanceId = process.env.ZAPI_INSTANCE_ID || "";
const defaultInstanceToken = process.env.ZAPI_INSTANCE_TOKEN || "";
const defaultClientToken = process.env.ZAPI_CLIENT_TOKEN || "";

function buildHeaders(clientToken) {
  const headers = { "Content-Type": "application/json" };
  if (clientToken) {
    headers["Client-Token"] = clientToken;
  }
  return headers;
}

function resolveInstanceConfig(instanceConfig = {}) {
  return {
    instanceId: instanceConfig.instanceId || defaultInstanceId,
    instanceToken: instanceConfig.instanceToken || defaultInstanceToken,
    clientToken: instanceConfig.clientToken || defaultClientToken
  };
}

function ensureRequiredAuth(instanceId, instanceToken) {
  if (!instanceId || !instanceToken) {
    throw new Error("Configure uma instancia (id + token) para usar a Z-API.");
  }
}

async function parseResponseBody(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function normalizeHeaders(headers) {
  return Object.fromEntries(headers.entries());
}

export async function sendText(payload, instanceConfig = {}) {
  const auth = resolveInstanceConfig(instanceConfig);
  ensureRequiredAuth(auth.instanceId, auth.instanceToken);

  const url = `${zapiBaseUrl}/instances/${auth.instanceId}/token/${auth.instanceToken}/send-text`;
  const response = await fetch(url, {
    method: "POST",
    headers: buildHeaders(auth.clientToken),
    body: JSON.stringify(payload)
  });

  return {
    status: response.status,
    headers: normalizeHeaders(response.headers),
    body: await parseResponseBody(response)
  };
}

export async function updateEveryWebhooks(webhookUrl, notifySentByMe = true, instanceConfig = {}) {
  const auth = resolveInstanceConfig(instanceConfig);
  ensureRequiredAuth(auth.instanceId, auth.instanceToken);

  const url = `${zapiBaseUrl}/instances/${auth.instanceId}/token/${auth.instanceToken}/update-every-webhooks`;
  const response = await fetch(url, {
    method: "PUT",
    headers: buildHeaders(auth.clientToken),
    body: JSON.stringify({
      value: webhookUrl,
      notifySentByMe
    })
  });

  return {
    status: response.status,
    headers: normalizeHeaders(response.headers),
    body: await parseResponseBody(response)
  };
}
