// Ogden 850 PWA 云端状态同步端点
// 用法：GET/PUT/DELETE /sync/<token>，token 即同步密钥，KV 中按 `state:<token>` 存取整份状态 JSON。

const MAX_BODY_BYTES = 512 * 1024;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
      "access-control-allow-headers": "content-type"
    }
  });
}

function textResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
      "access-control-allow-headers": "content-type"
    }
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
          "access-control-allow-headers": "content-type"
        }
      });
    }

    const { pathname } = new URL(request.url);
    const match = pathname.match(/^\/sync\/([A-Za-z0-9_-]{8,128})$/);
    if (!match) {
      return jsonResponse({ error: "not found" }, 404);
    }
    const key = `state:${match[1]}`;

    if (request.method === "GET") {
      const value = await env.SYNC_KV.get(key);
      if (value === null) {
        return jsonResponse({ error: "empty" }, 404);
      }
      return textResponse(value);
    }

    if (request.method === "PUT") {
      const declared = Number(request.headers.get("content-length") ?? 0);
      if (declared > MAX_BODY_BYTES) {
        return jsonResponse({ error: "payload too large" }, 413);
      }
      const body = await request.text();
      if (body.length > MAX_BODY_BYTES) {
        return jsonResponse({ error: "payload too large" }, 413);
      }
      try {
        JSON.parse(body);
      } catch {
        return jsonResponse({ error: "invalid json" }, 400);
      }
      await env.SYNC_KV.put(key, body);
      return jsonResponse({ ok: true });
    }

    if (request.method === "DELETE") {
      await env.SYNC_KV.delete(key);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "method not allowed" }, 405);
  }
};
