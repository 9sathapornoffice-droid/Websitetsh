const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const vercelBlob = {
  async list({ prefix = "", limit = 100 } = {}) {
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    const qs = new URLSearchParams();
    if (prefix) qs.set("prefix", prefix);
    if (limit) qs.set("limit", String(limit));
    const res = await fetch(`https://blob.vercel-storage.com/?${qs.toString()}`, {
      headers: { authorization: `Bearer ${token}`, "x-api-version": "7" },
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || `Vercel Blob list failed (${res.status})`);
    return data;
  },
  async put(pathname, body, opts = {}) {
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    const headers = {
      authorization: `Bearer ${token}`,
      "x-api-version": "7",
      "x-add-random-suffix": opts.addRandomSuffix === false ? "0" : "1",
    };
    if (opts.allowOverwrite) headers["x-allow-overwrite"] = "1";
    if (opts.contentType) headers["x-content-type"] = opts.contentType;
    if (opts.cacheControlMaxAge !== undefined) {
      headers["x-cache-control-max-age"] = String(opts.cacheControlMaxAge);
    }
    const cleanPath = String(pathname).replace(/^\/+/, "");
    const res = await fetch(`https://blob.vercel-storage.com/${cleanPath}`, {
      method: "PUT",
      headers,
      body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || `Vercel Blob put failed (${res.status})`);
    return data;
  },
};

function hasBlob() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

const SESSION_COOKIE = "tsh_admin_session";
const SESSION_TTL_SEC = 24 * 60 * 60;
const ROOT_DIR = process.cwd();
const SITE_DATA_FILE = path.join(ROOT_DIR, "data", "site-data.json");
const DEFAULT_DATA_FILE = path.join(ROOT_DIR, "data", "site-data.default.json");
const LEADS_FILE = "/tmp/tsh-leads.json";

const GITHUB_REPO = process.env.GITHUB_REPO || "9sathapornoffice-droid/Websitetsh";
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";

const MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function getAdminPassword() {
  return process.env.ADMIN_PASSWORD || "";
}

function getGithubToken() {
  return process.env.GITHUB_TOKEN || "";
}

function getSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const pw = getAdminPassword();
  return crypto.createHash("sha256").update("tsh-session:" + pw).digest("hex");
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken() {
  const payload = Buffer.from(
    JSON.stringify({ exp: Date.now() + SESSION_TTL_SEC * 1000 }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string" || !getAdminPassword()) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  if (!timingSafeEqualStr(sig, expectedSig)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof parsed.exp === "number" && Date.now() < parsed.exp;
  } catch (_) {
    return false;
  }
}

function parseCookies(req) {
  const header = (req.headers && req.headers.cookie) || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch (_) {
      out[k] = v;
    }
  }
  return out;
}

function isAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[SESSION_COOKIE]);
}

function buildCookieHeader(req, value, maxAgeSec) {
  const isHttps =
    req.headers &&
    String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
  const maxAgePart = maxAgeSec === 0 ? "; Max-Age=0" : "";
  return `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${maxAgePart}${isHttps ? "; Secure" : ""}`;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function readJsonBody(req, maxBytes = 4.4 * 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
    try {
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw httpError(400, "รูปแบบ JSON ไม่ถูกต้อง");
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(httpError(413, "ไฟล์หรือข้อมูลมีขนาดใหญ่เกินกำหนด (สูงสุด 4MB)"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        reject(httpError(400, "รูปแบบ JSON ไม่ถูกต้อง"));
      }
    });
    req.on("error", reject);
  });
}

// --- GitHub Contents API Helpers ---
async function ghFetch(apiPath, opts = {}) {
  const token = getGithubToken();
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "isuzu-tsh-cms",
    ...(opts.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}${apiPath}`, {
    cache: "no-store",
    ...opts,
    headers,
  });
  return res;
}

async function ghGetFile(repoPath) {
  const encodedPath = repoPath.split("/").map(encodeURIComponent).join("/");
  const res = await ghFetch(`/contents/${encodedPath}?ref=${encodeURIComponent(GITHUB_BRANCH)}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`GitHub API error (${res.status}): ${errText.slice(0, 180)}`);
  }
  return res.json();
}

