"use strict";

const $ = (id) => document.getElementById(id);
const ROLE = { deaf: "Tuli", expert: "Pakar", both: "Tuli dan pakar" };
let password = "";

function showError(message) {
  $("error").textContent = message;
  $("error").hidden = !message;
}

async function call(action, data = {}) {
  if (!window.SURVEY_API) throw new Error("Penyimpanan belum disambungkan. Isi alamatnya di config.js.");
  const response = await fetch(window.SURVEY_API, { method: "POST", body: JSON.stringify({ action, password, ...data }) });
  const body = await response.json();
  if (!body.ok) throw new Error(body.error);
  return body;
}

async function attempt(button, work) {
  button.disabled = true;
  showError("");
  try {
    await work();
  } catch (error) {
    showError(error instanceof TypeError ? "Tidak ada sambungan. Coba lagi." : error.message);
    scrollTo(0, 0);
  }
  button.disabled = false;
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function introNode(check) {
  if (check.introMethod === "videocall") return "Minta video call. Hubungi orang ini.";
  if (!check.introUrl) return "Belum ada";
  const box = element("span");
  const link = element("a", "Lihat video");
  link.href = check.introUrl;
  link.target = "_blank";
  link.rel = "noopener";
  box.append(link, ` Harus menunjukkan: ${check.introPrompt}.`);
  return box;
}

function person(row, videoCount) {
  const { rater, verification: check } = row;
  const card = element("article", "", "person");
  const head = element("header");
  head.append(element("h2", rater.name + (row.test ? " (uji coba)" : "")), element("span", `${row.ratedCount} dari ${videoCount} video`, "note"));

  const list = element("dl");
  const add = (label, value) => {
    if (!value) return;
    const cell = element("dd");
    cell.append(value);
    list.append(element("dt", label), cell);
  };
  const join = (...values) => values.filter(Boolean).join(", ");
  add("Peran", ROLE[rater.role]);
  add("Kontak", rater.contact);
  add("Asal", join(rater.city, rater.dialect && `BISINDO ${rater.dialect}`));
  add("Tuli", rater.deafSince);
  add("BISINDO", join(rater.bisindoSince, rater.frequency));
  add("Keahlian", join(rater.expertRole, rater.organization, rater.proof));
  add("Komunitas", rater.community);
  add("Kode", check.code);
  add("Tes isyarat", check.quizScore === null ? "Belum" : `${check.quizScore} dari ${check.quizTotal} cocok`);
  add("Tidak cocok", check.quizAnswers.filter((item) => item.answer !== item.shown)
    .map((item) => `${item.shown} dijawab ${item.answer || "tidak tahu"}`).join("; "));
  add("Perkenalan", introNode(check));
  if (check.medianWatchMs !== null) {
    add("Waktu", `${(check.medianWatchMs / 1000).toFixed(1)} detik per video${check.medianWatchMs < 2000 ? " (terlalu cepat)" : ""}`);
  }
  if (row.ratedCount) add("Jawaban", `${row.validCount} valid, ${row.ratedCount - row.validCount} tidak valid`);

  const decision = element("div", "", "decision");
  [["disetujui", "Setujui"], ["ditolak", "Tolak"], ["menunggu", "Belum diputuskan"]].forEach(([value, label]) => {
    const button = element("button", label);
    button.type = "button";
    button.setAttribute("aria-pressed", check.review === value);
    button.onclick = () => attempt(button, async () => {
      await call("adminReview", { sessionId: row.sessionId, review: value });
      [...decision.children].forEach((other) => other.setAttribute("aria-pressed", other === button));
    });
    decision.append(button);
  });
  card.append(head, list, decision);
  return card;
}

async function load() {
  const result = await call("adminList");
  $("login").hidden = true;
  $("data").hidden = false;
  $("people").replaceChildren(...result.responses.map((row) => person(row, result.videoCount)));
  if (!result.responses.length) $("people").textContent = "Belum ada yang mengisi. Kirim tautan survei dan satu kode untuk setiap orang.";
}

async function exportJson(approvedOnly) {
  const result = await call("adminExport", { approvedOnly });
  const link = element("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(result.export, null, 2)], { type: "application/json" }));
  link.download = `bisindo-${approvedOnly ? "disetujui" : "semua"}-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

$("login").onsubmit = (event) => {
  event.preventDefault();
  password = $("password").value;
  attempt(event.submitter, load);
};
$("exportApproved").onclick = (event) => attempt(event.currentTarget, () => exportJson(true));
$("exportAll").onclick = (event) => attempt(event.currentTarget, () => exportJson(false));
