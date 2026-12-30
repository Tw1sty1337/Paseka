const API_BASE = "https://cloud-api.yandex.net/v1/disk/resources/";

function json(statusCode, value) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(value)
  };
}

async function readApiError(res) {
  let detail = {};
  try { detail = await res.json(); } catch (_) {}
  return {
    error: "yandex_api",
    status: res.status,
    description: typeof detail.description === "string" ? detail.description : "Yandex Disk API request failed"
  };
}

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return json(405, { error: "method_not_allowed" });
  }

  let input;
  try {
    input = JSON.parse(event.body || "{}");
  } catch (_) {
    return json(400, { error: "invalid_json" });
  }

  const token = String(input.token || "").trim();
  const action = String(input.action || "");
  const path = String(input.path || "app:/paseka-sync.json");

  if (!token) return json(401, { error: "missing_token" });
  if (path.indexOf("app:/") !== 0 || path.indexOf("..") !== -1) {
    return json(400, { error: "invalid_path" });
  }
  if (action !== "download" && action !== "upload") {
    return json(400, { error: "invalid_action" });
  }

  const headers = { Authorization: "OAuth " + token };

  try {
    if (action === "download") {
      const meta = await fetch(
        API_BASE + "download?path=" + encodeURIComponent(path),
        { method: "GET", headers }
      );

      if (meta.status === 404) return json(200, { found: false });
      if (!meta.ok) return json(meta.status, await readApiError(meta));

      const link = await meta.json();
      if (!link || !link.href) return json(502, { error: "missing_download_url" });

      const download = await fetch(link.href, { method: "GET" });
      if (!download.ok) {
        return json(502, { error: "download_failed", upstream_status: download.status });
      }

      const data = await download.json();
      return json(200, { found: true, data });
    }

    const meta = await fetch(
      API_BASE + "upload?path=" + encodeURIComponent(path) + "&overwrite=true",
      { method: "GET", headers }
    );

    if (!meta.ok) return json(meta.status, await readApiError(meta));

    const link = await meta.json();
    if (!link || !link.href) return json(502, { error: "missing_upload_url" });

    const upload = await fetch(link.href, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input.data)
    });

    if (!upload.ok) {
      return json(502, { error: "upload_failed", upstream_status: upload.status });
    }

    return json(200, { ok: true });
  } catch (error) {
    return json(502, {
      error: "proxy_network",
      message: String(error && error.message ? error.message : "Network request failed").slice(0, 180)
    });
  }
};
