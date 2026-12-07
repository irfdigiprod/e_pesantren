<script setup>
import { ref, computed, watch } from "vue";
import { Icon } from "@iconify/vue";
import { homecomingApi, BASE_URL } from "@/services/api";
import { generateQrSvgDataUrl } from "@/utils/qrcode";

const props = defineProps({
  show: { type: Boolean, default: false },
  periodId: { type: Number, default: null },
  classesList: { type: Array, default: () => [] },
  roomsList: { type: Array, default: () => [] },
  selectedCardIds: { type: Array, default: () => [] },
});

const emit = defineEmits(["close"]);

const loading = ref(false);
const error = ref("");
const filterClassId = ref("");
const filterRoomId = ref("");
const filterGender = ref("");
const useSelectedOnly = ref(false);

const printPayload = ref({
  period: null,
  institution: {},
  cards: [],
});

const qrMap = ref({});

const letterheadUrl = computed(() => {
  const inst = printPayload.value.institution || {};
  const raw = inst.letterhead_kesantrian || inst.letterhead_image || "";
  if (!raw) return "";
  if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("data:")) {
    return raw;
  }
  return `${BASE_URL}${raw.startsWith("/") ? "" : "/"}${raw}`;
});

const logoUrl = computed(() => {
  const raw = printPayload.value.institution?.institution_logo || "";
  if (!raw) return "";
  if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("data:")) {
    return raw;
  }
  return `${BASE_URL}${raw.startsWith("/") ? "" : "/"}${raw}`;
});

const cardPages = computed(() => {
  const list = printPayload.value.cards || [];
  const pages = [];
  for (let i = 0; i < list.length; i += 2) {
    pages.push(list.slice(i, i + 2));
  }
  return pages;
});

