/**
 * Backend survei BISINDO untuk Google Apps Script, terikat pada satu Google Sheet.
 * Jangan tempel file ini langsung: jalankan `python tools/build.py backend`, lalu
 * tempel private/Code-siap-tempel.gs, yang menambahkan konstanta PRIVATE di atasnya.
 */

const SHEETS = {
  raters: ["Penilai", [
    "sessionId", "sampleId", "code", "test", "role", "name", "city", "contact", "profile",
    "quizScore", "quizTotal", "quizAnswers", "introMethod", "introPrompt", "introUrl",
    "review", "reviewNote", "consentAt", "startedAt",
  ]],
  ratings: ["Nilai", ["sessionId", "videoId", "word", "file", "verdict", "reason", "watchMs", "ratedAt"]],
};
const ROLES = ["deaf", "expert", "both"];
const REVIEWS = ["menunggu", "disetujui", "ditolak"];
const MAX_VIDEO_CHARS = 36 * 1024 * 1024;

function doGet() {
  return reply({ ok: true, service: "bisindo-survey" });
}

function doPost(event) {
  try {
    const body = JSON.parse(event.postData.contents);
    const actions = {
      start, session: resume, quiz, intro, rate,
      adminList, adminReview, adminExport,
    };
    if (!Object.prototype.hasOwnProperty.call(actions, body.action)) fail("Permintaan tidak dikenal.");
    if (body.action.indexOf("admin") === 0) checkPassword(body.password);
    return reply(Object.assign({ ok: true }, actions[body.action](body)));
  } catch (error) {
    if (!error.friendly) console.error(error.stack || error);
    return reply({ ok: false, error: error.friendly ? error.message : "Server bermasalah. Coba lagi." , retry: !error.friendly });
  }
}

