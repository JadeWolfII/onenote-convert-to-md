// OAuth device-code flow against Microsoft Graph, with a local token cache.
//
// The user supplies their own Entra app registration (see
// docs/setup_entra_app.md) via --client-id or ONENOTE_CLIENT_ID.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TokenData } from "../model.ts";

const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPE = "https://graph.microsoft.com/Notes.Read offline_access";

export interface DeviceCodeInfo {
  userCode: string;
  verificationUri: string;
  message?: string;
}

export function tokenCachePath(): string {
  return path.join(os.homedir(), ".onenote-convert-to-md", "token.json");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postForm(url: string, params: Record<string, string>): Promise<Record<string, never>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const body = (await res.json()) as Record<string, never>;
  if (!res.ok && !body.error) {
    throw new Error(`Auth request failed: ${res.status} ${res.statusText}`);
  }
  return body;
}

function toTokenData(body: Record<string, never>): TokenData {
  const expiresIn = Number(body.expires_in ?? 3600);
  return {
    access_token: body.access_token as string,
    refresh_token: body.refresh_token as string | undefined,
    expires_at: Date.now() + expiresIn * 1000 - 60_000,
  };
}

async function deviceCodeFlow(
  clientId: string,
  onUserCode: (info: DeviceCodeInfo) => void,
): Promise<TokenData> {
  const dc = await postForm(`${LOGIN}/devicecode`, { client_id: clientId, scope: SCOPE });
  if (!dc.device_code) {
    throw new Error(`Device-code request failed: ${dc.error ?? "unknown error"} ${dc.error_description ?? ""}`);
  }
  onUserCode({
    userCode: dc.user_code as string,
    verificationUri: dc.verification_uri as string,
    message: dc.message as string | undefined,
  });
  let interval = Number(dc.interval ?? 5) * 1000;
  const deadline = Date.now() + Number(dc.expires_in ?? 900) * 1000;
  while (Date.now() < deadline) {
    await sleep(interval);
    const res = await postForm(`${LOGIN}/token`, {
      client_id: clientId,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: dc.device_code as string,
    });
    if (res.access_token) return toTokenData(res);
    if (res.error === "authorization_pending") continue;
    if (res.error === "slow_down") {
      interval += 5000;
      continue;
    }
    throw new Error(`Auth failed: ${res.error} ${res.error_description ?? ""}`);
  }
  throw new Error("Device code expired before sign-in completed.");
}

async function refreshFlow(clientId: string, refreshToken: string): Promise<TokenData> {
  const res = await postForm(`${LOGIN}/token`, {
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    scope: SCOPE,
  });
  if (!res.access_token) {
    throw new Error(`Token refresh failed: ${res.error ?? "unknown error"} ${res.error_description ?? ""}`);
  }
  return toTokenData(res);
}

async function loadCache(cachePath: string): Promise<TokenData | null> {
  try {
    return JSON.parse(await fs.readFile(cachePath, "utf8")) as TokenData;
  } catch {
    return null;
  }
}

async function saveCache(cachePath: string, token: TokenData): Promise<void> {
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, JSON.stringify(token, null, 2) + "\n", { mode: 0o600 });
}

/**
 * Returns a valid access token, using the cache when possible and falling
 * back to the interactive device-code flow.
 */
export async function getAccessToken(
  clientId: string,
  onUserCode: (info: DeviceCodeInfo) => void,
  cachePath: string = tokenCachePath(),
): Promise<string> {
  const cached = await loadCache(cachePath);
  if (cached && cached.access_token && cached.expires_at > Date.now() + 60_000) {
    return cached.access_token;
  }
  if (cached?.refresh_token) {
    try {
      const token = await refreshFlow(clientId, cached.refresh_token);
      await saveCache(cachePath, token);
      return token.access_token;
    } catch {
      // Refresh token revoked/expired — fall through to device-code flow.
    }
  }
  const token = await deviceCodeFlow(clientId, onUserCode);
  await saveCache(cachePath, token);
  return token.access_token;
}