async function ghPutFile(repoPath, base64Content, message) {
  const token = getGithubToken();
  if (!token) {
    throw new Error("ยังไม่ได้ตั้งค่า GITHUB_TOKEN ใน Vercel Environment Variables");
  }
  const existing = await ghGetFile(repoPath);
  const encodedPath = repoPath.split("/").map(encodeURIComponent).join("/");
  const payload = {
    message,
    content: base64Content,
    branch: GITHUB_BRANCH,
  };
  if (existing && existing.sha) payload.sha = existing.sha;

  const res = await ghFetch(`/contents/${encodedPath}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`บันทึกไปยัง GitHub ไม่สำเร็จ (${res.status}): ${errText.slice(0, 200)}`);
  }
  return res.json();
}

// --- Local File Helpers ---
function readLocalJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return null;
  }
}

function listLocalAssets(dir, baseDir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listLocalAssets(full, baseDir));
    } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(entry.name)) {
      const rel = path.relative(baseDir, full).replace(/\\/g, "/");
      results.push(rel);
    }
  }
  return results;
}

// --- Safe Video Metadata Lookup (YouTube / TikTok / Facebook) ---
async function fetchVideoMeta(rawUrl) {
  const input = String(rawUrl || "").trim();
  if (!input) return { thumbnailUrl: "", embedUrl: "", orientation: "horizontal", platform: "unknown" };
  let parsed;
  try {
    parsed = new URL(input);
  } catch (_) {
    return { thumbnailUrl: "", embedUrl: "", orientation: "horizontal", platform: "unknown" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { thumbnailUrl: "", embedUrl: "", orientation: "horizontal", platform: "unknown" };
  }
  const host = parsed.hostname.toLowerCase();

  if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
    const isShorts = /\/shorts\//i.test(parsed.pathname);
    const m = input.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    const id = m ? m[1] : "";
    return {
      platform: "youtube",
      orientation: isShorts ? "vertical" : "horizontal",
      thumbnailUrl: id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : "",
      embedUrl: id ? `https://www.youtube.com/embed/${id}?autoplay=1&rel=0` : "",
      videoId: id,
    };
  }

  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    let resolvedUrl = input;
    try {
      if (host.startsWith("vt.") || host.startsWith("vm.")) {
        const r = await fetch(input, {
          redirect: "follow",
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(5000),
        });
        if (r.url) resolvedUrl = r.url;
      }
    } catch (_) {}

    let videoId = "";
    const idMatch = resolvedUrl.match(/\/video\/(\d+)/) || resolvedUrl.match(/\/photo\/(\d+)/);
    if (idMatch) videoId = idMatch[1];

    let thumbnailUrl = "";
    let title = "";
    try {
      const oeRes = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(resolvedUrl)}`, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      if (oeRes.ok) {
        const oe = await oeRes.json();
        if (oe.thumbnail_url) thumbnailUrl = oe.thumbnail_url;
        if (oe.title) title = oe.title;
        if (!videoId && oe.embed_product_id) videoId = String(oe.embed_product_id);
      }
    } catch (_) {}

    return {
      platform: "tiktok",
      orientation: "vertical",
      thumbnailUrl,
      title,
      videoId,
      resolvedUrl,
      embedUrl: videoId ? `https://www.tiktok.com/player/v1/${videoId}?music_info=1&description=1` : "",
    };
  }

  if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.watch") {
    const isReel = /\/reel\//i.test(parsed.pathname);
    return {
      platform: "facebook",
      orientation: isReel ? "vertical" : "horizontal",
      thumbnailUrl: "",
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(input)}&show_text=false&autoplay=true`,
    };
  }

  return { thumbnailUrl: "", embedUrl: "", orientation: "horizontal", platform: "direct" };
}

// --- Ephemeral Leads Store (/tmp only, never committed to GitHub) ---
function readLeads() {
  try {
    if (!fs.existsSync(LEADS_FILE)) return [];
    return JSON.parse(fs.readFileSync(LEADS_FILE, "utf8"));
  } catch (_) {
    return [];
  }
}

function writeLeads(leads) {
  try {
    fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2), "utf8");
  } catch (_) {}
}

// --- Main Vercel Serverless Handler ---
module.exports = async function handler(req, res) {
  try {
    const urlObj = new URL(req.url, `http://${(req.headers && req.headers.host) || "localhost"}`);
    const routeParam = urlObj.searchParams.get("__route");
    let pathname;
    try {
      pathname = routeParam
        ? "/api/" + routeParam.replace(/^\/+/, "")
        : decodeURIComponent(urlObj.pathname);
    } catch (_) {
      return sendJson(res, 400, { error: "Invalid URL encoding" });
    }
    const method = (req.method || "GET").toUpperCase();

    if (method === "OPTIONS") {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }

    // 1. Auth status
    if (pathname === "/api/auth/me" && (method === "GET" || method === "HEAD")) {
      if (method === "HEAD") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end();
        return;
      }
      return sendJson(res, 200, { authenticated: isAuthenticated(req) });
    }

    // 1.5 Video metadata proxy (TikTok / YouTube / Facebook oEmbed)
    if (pathname === "/api/video-meta" && method === "GET") {
      const targetUrl = urlObj.searchParams.get("url") || "";
      const meta = await fetchVideoMeta(targetUrl);
      return sendJson(res, 200, meta, { "Cache-Control": "public, max-age=3600" });
    }

    // 2. Login
    if (pathname === "/api/auth/login" && method === "POST") {
      const adminPw = getAdminPassword();
      if (!adminPw) {
        return sendJson(res, 500, {
          error: "ยังไม่ได้ตั้งค่า ADMIN_PASSWORD ใน Vercel Environment Variables",
        });
      }
      const body = await readJsonBody(req, 16 * 1024);
      if (!isPlainObject(body) || !body.password || !timingSafeEqualStr(String(body.password), adminPw)) {
        return sendJson(res, 401, { error: "รหัสผ่านไม่ถูกต้อง" });
      }
      const token = signSessionToken();
      return sendJson(
        res,
        200,
        { ok: true },
        { "Set-Cookie": buildCookieHeader(req, token, SESSION_TTL_SEC) }
      );
    }

    // 3. Logout
    if (pathname === "/api/auth/logout" && method === "POST") {
      return sendJson(
        res,
        200,
        { ok: true },
        { "Set-Cookie": buildCookieHeader(req, "", 0) }
      );
    }

    // 4. Change password (managed via Vercel Env Vars)
    if (pathname === "/api/auth/change-password" && method === "POST") {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      return sendJson(res, 400, {
        error: "บน Vercel กรุณาเปลี่ยนรหัสผ่านที่ Vercel Project Settings → Environment Variables (ADMIN_PASSWORD) แล้ว Redeploy",
      });
    }

    // 5. Public GET site-data (Vercel Blob primary -> GitHub fallback -> bundled file)
    if (pathname === "/api/site-data" && (method === "GET" || method === "HEAD")) {
      if (method === "HEAD") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end();
        return;
      }
      if (hasBlob()) {
        try {
          const { blobs } = await vercelBlob.list({ prefix: "cms/site-data.json", limit: 5 });
          const exact = (blobs || []).find((b) => b.pathname === "cms/site-data.json");
          if (exact && exact.url) {
            const blobRes = await fetch(`${exact.url}?t=${Date.now()}`, { cache: "no-store" });
            if (blobRes.ok) {
              const data = await blobRes.json();
              return sendJson(res, 200, data);
            }
          }
        } catch (err) {
          console.error("Vercel Blob site-data fetch failed, trying fallback:", err.message);
        }
      }
      if (getGithubToken()) {
        try {
          const ghFile = await ghGetFile("data/site-data.json");
          if (ghFile && ghFile.content) {
            const decoded = Buffer.from(ghFile.content.replace(/\n/g, ""), "base64").toString("utf8");
            return sendJson(res, 200, JSON.parse(decoded));
          }
        } catch (err) {
          console.error("GitHub site-data fetch failed, falling back to bundled file:", err.message);
        }
      }
      const local = readLocalJson(SITE_DATA_FILE) || readLocalJson(DEFAULT_DATA_FILE);
      if (!local) return sendJson(res, 404, { error: "Site data not found" });
      return sendJson(res, 200, local);
    }

    // 6. Protected PUT site-data (Vercel Blob primary -> GitHub fallback)
    if (pathname === "/api/site-data" && method === "PUT") {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) {
        return sendJson(res, 400, { error: "รูปแบบข้อมูลไม่ถูกต้อง" });
      }
      const requiredKeys = [
        "company",
        "heroSlides",
        "models",
        "promotions",
        "branches",
        "salesTeam",
        "reviews",
        "news",
      ];
      for (const k of requiredKeys) {
        if (!(k in body)) {
          return sendJson(res, 400, { error: `ข้อมูลไม่ครบ (ขาด ${k})` });
        }
      }
      if (hasBlob()) {
        await vercelBlob.put("cms/site-data.json", JSON.stringify(body, null, 2), {
          access: "public",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: "application/json; charset=utf-8",
          cacheControlMaxAge: 0,
        });
        return sendJson(res, 200, {
          ok: true,
          storage: "vercel-blob",
          savedAt: new Date().toISOString(),
        });
      }
      if (!getGithubToken()) {
        return sendJson(res, 500, {
          error: "ยังไม่ได้เชื่อมต่อ Vercel Blob (BLOB_READ_WRITE_TOKEN) หรือ GITHUB_TOKEN ใน Vercel Environment Variables",
        });
      }
      const base64 = Buffer.from(JSON.stringify(body, null, 2), "utf8").toString("base64");
      await ghPutFile("data/site-data.json", base64, "cms: update site-data.json");
      return sendJson(res, 200, { ok: true, storage: "github", savedAt: new Date().toISOString() });
    }

    // 7. Protected Reset to default (Vercel Blob primary -> GitHub fallback)
    if (pathname === "/api/site-data/reset" && method === "POST") {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      const def = readLocalJson(DEFAULT_DATA_FILE);
      if (!def) return sendJson(res, 404, { error: "ไม่พบไฟล์ค่าเริ่มต้น" });
      if (hasBlob()) {
        await vercelBlob.put("cms/site-data.json", JSON.stringify(def, null, 2), {
          access: "public",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: "application/json; charset=utf-8",
          cacheControlMaxAge: 0,
        });
        return sendJson(res, 200, { ok: true, storage: "vercel-blob", data: def });
      }
      if (!getGithubToken()) {
        return sendJson(res, 500, {
          error: "ยังไม่ได้เชื่อมต่อ Vercel Blob (BLOB_READ_WRITE_TOKEN) หรือ GITHUB_TOKEN ใน Vercel Environment Variables",
        });
      }
      const base64 = Buffer.from(JSON.stringify(def, null, 2), "utf8").toString("base64");
      await ghPutFile("data/site-data.json", base64, "cms: reset site-data.json to default");
      return sendJson(res, 200, { ok: true, storage: "github", data: def });
    }

    // 8. Protected Upload image (Vercel Blob primary -> GitHub fallback)
    if (pathname === "/api/upload" && method === "POST") {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      const body = await readJsonBody(req, 4.4 * 1024 * 1024);
      if (!isPlainObject(body)) {
        return sendJson(res, 400, { error: "รูปแบบข้อมูลไม่ถูกต้อง" });
      }
      const { filename, dataUrl } = body;
      if (!dataUrl || typeof dataUrl !== "string") {
        return sendJson(res, 400, { error: "ไม่พบข้อมูลไฟล์รูปภาพ" });
      }
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,(.+)$/i);
      if (!match) {
        return sendJson(res, 400, { error: "รองรับเฉพาะไฟล์รูปภาพ PNG, JPG, WebP, GIF, SVG" });
      }
      const base64Data = match[2];
      if (base64Data.length > 4 * 1024 * 1024) {
        return sendJson(res, 400, { error: "ไฟล์รูปภาพใหญ่เกิน 4MB กรุณาย่อขนาดภาพก่อนอัปโหลด" });
      }
      const extMap = {
        png: ".png",
        jpeg: ".jpg",
        jpg: ".jpg",
        webp: ".webp",
        gif: ".gif",
        "svg+xml": ".svg",
      };
      const ext = extMap[match[1].toLowerCase()] || ".jpg";
      const baseName =
        String(filename || "image")
          .replace(/\.[^.]+$/, "")
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 40) || "image";
      const finalName = `${Date.now()}-${baseName}${ext}`;
      const mime = MIME_TYPES[ext] || "image/jpeg";

      if (hasBlob()) {
        const buf = Buffer.from(base64Data, "base64");
        const uploaded = await vercelBlob.put("uploads/" + finalName, buf, {
          access: "public",
          addRandomSuffix: false,
          contentType: mime,
        });
        return sendJson(res, 200, {
          ok: true,
          storage: "vercel-blob",
          path: uploaded.url,
        });
      }

      if (!getGithubToken()) {
        return sendJson(res, 500, {
          error: "ยังไม่ได้เชื่อมต่อ Vercel Blob (BLOB_READ_WRITE_TOKEN) หรือ GITHUB_TOKEN ใน Vercel Environment Variables จึงไม่สามารถอัปโหลดรูปภาพได้",
        });
      }
      const repoPath = `public/assets/uploads/${finalName}`;
      await ghPutFile(repoPath, base64Data, `cms: upload ${baseName}${ext}`);
      return sendJson(res, 200, {
        ok: true,
        storage: "github",
        path: `/api/media?path=${encodeURIComponent(repoPath)}`,
      });
    }

    // 9. Public GET /api/media?path=public/assets/...
    if (pathname === "/api/media" && method === "GET") {
      const reqPath = String(urlObj.searchParams.get("path") || "").replace(/^\.\//, "");
      if (!/^public\/assets\/[a-zA-Z0-9._/-]+$/.test(reqPath) || reqPath.includes("..")) {
        return sendJson(res, 400, { error: "Invalid media path" });
      }
      const ext = path.extname(reqPath).toLowerCase();
      const contentType = MIME_TYPES[ext];
      if (!contentType) {
        return sendJson(res, 400, { error: "Unsupported media type" });
      }

      // Try local bundled file first
      const localPath = path.resolve(ROOT_DIR, reqPath);
      if (localPath.startsWith(path.join(ROOT_DIR, "public", "assets")) && fs.existsSync(localPath)) {
        const buf = fs.readFileSync(localPath);
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=86400",
        });
        res.end(buf);
        return;
      }

      // Fetch from GitHub Contents API (supports newly uploaded images immediately)
      try {
        const encodedPath = reqPath.split("/").map(encodeURIComponent).join("/");
        const rawRes = await ghFetch(`/contents/${encodedPath}?ref=${encodeURIComponent(GITHUB_BRANCH)}`, {
          headers: { Accept: "application/vnd.github.raw+json" },
        });
        if (!rawRes.ok) {
          return sendJson(res, 404, { error: "Media not found" });
        }
        const arrayBuf = await rawRes.arrayBuffer();
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=86400",
        });
        res.end(Buffer.from(arrayBuf));
        return;
      } catch (err) {
        return sendJson(res, 502, { error: "Media upstream unavailable" });
      }
    }

    // 10. Protected List assets (local bundled + Vercel Blob uploads / GitHub fallback)
    if (pathname === "/api/assets" && method === "GET") {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      const localRels = new Set(listLocalAssets(path.join(ROOT_DIR, "public", "assets"), ROOT_DIR));
      const assetMap = new Map();
      for (const rel of localRels) {
        assetMap.set(rel, "./" + rel);
      }

      if (hasBlob()) {
        try {
          const { blobs } = await vercelBlob.list({ prefix: "uploads/", limit: 200 });
          for (const b of blobs || []) {
            if (b && b.url && /\.(png|jpe?g|webp|gif|svg)$/i.test(b.pathname || b.url)) {
              assetMap.set(b.pathname || b.url, b.url);
            }
          }
        } catch (err) {
          console.error("Vercel Blob assets list failed:", err.message);
        }
      } else if (getGithubToken()) {
        try {
          const treeRes = await ghFetch(
            `/git/trees/${encodeURIComponent(GITHUB_BRANCH)}?recursive=1`
          );
          if (treeRes.ok) {
            const treeJson = await treeRes.json();
            for (const item of treeJson.tree || []) {
              if (
                item.type === "blob" &&
                typeof item.path === "string" &&
                item.path.startsWith("public/assets/") &&
                /\.(png|jpe?g|webp|gif|svg)$/i.test(item.path) &&
                !assetMap.has(item.path)
              ) {
                assetMap.set(item.path, `/api/media?path=${encodeURIComponent(item.path)}`);
              }
            }
          }
        } catch (err) {
          console.error("GitHub assets tree fetch failed:", err.message);
        }
      }

      return sendJson(res, 200, { assets: Array.from(assetMap.values()) });
    }

    // 11. Public POST lead (ephemeral /tmp storage — NEVER committed to GitHub)
    if (pathname === "/api/leads" && method === "POST") {
      const body = await readJsonBody(req, 64 * 1024);
      if (!isPlainObject(body)) {
        return sendJson(res, 400, { error: "รูปแบบข้อมูลไม่ถูกต้อง" });
      }
      const leads = readLeads();
      const lead = {
        id: "lead-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex"),
        createdAt: new Date().toISOString(),
        status: "new",
        type: String(body.type || "quote"),
        name: String(body.name || "").trim(),
        phone: String(body.phone || "").trim(),
        lineId: String(body.lineId || "").trim(),
        branch: String(body.branch || "").trim(),
        model: String(body.model || "").trim(),
        serviceType: String(body.serviceType || "").trim(),
        preferredDate: String(body.preferredDate || "").trim(),
        note: String(body.note || "").trim(),
        adminNote: "",
      };
      leads.unshift(lead);
      writeLeads(leads);
      if (process.env.LEADS_WEBHOOK_URL) {
        try {
          await fetch(process.env.LEADS_WEBHOOK_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(lead),
            signal: AbortSignal.timeout(4000),
          });
        } catch (err) {
          console.error("Leads webhook delivery failed:", err.message);
        }
      }
      return sendJson(res, 201, { ok: true, lead, storage: "ephemeral" });
    }

    // 12. Protected GET leads
    if (pathname === "/api/leads" && method === "GET") {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      return sendJson(res, 200, { leads: readLeads(), storage: "ephemeral" });
    }

    // 13. Protected PATCH / DELETE lead by id
    const leadMatch = pathname.match(/^\/api\/leads\/([^/]+)$/);
    if (leadMatch) {
      if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
      const leadId = leadMatch[1];
      const leads = readLeads();
      const idx = leads.findIndex((l) => l.id === leadId);
      if (idx === -1) return sendJson(res, 404, { error: "ไม่พบรายการ" });

      if (method === "PATCH") {
        const body = await readJsonBody(req, 32 * 1024);
        if (!isPlainObject(body)) {
          return sendJson(res, 400, { error: "รูปแบบข้อมูลไม่ถูกต้อง" });
        }
        if (body.status && ["new", "contacted", "closed"].includes(body.status)) {
          leads[idx].status = body.status;
        }
        if (typeof body.adminNote === "string") {
          leads[idx].adminNote = body.adminNote;
        }
        writeLeads(leads);
        return sendJson(res, 200, { ok: true, lead: leads[idx] });
      }
      if (method === "DELETE") {
        leads.splice(idx, 1);
        writeLeads(leads);
        return sendJson(res, 200, { ok: true });
      }
    }

    return sendJson(res, 404, { error: "API endpoint not found" });
  } catch (err) {
    const status = (err && Number(err.statusCode)) || 500;
    if (status >= 500) console.error("Vercel API error:", err);
    if (!res.headersSent) {
      sendJson(res, status, { error: (err && err.message) || "Internal server error" });
    }
  }
};
