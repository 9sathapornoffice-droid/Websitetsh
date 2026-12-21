const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

// 1. Clean & create dist/
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// 2. Copy root HTML pages
for (const htmlFile of ["index.html", "admin.html"]) {
  const src = path.join(ROOT, htmlFile);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required file: ${htmlFile}`);
  }
  fs.copyFileSync(src, path.join(DIST, htmlFile));
}

// 3. Copy public/ -> dist/public/ so ./public/assets/... URLs resolve identically
copyRecursive(path.join(ROOT, "public"), path.join(DIST, "public"));

// 3b. Copy favicon.svg to dist root and emit robots.txt to prevent 404s
const faviconSrc = path.join(ROOT, "public", "favicon.svg");
if (fs.existsSync(faviconSrc)) {
  fs.copyFileSync(faviconSrc, path.join(DIST, "favicon.svg"));
}
fs.writeFileSync(path.join(DIST, "robots.txt"), "User-agent: *\nAllow: /\n", "utf8");

// 4. Copy public site-data JSON files (never admin-config.json, leads.json, or backups/)
fs.mkdirSync(path.join(DIST, "data"), { recursive: true });
for (const dataFile of ["site-data.json", "site-data.default.json"]) {
  const src = path.join(ROOT, "data", dataFile);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(DIST, "data", dataFile));
  }
}

console.log("Built static output in dist/ cleanly (api/ excluded for Vercel Serverless Functions).");
