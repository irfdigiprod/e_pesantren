<script setup>
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from "vue";
import { useRoute } from "vue-router";
import { Icon } from "@iconify/vue";
import Swal from "sweetalert2";
import {
  homecomingApi,
  academicApi,
  academicSettingsApi,
  roomsApi,
  uploadApi,
  BASE_URL,
} from "@/services/api";
import HomecomingCardPrintModal from "@/components/homecoming/HomecomingCardPrintModal.vue";

const route = useRoute();

const capabilities = ref({
  role: "",
  canManageKesantrian: false,
  canManageFinance: false,
  hasAnyAccess: false,
});
const activeTab = ref("scan");

const loadingInit = ref(true);
const periods = ref([]);
const selectedPeriodId = ref(null);
const classesList = ref([]);
const roomsList = ref([]);
const academicPeriodsList = ref([]);
const activeAcademicPeriod = ref(null);

const filterPeriodYear = ref("");
const filterPeriodSemester = ref("");
const filterPeriodGender = ref("");

const academicYearOptions = computed(() => {
  const set = new Set();
  for (const ap of academicPeriodsList.value) {
    const val = typeof ap === "string" ? ap : ap?.academicYear || ap?.year;
    if (val) set.add(val);
  }
  for (const p of periods.value) {
    if (p.academicYear) set.add(p.academicYear);
  }
  return Array.from(set);
});

function parseSemesterNumber(val) {
  if (val === 1 || val === "1" || String(val).toLowerCase() === "ganjil") return 1;
  if (val === 2 || val === "2" || String(val).toLowerCase() === "genap") return 2;
  return 1;
}

function normalizeYear(y) {
  return String(y || "").replace(/-/g, "/").trim();
}

const filteredPeriods = computed(() => {
  return periods.value.filter((p) => {
    if (filterPeriodYear.value && p.academicYear) {
      if (normalizeYear(p.academicYear) !== normalizeYear(filterPeriodYear.value)) {
        return false;
      }
    } else if (filterPeriodYear.value && !p.academicYear) {
      return false;
    }
    if (filterPeriodSemester.value && Number(p.semester) !== Number(filterPeriodSemester.value)) {
      return false;
    }
    if (filterPeriodGender.value && p.gender !== filterPeriodGender.value) {
      return false;
    }
    return true;
  });
});

const selectedPeriod = computed(
  () => periods.value.find((p) => p.id === selectedPeriodId.value) || null
);

const loadingCards = ref(false);
const cards = ref([]);
const summary = ref({
  total: 0,
  green: 0,
  red: 0,
  departed: 0,
  pendingDeparture: 0,
  admitted: 0,
  waitingFinance: 0,
  pendingArrival: 0,
  lateCount: 0,
});

const searchQuery = ref("");
const filterClassId = ref("");
const filterRoomId = ref("");
const filterGender = ref("");
const filterFinanceStatus = ref("");
const filterDepartureStatus = ref("");
const filterArrivalStatus = ref("");
const selectedCardIds = ref([]);

const logs = ref([]);
const loadingLogs = ref(false);

const scanMode = ref("departure");
const scanCodeInput = ref("");
const scanInputRef = ref(null);
const scanning = ref(false);
const lastScanResult = ref(null);
const lastScanError = ref("");
const recentScans = ref([]);

const cameraActive = ref(false);
const cameraError = ref("");
const videoRef = ref(null);
let mediaStream = null;
let scanLoopId = null;
let lastCameraCode = "";
let lastCameraScanAt = 0;

const financeScanInput = ref("");
const financeScanLoading = ref(false);
const financeScannedCard = ref(null);
const financeScanNote = ref("");
const financeScanError = ref("");
const updatingCardIds = ref(new Set());

const showBulkModal = ref(false);
const bulkFinanceStatus = ref("red");
const bulkNisText = ref("");
const bulkNote = ref("");
const bulkSubmitting = ref(false);

const showPeriodModal = ref(false);
const periodSubmitting = ref(false);
const periodForm = ref({
  name: "",
  description: "",
  gender: "all",
  academicYear: "",
  semester: 1,
  departureDate: "",
  departureTime: "08:00",
  returnDeadlineDate: "",
  returnDeadlineTime: "17:00",
  status: "active",
});

const showPrintModal = ref(false);

// Kop Surat Modal
const showKopModal = ref(false);
const kopUploading = ref(false);
const kopSettings = ref({
  kepulanganLogo: "",
  kesantrianLogo: "",
  academicLogo: "",
  activeLogo: "",
  source: "none",
});

function playBeep(type) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (type === "green") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.16, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
      osc.start();
      osc.stop(ctx.currentTime + 0.24);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(260, ctx.currentTime);
      osc.frequency.setValueAtTime(200, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.34);
      osc.start();
      osc.stop(ctx.currentTime + 0.34);
    }
  } catch {
    // Ignore audio errors
  }
}

function formatDateTime(val) {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateShort(dateStr) {
  if (!dateStr) return "-";
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function actionLabel(action) {
  const map = {
    finance_status_changed: "Perubahan Status Keuangan",
    scan_departure_green: "Scan Pulang — Hijau",
    scan_departure_red: "Scan Pulang — Merah",
    scan_arrival_green: "Scan Kembali — Masuk Asrama",
    scan_arrival_red: "Scan Kembali — Ke Keuangan",
  };
  return map[action] || action;
}

async function init() {
  loadingInit.value = true;
  try {
    const capRes = await homecomingApi.getCapabilities();
    if (capRes.success && capRes.data) {
      capabilities.value = capRes.data;
    }

    const routeDefaultTab = route.meta?.defaultTab;
    if (routeDefaultTab === "finance" && capabilities.value.canManageFinance) {
      activeTab.value = "finance";
    } else if (capabilities.value.canManageKesantrian) {
      activeTab.value = "scan";
    } else if (capabilities.value.canManageFinance) {
      activeTab.value = "finance";
    }

    if (!capabilities.value.hasAnyAccess) {
      loadingInit.value = false;
      return;
    }

    const [pRes, cRes, rRes, apRes, activeApRes] = await Promise.all([
      homecomingApi.getPeriods(),
      academicApi.getClasses().catch(() => ({ data: [] })),
      roomsApi.getAll().catch(() => ({ data: [] })),
      academicSettingsApi.getAcademicYears().catch(() => ({ data: [] })),
      academicSettingsApi.getActive().catch(() => ({ data: null })),
    ]);

    periods.value = pRes.data || [];
    classesList.value = cRes.data || [];
    roomsList.value = rRes.data || [];
    academicPeriodsList.value = apRes.data || [];
    activeAcademicPeriod.value = activeApRes.data || null;

    if (activeAcademicPeriod.value?.academicYear) {
      const hasMatchingYear = periods.value.some(
        (p) =>
          p.academicYear &&
          normalizeYear(p.academicYear) ===
            normalizeYear(activeAcademicPeriod.value.academicYear)
      );
      if (hasMatchingYear) {
        filterPeriodYear.value = activeAcademicPeriod.value.academicYear;
        const activeSem = parseSemesterNumber(activeAcademicPeriod.value.semester);
        if (periods.value.some((p) => Number(p.semester) === activeSem)) {
          filterPeriodSemester.value = String(activeSem);
        }
      }
    }

    if (filteredPeriods.value.length > 0) {
      const active =
        filteredPeriods.value.find((p) => p.status === "active") ||
        filteredPeriods.value[0];
      selectedPeriodId.value = active.id;
      await Promise.all([loadCards(), loadLogs()]);
    }
  } catch (err) {
    console.error("Init homecoming error:", err);
  } finally {
    loadingInit.value = false;
    focusScanInput();
  }
}

async function loadPeriods(keepSelection = true) {
  const res = await homecomingApi.getPeriods();
  periods.value = res.data || [];
  if (!keepSelection || !periods.value.some((p) => p.id === selectedPeriodId.value)) {
    const active = periods.value.find((p) => p.status === "active") || periods.value[0];
    selectedPeriodId.value = active ? active.id : null;
  }
}

async function loadCards() {
  if (!selectedPeriodId.value) {
    cards.value = [];
    return;
  }
  loadingCards.value = true;
  try {
    const res = await homecomingApi.getCards(selectedPeriodId.value, {
      search: searchQuery.value.trim(),
      classId: filterClassId.value,
      roomId: filterRoomId.value,
      gender: filterGender.value,
      financeStatus: filterFinanceStatus.value,
      departureStatus: filterDepartureStatus.value,
      arrivalStatus: filterArrivalStatus.value,
    });
    if (res.success) {
      cards.value = res.data || [];
      if (res.summary) summary.value = res.summary;
    }
  } catch (err) {
    console.error("Load cards error:", err);
  } finally {
    loadingCards.value = false;
  }
}

async function loadLogs() {
  if (!selectedPeriodId.value) {
    logs.value = [];
    return;
  }
  loadingLogs.value = true;
  try {
    const res = await homecomingApi.getLogs(selectedPeriodId.value, 120);
    if (res.success) {
      logs.value = res.data || [];
    }
  } catch (err) {
    console.error("Load logs error:", err);
  } finally {
    loadingLogs.value = false;
  }
}

watch(filteredPeriods, (list) => {
  if (list.length === 0) {
    selectedPeriodId.value = null;
    cards.value = [];
    return;
  }
  if (!list.some((p) => p.id === selectedPeriodId.value)) {
    const active = list.find((p) => p.status === "active") || list[0];
    selectedPeriodId.value = active.id;
  }
});

watch(selectedPeriodId, () => {
  selectedCardIds.value = [];
  lastScanResult.value = null;
  financeScannedCard.value = null;
  if (selectedPeriodId.value) {
    loadCards();
    loadLogs();
  }
});

watch(
  () => route.path,
  () => {
    if (route.meta?.defaultTab === "finance" && capabilities.value.canManageFinance) {
      activeTab.value = "finance";
    } else if (route.meta?.defaultTab === "scan" && capabilities.value.canManageKesantrian) {
      activeTab.value = "scan";
      focusScanInput();
    }
  }
);

let searchTimer = null;
function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    loadCards();
  }, 250);
}

