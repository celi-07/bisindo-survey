// Runs the site with the real backend code on fake Google services, in memory.
// node tools/dev-server.mjs [port]     add --preview to run without a backend
// The researcher password on this local copy is "lokal".
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docs = path.join(root, "docs");

export function loadBackend(password) {
  const sheets = {};
  // Like Google Sheets: text starting with an apostrophe is literal, other text is interpreted.
  const store = (v) => {
    if (typeof v !== "string") return v;
    if (v.startsWith("'")) return v.slice(1);
    if (/^[=+]/.test(v)) return "#FORMULA";
    return v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v;
  };
  const makeSheet = () => {
    const rows = [];
    return {
      rows,
      setFrozenRows() {},
      getLastRow: () => rows.length,
      getRange: (r, c, h = 1, w = 1) => ({
        getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? "")),
        setValues: (values) => values.forEach((line, i) => {
          const row = (rows[r - 1 + i] ??= []);
          line.forEach((v, j) => { row[c - 1 + j] = store(v); });
        }),
        setValue: (v) => { (rows[r - 1] ??= [])[c - 1] = store(v); },
      }),
    };
  };
  const files = [];
  const props = {};
  const folder = { getId: () => "folder", createFile: (blob) => { files.push(blob); return { getUrl: () => `https://drive.example/${files.length}` }; } };
  const context = vm.createContext({
    console,
    SpreadsheetApp: { flush() {}, getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets[n] ?? null, insertSheet: (n) => (sheets[n] = makeSheet()) }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ body: t, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: { createFolder: () => folder, getFolderById: () => folder },
    Utilities: {
      getUuid: () => crypto.randomUUID(), sleep() {},
      DigestAlgorithm: { SHA_256: "sha256" }, Charset: { UTF_8: "utf8" },
      computeDigest: (a, v) => crypto.createHash(a).update(v, "utf8").digest(),
      base64Encode: (b) => Buffer.from(b).toString("base64"), base64Decode: (s) => Buffer.from(s, "base64"),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name }),
    },
  });
  vm.runInContext(fs.readFileSync(path.join(root, "private", "Code-siap-tempel.gs"), "utf8"), context);
  if (password) vm.runInContext(`PRIVATE.adminPassword = ${JSON.stringify(password)}`, context);
  const call = (body) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }).body);
  return { call, sheets, files };
}

const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".mp4": "video/mp4", ".svg": "image/svg+xml" };

function serve(port, preview) {
  const backend = preview ? null : loadBackend("lokal");
  http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (req.method === "POST" && url === "/api" && backend) {
      const parts = [];
      req.on("data", (d) => parts.push(d)).on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(backend.call(JSON.parse(Buffer.concat(parts)))));
      });
      return;
    }
    if (url === "/config.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      return res.end(`window.SURVEY_API = "${preview ? "" : "/api"}";`);
    }
    const file = path.join(docs, url === "/" ? "index.html" : url);
    if (!file.startsWith(docs) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end("404"); }
    const size = fs.statSync(file).size;
    const head = { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const from = range ? Number(range[1]) : 0;
    const to = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (range) head["Content-Range"] = `bytes ${from}-${to}/${size}`;
    res.writeHead(range ? 206 : 200, { ...head, "Content-Length": to - from + 1 });
    fs.createReadStream(file, { start: from, end: to }).pipe(res);
  }).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}${preview ? " (preview)" : ""}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  serve(Number(process.argv.find((a) => /^\d+$/.test(a))) || 8741, process.argv.includes("--preview"));
}
