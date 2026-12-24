const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || "127.0.0.1";
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, "data");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const UPLOAD_DIR = path.join(ROOT_DIR, "public", "assets", "uploads");
const SITE_DATA_FILE = path.join(DATA_DIR, "site-data.json");
const DEFAULT_DATA_FILE = path.join(DATA_DIR, "site-data.default.json");
const LEADS_FILE = path.join(DATA_DIR, "leads.json");
const ADMIN_CONFIG_FILE = path.join(DATA_DIR, "admin-config.json");
const SESSION_COOKIE = "tsh_admin_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

if (fs.existsSync(SITE_DATA_FILE) && !fs.existsSync(DEFAULT_DATA_FILE)) {
  fs.copyFileSync(SITE_DATA_FILE, DEFAULT_DATA_FILE);
}
if (!fs.existsSync(LEADS_FILE)) {
  fs.writeFileSync(LEADS_FILE, "[]", "utf8");
}

// --- Password Hashing & Admin Config ---
function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), s, 64).toString("hex");
  return { salt: s, hash };
}

function loadAdminConfig() {
  if (!fs.existsSync(ADMIN_CONFIG_FILE)) {
    const defaultPw = process.env.ADMIN_PASSWORD || "tsh2026";
    const cfg = {
      ...hashPassword(defaultPw),
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(ADMIN_CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
    return cfg;
  }
  return JSON.parse(fs.readFileSync(ADMIN_CONFIG_FILE, "utf8"));
}

function verifyPassword(password) {
  const cfg = loadAdminConfig();
  const { hash } = hashPassword(password, cfg.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(cfg.hash, "hex"));
}

// --- Sessions ---
const sessions = new Map();

function parseCookies(req) {
  const header = req.headers.cookie || "";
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
  const token = cookies[SESSION_COOKIE];
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp || Date.now() > exp) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function createSession() {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

// --- Helpers ---
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
};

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

function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(httpError(413, "Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(httpError(400, "Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function writeJsonAtomic(filePath, data) {
  const tmp = filePath + ".tmp." + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function backupSiteData() {
  if (!fs.existsSync(SITE_DATA_FILE)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.copyFileSync(SITE_DATA_FILE, path.join(BACKUP_DIR, `site-data-${stamp}.json`));
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".json")).sort();
  while (files.length > 20) {
    const oldest = files.shift();
    try {
      fs.unlinkSync(path.join(BACKUP_DIR, oldest));
    } catch (_) {}
  }
}

function listAssetsRecursive(dir, baseDir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listAssetsRecursive(full, baseDir));
    } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(entry.name)) {
      const rel = path.relative(baseDir, full).replace(/\\/g, "/");
      results.push("./" + rel);
    }
  }
  return results;
}

function readLeads() {
  try {
    return JSON.parse(fs.readFileSync(LEADS_FILE, "utf8"));
  } catch (_) {
    return [];
  }
}