function focusScanInput() {
  nextTick(() => {
    if (activeTab.value === "scan" && scanInputRef.value) {
      scanInputRef.value.focus();
    }
  });
}

function openCreatePeriodModal() {
  const today = new Date();
  const nextWeek = new Date(today.getTime() + 7 * 86400000);
  const toIso = (d) => d.toISOString().slice(0, 10);
  periodForm.value = {
    name: "",
    description: "",
    gender: "all",
    academicYear: activeAcademicPeriod.value?.academicYear || "",
    semester: parseSemesterNumber(activeAcademicPeriod.value?.semester),
    departureDate: toIso(today),
    departureTime: "08:00",
    returnDeadlineDate: toIso(nextWeek),
    returnDeadlineTime: "17:00",
    status: "active",
  };
  showPeriodModal.value = true;
}

function resolveKopUrl(path) {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://") || path.startsWith("data:")) {
    return path;
  }
  const origin = BASE_URL || window.location.origin;
  if (path.startsWith("/api/")) return `${origin}${path}`;
  if (path.startsWith("/uploads/")) return `${origin}/api${path}`;
  if (path.startsWith("uploads/")) return `${origin}/api/${path}`;
  return `${origin}/api/uploads/${path.replace(/^\/+/, "")}`;
}

async function openKopModal() {
  showKopModal.value = true;
  try {
    const res = await homecomingApi.getKopSettings();
    if (res.success && res.data) {
      kopSettings.value = res.data;
    }
  } catch (err) {
    console.warn("Load kop settings warning:", err);
  }
}

async function handleKopUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    Swal.fire("Ukuran Terlalu Besar", "Ukuran maksimal file gambar adalah 5MB.", "warning");
    return;
  }
  kopUploading.value = true;
  try {
    const upRes = await uploadApi.upload(file);
    const filePath = upRes?.data?.filePath || upRes?.data?.url || upRes?.filePath;
    if (!upRes.success || !filePath) {
      throw new Error(upRes.message || "Gagal mengunggah gambar");
    }
    await homecomingApi.updateKopSettings(filePath);
    await openKopModal();
    Swal.fire({
      icon: "success",
      title: "Kop Surat Diperbarui",
      text: "Gambar kop surat baru siap digunakan pada kartu kepulangan.",
      timer: 2000,
      showConfirmButton: false,
    });
  } catch (err) {
    Swal.fire("Gagal Upload", err.message || "Gagal mengupload gambar kop surat.", "error");
  } finally {
    kopUploading.value = false;
    e.target.value = "";
  }
}

async function applyKopPath(path, label) {
  kopUploading.value = true;
  try {
    await homecomingApi.updateKopSettings(path);
    await openKopModal();
    Swal.fire({
      icon: "success",
      title: "Kop Surat Dipilih",
      text: `Kartu kepulangan sekarang menggunakan ${label}.`,
      timer: 1800,
      showConfirmButton: false,
    });
  } catch (err) {
    Swal.fire("Gagal", err.message || "Gagal menyimpan pilihan kop surat.", "error");
  } finally {
    kopUploading.value = false;
  }
}

async function submitCreatePeriod() {
  if (!periodForm.value.name.trim()) {
    Swal.fire("Data Belum Lengkap", "Nama periode wajib diisi.", "warning");
    return;
  }
  periodSubmitting.value = true;
  try {
    const res = await homecomingApi.createPeriod(periodForm.value);
    if (res.success && res.data) {
      showPeriodModal.value = false;
      await loadPeriods(false);
      selectedPeriodId.value = res.data.id;
      await Promise.all([loadCards(), loadLogs()]);
      Swal.fire({
        icon: "success",
        title: "Periode Tersimpan",
        text: res.message,
        timer: 2200,
        showConfirmButton: false,
      });
    }
  } catch (err) {
    Swal.fire("Gagal", err.message || "Gagal membuat periode.", "error");
  } finally {
    periodSubmitting.value = false;
  }
}

const deletingPeriod = ref(false);
const showDeletePeriodModal = ref(false);

function openDeletePeriodModal() {
  if (!selectedPeriod.value || deletingPeriod.value) return;
  showDeletePeriodModal.value = true;
}

async function confirmDeletePeriod() {
  if (!selectedPeriod.value || deletingPeriod.value) return;
  const target = selectedPeriod.value;

  deletingPeriod.value = true;
  try {
    const res = await homecomingApi.deletePeriod(target.id);
    if (res.success) {
      showDeletePeriodModal.value = false;
      await loadPeriods(false);
      if (selectedPeriodId.value) {
        await Promise.all([loadCards(), loadLogs()]);
      } else {
        cards.value = [];
        logs.value = [];
      }
      Swal.fire({
        icon: "success",
        title: "Periode Dihapus",
        text: res.message || "Periode berhasil dihapus.",
        timer: 2000,
        showConfirmButton: false,
      });
    }
  } catch (err) {
    Swal.fire("Gagal", err.message || "Gagal menghapus periode.", "error");
  } finally {
    deletingPeriod.value = false;
  }
}

async function handleSyncStudents() {
  if (!selectedPeriodId.value) return;
  try {
    const res = await homecomingApi.syncStudents(selectedPeriodId.value);
    if (res.success) {
      await loadCards();
      await loadPeriods(true);
      Swal.fire({
        icon: "success",
        title: "Sinkronisasi Selesai",
        text: res.message,
        timer: 2000,
        showConfirmButton: false,
      });
    }
  } catch (err) {
    Swal.fire("Gagal", err.message || "Gagal menyinkronkan data santri.", "error");
  }
}

async function submitKesantrianScan(explicitCode = null) {
  const code = String(explicitCode ?? scanCodeInput.value).trim();
  if (!code || scanning.value) return;

  scanning.value = true;
  lastScanError.value = "";
  try {
    const res = await homecomingApi.processScan(code, {
      mode: scanMode.value,
      periodId: selectedPeriodId.value,
    });
    if (res.success && res.data) {
      lastScanResult.value = res.data;
      playBeep(res.data.color);
      recentScans.value.unshift({
        ...res.data,
        scannedAt: new Date(),
      });
      if (recentScans.value.length > 12) recentScans.value.pop();
      scanCodeInput.value = "";
      loadCards();
      loadLogs();
    }
  } catch (err) {
    lastScanResult.value = null;
    lastScanError.value = err.message || "Kartu atau NIS tidak ditemukan.";
    playBeep("red");
  } finally {
    scanning.value = false;
    focusScanInput();
  }
}

async function startCamera() {
  cameraError.value = "";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraError.value =
      "Perangkat tidak mendukung akses kamera. Silakan gunakan pemindai QR atau ketik NIS.";
    return;
  }
  if (!("BarcodeDetector" in window)) {
    cameraError.value =
      "Kamera perangkat belum mendukung pemindaian QR langsung di browser ini. Silakan gunakan pemindai QR atau ketik NIS.";
    return;
  }
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
    });
    cameraActive.value = true;
    await nextTick();
    if (videoRef.value) {
      videoRef.value.srcObject = mediaStream;
      await videoRef.value.play();
    }
    const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    const tick = async () => {
      if (!cameraActive.value || !videoRef.value) return;
      try {
        const codes = await detector.detect(videoRef.value);
        if (codes && codes.length > 0) {
          const val = String(codes[0].rawValue || "").trim();
          const nowTs = Date.now();
          if (val && (val !== lastCameraCode || nowTs - lastCameraScanAt > 3000)) {
            lastCameraCode = val;
            lastCameraScanAt = nowTs;
            await submitKesantrianScan(val);
          }
        }
      } catch {
        // Ignore single frame errors
      }
      scanLoopId = requestAnimationFrame(tick);
    };
    scanLoopId = requestAnimationFrame(tick);
  } catch (err) {
    cameraError.value = "Gagal membuka kamera: " + (err.message || err);
    stopCamera();
  }
}

