// node tools/test-backend.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadBackend } from "./dev-server.mjs";

const settings = JSON.parse(fs.readFileSync(new URL("../private/settings.json", import.meta.url)));
const code = settings.accessCodes.find((c) => !c.startsWith("TEST-"));
const { call, sheets } = loadBackend();
const person = { action: "start", code, role: "deaf", name: "=HYPERLINK(1)", city: "Bandung", contact: "+62 812-0000-0000", consent: true, profile: { dialect: "Bandung" } };

assert.match(call({ ...person, code: "SALAH" }).error, /Kode tidak dikenal/);
assert.equal(call({ action: "start", code, contact: person.contact }).needsProfile, true);
assert.match(call({ ...person, consent: false }).error, /persetujuan/);
const { session } = call(person);
const sessionId = session.sessionId;
assert.equal(call({ ...person, contact: "0812 0000 0000", code: code.toLowerCase() }).session.sessionId, sessionId, "0812 and +62812 are the same person");
assert.match(call({ ...person, contact: "089911112222" }).error, /sudah dipakai/);

const rate = (ratings) => call({ action: "rate", sessionId, ratings });
assert.match(rate([{ videoId: 1, verdict: "invalid", reason: " " }]).error, /alasan/);
assert.match(rate([{ videoId: 999, verdict: "valid" }]).error, /Video/);
assert.match(call({ action: "rate", sessionId: "x", ratings: [{ videoId: 1, verdict: "valid" }] }).error, /Sesi/);
rate([{ videoId: 0, verdict: "valid", watchMs: 4000 }, { videoId: 1, verdict: "invalid", reason: "=1+1", watchMs: 5000 }]);
rate([{ videoId: 0, verdict: "invalid", reason: "Salah", watchMs: 1000 }]);
const again = call({ action: "session", sessionId }).session;
assert.equal(again.ratings.length, 2);
assert.equal(again.ratings[0].verdict, "invalid", "last answer wins");
assert.equal(again.ratings[1].reason, "=1+1", "text is never run as a formula");
assert.equal(again.contact, undefined);

assert.match(call({ action: "adminList", password: "x" }).error, /Sandi/);
assert.match(call({ action: "adminExport" }).error, /Sandi/);
const admin = (action, extra) => call({ action, password: settings.adminPassword, ...extra });
call({ ...person, code: settings.accessCodes.find((c) => c.startsWith("TEST-")), name: "Uji" });
let all = admin("adminExport").export;
assert.equal(all.count, 2);
assert.equal(all.responses[0].rater.name, "=HYPERLINK(1)");
assert.equal(all.responses[0].rater.contact, "+62 812-0000-0000");
assert.equal(all.responses[0].verification.review, "menunggu");
assert.equal(all.responses[1].test, true);
assert.equal(admin("adminExport", { approvedOnly: true }).export.count, 0);
admin("adminReview", { sessionId, review: "disetujui", note: "ok" });
assert.equal(admin("adminExport", { approvedOnly: true }).export.count, 1);
rate(Array.from({ length: 120 }, (_, videoId) => ({ videoId, verdict: "valid", watchMs: 3000 })));
all = admin("adminList");
assert.equal(all.responses[0].status, "complete");
assert.equal(all.responses[0].ratings, undefined);
assert.equal(call({ action: "constructor" }).ok, false);
assert.ok(sheets.Nilai.rows.length > 120);
console.log("backend ok");