function formatDateId(dateStr) {
  if (!dateStr) return "-";
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

async function fetchPrintData() {
  if (!props.periodId) return;
  loading.value = true;
  error.value = "";
  try {
    const params = {};
    if (useSelectedOnly.value && props.selectedCardIds.length > 0) {
      params.cardIds = props.selectedCardIds.join(",");
    } else {
      if (filterClassId.value) params.classId = filterClassId.value;
      if (filterRoomId.value) params.roomId = filterRoomId.value;
      if (filterGender.value) params.gender = filterGender.value;
    }

    const res = await homecomingApi.getPrintCards(props.periodId, params);
    if (res.success && res.data) {
      printPayload.value = res.data;
      const map = {};
      for (const card of res.data.cards || []) {
        map[card.id] = generateQrSvgDataUrl(card.cardToken, {
          size: 170,
          margin: 2,
          dark: "#1e293b",
          light: "#ffffff",
        });
      }
      qrMap.value = map;
    } else {
      error.value = res.message || "Gagal memuat data kartu";
    }
  } catch (err) {
    error.value = err.message || "Gagal memuat data kartu";
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.show,
  (visible) => {
    if (visible) {
      useSelectedOnly.value = props.selectedCardIds.length > 0;
      fetchPrintData();
    }
  }
);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSingleCardHtml(card) {
  const inst = printPayload.value.institution || {};
  const period = printPayload.value.period || {};
  const qrSrc = qrMap.value[card.id] || "";
  const roomText = card.roomName
    ? `${card.roomName}${card.roomBuilding ? ` (${card.roomBuilding})` : ""}`
    : "-";
  const parentName = card.fatherName || card.motherName || "-";

  const kopHtml = letterheadUrl.value
    ? `<div class="kop-img-wrap"><img src="${escapeHtml(letterheadUrl.value)}" class="kop-img" alt="Kop Surat" /></div>`
    : `<div class="kop-text">
        ${logoUrl.value ? `<img src="${escapeHtml(logoUrl.value)}" class="kop-logo" alt="Logo" />` : ""}
        <div class="kop-titles">
          <div class="kop-foundation">${escapeHtml(inst.foundation_name || "YAYASAN PONDOK PESANTREN")}</div>
          <div class="kop-inst">${escapeHtml(inst.institution_name || "PONDOK PESANTREN")}</div>
          <div class="kop-addr">${escapeHtml(inst.institution_address || "")}</div>
        </div>
      </div>`;

  return `
    <div class="a5-card">
      <div class="card-top">
        ${kopHtml}
      </div>
      <div class="card-banner">
        <div>
          <div class="banner-title">KARTU PERPULANGAN &amp; KEDATANGAN SANTRI</div>
          <div class="banner-sub">${escapeHtml(period.name || "")}</div>
        </div>
        <div class="card-no">${escapeHtml(card.cardNumber)}</div>
      </div>

      <div class="card-body">
        <div class="info-col">
          <table class="info-table">
            <tr>
              <td class="lbl">Nama Santri</td>
              <td class="sep">:</td>
              <td class="val strong">${escapeHtml(card.studentName)}</td>
            </tr>
            <tr>
              <td class="lbl">NIS Santri</td>
              <td class="sep">:</td>
              <td class="val">${escapeHtml(card.nisSantri || card.nis || "-")}</td>
            </tr>
            <tr>
              <td class="lbl">Kelas</td>
              <td class="sep">:</td>
              <td class="val">${escapeHtml(card.className || "-")}</td>
            </tr>
            <tr>
              <td class="lbl">Kamar / Asrama</td>
              <td class="sep">:</td>
              <td class="val">${escapeHtml(roomText)}</td>
            </tr>
            <tr>
              <td class="lbl">Wali Santri</td>
              <td class="sep">:</td>
              <td class="val">${escapeHtml(parentName)}${card.parentPhone ? ` (${escapeHtml(card.parentPhone)})` : ""}</td>
            </tr>
          </table>

          <div class="schedule-box">
            <div class="sched-item">
              <div class="sched-label">JADWAL PULANG</div>
              <div class="sched-value">${escapeHtml(formatDateId(period.departureDate))} (${escapeHtml(period.departureTime || "08:00")} WIB)</div>
            </div>
            <div class="sched-item">
              <div class="sched-label">BATAS KEMBALI</div>
              <div class="sched-value">${escapeHtml(formatDateId(period.returnDeadlineDate))} (${escapeHtml(period.returnDeadlineTime || "17:00")} WIB)</div>
            </div>
          </div>

          <div class="guide-box">
            <strong>Petunjuk:</strong>
            <ol>
              <li>Tunjukkan kartu ini kepada petugas Kesantrian saat pulang dan saat kembali ke pondok.</li>
              <li>Simpan kartu ini dengan baik dan wajib dibawa saat kembali ke pondok.</li>
            </ol>
          </div>
        </div>

        <div class="qr-col">
          <div class="qr-frame">
            <img src="${qrSrc}" class="qr-img" alt="QR ${escapeHtml(card.cardToken)}" />
            <div class="qr-code-text">${escapeHtml(card.cardToken)}</div>
          </div>
          <div class="sign-boxes">
            <div class="sign-box">
              <div class="sign-title">Paraf Pulang</div>
              <div class="sign-space"></div>
            </div>
            <div class="sign-box">
              <div class="sign-title">Paraf Kembali</div>
              <div class="sign-space"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function handlePrint() {
  if (!cardPages.value.length) return;
  const win = window.open("", "_blank", "width=900,height=1100");
  if (!win) {
    alert("Popup diblokir browser. Izinkan popup untuk mencetak kartu.");
    return;
  }

  const pagesHtml = cardPages.value
    .map((pair, idx) => {
      const first = buildSingleCardHtml(pair[0]);
      const second = pair[1] ? buildSingleCardHtml(pair[1]) : `<div class="a5-empty"></div>`;
      return `
        <div class="a4-sheet ${idx < cardPages.value.length - 1 ? "page-break" : ""}">
          ${first}
          <div class="cut-line"><span>Gunting di sini</span></div>
          ${second}
        </div>
      `;
    })
    .join("");

  const html = `<!DOCTYPE html>
  <html lang="id">
  <head>
    <meta charset="UTF-8" />
    <title>Kartu Perpulangan — ${escapeHtml(printPayload.value.period?.name || "")}</title>
    <style>
      @page {
        size: A4 portrait;
        margin: 6mm;
      }
      * {
        box-sizing: border-box;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body {
        margin: 0;
        padding: 0;
        font-family: "Segoe UI", Arial, Helvetica, sans-serif;
        color: #1e293b;
        background: #ffffff;
      }
      .a4-sheet {
        width: 198mm;
        height: 285mm;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }
      .page-break {
        page-break-after: always;
        break-after: page;
      }
      .cut-line {
        height: 6mm;
        display: flex;
        align-items: center;
        justify-content: center;
        border-top: 1px dashed #cbd5e1;
        margin: 1mm 0;
        position: relative;
      }
      .cut-line span {
        background: #ffffff;
        padding: 0 10px;
        font-size: 7pt;
        color: #94a3b8;
        letter-spacing: 0.4px;
        transform: translateY(-50%);
        position: absolute;
        top: 0;
      }
      .a5-card {
        width: 100%;
        height: 138mm;
        border: 1.5px solid #334155;
        border-radius: 6px;
        padding: 4.5mm 5.5mm;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        background: #ffffff;
      }
      .a5-empty {
        width: 100%;
        height: 138mm;
      }
      .card-top {
        margin-bottom: 2.5mm;
      }
      .kop-img-wrap {
        width: 100%;
        text-align: center;
      }
      .kop-img {
        max-height: 20mm;
        max-width: 100%;
        object-fit: contain;
      }
      .kop-text {
        display: flex;
        align-items: center;
        gap: 10px;
        padding-bottom: 2mm;
        border-bottom: 1.5px solid #602515;
      }
      .kop-logo {
        width: 14mm;
        height: 14mm;
        object-fit: contain;
      }
      .kop-titles {
        flex: 1;
        text-align: center;
      }
      .kop-foundation {
        font-size: 8pt;
        font-weight: 600;
        color: #64748b;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .kop-inst {
        font-size: 12pt;
        font-weight: 800;
        color: #1e293b;
        text-transform: uppercase;
      }
      .kop-addr {
        font-size: 7.5pt;
        color: #64748b;
      }
      .card-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        background: #602515;
        color: #ffffff;
        padding: 2.2mm 3.5mm;
        border-radius: 4px;
        margin-bottom: 3mm;
      }
      .banner-title {
        font-size: 9.5pt;
        font-weight: 800;
        letter-spacing: 0.3px;
      }
      .banner-sub {
        font-size: 7.5pt;
        color: #f1e3df;
      }
      .card-no {
        font-family: Consolas, monospace;
        font-size: 8.5pt;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.25);
        padding: 1mm 2.5mm;
        border-radius: 3px;
      }
      .card-body {
        display: flex;
        gap: 4.5mm;
        flex: 1;
        min-height: 0;
      }
      .info-col {
        flex: 1;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }
      .info-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 9pt;
      }
      .info-table td {
        padding: 0.9mm 0;
        vertical-align: top;
      }
      .info-table .lbl {
        width: 28mm;
        color: #64748b;
        font-weight: 600;
      }
      .info-table .sep {
        width: 3mm;
        color: #64748b;
      }
      .info-table .val {
        color: #0f172a;
      }
      .info-table .val.strong {
        font-size: 10.5pt;
        font-weight: 800;
        text-transform: uppercase;
      }
      .schedule-box {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 2.5mm;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 4px;
        padding: 2mm 2.5mm;
        margin: 2mm 0;
      }
      .sched-label {
        font-size: 6.5pt;
        font-weight: 800;
        color: #64748b;
        letter-spacing: 0.4px;
      }
      .sched-value {
        font-size: 7.8pt;
        font-weight: 700;
        color: #0f172a;
        margin-top: 0.5mm;
      }
      .guide-box {
        font-size: 7.2pt;
        color: #475569;
        background: #fafaf9;
        border: 1px solid #e7e5e4;
        border-radius: 4px;
        padding: 1.8mm 2.5mm;
        line-height: 1.38;
      }
      .guide-box ol {
        margin: 0.8mm 0 0 0;
        padding-left: 3.8mm;
      }
      .guide-box li {
        margin-bottom: 0.3mm;
      }
      .qr-col {
        width: 48mm;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: center;
      }
      .qr-frame {
        width: 100%;
        border: 1.5px solid #cbd5e1;
        border-radius: 6px;
        padding: 2.5mm;
        text-align: center;
        background: #ffffff;
      }
      .qr-img {
        width: 39mm;
        height: 39mm;
        display: block;
        margin: 0 auto;
      }
      .qr-code-text {
        font-family: Consolas, monospace;
        font-size: 8.5pt;
        font-weight: 700;
        color: #1e293b;
        margin-top: 1.2mm;
        letter-spacing: 0.5px;
      }
      .sign-boxes {
        width: 100%;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 2mm;
        margin-top: 2mm;
      }
      .sign-box {
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        text-align: center;
        padding: 1mm;
      }
      .sign-title {
        font-size: 6.5pt;
        font-weight: 700;
        color: #64748b;
        border-bottom: 1px dotted #cbd5e1;
        padding-bottom: 0.6mm;
      }
      .sign-space {
        height: 9mm;
      }
    </style>
  </head>
  <body>
    ${pagesHtml}
    <script>
      window.onload = function() {
        setTimeout(function() { window.print(); }, 250);
      };
    <\/script>
  </body>
  </html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
</script>

<template>
  <div
    v-if="show"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
  >
    <div
      class="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200"
    >
      <!-- Header -->
      <div
        class="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/70"
      >
        <div>
          <h3 class="text-base font-bold text-slate-800 flex items-center gap-2">
            <Icon icon="solar:printer-minimalistic-bold-duotone" class="w-5 h-5 text-[#602515]" />
            Cetak Kartu Perpulangan
          </h3>
          <p class="text-xs text-slate-500 mt-0.5">
            Format setengah A4 (2 kartu per lembar A4) siap cetak dan potong.
          </p>
        </div>
        <button
          @click="emit('close')"
          class="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 transition"
        >
          <Icon icon="solar:close-circle-bold" class="w-6 h-6" />
        </button>
      </div>

      <!-- Filter Bar -->
      <div
        class="px-6 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2.5 bg-white"
      >
        <label
          v-if="selectedCardIds.length > 0"
          class="flex items-center gap-2 text-xs font-semibold text-[#602515] bg-[#602515]/5 px-3 py-2 rounded-xl border border-[#602515]/20 cursor-pointer"
        >
          <input
            type="checkbox"
            v-model="useSelectedOnly"
            @change="fetchPrintData"
            class="rounded text-[#602515]"
          />
          Hanya {{ selectedCardIds.length }} santri terpilih
        </label>

        <template v-if="!useSelectedOnly">
          <select
            v-model="filterClassId"
            @change="fetchPrintData"
            class="px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-white text-slate-700"
          >
            <option value="">Semua Kelas</option>
            <option v-for="cls in classesList" :key="cls.id" :value="cls.id">
              {{ cls.name }}
            </option>
          </select>

          <select
            v-model="filterRoomId"
            @change="fetchPrintData"
            class="px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-white text-slate-700"
          >
            <option value="">Semua Kamar</option>
            <option v-for="rm in roomsList" :key="rm.id" :value="rm.id">
              {{ rm.name }}
            </option>
          </select>

          <select
            v-model="filterGender"
            @change="fetchPrintData"
            class="px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-white text-slate-700"
          >
            <option value="">Putra &amp; Putri</option>
            <option value="male">Putra</option>
            <option value="female">Putri</option>
          </select>
        </template>

        <div class="ml-auto flex items-center gap-3">
          <span class="text-xs font-medium text-slate-500">
            {{ printPayload.cards.length }} kartu • {{ cardPages.length }} lembar A4
          </span>
          <button
            @click="handlePrint"
            :disabled="loading || printPayload.cards.length === 0"
            class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#602515] hover:bg-[#7c321f] disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
          >
            <Icon icon="solar:printer-bold" class="w-4 h-4" />
            Cetak Kartu
          </button>
        </div>
      </div>

      <!-- Preview Area -->
      <div class="flex-1 overflow-y-auto p-6 bg-slate-100/90">
        <div v-if="loading" class="flex flex-col items-center justify-center py-16 text-slate-500">
          <Icon icon="svg-spinners:ring-resize" class="w-8 h-8 text-[#602515] mb-3" />
          <p class="text-sm">Menyiapkan kartu...</p>
        </div>

        <div
          v-else-if="error"
          class="p-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-sm"
        >
          {{ error }}
        </div>

        <div
          v-else-if="printPayload.cards.length === 0"
          class="text-center py-16 text-slate-500 text-sm"
        >
          Tidak ada kartu santri yang sesuai dengan filter.
        </div>

        <div v-else class="space-y-6 max-w-3xl mx-auto">
          <div
            v-for="(pair, pageIdx) in cardPages"
            :key="pageIdx"
            class="bg-white rounded-xl shadow-sm p-5 border border-slate-200 space-y-4"
          >
            <div class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Halaman {{ pageIdx + 1 }}
            </div>

            <template v-for="(card, cIdx) in pair" :key="card.id">
              <div class="border border-slate-700 rounded-lg p-4 bg-white text-slate-900">
                <!-- Kop -->
                <div class="mb-2.5">
                  <img
                    v-if="letterheadUrl"
                    :src="letterheadUrl"
                    alt="Kop Surat"
                    class="max-h-14 mx-auto object-contain"
                  />
                  <div
                    v-else
                    class="flex items-center justify-center gap-3 pb-2 border-b-2 border-[#602515] text-center"
                  >
                    <img
                      v-if="logoUrl"
                      :src="logoUrl"
                      alt="Logo"
                      class="w-10 h-10 object-contain"
                    />
                    <div>
                      <div class="text-[10px] font-semibold uppercase text-slate-500">
                        {{ printPayload.institution?.foundation_name || "YAYASAN PONDOK PESANTREN" }}
                      </div>
                      <div class="text-sm font-extrabold uppercase text-slate-900">
                        {{ printPayload.institution?.institution_name || "PONDOK PESANTREN" }}
                      </div>
                      <div v-if="printPayload.institution?.institution_address" class="text-[10px] text-slate-500">
                        {{ printPayload.institution?.institution_address }}
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Banner -->
                <div
                  class="flex items-center justify-between bg-[#602515] text-white px-3 py-1.5 rounded mb-3"
                >
                  <div>
                    <div class="text-xs font-extrabold tracking-wide">
                      KARTU PERPULANGAN &amp; KEDATANGAN SANTRI
                    </div>
                    <div class="text-[11px] text-white/80">
                      {{ printPayload.period?.name }}
                    </div>
                  </div>
                  <span
                    class="font-mono text-xs font-bold bg-white/15 border border-white/25 px-2 py-0.5 rounded"
                  >
                    {{ card.cardNumber }}
                  </span>
                </div>

                <!-- Body -->
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
                  <div class="sm:col-span-2 space-y-2 text-xs">
                    <div class="grid grid-cols-3 gap-y-1">
                      <span class="text-slate-500 font-medium">Nama Santri</span>
                      <span class="col-span-2 font-extrabold text-sm uppercase">
                        : {{ card.studentName }}
                      </span>
                      <span class="text-slate-500 font-medium">NIS Santri</span>
                      <span class="col-span-2">
                        : {{ card.nisSantri || card.nis || "-" }}
                      </span>
                      <span class="text-slate-500 font-medium">Kelas</span>
                      <span class="col-span-2">: {{ card.className || "-" }}</span>
                      <span class="text-slate-500 font-medium">Kamar</span>
                      <span class="col-span-2">
                        : {{ card.roomName || "-" }}{{ card.roomBuilding ? ` (${card.roomBuilding})` : "" }}
                      </span>
                      <span class="text-slate-500 font-medium">Wali Santri</span>
                      <span class="col-span-2">
                        : {{ card.fatherName || card.motherName || "-" }}
                      </span>
                    </div>

                    <div
                      class="grid grid-cols-2 gap-2 bg-slate-50 border border-slate-200 rounded p-2 text-[11px]"
                    >
                      <div>
                        <div class="text-[9px] font-bold text-slate-500 uppercase">Jadwal Pulang</div>
                        <div class="font-bold">
                          {{ formatDateId(printPayload.period?.departureDate) }}
                          ({{ printPayload.period?.departureTime || "08:00" }})
                        </div>
                      </div>
                      <div>
                        <div class="text-[9px] font-bold text-slate-500 uppercase">Batas Kembali</div>
                        <div class="font-bold">
                          {{ formatDateId(printPayload.period?.returnDeadlineDate) }}
                          ({{ printPayload.period?.returnDeadlineTime || "17:00" }})
                        </div>
                      </div>
                    </div>

                    <div
                      class="bg-stone-50 border border-stone-200 rounded p-2 text-[10px] text-slate-600 leading-relaxed"
                    >
                      <strong>Petunjuk:</strong> Tunjukkan kartu ini kepada petugas Kesantrian saat pulang dan saat kembali ke pondok. Simpan kartu ini dengan baik dan wajib dibawa kembali.
                    </div>
                  </div>

                  <!-- QR Column -->
                  <div class="flex flex-col items-center">
                    <div class="border border-slate-300 rounded-lg p-2 bg-white text-center">
                      <img
                        :src="qrMap[card.id]"
                        :alt="card.cardToken"
                        class="w-32 h-32 mx-auto"
                      />
                      <div class="font-mono text-xs font-bold text-slate-800 mt-1">
                        {{ card.cardToken }}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div
                v-if="cIdx === 0 && pair.length === 2"
                class="flex items-center gap-2 text-[11px] text-slate-400"
              >
                <div class="flex-1 border-t border-dashed border-slate-300"></div>
                <span>Gunting di sini</span>
                <div class="flex-1 border-t border-dashed border-slate-300"></div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