function reply(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function fail(message) {
  const error = new Error(message);
  error.friendly = true;
  throw error;
}

function locked(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const result = work();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Sheet ---------- */

function sheet(kind) {
  const [name, columns] = SHEETS[kind];
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let target = book.getSheetByName(name);
  if (!target) {
    target = book.insertSheet(name);
    target.getRange(1, 1, 1, columns.length).setValues([columns]);
    target.setFrozenRows(1);
  }
  return target;
}

function readAll(kind) {
  const columns = SHEETS[kind][1];
  const target = sheet(kind);
  const count = target.getLastRow() - 1;
  if (count < 1) return [];
  return target.getRange(2, 1, count, columns.length).getValues().map((values, index) => {
    const row = { _row: index + 2 };
    columns.forEach((column, at) => { row[column] = values[at]; });
    return row;
  });
}

// The leading apostrophe keeps text as text, so "+62…" stays a phone number
// and nothing a visitor types can run as a formula.
function cell(value) {
  if (typeof value === "number" || typeof value === "boolean") return value;
  return value === null || value === undefined || value === "" ? "" : "'" + value;
}

function append(kind, rows) {
  const columns = SHEETS[kind][1];
  const target = sheet(kind);
  target.getRange(target.getLastRow() + 1, 1, rows.length, columns.length)
    .setValues(rows.map((row) => columns.map((column) => cell(row[column]))));
}

function update(row, changes) {
  const columns = SHEETS.raters[1];
  Object.keys(changes).forEach((column) => {
    sheet("raters").getRange(row._row, columns.indexOf(column) + 1).setValue(cell(changes[column]));
    row[column] = changes[column];
  });
}

function findRater(sessionId) {
  const row = readAll("raters").find((item) => item.sessionId === sessionId && item.sampleId === PRIVATE.sampleId);
  if (!sessionId || !row) fail("Sesi tidak ditemukan. Masuk lagi dengan kode Anda.");
  return row;
}

// Every answer is a new row. The last row for a video is the one that counts.
function ratingsBySession() {
  const result = {};
  readAll("ratings").forEach((row) => {
    const own = result[row.sessionId] = result[row.sessionId] || {};
    own[row.videoId] = {
      videoId: Number(row.videoId), word: row.word, file: row.file, verdict: row.verdict,
      reason: row.reason || null, watchMs: Number(row.watchMs) || 0, ratedAt: row.ratedAt,
    };
  });
  Object.keys(result).forEach((id) => {
    result[id] = Object.keys(result[id]).map((key) => result[id][key]).sort((a, b) => a.videoId - b.videoId);
  });
  return result;
}

/* ---------- Raters ---------- */

function text(value, limit, label, required) {
  const clean = String(value === null || value === undefined ? "" : value).replace(/\s+/g, " ").trim();
  if (required && clean.length < 2) fail("Isi " + label + ".");
  if (clean.length > limit) fail(label + " terlalu panjang.");
  return clean;
}

function contactKey(contact) {
  const value = String(contact).toLowerCase().trim();
  if (value.indexOf("@") >= 0) return value;
  return value.replace(/\D/g, "").replace(/^(62|0)/, "");
}

function publicSession(row, ratings) {
  return {
    sessionId: row.sessionId,
    sampleId: row.sampleId,
    name: row.name,
    quizDone: row.quizScore !== "",
    introDone: row.introMethod !== "",
    ratings: ratings || [],
  };
}

function start(body) {
  const code = text(body.code, 40, "kode peserta", true).toUpperCase();
  if (PRIVATE.codes.map((item) => item.toUpperCase()).indexOf(code) < 0) {
    Utilities.sleep(1200);
    fail("Kode tidak dikenal. Minta kode kepada peneliti.");
  }
  const contact = text(body.contact, 120, "nomor WhatsApp atau email", true);
  if (contact.indexOf("@") < 0 && contact.replace(/\D/g, "").length < 8) fail("Nomor WhatsApp atau email belum lengkap.");
  const test = code.indexOf("TEST-") === 0;

  return locked(() => {
    const used = test ? null : readAll("raters").find((row) => row.code === code && row.sampleId === PRIVATE.sampleId);
    if (used) {
      if (contactKey(used.contact) !== contactKey(contact)) {
        fail("Kode ini sudah dipakai. Isi WhatsApp atau email yang sama seperti sebelumnya.");
      }
      return { session: publicSession(used, ratingsBySession()[used.sessionId]) };
    }
    // Coming back on another phone needs only code and contact; a new person needs the profile.
    if (!body.profile) return { needsProfile: true };
    if (ROLES.indexOf(body.role) < 0) fail("Pilih Tuli, pakar, atau keduanya.");
    if (body.consent !== true) fail("Centang persetujuan dulu.");
    const profile = {};
    ["deafSince", "bisindoSince", "frequency", "dialect", "community", "expertRole", "organization", "proof"]
      .forEach((key) => { profile[key] = text(body.profile[key], 200, key, false); });
    const row = {
      sessionId: Utilities.getUuid(), sampleId: PRIVATE.sampleId, code, test, role: body.role,
      name: text(body.name, 80, "nama", true), city: text(body.city, 80, "kota", true), contact,
      profile: JSON.stringify(profile), quizScore: "", quizTotal: "", quizAnswers: "",
      introMethod: "", introPrompt: "", introUrl: "", review: "menunggu", reviewNote: "",
      consentAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    };
    append("raters", [row]);
    return { session: publicSession(row) };
  });
}

function resume(body) {
  const row = findRater(body.sessionId);
  return { session: publicSession(row, ratingsBySession()[row.sessionId]) };
}

// The score is evidence for the researcher. It never blocks anyone, because
// BISINDO differs between regions, and the rater is not told the score.
function quiz(body) {
  return locked(() => {
    const row = findRater(body.sessionId);
    if (row.quizScore !== "") return {};
    const answers = body.answers || {};
    const ids = Object.keys(PRIVATE.quizKey);
    const detail = ids.map((id) => ({ shown: PRIVATE.quizKey[id], answer: text(answers[id], 40, "jawaban", false) || null }));
    update(row, {
      quizScore: detail.filter((item) => item.answer === item.shown).length,
      quizTotal: ids.length,
      quizAnswers: JSON.stringify(detail),
    });
    return {};
  });
}

function intro(body) {
  const row = findRater(body.sessionId);
  const prompt = text(body.prompt, 200, "petunjuk", false);
  if (body.method === "videocall") {
    locked(() => update(row, { introMethod: "videocall", introPrompt: "", introUrl: "" }));
    return {};
  }
  const mime = String(body.mime || "").split(";")[0];
  const data = String(body.data || "");
  if (!/^video\/[a-z0-9.+-]+$/i.test(mime) || !data) fail("Video belum ada. Rekam lagi.");
  if (data.length > MAX_VIDEO_CHARS) fail("Video terlalu besar. Rekam lebih pendek.");
  const extension = mime === "video/webm" ? "webm" : mime === "video/quicktime" ? "mov" : "mp4";
  const blob = Utilities.newBlob(Utilities.base64Decode(data), mime, row.code + " " + row.name + "." + extension);
  const url = introFolder().createFile(blob).getUrl();
  locked(() => update(row, { introMethod: "video", introPrompt: prompt, introUrl: url }));
  return {};
}

function introFolder() {
  const store = PropertiesService.getScriptProperties();
  const id = store.getProperty("introFolder");
  if (id) return DriveApp.getFolderById(id);
  const folder = DriveApp.createFolder("Survei BISINDO - video perkenalan (rahasia)");
  store.setProperty("introFolder", folder.getId());
  return folder;
}

function rate(body) {
  if (!Array.isArray(body.ratings) || !body.ratings.length || body.ratings.length > 300) fail("Penilaian kosong.");
  const rows = body.ratings.map((item) => {
    const video = PRIVATE.videos[item.videoId];
    if (!Number.isInteger(item.videoId) || !video) fail("Video tidak dikenal.");
    if (item.verdict !== "valid" && item.verdict !== "invalid") fail("Penilaian tidak dikenal.");
    return {
      videoId: item.videoId, word: video[0], file: video[1], verdict: item.verdict,
      reason: item.verdict === "invalid" ? text(item.reason, 1000, "alasan", true) : "",
      watchMs: Math.max(0, Math.min(3600000, Math.round(Number(item.watchMs) || 0))),
      ratedAt: text(item.ratedAt, 40, "waktu", false) || new Date().toISOString(),
    };
  });
  return locked(() => {
    const rater = findRater(body.sessionId);
    append("ratings", rows.map((row) => Object.assign({ sessionId: rater.sessionId }, row)));
    return { saved: rows.length };
  });
}

/* ---------- Researcher ---------- */

function checkPassword(password) {
  const digest = (value) => Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8));
  if (digest(password) === digest(PRIVATE.adminPassword)) return;
  Utilities.sleep(1500);
  fail("Sandi salah.");
}