function stopCamera() {
  cameraActive.value = false;
  if (scanLoopId) {
    cancelAnimationFrame(scanLoopId);
    scanLoopId = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
}

async function onFinanceDropdownChange(card, newStatus) {
  if (!capabilities.value.canManageFinance) return;
  if (card.financeStatus === newStatus) return;

  const prevStatus = card.financeStatus;
  card.financeStatus = newStatus;
  updatingCardIds.value.add(card.id);

  try {
    const res = await homecomingApi.updateFinanceStatus(card.id, {
      financeStatus: newStatus,
      financeNote:
        newStatus === "green"
          ? "Bebas tunggakan"
          : "Perlu penyelesaian di Bagian Keuangan",
    });
    if (res.success) {
      await Promise.all([loadCards(), loadLogs()]);
      if (financeScannedCard.value && financeScannedCard.value.id === card.id) {
        financeScannedCard.value.financeStatus = newStatus;
      }
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: `${card.studentName} — ${newStatus === "green" ? "Hijau" : "Merah"}`,
        timer: 1800,
        showConfirmButton: false,
      });
    }
  } catch (err) {
    card.financeStatus = prevStatus;
    Swal.fire("Gagal Memperbarui", err.message || "Terjadi kesalahan.", "error");
  } finally {
    updatingCardIds.value.delete(card.id);
  }
}

async function lookupFinanceDeskScan() {
  const code = financeScanInput.value.trim();
  if (!code) return;
  financeScanLoading.value = true;
  financeScanError.value = "";
  try {
    const res = await homecomingApi.lookupScan(code, selectedPeriodId.value);
    if (res.success && res.data) {
      financeScannedCard.value = res.data;
      financeScanNote.value = res.data.financeNote || "";
      financeScanInput.value = "";
    }
  } catch (err) {
    financeScannedCard.value = null;
    financeScanError.value = err.message || "Kartu atau NIS tidak ditemukan.";
  } finally {
    financeScanLoading.value = false;
  }
}

async function applyFinanceDeskStatus(newStatus) {
  if (!financeScannedCard.value) return;
  const card = financeScannedCard.value;
  updatingCardIds.value.add(card.id);
  try {
    const res = await homecomingApi.updateFinanceStatus(card.id, {
      financeStatus: newStatus,
      financeNote:
        financeScanNote.value.trim() ||
        (newStatus === "green" ? "Lunas / selesai di Bagian Keuangan" : "Perlu penyelesaian di Bagian Keuangan"),
    });
    if (res.success) {
      financeScannedCard.value = {
        ...card,
        financeStatus: newStatus,
        financeNote: financeScanNote.value.trim(),
      };
      await Promise.all([loadCards(), loadLogs()]);
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: `${card.student?.fullName} diperbarui ke ${newStatus === "green" ? "Hijau" : "Merah"}`,
        timer: 2000,
        showConfirmButton: false,
      });
    }
  } catch (err) {
    Swal.fire("Gagal", err.message || "Gagal memperbarui status.", "error");
  } finally {
    updatingCardIds.value.delete(card.id);
  }
}