// --- HTTP Server ---
const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    let pathname;
    try {
      pathname = decodeURIComponent(urlObj.pathname);
    } catch (_) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }
    const method = req.method.toUpperCase();

    // --- API ROUTES ---
    if (pathname.startsWith("/api/")) {
      // Video metadata proxy (TikTok / YouTube / Facebook oEmbed)
      if (pathname === "/api/video-meta" && method === "GET") {
        const input = String(urlObj.searchParams.get("url") || "").trim();
        let meta = { thumbnailUrl: "", embedUrl: "", orientation: "horizontal", platform: "unknown" };
        try {
          const parsed = new URL(input);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return sendJson(res, 200, meta);
          }
          const host = parsed.hostname.toLowerCase();
          if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
            const isShorts = /\/shorts\//i.test(parsed.pathname);
            const m = input.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
            const id = m ? m[1] : "";
            meta = {
              platform: "youtube",
              orientation: isShorts ? "vertical" : "horizontal",
              thumbnailUrl: id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : "",
              embedUrl: id ? `https://www.youtube.com/embed/${id}?autoplay=1&rel=0` : "",
              videoId: id,
            };
          } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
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
            meta = {
              platform: "tiktok",
              orientation: "vertical",
              thumbnailUrl,
              title,
              videoId,
              resolvedUrl,
              embedUrl: videoId ? `https://www.tiktok.com/player/v1/${videoId}?music_info=1&description=1` : "",
            };
          } else if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.watch") {
            const isReel = /\/reel\//i.test(parsed.pathname);
            meta = {
              platform: "facebook",
              orientation: isReel ? "vertical" : "horizontal",
              thumbnailUrl: "",
              embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(input)}&show_text=false&autoplay=true`,
            };
          }
        } catch (_) {}
        return sendJson(res, 200, meta);
      }

      // Auth status
      if (pathname === "/api/auth/me" && (method === "GET" || method === "HEAD")) {
        if (method === "HEAD") {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        return sendJson(res, 200, { authenticated: isAuthenticated(req) });
      }

      // Login
      if (pathname === "/api/auth/login" && method === "POST") {
        const body = await readJsonBody(req, 16 * 1024);
        if (!isPlainObject(body) || !body.password || !verifyPassword(body.password)) {
          return sendJson(res, 401, { error: "รหัสผ่านไม่ถูกต้อง" });
        }
        const token = createSession();
        return sendJson(
          res,
          200,
          { ok: true },
          { "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/` }
        );
      }

      // Logout
      if (pathname === "/api/auth/logout" && method === "POST") {
        const cookies = parseCookies(req);
        if (cookies[SESSION_COOKIE]) sessions.delete(cookies[SESSION_COOKIE]);
        return sendJson(
          res,
          200,
          { ok: true },
          { "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` }
        );
      }

      // Change password
      if (pathname === "/api/auth/change-password" && method === "POST") {
        if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
        const body = await readJsonBody(req, 16 * 1024);
        if (!body.currentPassword || !verifyPassword(body.currentPassword)) {
          return sendJson(res, 400, { error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" });
        }
        if (!body.newPassword || String(body.newPassword).length < 4) {
          return sendJson(res, 400, { error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร" });
        }
        const cfg = { ...hashPassword(body.newPassword), updatedAt: new Date().toISOString() };
        writeJsonAtomic(ADMIN_CONFIG_FILE, cfg);
        return sendJson(res, 200, { ok: true });
      }

      // Public GET site-data
      if (pathname === "/api/site-data" && (method === "GET" || method === "HEAD")) {
        if (method === "HEAD") {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        let data = null;
        for (const candidate of [SITE_DATA_FILE, DEFAULT_DATA_FILE]) {
          try {
            if (fs.existsSync(candidate)) {
              data = JSON.parse(fs.readFileSync(candidate, "utf8"));
              break;
            }
          } catch (_) {}
        }
        if (!data) {
          return sendJson(res, 404, { error: "Site data not found" });
        }
        return sendJson(res, 200, data);
      }

      // Protected PUT site-data
      if (pathname === "/api/site-data" && method === "PUT") {
        if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) {
          return sendJson(res, 400, { error: "รูปแบบข้อมูลไม่ถูกต้อง" });
        }
        const requiredKeys = ["company", "heroSlides", "models", "promotions", "branches", "salesTeam", "reviews", "news"];
        for (const k of requiredKeys) {
          if (!(k in body)) {
            return sendJson(res, 400, { error: `ข้อมูลไม่ครบ (ขาด ${k})` });
          }
        }
        backupSiteData();
        writeJsonAtomic(SITE_DATA_FILE, body);
        return sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() });
      }

      // Protected Reset to default
      if (pathname === "/api/site-data/reset" && method === "POST") {
        if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
        if (!fs.existsSync(DEFAULT_DATA_FILE)) {
          return sendJson(res, 404, { error: "ไม่พบไฟล์ค่าเริ่มต้น" });
        }
        backupSiteData();
        const def = JSON.parse(fs.readFileSync(DEFAULT_DATA_FILE, "utf8"));
        writeJsonAtomic(SITE_DATA_FILE, def);
        return sendJson(res, 200, { ok: true, data: def });
      }

      // Protected Upload image
      if (pathname === "/api/upload" && method === "POST") {
        if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
        const body = await readJsonBody(req, 15 * 1024 * 1024);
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
        const extMap = { png: ".png", jpeg: ".jpg", jpg: ".jpg", webp: ".webp", gif: ".gif", "svg+xml": ".svg" };
        const ext = extMap[match[1].toLowerCase()] || ".jpg";
        const baseName = String(filename || "image")
          .replace(/\.[^.]+$/, "")
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 40) || "image";
        const finalName = `${Date.now()}-${baseName}${ext}`;
        const buf = Buffer.from(match[2], "base64");
        if (buf.length > 10 * 1024 * 1024) {
          return sendJson(res, 400, { error: "ไฟล์ใหญ่เกิน 10MB" });
        }
        fs.writeFileSync(path.join(UPLOAD_DIR, finalName), buf);
        return sendJson(res, 200, { ok: true, path: `./public/assets/uploads/${finalName}` });
      }

      // Public media proxy (compat with Vercel /api/media?path=public/assets/...)
      if (pathname === "/api/media" && method === "GET") {
        const reqPath = String(urlObj.searchParams.get("path") || "").replace(/^\.\//, "");
        if (!/^public\/assets\/[a-zA-Z0-9._/-]+$/.test(reqPath) || reqPath.includes("..")) {
          return sendJson(res, 400, { error: "Invalid media path" });
        }
        const mediaFile = path.resolve(ROOT_DIR, reqPath);
        if (!mediaFile.startsWith(path.join(ROOT_DIR, "public", "assets")) || !fs.existsSync(mediaFile)) {
          return sendJson(res, 404, { error: "Media not found" });
        }
        const ext = path.extname(mediaFile).toLowerCase();
        const contentType = MIME_TYPES[ext] || "application/octet-stream";
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=604800",
        });
        fs.createReadStream(mediaFile).pipe(res);
        return;
      }

      // Protected List assets
      if (pathname === "/api/assets" && method === "GET") {
        if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
        const assets = listAssetsRecursive(path.join(ROOT_DIR, "public", "assets"), ROOT_DIR);
        return sendJson(res, 200, { assets });
      }

      // Public POST lead (from website forms)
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
        writeJsonAtomic(LEADS_FILE, leads);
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
        return sendJson(res, 201, { ok: true, lead });
      }

      // Protected GET leads
      if (pathname === "/api/leads" && method === "GET") {
        if (!isAuthenticated(req)) return sendJson(res, 401, { error: "กรุณาเข้าสู่ระบบ" });
        return sendJson(res, 200, { leads: readLeads() });
      }

      // Protected PATCH / DELETE lead by id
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
          writeJsonAtomic(LEADS_FILE, leads);
          return sendJson(res, 200, { ok: true, lead: leads[idx] });
        }
        if (method === "DELETE") {
          leads.splice(idx, 1);
          writeJsonAtomic(LEADS_FILE, leads);
          return sendJson(res, 200, { ok: true });
        }
      }

      return sendJson(res, 404, { error: "API endpoint not found" });
    }

    // --- STATIC FILE ROUTES ---
    if (pathname === "/favicon.ico") {
      const pngPath = path.join(ROOT_DIR, "public", "assets", "logo", "tsh-mascot-logo.png");
      if (fs.existsSync(pngPath)) {
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" });
        fs.createReadStream(pngPath).pipe(res);
        return;
      }
      const svgPath = path.join(ROOT_DIR, "public", "favicon.svg");
      if (fs.existsSync(svgPath)) {
        res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=604800" });
        fs.createReadStream(svgPath).pipe(res);
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }
    if (pathname === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" });
      res.end("User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: https://websitetsh.vercel.app/sitemap.xml\n");
      return;
    }
    if (pathname === "/sitemap.xml") {
      const lastmod = new Date().toISOString().slice(0, 10);
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=86400" });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>https://websitetsh.vercel.app/</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`
      );
      return;
    }

    let relPath = pathname;
    if (relPath === "/") relPath = "/index.html";
    else if (relPath === "/admin" || relPath === "/admin/") relPath = "/admin.html";

    // Block direct access to private data/config files
    if (relPath.startsWith("/data/") || relPath === "/server.js") {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    let filePath = path.resolve(ROOT_DIR, "." + relPath);
    if (!filePath.startsWith(ROOT_DIR)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const pubPath = path.resolve(ROOT_DIR, "public", "." + relPath);
      if (pubPath.startsWith(path.join(ROOT_DIR, "public")) && fs.existsSync(pubPath) && !fs.statSync(pubPath).isDirectory()) {
        filePath = pubPath;
      } else {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const isDynamic = ext === ".html" || ext === ".json";
    if (!isDynamic) {
      const stat = fs.statSync(filePath);
      const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
      const lastModified = stat.mtime.toUTCString();
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, {
          "ETag": etag,
          "Last-Modified": lastModified,
          "Cache-Control": "public, max-age=604800",
        });
        res.end();
        return;
      }
      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(500);
          res.end("Server error");
          return;
        }
        res.writeHead(200, {
          "Content-Type": contentType,
          "ETag": etag,
          "Last-Modified": lastModified,
          "Cache-Control": "public, max-age=604800",
        });
        res.end(content);
      });
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(500);
        res.end("Server error");
        return;
      }
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache",
      });
      res.end(content);
    });
  } catch (err) {
    const status = (err && Number(err.statusCode)) || 500;
    if (status >= 500) console.error("Server error:", err);
    if (!res.headersSent) {
      sendJson(res, status, { error: (err && err.message) || "Internal server error" });
    }
  }
});

loadAdminConfig();

server.listen(PORT, HOST, () => {
  console.log(`ISUZU TSH Website + CMS running at:`);
  console.log(`  Website : http://${HOST}:${PORT}/`);
  console.log(`  Admin   : http://${HOST}:${PORT}/admin`);
});