function responses() {
  const ratings = ratingsBySession();
  return readAll("raters").map((row) => {
    const own = ratings[row.sessionId] || [];
    const times = own.map((item) => item.watchMs).sort((a, b) => a - b);
    return {
      sessionId: row.sessionId,
      sampleId: row.sampleId,
      status: own.length >= PRIVATE.videos.length ? "complete" : "in_progress",
      test: row.test === true,
      startedAt: row.startedAt,
      rater: Object.assign(
        { role: row.role, name: row.name, city: row.city, contact: row.contact },
        JSON.parse(row.profile || "{}")),
      verification: {
        review: row.review, reviewNote: row.reviewNote || null, code: row.code,
        quizScore: row.quizScore === "" ? null : Number(row.quizScore),
        quizTotal: row.quizTotal === "" ? null : Number(row.quizTotal),
        quizAnswers: row.quizAnswers ? JSON.parse(row.quizAnswers) : [],
        introMethod: row.introMethod || null, introPrompt: row.introPrompt || null, introUrl: row.introUrl || null,
        medianWatchMs: times.length ? times[Math.floor(times.length / 2)] : null,
      },
      ratedCount: own.length,
      validCount: own.filter((item) => item.verdict === "valid").length,
      ratings: own,
    };
  });
}

function adminList() {
  return {
    videoCount: PRIVATE.videos.length,
    responses: responses().map((item) => Object.assign(item, { ratings: undefined })),
  };
}

function adminReview(body) {
  if (REVIEWS.indexOf(body.review) < 0) fail("Keputusan tidak dikenal.");
  return locked(() => {
    const row = readAll("raters").find((item) => item.sessionId === body.sessionId);
    if (!row) fail("Penilai tidak ditemukan.");
    update(row, { review: body.review, reviewNote: text(body.note, 500, "catatan", false) });
    return {};
  });
}

function adminExport(body) {
  const rows = responses().filter((item) => !body.approvedOnly || (item.verification.review === "disetujui" && !item.test));
  return {
    export: {
      schemaVersion: 3, exportedAt: new Date().toISOString(), sampleId: PRIVATE.sampleId,
      videoCount: PRIVATE.videos.length, approvedOnly: Boolean(body.approvedOnly),
      count: rows.length, responses: rows,
    },
  };
}