async function submitBulkFinance() {
  if (!selectedPeriodId.value) return;
  const nisList = bulkNisText.value
    .split(/[\n,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (nisList.length === 0) {
    Swal.fire("Daftar Kosong", "Masukkan minimal satu NIS Santri.", "warning");
    return;
  }

  bulkSubmitting.value = true;
  try {
    const res = await homecomingApi.bulkUpdateFinanceStatus(selectedPeriodId.value, {
      financeStatus: bulkFinanceStatus.value,
      nisList,
      financeNote: bulkNote.value.trim() || undefined,
    });
    if (res.success) {
      showBulkModal.value = false;
      bulkNisText.value = "";
      bulkNote.value = "";
      await Promise.all([loadCards(), loadLogs()]);
      const missing = res.data?.notFoundNis || [];
      Swal.fire({
        icon: "success",
        title: "Status Diperbarui",
        html: `${res.message}${missing.length ? `<br/><small class="text-amber-600">NIS Santri tidak ditemukan: ${missing.join(", ")}</small>` : ""}`,
      });
    }
  } catch (err) {
    Swal.fire("Gagal", err.message || "Gagal memperbarui status.", "error");
  } finally {
    bulkSubmitting.value = false;
  }
}

const allVisibleSelected = computed(() => {
  if (cards.value.length === 0) return false;
  return cards.value.every((c) => selectedCardIds.value.includes(c.id));
});

function toggleSelectAll() {
  if (allVisibleSelected.value) {
    selectedCardIds.value = [];
  } else {
    selectedCardIds.value = cards.value.map((c) => c.id);
  }
}

function toggleSelectCard(id) {
  const idx = selectedCardIds.value.indexOf(id);
  if (idx >= 0) selectedCardIds.value.splice(idx, 1);
  else selectedCardIds.value.push(id);
}

function openInScanner(card) {
  if (!capabilities.value.canManageKesantrian) return;
  activeTab.value = "scan";
  scanCodeInput.value = card.cardToken;
  nextTick(() => {
    submitKesantrianScan(card.cardToken);
  });
}

function openMonitorDisplay() {
  const params = new URLSearchParams();
  if (selectedPeriodId.value) params.set("periodId", String(selectedPeriodId.value));
  params.set("mode", scanMode.value || "departure");
  if (filterGender.value) params.set("gender", filterGender.value);
  window.open(`/apps/homecoming/monitor?${params.toString()}`, "_blank");
}

onMounted(() => {
  init();
});

onUnmounted(() => {
  stopCamera();
});
</script>

<template>
  <div class="p-2 md:p-6 space-y-6">
    <!-- Loading -->
    <div v-if="loadingInit" class="flex flex-col items-center justify-center py-24 text-slate-500">
      <Icon icon="svg-spinners:ring-resize" class="w-9 h-9 text-[#602515] mb-3" />
      <p class="text-sm font-medium">Memuat data kepulangan...</p>
    </div>

    <!-- No Access -->
    <div
      v-else-if="!capabilities.hasAnyAccess"
      class="bg-white rounded-2xl p-10 text-center border border-slate-200 shadow-xs"
    >
      <Icon icon="solar:shield-warning-bold-duotone" class="w-12 h-12 text-rose-500 mx-auto mb-3" />
      <h2 class="text-base font-bold text-slate-800">Akses Tidak Diizinkan</h2>
      <p class="text-sm text-slate-500 mt-1">
        Akun Anda tidak memiliki izin untuk membuka halaman ini.
      </p>
    </div>

    <!-- Main Content -->
    <template v-else>
      <!-- Header -->
      <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 px-2 md:px-0">
        <div>
          <h1 class="text-xl font-bold text-slate-800">
            Kepulangan &amp; Kedatangan Santri
          </h1>
          <p class="text-sm text-slate-500">
            Kelola periode kepulangan, cetak kartu santri, status keuangan, dan pemindaian keluar-masuk pondok.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="capabilities.canManageKesantrian"
            @click="openMonitorDisplay"
            class="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 shadow-xs"
            title="Buka Layar Monitoring untuk Extend Screen / TV"
          >
            <Icon icon="solar:monitor-bold-duotone" class="w-5 h-5 text-[#602515]" />
            <span>Layar Monitor</span>
          </button>

          <button
            v-if="capabilities.canManageKesantrian"
            @click="openKopModal"
            class="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 shadow-xs"
            title="Atur Kop Surat Kartu Kepulangan"
          >
            <Icon icon="solar:gallery-edit-bold-duotone" class="w-5 h-5 text-[#602515]" />
            <span>Kop Surat</span>
          </button>

          <button
            v-if="capabilities.canManageKesantrian && selectedPeriod"
            @click="showPrintModal = true"
            class="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 shadow-xs"
          >
            <Icon icon="solar:printer-minimalistic-bold-duotone" class="w-5 h-5 text-[#602515]" />
            <span>Cetak Kartu</span>
          </button>

          <button
            v-if="capabilities.canManageKesantrian"
            @click="openCreatePeriodModal"
            class="px-4 py-2.5 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-xs sm:text-sm font-bold transition flex items-center gap-2 shadow-md shadow-[#602515]/20"
          >
            <Icon icon="solar:add-circle-bold" class="w-4 h-4" />
            <span>Periode Baru</span>
          </button>
        </div>
      </div>

      <!-- Filter Periode (Tahun Ajaran, Semester, Jenis Kelamin) -->
      <div
        v-if="periods.length > 0"
        class="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs flex flex-wrap items-center gap-2.5"
      >
        <div class="text-xs font-bold text-slate-500 flex items-center gap-1.5 mr-1">
          <Icon icon="solar:filter-bold-duotone" class="w-4 h-4 text-[#602515]" />
          <span>Filter Periode:</span>
        </div>

        <select
          v-model="filterPeriodYear"
          class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
        >
          <option value="">Semua Tahun Ajaran</option>
          <option v-for="yr in academicYearOptions" :key="yr" :value="yr">
            T.A. {{ yr }}
          </option>
        </select>

        <select
          v-model="filterPeriodSemester"
          class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
        >
          <option value="">Semua Semester</option>
          <option value="1">Semester 1 (Ganjil)</option>
          <option value="2">Semester 2 (Genap)</option>
        </select>

        <select
          v-model="filterPeriodGender"
          class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
        >
          <option value="">Semua Kategori</option>
          <option value="all">Putra &amp; Putri</option>
          <option value="male">Putra</option>
          <option value="female">Putri</option>
        </select>

        <select
          v-model="selectedPeriodId"
          class="flex-1 min-w-[230px] px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs sm:text-sm font-bold text-slate-800"
        >
          <option v-if="filteredPeriods.length === 0" :value="null">
            Tidak ada periode sesuai filter
          </option>
          <option v-for="p in filteredPeriods" :key="p.id" :value="p.id">
            {{ p.name }}
            {{ p.gender === "male" ? "(Putra)" : p.gender === "female" ? "(Putri)" : "(Putra & Putri)" }}
            {{ p.academicYear ? `• ${p.academicYear}` : "" }}
            {{ p.semester ? `Sem ${p.semester}` : "" }}
          </option>
        </select>

        <button
          v-if="capabilities.canManageKesantrian && selectedPeriod"
          @click="openDeletePeriodModal"
          :disabled="deletingPeriod"
          title="Hapus Periode Terpilih"
          class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition disabled:opacity-50"
        >
          <Icon
            :icon="deletingPeriod ? 'svg-spinners:ring-resize' : 'solar:trash-bin-trash-bold'"
            class="w-4 h-4"
          />
          <span class="hidden sm:inline">Hapus Periode</span>
        </button>
      </div>

      <!-- Empty State -->
      <div
        v-if="!selectedPeriod"
        class="bg-white rounded-2xl p-12 text-center border border-dashed border-slate-300"
      >
        <Icon icon="solar:calendar-add-bold-duotone" class="w-12 h-12 text-slate-400 mx-auto mb-3" />
        <h3 class="text-base font-bold text-slate-800">
          {{ periods.length === 0 ? "Belum Ada Periode Kepulangan" : "Tidak Ada Periode yang Cocok dengan Filter" }}
        </h3>
        <p class="text-sm text-slate-500 mt-1 mb-5">
          {{
            periods.length === 0
              ? "Buat periode kepulangan untuk menerbitkan kartu santri aktif."
              : "Ubah filter Tahun Ajaran / Semester / Jenis Kelamin di atas atau buat periode baru."
          }}
        </p>
        <button
          v-if="capabilities.canManageKesantrian"
          @click="openCreatePeriodModal"
          class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-sm font-bold"
        >
          <Icon icon="solar:add-circle-bold" class="w-5 h-5" />
          Buat Periode Kepulangan
        </button>
      </div>

      <template v-else>
        <!-- Summary Cards -->
        <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div class="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-xs flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Icon icon="solar:users-group-rounded-bold-duotone" class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <div class="text-xl font-extrabold text-slate-800 leading-tight">{{ summary.total }}</div>
              <div class="text-xs font-bold text-slate-600 truncate">Total Santri</div>
              <div class="text-[11px] text-slate-400 truncate">{{ formatDateShort(selectedPeriod.departureDate) }}</div>
            </div>
          </div>

          <div class="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Icon icon="solar:check-circle-bold-duotone" class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <div class="text-xl font-extrabold text-emerald-700 leading-tight">{{ summary.green }}</div>
              <div class="text-xs font-bold text-emerald-700 truncate">Status Hijau</div>
              <div class="text-[11px] text-slate-400 truncate">Bebas tunggakan</div>
            </div>
          </div>

          <div class="bg-white rounded-2xl p-4 border border-rose-200/80 shadow-xs flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
              <Icon icon="solar:danger-circle-bold-duotone" class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <div class="text-xl font-extrabold text-rose-600 leading-tight">{{ summary.red }}</div>
              <div class="text-xs font-bold text-rose-600 truncate">Status Merah</div>
              <div class="text-[11px] text-slate-400 truncate">Perlu ke Keuangan</div>
            </div>
          </div>

          <div class="bg-white rounded-2xl p-4 border border-sky-200/80 shadow-xs flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <Icon icon="solar:logout-3-bold-duotone" class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <div class="text-xl font-extrabold text-slate-800 leading-tight">{{ summary.departed }}</div>
              <div class="text-xs font-bold text-sky-700 truncate">Sudah Pulang</div>
              <div class="text-[11px] text-slate-400 truncate">Belum: {{ summary.pendingDeparture }}</div>
            </div>
          </div>

          <div class="bg-white rounded-2xl p-4 border border-indigo-200/80 shadow-xs flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
              <Icon icon="solar:home-2-bold-duotone" class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <div class="text-xl font-extrabold text-slate-800 leading-tight">{{ summary.admitted }}</div>
              <div class="text-xs font-bold text-indigo-700 truncate">Masuk Asrama</div>
              <div class="text-[11px] text-slate-400 truncate">Batas {{ formatDateShort(selectedPeriod.returnDeadlineDate) }}</div>
            </div>
          </div>

          <div class="bg-white rounded-2xl p-4 border border-amber-200/80 shadow-xs flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Icon icon="solar:clock-circle-bold-duotone" class="w-5 h-5" />
            </div>
            <div class="min-w-0">
              <div class="text-xl font-extrabold text-amber-700 leading-tight">{{ summary.waitingFinance }}</div>
              <div class="text-xs font-bold text-amber-700 truncate">Menunggu Keuangan</div>
              <div class="text-[11px] text-slate-400 truncate">Terlambat: {{ summary.lateCount }}</div>
            </div>
          </div>
        </div>

        <!-- Navigation Tabs -->
        <div class="flex overflow-x-auto bg-white rounded-2xl p-1.5 border border-slate-200 shadow-xs gap-1">
          <button
            v-if="capabilities.canManageKesantrian"
            @click="activeTab = 'scan'; focusScanInput()"
            :class="
              activeTab === 'scan'
                ? 'bg-[#602515] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            "
            class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all"
          >
            <Icon icon="solar:qr-code-bold-duotone" class="w-4 h-4" />
            <span>Scan Kartu</span>
          </button>

          <button
            v-if="capabilities.canManageFinance"
            @click="activeTab = 'finance'"
            :class="
              activeTab === 'finance'
                ? 'bg-[#602515] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            "
            class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all"
          >
            <Icon icon="solar:wallet-money-bold-duotone" class="w-4 h-4" />
            <span>Status Keuangan</span>
            <span
              v-if="summary.red > 0"
              :class="
                activeTab === 'finance'
                  ? 'bg-white text-[#602515]'
                  : 'bg-rose-600 text-white'
              "
              class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none"
            >
              {{ summary.red }}
            </span>
          </button>

          <button
            @click="activeTab = 'monitoring'"
            :class="
              activeTab === 'monitoring'
                ? 'bg-[#602515] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            "
            class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all"
          >
            <Icon icon="solar:users-group-rounded-bold-duotone" class="w-4 h-4" />
            <span>Daftar Santri</span>
          </button>

          <button
            @click="activeTab = 'logs'; loadLogs()"
            :class="
              activeTab === 'logs'
                ? 'bg-[#602515] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            "
            class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all"
          >
            <Icon icon="solar:history-bold-duotone" class="w-4 h-4" />
            <span>Riwayat Aktivitas</span>
          </button>
        </div>

        <!-- ================================================================ -->
        <!-- TAB 1: SCAN KARTU (KESANTRIAN)                                   -->
        <!-- ================================================================ -->
        <div
          v-if="activeTab === 'scan' && capabilities.canManageKesantrian"
          class="grid grid-cols-1 lg:grid-cols-12 gap-5"
        >
          <div class="lg:col-span-8 space-y-4">
            <div class="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-4">
              <!-- Mode Selector -->
              <div class="grid grid-cols-2 gap-3">
                <button
                  @click="scanMode = 'departure'; lastScanResult = null; lastScanError = ''; focusScanInput()"
                  :class="[
                    'p-3.5 rounded-xl border-2 text-left transition flex items-center gap-3',
                    scanMode === 'departure'
                      ? 'border-[#602515] bg-[#602515]/5'
                      : 'border-slate-200 hover:border-slate-300',
                  ]"
                >
                  <div
                    :class="[
                      'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                      scanMode === 'departure' ? 'bg-[#602515] text-white' : 'bg-slate-100 text-slate-500',
                    ]"
                  >
                    <Icon icon="solar:logout-3-bold-duotone" class="w-5 h-5" />
                  </div>
                  <div>
                    <div class="font-bold text-sm text-slate-800">Kepulangan</div>
                    <div class="text-xs text-slate-500">Santri pulang ke rumah</div>
                  </div>
                </button>

                <button
                  @click="scanMode = 'arrival'; lastScanResult = null; lastScanError = ''; focusScanInput()"
                  :class="[
                    'p-3.5 rounded-xl border-2 text-left transition flex items-center gap-3',
                    scanMode === 'arrival'
                      ? 'border-[#602515] bg-[#602515]/5'
                      : 'border-slate-200 hover:border-slate-300',
                  ]"
                >
                  <div
                    :class="[
                      'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                      scanMode === 'arrival' ? 'bg-[#602515] text-white' : 'bg-slate-100 text-slate-500',
                    ]"
                  >
                    <Icon icon="solar:login-3-bold-duotone" class="w-5 h-5" />
                  </div>
                  <div>
                    <div class="font-bold text-sm text-slate-800">Kedatangan</div>
                    <div class="text-xs text-slate-500">Santri kembali ke asrama</div>
                  </div>
                </button>
              </div>

              <!-- Scan Input -->
              <form @submit.prevent="submitKesantrianScan()" class="flex flex-col sm:flex-row gap-2.5">
                <div class="relative flex-1">
                  <Icon
                    icon="solar:qr-code-bold"
                    class="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                  />
                  <input
                    ref="scanInputRef"
                    v-model="scanCodeInput"
                    type="text"
                    autocomplete="off"
                    placeholder="Scan kartu santri atau masukkan NIS Santri..."
                    class="w-full pl-11 pr-4 py-3 rounded-xl border border-slate-300 focus:border-[#602515] focus:ring-2 focus:ring-[#602515]/15 bg-white text-sm font-mono font-semibold text-slate-800 outline-none transition"
                  />
                </div>
                <button
                  type="submit"
                  :disabled="scanning || !scanCodeInput.trim()"
                  class="px-5 py-3 rounded-xl bg-[#602515] hover:bg-[#7c321f] disabled:opacity-50 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0 transition"
                >
                  <Icon icon="solar:scanner-bold" class="w-4 h-4" />
                  {{ scanning ? "Memeriksa..." : "Periksa" }}
                </button>
                <button
                  type="button"
                  @click="cameraActive ? stopCamera() : startCamera()"
                  :class="[
                    'px-4 py-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0 border transition',
                    cameraActive
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300',
                  ]"
                >
                  <Icon :icon="cameraActive ? 'solar:camera-bold' : 'solar:camera-minimalistic-bold'" class="w-4 h-4" />
                  {{ cameraActive ? "Tutup Kamera" : "Kamera" }}
                </button>
              </form>

              <div v-if="cameraError" class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                {{ cameraError }}
              </div>
              <div
                v-if="cameraActive"
                class="relative rounded-xl overflow-hidden bg-slate-950 max-h-64 flex items-center justify-center"
              >
                <video ref="videoRef" class="w-full max-h-64 object-cover" playsinline muted></video>
                <div class="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div class="w-44 h-44 border-4 border-emerald-400/90 rounded-2xl shadow-lg"></div>
                </div>
              </div>
            </div>

            <!-- Not Found Error -->
            <div
              v-if="lastScanError"
              class="rounded-2xl p-5 bg-amber-50 border border-amber-300 text-amber-900 flex items-center gap-4"
            >
              <Icon icon="solar:danger-triangle-bold-duotone" class="w-10 h-10 text-amber-600 shrink-0" />
              <div>
                <div class="text-base font-bold">Data Tidak Ditemukan</div>
                <div class="text-sm mt-0.5 text-amber-800">{{ lastScanError }}</div>
              </div>
            </div>

            <!-- Result Card (Hijau / Merah) -->
            <div
              v-if="lastScanResult"
              :class="[
                'rounded-2xl p-6 md:p-7 border-2 shadow-lg transition-all',
                lastScanResult.color === 'green'
                  ? 'bg-emerald-600 border-emerald-400 text-white'
                  : 'bg-rose-600 border-rose-400 text-white',
              ]"
            >
              <div class="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div class="w-16 h-16 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
                  <Icon
                    :icon="
                      lastScanResult.color === 'green'
                        ? 'solar:check-circle-bold'
                        : 'solar:close-circle-bold'
                    "
                    class="w-11 h-11 text-white"
                  />
                </div>
                <div class="flex-1">
                  <div class="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-bold uppercase tracking-wider mb-1.5">
                    <span>{{ lastScanResult.color === "green" ? "Hijau" : "Merah" }}</span>
                    <span>•</span>
                    <span>{{ lastScanResult.mode === "departure" ? "Kepulangan" : "Kedatangan" }}</span>
                  </div>
                  <h2 class="text-2xl font-extrabold tracking-tight">
                    {{ lastScanResult.title }}
                  </h2>
                  <p class="text-white/90 text-sm mt-1">
                    {{ lastScanResult.message }}
                  </p>
                </div>
              </div>

              <div class="mt-5 bg-white/15 backdrop-blur-xs rounded-xl p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                <div>
                  <div class="text-[11px] text-white/75 font-medium">Nama Santri</div>
                  <div class="font-bold text-base">{{ lastScanResult.student?.fullName }}</div>
                </div>
                <div>
                  <div class="text-[11px] text-white/75 font-medium">NIS Santri</div>
                  <div class="font-semibold font-mono">{{ lastScanResult.student?.nisSantri || lastScanResult.student?.nis || "-" }}</div>
                </div>
                <div>
                  <div class="text-[11px] text-white/75 font-medium">Kelas</div>
                  <div class="font-semibold">{{ lastScanResult.student?.className || "-" }}</div>
                </div>
                <div>
                  <div class="text-[11px] text-white/75 font-medium">Kamar</div>
                  <div class="font-semibold">{{ lastScanResult.student?.roomName || "-" }}</div>
                </div>
              </div>

              <div
                v-if="lastScanResult.mode === 'arrival' && lastScanResult.firstArrivedAt"
                class="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold"
              >
                <span class="px-3 py-1 rounded-lg bg-black/20">
                  Tiba di Pondok: {{ formatDateTime(lastScanResult.firstArrivedAt) }}
                </span>
                <span
                  v-if="lastScanResult.lateMinutes > 0"
                  class="px-3 py-1 rounded-lg bg-amber-300 text-slate-900"
                >
                  Terlambat {{ lastScanResult.lateMinutes }} menit
                </span>
                <span v-else class="px-3 py-1 rounded-lg bg-white/25 text-white">
                  Tepat Waktu
                </span>
              </div>
            </div>

            <!-- Ready Placeholder -->
            <div
              v-else-if="!lastScanError"
              class="rounded-2xl p-10 bg-white border border-dashed border-slate-300 text-center"
            >
              <Icon icon="solar:qr-code-bold-duotone" class="w-14 h-14 text-slate-300 mx-auto mb-3" />
              <div class="text-sm font-bold text-slate-700">
                Siap Memindai Kartu Santri
              </div>
              <p class="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                Arahkan pemindai ke kode QR pada kartu santri atau ketik NIS Santri pada kolom di atas.
              </p>
            </div>
          </div>

          <!-- Recent Scans -->
          <div class="lg:col-span-4">
            <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <h3 class="font-bold text-sm text-slate-800 mb-3 flex items-center gap-2">
                <Icon icon="solar:clock-circle-bold-duotone" class="w-5 h-5 text-[#602515]" />
                Pemindaian Terakhir
              </h3>
              <div v-if="recentScans.length === 0" class="text-xs text-slate-400 py-10 text-center">
                Belum ada kartu yang dipindai.
              </div>
              <div v-else class="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                <div
                  v-for="(item, idx) in recentScans"
                  :key="idx"
                  :class="[
                    'p-3 rounded-xl border-l-4 text-xs',
                    item.color === 'green'
                      ? 'bg-emerald-50/70 border-emerald-500'
                      : 'bg-rose-50/70 border-rose-500',
                  ]"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-slate-800 truncate">
                      {{ item.student?.fullName }}
                    </span>
                    <span
                      :class="[
                        'px-2 py-0.5 rounded-full font-bold text-[10px] shrink-0',
                        item.color === 'green'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-600 text-white',
                      ]"
                    >
                      {{ item.color === "green" ? "Hijau" : "Merah" }}
                    </span>
                  </div>
                  <div class="text-slate-500 mt-1 flex items-center justify-between">
                    <span>{{ item.student?.className || "-" }} • {{ item.mode === "departure" ? "Pulang" : "Datang" }}</span>
                    <span>{{ formatDateTime(item.scannedAt) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- TAB 2: STATUS KEUANGAN                                           -->
        <!-- ================================================================ -->
        <div v-if="activeTab === 'finance' && capabilities.canManageFinance" class="space-y-4">
          <!-- Verifikasi Cepat Kartu Santri -->
          <div class="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-4">
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 class="font-bold text-sm text-slate-800 flex items-center gap-2">
                  <Icon icon="solar:qr-code-bold-duotone" class="w-5 h-5 text-[#602515]" />
                  Verifikasi Cepat Kartu Santri
                </h3>
                <p class="text-xs text-slate-500 mt-0.5">
                  Pindai kartu santri atau masukkan NIS Santri untuk langsung mengubah status keuangan.
                </p>
              </div>
              <button
                @click="showBulkModal = true"
                class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold shrink-0 transition"
              >
                <Icon icon="solar:list-check-bold" class="w-4 h-4 text-[#602515]" />
                Atur Massal via NIS Santri
              </button>
            </div>

            <form @submit.prevent="lookupFinanceDeskScan" class="flex flex-col sm:flex-row gap-2.5">
              <input
                v-model="financeScanInput"
                type="text"
                placeholder="Scan kartu santri atau ketik NIS Santri..."
                class="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 focus:border-[#602515] bg-white text-sm font-mono font-semibold text-slate-800 outline-none"
              />
              <button
                type="submit"
                :disabled="financeScanLoading || !financeScanInput.trim()"
                class="px-5 py-2.5 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-xs sm:text-sm font-bold disabled:opacity-50 transition"
              >
                {{ financeScanLoading ? "Mencari..." : "Cari Santri" }}
              </button>
            </form>

            <div v-if="financeScanError" class="text-xs text-rose-600 font-semibold">
              {{ financeScanError }}
            </div>

            <!-- Scanned Student Action Card -->
            <div
              v-if="financeScannedCard"
              class="bg-slate-50 rounded-xl p-4 border-2 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              :class="
                financeScannedCard.financeStatus === 'green'
                  ? 'border-emerald-300'
                  : 'border-rose-300'
              "
            >
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <span class="font-bold text-base text-slate-800">
                    {{ financeScannedCard.student?.fullName }}
                  </span>
                  <span
                    :class="[
                      'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold',
                      financeScannedCard.financeStatus === 'green'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800',
                    ]"
                  >
                    <span
                      class="w-2 h-2 rounded-full"
                      :class="financeScannedCard.financeStatus === 'green' ? 'bg-emerald-500' : 'bg-rose-500'"
                    ></span>
                    {{ financeScannedCard.financeStatus === "green" ? "Hijau" : "Merah" }}
                  </span>
                </div>
                <div class="text-xs text-slate-500">
                  NIS Santri {{ financeScannedCard.student?.nisSantri || financeScannedCard.student?.nis || "-" }} •
                  {{ financeScannedCard.student?.className || "-" }} •
                  {{ financeScannedCard.student?.roomName || "-" }}
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <input
                  v-model="financeScanNote"
                  type="text"
                  placeholder="Catatan (opsional)"
                  class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs w-52 text-slate-800"
                />
                <button
                  @click="applyFinanceDeskStatus('green')"
                  :disabled="updatingCardIds.has(financeScannedCard.id)"
                  class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition"
                >
                  <Icon icon="solar:check-circle-bold" class="w-4 h-4" />
                  Ubah ke Hijau
                </button>
                <button
                  @click="applyFinanceDeskStatus('red')"
                  :disabled="updatingCardIds.has(financeScannedCard.id)"
                  class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 transition"
                >
                  <Icon icon="solar:close-circle-bold" class="w-4 h-4" />
                  Ubah ke Merah
                </button>
              </div>
            </div>
          </div>

          <!-- Finance Status Table -->
          <div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div class="p-4 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
              <div class="relative flex-1 min-w-[220px]">
                <Icon icon="solar:magnifer-linear" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  v-model="searchQuery"
                  @input="onSearchInput"
                  type="text"
                  placeholder="Cari nama santri atau NIS Santri..."
                  class="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-slate-50/70 text-sm text-slate-800 outline-none focus:bg-white focus:border-[#602515]"
                />
              </div>

              <select
                v-model="filterClassId"
                @change="loadCards"
                class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="">Semua Kelas</option>
                <option v-for="cls in classesList" :key="cls.id" :value="cls.id">{{ cls.name }}</option>
              </select>

              <select
                v-model="filterGender"
                @change="loadCards"
                class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="">Semua Gender</option>
                <option value="male">Putra</option>
                <option value="female">Putri</option>
              </select>

              <select
                v-model="filterFinanceStatus"
                @change="loadCards"
                class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="">Semua Status</option>
                <option value="green">Hijau</option>
                <option value="red">Merah</option>
              </select>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-sm text-left">
                <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th class="px-4 py-3">Santri</th>
                    <th class="px-4 py-3">Kelas &amp; Kamar</th>
                    <th class="px-4 py-3">Status Keuangan</th>
                    <th class="px-4 py-3">Keterangan Perjalanan</th>
                    <th class="px-4 py-3">Diperbarui</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-if="loadingCards">
                    <td colspan="5" class="py-10 text-center text-slate-400">Memuat data santri...</td>
                  </tr>
                  <tr v-else-if="cards.length === 0">
                    <td colspan="5" class="py-10 text-center text-slate-400">Tidak ada santri ditemukan.</td>
                  </tr>
                  <tr v-for="card in cards" :key="card.id" class="hover:bg-slate-50/80 transition">
                    <td class="px-4 py-3">
                      <div class="font-bold text-slate-800">{{ card.studentName }}</div>
                      <div class="text-xs text-slate-500 font-mono">
                        {{ card.nisSantri || card.nis }} • {{ card.cardToken }}
                      </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-600">
                      <div class="font-semibold">{{ card.className || "-" }}</div>
                      <div class="text-slate-400">{{ card.roomName || "-" }}</div>
                    </td>
                    <td class="px-4 py-3">
                      <div class="inline-flex items-center gap-2">
                        <span
                          class="w-2.5 h-2.5 rounded-full shrink-0"
                          :class="card.financeStatus === 'green' ? 'bg-emerald-500' : 'bg-rose-500'"
                        ></span>
                        <select
                          :value="card.financeStatus"
                          :disabled="updatingCardIds.has(card.id)"
                          @change="onFinanceDropdownChange(card, $event.target.value)"
                          :class="[
                            'px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition outline-none',
                            card.financeStatus === 'green'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                              : 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100',
                          ]"
                        >
                          <option value="green">Hijau — Bebas Tunggakan</option>
                          <option value="red">Merah — Ke Bagian Keuangan</option>
                        </select>
                      </div>
                    </td>
                    <td class="px-4 py-3 text-xs">
                      <div class="flex flex-wrap gap-1.5">
                        <span
                          :class="[
                            'px-2.5 py-0.5 rounded-full font-semibold',
                            card.departureStatus === 'departed'
                              ? 'bg-sky-50 text-sky-700 border border-sky-200'
                              : 'bg-slate-100 text-slate-500',
                          ]"
                        >
                          {{ card.departureStatus === "departed" ? "Sudah Pulang" : "Belum Pulang" }}
                        </span>
                        <span
                          :class="[
                            'px-2.5 py-0.5 rounded-full font-semibold',
                            card.arrivalStatus === 'admitted'
                              ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                              : card.arrivalStatus === 'arrived_waiting_finance'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-500',
                          ]"
                        >
                          {{
                            card.arrivalStatus === "admitted"
                              ? "Masuk Asrama"
                              : card.arrivalStatus === "arrived_waiting_finance"
                                ? "Tiba — Menunggu Keuangan"
                                : "Belum Kembali"
                          }}
                        </span>
                      </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-500">
                      <div v-if="card.financeUpdatedAt">
                        <div class="font-medium text-slate-700">{{ card.financeUpdaterName || "Keuangan" }}</div>
                        <div class="text-[11px] text-slate-400">{{ formatDateTime(card.financeUpdatedAt) }}</div>
                      </div>
                      <span v-else class="text-slate-400">—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- TAB 3: DAFTAR SANTRI & CETAK KARTU                               -->
        <!-- ================================================================ -->
        <div v-if="activeTab === 'monitoring'" class="space-y-4">
          <div class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div class="p-4 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
              <div class="relative flex-1 min-w-[200px]">
                <Icon icon="solar:magnifer-linear" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  v-model="searchQuery"
                  @input="onSearchInput"
                  type="text"
                  placeholder="Cari nama santri atau NIS Santri..."
                  class="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-slate-50/70 text-sm text-slate-800 outline-none focus:bg-white focus:border-[#602515]"
                />
              </div>

              <select v-model="filterClassId" @change="loadCards" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">
                <option value="">Semua Kelas</option>
                <option v-for="cls in classesList" :key="cls.id" :value="cls.id">{{ cls.name }}</option>
              </select>

              <select v-model="filterRoomId" @change="loadCards" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">
                <option value="">Semua Kamar</option>
                <option v-for="rm in roomsList" :key="rm.id" :value="rm.id">{{ rm.name }}</option>
              </select>

              <select v-model="filterGender" @change="loadCards" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">
                <option value="">Semua Gender</option>
                <option value="male">Putra</option>
                <option value="female">Putri</option>
              </select>

              <select v-model="filterFinanceStatus" @change="loadCards" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">
                <option value="">Semua Status</option>
                <option value="green">Hijau</option>
                <option value="red">Merah</option>
              </select>

              <select v-model="filterArrivalStatus" @change="loadCards" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">
                <option value="">Semua Kedatangan</option>
                <option value="pending">Belum Kembali</option>
                <option value="arrived_waiting_finance">Menunggu Keuangan</option>
                <option value="admitted">Sudah Masuk Asrama</option>
              </select>

              <button
                v-if="capabilities.canManageKesantrian"
                @click="handleSyncStudents"
                class="px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition"
                title="Tambahkan santri aktif baru ke periode ini"
              >
                <Icon icon="solar:refresh-bold" class="w-4 h-4" />
                Sinkron Santri
              </button>

              <button
                v-if="capabilities.canManageKesantrian"
                @click="showPrintModal = true"
                class="px-3.5 py-2 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-xs font-bold flex items-center gap-1.5 transition"
              >
                <Icon icon="solar:printer-bold" class="w-4 h-4" />
                {{ selectedCardIds.length > 0 ? `Cetak ${selectedCardIds.length} Kartu` : "Cetak Kartu" }}
              </button>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-sm text-left">
                <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th class="px-4 py-3 w-10">
                      <input type="checkbox" :checked="allVisibleSelected" @change="toggleSelectAll" class="rounded" />
                    </th>
                    <th class="px-4 py-3">Santri</th>
                    <th class="px-4 py-3">Kelas &amp; Kamar</th>
                    <th class="px-4 py-3">Status</th>
                    <th class="px-4 py-3">Kepulangan</th>
                    <th class="px-4 py-3">Kedatangan</th>
                    <th v-if="capabilities.canManageKesantrian" class="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-if="loadingCards">
                    <td colspan="7" class="py-10 text-center text-slate-400">Memuat data...</td>
                  </tr>
                  <tr v-else-if="cards.length === 0">
                    <td colspan="7" class="py-10 text-center text-slate-400">Tidak ada santri ditemukan.</td>
                  </tr>
                  <tr v-for="card in cards" :key="card.id" class="hover:bg-slate-50/80 transition">
                    <td class="px-4 py-3">
                      <input
                        type="checkbox"
                        :checked="selectedCardIds.includes(card.id)"
                        @change="toggleSelectCard(card.id)"
                        class="rounded"
                      />
                    </td>
                    <td class="px-4 py-3">
                      <div class="font-bold text-slate-800">{{ card.studentName }}</div>
                      <div class="text-xs text-slate-500 font-mono">
                        {{ card.nisSantri || card.nis }} • {{ card.cardToken }}
                      </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-600">
                      <div class="font-semibold">{{ card.className || "-" }}</div>
                      <div class="text-slate-400">{{ card.roomName || "-" }}</div>
                    </td>
                    <td class="px-4 py-3">
                      <span
                        :class="[
                          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold',
                          card.financeStatus === 'green'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200',
                        ]"
                      >
                        <span
                          class="w-2 h-2 rounded-full"
                          :class="card.financeStatus === 'green' ? 'bg-emerald-500' : 'bg-rose-500'"
                        ></span>
                        {{ card.financeStatus === "green" ? "Hijau" : "Merah" }}
                      </span>
                    </td>
                    <td class="px-4 py-3 text-xs">
                      <div v-if="card.departureStatus === 'departed'" class="text-sky-700 font-semibold">
                        Sudah Pulang
                        <div class="text-[11px] text-slate-400 font-normal">{{ formatDateTime(card.departedAt) }}</div>
                      </div>
                      <span v-else class="text-slate-400">Belum</span>
                    </td>
                    <td class="px-4 py-3 text-xs">
                      <div v-if="card.arrivalStatus === 'admitted'" class="text-indigo-700 font-semibold">
                        Masuk Asrama
                        <div class="text-[11px] text-slate-400 font-normal">
                          {{ formatDateTime(card.firstArrivedAt) }}
                          <span v-if="card.lateMinutes > 0" class="text-rose-600 font-bold">
                            (+{{ card.lateMinutes }} mnt)
                          </span>
                        </div>
                      </div>
                      <div
                        v-else-if="card.arrivalStatus === 'arrived_waiting_finance'"
                        class="text-amber-700 font-semibold"
                      >
                        Menunggu Keuangan
                        <div class="text-[11px] text-slate-400 font-normal">
                          Tiba {{ formatDateTime(card.firstArrivedAt) }}
                        </div>
                      </div>
                      <span v-else class="text-slate-400">Belum Kembali</span>
                    </td>
                    <td v-if="capabilities.canManageKesantrian" class="px-4 py-3 text-right">
                      <button
                        @click="openInScanner(card)"
                        class="px-3 py-1.5 rounded-lg bg-[#602515]/10 hover:bg-[#602515]/15 text-[#602515] text-xs font-bold transition"
                        title="Pindai kartu santri ini"
                      >
                        Pindai
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- TAB 4: RIWAYAT AKTIVITAS                                         -->
        <!-- ================================================================ -->
        <div v-if="activeTab === 'logs'" class="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div class="p-4 border-b border-slate-200 flex items-center justify-between">
            <h3 class="font-bold text-sm text-slate-800">
              Riwayat Pemindaian &amp; Perubahan Status
            </h3>
            <button @click="loadLogs" class="text-xs font-bold text-[#602515] hover:underline">
              Muat Ulang
            </button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-left">
              <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th class="px-4 py-3">Waktu</th>
                  <th class="px-4 py-3">Santri</th>
                  <th class="px-4 py-3">Aktivitas</th>
                  <th class="px-4 py-3">Status</th>
                  <th class="px-4 py-3">Petugas</th>
                  <th class="px-4 py-3">Keterangan</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 text-xs">
                <tr v-if="loadingLogs">
                  <td colspan="6" class="py-8 text-center text-slate-400">Memuat riwayat...</td>
                </tr>
                <tr v-else-if="logs.length === 0">
                  <td colspan="6" class="py-8 text-center text-slate-400">Belum ada aktivitas tercatat.</td>
                </tr>
                <tr v-for="log in logs" :key="log.id" class="hover:bg-slate-50/80">
                  <td class="px-4 py-3 whitespace-nowrap text-slate-500">
                    {{ formatDateTime(log.createdAt) }}
                  </td>
                  <td class="px-4 py-3">
                    <div class="font-bold text-slate-800">{{ log.studentName }}</div>
                    <div class="text-slate-400 font-mono">{{ log.nisSantri || log.nis }}</div>
                  </td>
                  <td class="px-4 py-3 font-semibold text-slate-700">
                    {{ actionLabel(log.action) }}
                  </td>
                  <td class="px-4 py-3">
                    <span
                      :class="[
                        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-bold text-[11px]',
                        log.financeStatusSnapshot === 'green'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700',
                      ]"
                    >
                      <span
                        class="w-1.5 h-1.5 rounded-full"
                        :class="log.financeStatusSnapshot === 'green' ? 'bg-emerald-500' : 'bg-rose-500'"
                      ></span>
                      {{ log.financeStatusSnapshot === "green" ? "Hijau" : "Merah" }}
                    </span>
                  </td>
                  <td class="px-4 py-3 text-slate-600">
                    {{ log.actorName || "-" }}
                  </td>
                  <td class="px-4 py-3 text-slate-500">
                    {{ log.note || "-" }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </template>

    <!-- MODAL: KONFIRMASI HAPUS PERIODE -->
    <div
      v-if="showDeletePeriodModal && selectedPeriod"
      @click="!deletingPeriod && (showDeletePeriodModal = false)"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4"
    >
      <div
        @click.stop
        class="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
      >
        <!-- Top Header -->
        <div class="relative px-6 pt-6 pb-4 bg-gradient-to-b from-rose-50/90 to-white border-b border-slate-100">
          <button
            v-if="!deletingPeriod"
            @click="showDeletePeriodModal = false"
            class="absolute top-4 right-4 text-slate-400 hover:text-slate-600 transition"
            title="Tutup"
          >
            <Icon icon="solar:close-circle-bold" class="w-6 h-6" />
          </button>

          <div class="flex items-center gap-3.5">
            <div class="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 ring-4 ring-rose-50">
              <Icon icon="solar:trash-bin-trash-bold-duotone" class="w-6 h-6" />
            </div>
            <div>
              <h3 class="text-base font-extrabold text-slate-900 tracking-tight">
                Hapus Periode Kepulangan?
              </h3>
              <p class="text-xs text-slate-500 mt-0.5">
                Pastikan periode yang dipilih sudah benar sebelum dilanjutkan.
              </p>
            </div>
          </div>
        </div>

        <!-- Body -->
        <div class="px-6 py-5 space-y-4">
          <!-- Period Summary Card -->
          <div class="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-2.5">
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Periode yang akan dihapus
            </div>
            <div class="text-sm font-extrabold text-slate-900 leading-snug">
              {{ selectedPeriod.name }}
            </div>
            <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white border border-slate-200 text-slate-700">
                <Icon icon="solar:users-group-rounded-bold-duotone" class="w-3.5 h-3.5 text-[#602515]" />
                {{
                  selectedPeriod.gender === "male"
                    ? "Putra"
                    : selectedPeriod.gender === "female"
                    ? "Putri"
                    : "Putra & Putri"
                }}
              </span>
              <span
                v-if="selectedPeriod.academicYear"
                class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white border border-slate-200 text-slate-600"
              >
                {{ selectedPeriod.academicYear }}
                {{ selectedPeriod.semester ? `• Sem ${selectedPeriod.semester}` : "" }}
              </span>
              <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 border border-rose-200/80 text-rose-700">
                <Icon icon="solar:card-2-bold-duotone" class="w-3.5 h-3.5" />
                {{ cards.length }} Kartu Santri
              </span>
            </div>
          </div>

          <!-- Warning Box -->
          <div class="flex items-start gap-2.5 rounded-xl bg-rose-50/70 border border-rose-200/80 p-3 text-xs text-rose-700 leading-relaxed">
            <Icon icon="solar:danger-triangle-bold-duotone" class="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>
              Seluruh data kartu QR, status keuangan periode ini, dan riwayat pemindaian di dalamnya akan <b>dihapus permanen</b> dan tidak dapat dikembalikan.
            </span>
          </div>
        </div>

        <!-- Footer Actions -->
        <div class="px-6 py-4 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2.5">
          <button
            @click="showDeletePeriodModal = false"
            :disabled="deletingPeriod"
            class="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition disabled:opacity-50"
          >
            Batal
          </button>
          <button
            @click="confirmDeletePeriod"
            :disabled="deletingPeriod"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm shadow-rose-600/20 transition disabled:opacity-60"
          >
            <Icon
              :icon="deletingPeriod ? 'svg-spinners:ring-resize' : 'solar:trash-bin-trash-bold'"
              class="w-4 h-4"
            />
            {{ deletingPeriod ? "Menghapus..." : "Ya, Hapus Periode" }}
          </button>
        </div>
      </div>
    </div>

    <!-- MODAL: PERIODE BARU -->
    <div
      v-if="showPeriodModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
    >
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 border border-slate-200">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-bold text-slate-800">Buat Periode Kepulangan</h3>
          <button @click="showPeriodModal = false" class="text-slate-400 hover:text-slate-600">
            <Icon icon="solar:close-circle-bold" class="w-6 h-6" />
          </button>
        </div>

        <div class="space-y-3 text-sm">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Nama Periode *</label>
            <input
              v-model="periodForm.name"
              type="text"
              placeholder="Contoh: Kepulangan Libur Semester Ganjil 2026/2027"
              class="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-800"
            />
          </div>

          <div class="grid grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Tahun Ajaran</label>
              <select
                v-model="periodForm.academicYear"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
              >
                <option value="">Semua Tahun</option>
                <option v-for="yr in academicYearOptions" :key="yr" :value="yr">
                  {{ yr }}
                </option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Semester</label>
              <select
                v-model.number="periodForm.semester"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
              >
                <option :value="1">Semester 1</option>
                <option :value="2">Semester 2</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Jenis Kelamin</label>
              <select
                v-model="periodForm.gender"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
              >
                <option value="all">Putra &amp; Putri</option>
                <option value="male">Putra</option>
                <option value="female">Putri</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Tanggal Pulang *</label>
              <input
                v-model="periodForm.departureDate"
                type="date"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800"
              />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Jam Pulang (WIB)</label>
              <input
                v-model="periodForm.departureTime"
                type="time"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800"
              />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Batas Tanggal Kembali *</label>
              <input
                v-model="periodForm.returnDeadlineDate"
                type="date"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800"
              />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Batas Jam Kembali (WIB)</label>
              <input
                v-model="periodForm.returnDeadlineTime"
                type="time"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800"
              />
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Keterangan</label>
            <textarea
              v-model="periodForm.description"
              rows="2"
              placeholder="Keterangan tambahan (opsional)"
              class="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-800"
            ></textarea>
          </div>

          <p class="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
            Kartu kepulangan otomatis diterbitkan untuk santri aktif sesuai kategori di atas dengan status awal <strong>Hijau</strong>.
          </p>
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <button
            @click="showPeriodModal = false"
            class="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            @click="submitCreatePeriod"
            :disabled="periodSubmitting"
            class="px-5 py-2 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-xs font-bold disabled:opacity-50"
          >
            {{ periodSubmitting ? "Menyimpan..." : "Simpan Periode" }}
          </button>
        </div>
      </div>
    </div>

    <!-- MODAL: ATUR STATUS MASSAL -->
    <div
      v-if="showBulkModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
    >
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 border border-slate-200">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-bold text-slate-800">Atur Status Massal</h3>
          <button @click="showBulkModal = false" class="text-slate-400 hover:text-slate-600">
            <Icon icon="solar:close-circle-bold" class="w-6 h-6" />
          </button>
        </div>

        <div class="space-y-3 text-sm">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Ubah Status Menjadi</label>
            <select
              v-model="bulkFinanceStatus"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
            >
              <option value="red">Merah — Ke Bagian Keuangan</option>
              <option value="green">Hijau — Bebas Tunggakan</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">
              Daftar NIS Santri (pisahkan dengan baris baru atau koma)
            </label>
            <textarea
              v-model="bulkNisText"
              rows="5"
              placeholder="MH-001&#10;MH-002&#10;MH-003"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-800"
            ></textarea>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Catatan (Opsional)</label>
            <input
              v-model="bulkNote"
              type="text"
              placeholder="Keterangan singkat"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-800"
            />
          </div>
        </div>

        <div class="flex justify-end gap-2">
          <button
            @click="showBulkModal = false"
            class="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            @click="submitBulkFinance"
            :disabled="bulkSubmitting"
            class="px-4 py-2 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-xs font-bold disabled:opacity-50"
          >
            {{ bulkSubmitting ? "Menyimpan..." : "Simpan Perubahan" }}
          </button>
        </div>
      </div>
    </div>

    <!-- MODAL: CETAK KARTU -->
    <HomecomingCardPrintModal
      :show="showPrintModal"
      :period-id="selectedPeriodId"
      :classes-list="classesList"
      :rooms-list="roomsList"
      :selected-card-ids="selectedCardIds"
      @close="showPrintModal = false"
    />

    <!-- MODAL: PENGATURAN KOP SURAT KARTU KEPULANGAN -->
    <div
      v-if="showKopModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
    >
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 border border-slate-200">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-base font-bold text-slate-800">Pengaturan Kop Surat Kartu Kepulangan</h3>
            <p class="text-xs text-slate-500 mt-0.5">
              Unggah gambar kop baru atau gunakan kop surat yang sudah ada di sistem.
            </p>
          </div>
          <button @click="showKopModal = false" class="text-slate-400 hover:text-slate-600">
            <Icon icon="solar:close-circle-bold" class="w-6 h-6" />
          </button>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div class="text-xs font-bold text-slate-600 flex items-center justify-between">
            <span>Pratinjau Kop Surat Aktif</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#602515]/10 text-[#602515]">
              {{
                kopSettings.source === "kepulangan"
                  ? "Kop Khusus Kepulangan"
                  : kopSettings.source === "kesantrian"
                    ? "Kop Kesantrian"
                    : kopSettings.source === "academic"
                      ? "Kop Lembaga"
                      : "Kop Teks Standar"
              }}
            </span>
          </div>
          <div class="bg-white border border-slate-200 rounded-lg p-3 text-center min-h-[76px] flex items-center justify-center">
            <img
              v-if="kopSettings.activeLogo"
              :src="resolveKopUrl(kopSettings.activeLogo)"
              alt="Pratinjau Kop Surat"
              class="w-full h-auto block mx-auto"
            />
            <span v-else class="text-xs text-slate-400">
              Belum ada gambar kop. Kartu akan menggunakan kop teks &amp; logo lembaga.
            </span>
          </div>
        </div>

        <div class="space-y-3">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1.5">
              1. Upload Gambar Kop Surat Baru (PNG / JPG, maks. 5MB)
            </label>
            <label
              class="flex items-center justify-center gap-2 w-full px-4 py-3 rounded-xl border-2 border-dashed border-[#602515]/40 bg-[#602515]/5 hover:bg-[#602515]/10 text-[#602515] text-xs font-bold cursor-pointer transition"
            >
              <Icon :icon="kopUploading ? 'svg-spinners:ring-resize' : 'solar:upload-bold-duotone'" class="w-5 h-5" />
              <span>{{ kopUploading ? "Mengunggah..." : "Pilih & Upload Gambar Kop Surat" }}</span>
              <input
                type="file"
                accept="image/*"
                class="hidden"
                :disabled="kopUploading"
                @change="handleKopUpload"
              />
            </label>
          </div>

          <div>
            <div class="text-xs font-bold text-slate-600 mb-1.5">
              2. Atau Pakai Kop Surat yang Sudah Ada
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                v-if="kopSettings.kesantrianLogo"
                @click="applyKopPath(kopSettings.kesantrianLogo, 'Kop Kesantrian')"
                :disabled="kopUploading"
                class="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                Pakai Kop Kesantrian
              </button>
              <button
                v-if="kopSettings.academicLogo"
                @click="applyKopPath(kopSettings.academicLogo, 'Kop Lembaga')"
                :disabled="kopUploading"
                class="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                Pakai Kop Lembaga
              </button>
              <button
                @click="applyKopPath('', 'pengaturan kop otomatis (bawaan)')"
                :disabled="kopUploading"
                class="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                Reset ke Bawaan Sistem
              </button>
            </div>
          </div>
        </div>

        <div class="flex justify-end pt-2">
          <button
            @click="showKopModal = false"
            class="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
