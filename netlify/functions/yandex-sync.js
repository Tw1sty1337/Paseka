const API_BASE = "https://cloud-api.yandex.net/v1/disk/resources/";

function response(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(body)
  };
}

async function apiError(res) {
  let detail = {};
  try { detail = await res.json(); } catch (_) {}
  const description =
    typeof detail.description === "string" ? detail.description :
    typeof detail.message === "string" ? detail.message :
    "Yandex Disk API request failed";
  return { error: "yandex_api", status: res.status, description };
}

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") return response(405, { error: "method_not_allowed" });

  let input;
  try { input = JSON.parse(event.body || "{}"); }
  catch (_) { return response(400, { error: "invalid_json" }); }

  const token = String(input.token || "").trim();
  const action = String(input.action || "");
  const path = String(input.path || "app:/paseka-sync.json");

  if (!token) return response(401, { error: "missing_token" });
  if (token.length > 4096) return response(400, { error: "invalid_token" });
  if (!path.startsWith("app:/") || path.includes("..") || path.length > 240) return response(400, { error: "invalid_path" });
  if (action !== "download" && action !== "upload") return response(400, { error: "invalid_action" });

  const headers = { Authorization: "OAuth " + token };

  try {
    if (action === "download") {
      const meta = await fetch(API_BASE + "download?path=" + encodeURIComponent(path), { method: "GET", headers });
      if (meta.status === 404) return response(200, { found: false });
      if (!meta.ok) return response(meta.status, await apiError(meta));
      const link = await meta.json();
      if (!link || !link.href) return response(502, { error: "missing_download_url" });
      const download = await fetch(link.href, { method: "GET", headers });
      if (!download.ok) return response(502, { error: "download_failed", upstream_status: download.status });
      let value;
      try { value = await download.json(); }
      catch (_) { return response(502, { error: "invalid_cloud_json" }); }
      return response(200, { found: true, data: value });
    }

    const serialized = JSON.stringify(input.data);
    if (!serialized || serialized.length > 4_000_000) return response(413, { error: "payload_too_large" });
    const meta = await fetch(API_BASE + "upload?path=" + encodeURIComponent(path) + "&overwrite=true", { method: "GET", headers });
    if (!meta.ok) return response(meta.status, await apiError(meta));
    const link = await meta.json();
    if (!link || !link.href) return response(502, { error: "missing_upload_url" });
    const upload = await fetch(link.href, { method: "PUT", headers: { "Content-Type": "application/json" }, body: serialized });
    if (!upload.ok) return response(502, { error: "upload_failed", upstream_status: upload.status });
    return response(200, { ok: true });
  } catch (error) {
    return response(502, { error: "proxy_network", message: String(error && error.message ? error.message : "Network request failed").slice(0, 160) });
  }
};
