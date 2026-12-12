<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import { useRoute } from "vue-router";
import { Icon } from "@iconify/vue";
import { Chart as ChartJS, ArcElement, Tooltip, Legend } from "chart.js";
import { Doughnut } from "vue-chartjs";
import { homecomingApi, getToken, BASE_URL } from "@/services/api";
import wsClient from "@/services/websocket";

ChartJS.register(ArcElement, Tooltip, Legend);

const route = useRoute();

const loading = ref(true);
const periods = ref([]);
const selectedPeriodId = ref(null);
const mode = ref(route.query.mode === "arrival" ? "arrival" : "departure");
const genderFilter = ref(
  route.query.gender === "male" || route.query.gender === "female"
    ? route.query.gender
    : ""
);

// Theme defaults to light (clean institutional look), toggleable by user
const isDark = ref(localStorage.getItem("homecoming_monitor_theme") === "dark");
const monitorData = ref(null);
const spotlightScan = ref(null);
const popupScan = ref(null);
const popupVisible = ref(false);
const popupKey = ref(0);
const liveScans = ref([]);
const wsConnected = ref(false);
const muted = ref(false);
const isFullscreen = ref(false);
const nowClock = ref("");
const nowDate = ref("");
const lastUpdatedText = ref("");

let clockTimer = null;
let pollTimer = null;
let popupTimer = null;
let lastPoppedSignature = "";
let initialLoadDone = false;

function toggleTheme() {
  isDark.value = !isDark.value;
  localStorage.setItem("homecoming_monitor_theme", isDark.value ? "dark" : "light");
}

function updateClock() {
  const now = new Date();
  nowClock.value = now.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  nowDate.value = now.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function playBeep(type) {
  if (muted.value) return;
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

function formatTimeOnly(val) {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function getInitials(name) {
  if (!name) return "?";
  const parts = String(name).trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

const logoUrl = computed(() => {
  const raw = monitorData.value?.institution?.institution_logo || "";
  if (!raw) return "";
  if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("data:")) {
    return raw;
  }
  const origin = BASE_URL || window.location.origin;
  if (raw.startsWith("/api/")) return `${origin}${raw}`;
  if (raw.startsWith("/uploads/")) return `${origin}/api${raw}`;
  if (raw.startsWith("uploads/")) return `${origin}/api/${raw}`;
  return `${origin}/api/uploads/${raw.replace(/^\/+/, "")}`;
});

const selectedPeriodName = computed(() => {
  const found = periods.value.find((p) => p.id === selectedPeriodId.value);
  return found?.name || "";
});

const summary = computed(
  () =>
    monitorData.value?.summary || {
      total: 0,
      scanned: 0,
      notScanned: 0,
      scannedPct: 0,
      notScannedPct: 0,
      waitingFinance: 0,
      green: 0,
      red: 0,
    }
);

const maLevel = computed(
  () =>
    monitorData.value?.levels?.MA || {
      total: 0,
      scanned: 0,
      notScanned: 0,
      scannedPct: 0,
      notScannedPct: 0,
    }
);

const mtsLevel = computed(
  () =>
    monitorData.value?.levels?.MTs || {
      total: 0,
      scanned: 0,
      notScanned: 0,
      scannedPct: 0,
      notScannedPct: 0,
    }
);

function buildChartData(levelObj, accentColor) {
  const scanned = levelObj?.scanned || 0;
  const notScanned = levelObj?.notScanned || 0;
  const hasAny = scanned + notScanned > 0;
  const trackColor = isDark.value ? "rgba(148, 163, 184, 0.16)" : "#E9EDF3";
  const emptyColor = isDark.value ? "rgba(148, 163, 184, 0.12)" : "#F1F5F9";
  return {
    labels: ["Sudah Scan", "Belum Scan"],
    datasets: [
      {
        data: hasAny ? [scanned, notScanned] : [0, 1],
        backgroundColor: hasAny ? [accentColor, trackColor] : [emptyColor, emptyColor],
        borderWidth: 0,
        borderRadius: hasAny && scanned > 0 && notScanned > 0 ? 6 : 0,
        hoverOffset: 3,
      },
    ],
  };
}

const maChartData = computed(() => buildChartData(maLevel.value, "#059669"));
const mtsChartData = computed(() => buildChartData(mtsLevel.value, "#0284C7"));

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  cutout: "76%",
  plugins: {
    legend: { display: false },
    tooltip: {
      enabled: true,
      callbacks: {
        label: (ctx) => `${ctx.label}: ${ctx.raw} santri`,
      },
    },
  },
  animation: { duration: 400 },
};

function getScanSignature(scan) {
  if (!scan) return "";
  const sid = scan.student?.id || scan.student?.nisSantri || scan.student?.nis || "";
  return `${sid}-${scan.scannedAt || ""}-${scan.color || ""}`;
}

function showScanPopup(scan) {
  if (!scan) return;
  const sig = getScanSignature(scan);
  if (sig && sig === lastPoppedSignature && popupVisible.value) return;
  lastPoppedSignature = sig;
  popupScan.value = scan;
  popupKey.value += 1;
  popupVisible.value = true;
  clearTimeout(popupTimer);
  popupTimer = setTimeout(() => {
    popupVisible.value = false;
  }, 5000);
}

function closeScanPopup() {
  clearTimeout(popupTimer);
  popupVisible.value = false;
}

async function loadMonitor() {
  if (!selectedPeriodId.value) return;
  try {
    const res = await homecomingApi.getMonitorData(selectedPeriodId.value, {
      mode: mode.value,
      gender: genderFilter.value,
    });
    if (res.success && res.data) {
      monitorData.value = res.data;
      liveScans.value = res.data.recentScans || [];
      if (liveScans.value.length > 0) {
        const latest = liveScans.value[0];
        if (!spotlightScan.value) {
          spotlightScan.value = latest;
        }
        const sig = getScanSignature(latest);
        if (!initialLoadDone) {
          lastPoppedSignature = sig;
        } else if (sig && sig !== lastPoppedSignature) {
          spotlightScan.value = latest;
          playBeep(latest.color);
          showScanPopup(latest);
        }
      }
      initialLoadDone = true;
      lastUpdatedText.value = formatTimeOnly(new Date());
    }
  } catch (err) {
    console.error("Monitor load error:", err);
  } finally {
    loading.value = false;
  }
}

async function init() {
  loading.value = true;
  try {
    const res = await homecomingApi.getPeriods();
    periods.value = res.data || [];
    const queryPid = route.query.periodId ? Number(route.query.periodId) : null;
    if (queryPid && periods.value.some((p) => p.id === queryPid)) {
      selectedPeriodId.value = queryPid;
    } else if (periods.value.length > 0) {
      const active = periods.value.find((p) => p.status === "active") || periods.value[0];
      selectedPeriodId.value = active.id;
    }
    if (selectedPeriodId.value) {
      await loadMonitor();
    } else {
      loading.value = false;
    }
  } catch (err) {
    console.error("Monitor init error:", err);
    loading.value = false;
  }
}

function handleIncomingScan(payload) {
  if (!payload) return;
  if (
    selectedPeriodId.value &&
    payload.periodId &&
    Number(payload.periodId) !== Number(selectedPeriodId.value)
  ) {
    return;
  }
  if (
    genderFilter.value &&
    payload.student?.gender &&
    payload.student.gender !== genderFilter.value
  ) {
    return;
  }
  if (payload.mode && payload.mode !== mode.value) {
    loadMonitor();
    return;
  }

  spotlightScan.value = payload;
  playBeep(payload.color);
  showScanPopup(payload);
  loadMonitor();
}

function handleFinanceUpdated(payload) {
  if (
    selectedPeriodId.value &&
    payload?.periodId &&
    Number(payload.periodId) !== Number(selectedPeriodId.value)
  ) {
    return;
  }
  loadMonitor();
}

function handleWsConnected() {
  wsConnected.value = true;
}

function handleWsDisconnected() {
  wsConnected.value = false;
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

function onFullscreenChange() {
  isFullscreen.value = Boolean(document.fullscreenElement);
}

watch([selectedPeriodId, mode, genderFilter], () => {
  spotlightScan.value = null;
  popupVisible.value = false;
  initialLoadDone = false;
  lastPoppedSignature = "";
  if (selectedPeriodId.value) {
    loadMonitor();
  }
});

onMounted(async () => {
  updateClock();
  clockTimer = setInterval(updateClock, 1000);
  pollTimer = setInterval(() => {
    if (selectedPeriodId.value) loadMonitor();
  }, 5000);

  document.addEventListener("fullscreenchange", onFullscreenChange);

  const token = getToken();
  if (token) {
    wsClient.connect(token);
    wsConnected.value = wsClient.isConnected;
    wsClient.on("connected", handleWsConnected);
    wsClient.on("disconnected", handleWsDisconnected);
    wsClient.on("homecoming_scan", handleIncomingScan);
    wsClient.on("homecoming_finance_updated", handleFinanceUpdated);
  }

  await init();
});

onUnmounted(() => {
  clearInterval(clockTimer);
  clearInterval(pollTimer);
  clearTimeout(popupTimer);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  wsClient.off("connected", handleWsConnected);
  wsClient.off("disconnected", handleWsDisconnected);
  wsClient.off("homecoming_scan", handleIncomingScan);
  wsClient.off("homecoming_finance_updated", handleFinanceUpdated);
});
</script>

<template>
  <div
    :class="[
      'min-h-screen lg:h-screen lg:overflow-hidden flex flex-col p-4 md:p-5 gap-4 select-none transition-colors duration-200',
      isDark ? 'bg-[#0F1419] text-slate-100' : 'bg-[#F5F6F8] text-slate-900',
    ]"
  >
    <!-- Top Header Bar -->
    <header
      :class="[
        'rounded-2xl px-4 md:px-5 py-3 flex flex-wrap items-center justify-between gap-3 border transition-colors shrink-0',
        isDark
          ? 'bg-[#171E26] border-slate-800/90 shadow-sm'
          : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
      ]"
    >
      <!-- Brand & Title -->
      <div class="flex items-center gap-3.5 min-w-0">
        <div
          :class="[
            'w-11 h-11 rounded-xl flex items-center justify-center shrink-0 overflow-hidden border',
            isDark ? 'bg-white/95 border-slate-700' : 'bg-[#FAF8F6] border-slate-200/80',
          ]"
        >
          <img
            v-if="logoUrl"
            :src="logoUrl"
            alt="Logo"
            class="w-9 h-9 object-contain"
          />
          <Icon v-else icon="solar:buildings-2-bold-duotone" class="w-6 h-6 text-[#602515]" />
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span
              :class="[
                'text-[11px] font-bold uppercase tracking-wider',
                isDark ? 'text-amber-400/90' : 'text-[#602515]',
              ]"
            >
              {{ monitorData?.institution?.institution_name || "Pondok Pesantren Minhajul Haq" }}
            </span>
            <span
              v-if="isFullscreen && selectedPeriodName"
              :class="[
                'text-[11px] font-medium px-2 py-0.5 rounded-full',
                isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600',
              ]"
            >
              {{ selectedPeriodName }}
            </span>
          </div>
          <div class="flex items-baseline gap-2.5 flex-wrap">
            <h1 class="text-base md:text-lg font-extrabold tracking-tight truncate">
              Monitoring {{ mode === "departure" ? "Kepulangan" : "Kedatangan" }} Santri
            </h1>
            <span
              class="hidden xl:inline text-xs font-medium"
              :class="isDark ? 'text-slate-400' : 'text-slate-500'"
            >
              {{ nowDate }}
            </span>
          </div>
        </div>
      </div>

      <!-- Controls -->
      <div class="flex flex-wrap items-center gap-2">
        <!-- Filter Controls (hidden in fullscreen for clean public board view) -->
        <template v-if="!isFullscreen">
          <select
            v-if="periods.length > 0"
            v-model="selectedPeriodId"
            :class="[
              'px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none max-w-[200px] transition',
              isDark
                ? 'bg-slate-800/90 border-slate-700 text-slate-100'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300',
            ]"
          >
            <option v-for="p in periods" :key="p.id" :value="p.id">
              {{ p.name }}
            </option>
          </select>

          <div
            :class="[
              'inline-flex rounded-xl p-0.5 border',
              isDark ? 'bg-slate-800/90 border-slate-700' : 'bg-slate-100 border-slate-200/80',
            ]"
          >
            <button
              @click="mode = 'departure'"
              :class="
                mode === 'departure'
                  ? 'bg-[#602515] text-white shadow-xs'
                  : isDark
                  ? 'text-slate-400 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
              "
              class="px-3 py-1 rounded-[10px] text-xs font-bold transition"
            >
              Kepulangan
            </button>
            <button
              @click="mode = 'arrival'"
              :class="
                mode === 'arrival'
                  ? 'bg-[#602515] text-white shadow-xs'
                  : isDark
                  ? 'text-slate-400 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
              "
              class="px-3 py-1 rounded-[10px] text-xs font-bold transition"
            >
              Kedatangan
            </button>
          </div>

          <select
            v-model="genderFilter"
            :class="[
              'px-2.5 py-1.5 rounded-xl border text-xs font-semibold outline-none transition',
              isDark
                ? 'bg-slate-800/90 border-slate-700 text-slate-100'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300',
            ]"
          >
            <option value="">Putra &amp; Putri</option>
            <option value="male">Putra</option>
            <option value="female">Putri</option>
          </select>
        </template>

        <!-- Mode pill shown in Fullscreen -->
        <span
          v-else
          class="px-3 py-1 rounded-full text-xs font-bold bg-[#602515] text-white"
        >
          {{ mode === "departure" ? "Kepulangan" : "Kedatangan" }}
          {{ genderFilter === "male" ? "• Putra" : genderFilter === "female" ? "• Putri" : "" }}
        </span>

        <!-- Theme Toggle -->
        <button
          @click="toggleTheme"
          :class="[
            'p-2 rounded-xl border transition',
            isDark
              ? 'bg-slate-800/90 border-slate-700 text-amber-300 hover:bg-slate-700'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100',
          ]"
          :title="isDark ? 'Ganti ke Tema Terang' : 'Ganti ke Tema Gelap'"
        >
          <Icon :icon="isDark ? 'solar:sun-2-bold' : 'solar:moon-bold'" class="w-4 h-4" />
        </button>

        <!-- Sound Toggle -->
        <button
          @click="muted = !muted"
          :class="[
            'p-2 rounded-xl border transition',
            isDark
              ? 'bg-slate-800/90 border-slate-700 text-slate-300 hover:bg-slate-700'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100',
          ]"
          :title="muted ? 'Nyalakan Suara' : 'Matikan Suara'"
        >
          <Icon :icon="muted ? 'solar:volume-cross-bold' : 'solar:volume-loud-bold'" class="w-4 h-4" />
        </button>

        <!-- Fullscreen Toggle -->
        <button
          @click="toggleFullscreen"
          :class="[
            'px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition',
            isDark
              ? 'bg-slate-800/90 border-slate-700 text-slate-200 hover:bg-slate-700'
              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100',
          ]"
        >
          <Icon
            :icon="isFullscreen ? 'solar:quit-full-screen-bold' : 'solar:full-screen-bold'"
            class="w-4 h-4"
          />
          <span class="hidden sm:inline">{{ isFullscreen ? "Keluar" : "Layar Penuh" }}</span>
        </button>

        <!-- Live Indicator + Clock -->
        <div
          :class="[
            'flex items-center gap-2.5 pl-2.5 border-l',
            isDark ? 'border-slate-800' : 'border-slate-200',
          ]"
        >
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold"
            :class="
              wsConnected
                ? isDark
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                : isDark
                ? 'bg-amber-500/15 text-amber-300'
                : 'bg-amber-50 text-amber-700 border border-amber-200/80'
            "
          >
            <span
              class="w-2 h-2 rounded-full"
              :class="wsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'"
            ></span>
            {{ wsConnected ? "LIVE" : "SYNC" }}
          </span>
          <span class="font-mono tabular-nums text-base md:text-lg font-extrabold tracking-tight">
            {{ nowClock }}
          </span>
        </div>
      </div>
    </header>

    <!-- Loading -->
    <div v-if="loading" class="flex-1 flex flex-col items-center justify-center">
      <Icon icon="svg-spinners:ring-resize" class="w-10 h-10 text-[#602515] mb-3" />
      <p class="text-sm font-medium" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
        Memuat data monitoring...
      </p>
    </div>

    <!-- Main Dashboard Content -->
    <div v-else class="flex-1 flex flex-col gap-4 min-h-0">
      <!-- Top Row: 4 Clean KPI Cards -->
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-3.5 shrink-0">
        <!-- Total Santri -->
        <div
          :class="[
            'rounded-2xl p-4 md:px-5 border flex items-center justify-between gap-3',
            isDark
              ? 'bg-[#171E26] border-slate-800/90'
              : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
          ]"
        >
          <div>
            <div class="text-xs font-semibold" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
              Total Santri
            </div>
            <div class="text-3xl md:text-4xl font-extrabold tabular-nums mt-1 leading-none">
              {{ summary.total }}
            </div>
            <div class="text-[11px] font-medium mt-1.5" :class="isDark ? 'text-slate-500' : 'text-slate-400'">
              {{ genderFilter === "male" ? "Santri Putra" : genderFilter === "female" ? "Santri Putri" : "Putra & Putri" }}
            </div>
          </div>
          <div
            :class="[
              'w-12 h-12 rounded-2xl flex items-center justify-center shrink-0',
              isDark ? 'bg-[#602515]/30 text-amber-300' : 'bg-[#602515]/10 text-[#602515]',
            ]"
          >
            <Icon icon="solar:users-group-rounded-bold-duotone" class="w-6 h-6" />
          </div>
        </div>

        <!-- Sudah Scan -->
        <div
          :class="[
            'rounded-2xl p-4 md:px-5 border flex items-center justify-between gap-3',
            isDark
              ? 'bg-[#171E26] border-emerald-900/60'
              : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
          ]"
        >
          <div class="min-w-0 flex-1">
            <div class="text-xs font-semibold" :class="isDark ? 'text-emerald-400' : 'text-emerald-700'">
              {{ mode === "departure" ? "Sudah Scan Pulang" : "Sudah Scan Masuk" }}
            </div>
            <div class="flex items-baseline gap-2 mt-1">
              <span class="text-3xl md:text-4xl font-extrabold tabular-nums leading-none text-emerald-600 dark:text-emerald-400">
                {{ summary.scanned }}
              </span>
              <span
                class="text-xs font-bold px-2 py-0.5 rounded-full"
                :class="isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700'"
              >
                {{ summary.scannedPct }}%
              </span>
            </div>
            <div class="mt-2 h-1.5 w-full rounded-full overflow-hidden" :class="isDark ? 'bg-slate-800' : 'bg-slate-100'">
              <div
                class="h-full bg-emerald-500 rounded-full transition-all duration-500"
                :style="{ width: `${summary.scannedPct}%` }"
              ></div>
            </div>
          </div>
          <div
            :class="[
              'w-12 h-12 rounded-2xl flex items-center justify-center shrink-0',
              isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-50 text-emerald-600',
            ]"
          >
            <Icon icon="solar:check-circle-bold-duotone" class="w-6 h-6" />
          </div>
        </div>

        <!-- Belum Scan -->
        <div
          :class="[
            'rounded-2xl p-4 md:px-5 border flex items-center justify-between gap-3',
            isDark
              ? 'bg-[#171E26] border-slate-800/90'
              : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
          ]"
        >
          <div>
            <div class="text-xs font-semibold" :class="isDark ? 'text-amber-400' : 'text-amber-700'">
              Belum Scan
            </div>
            <div class="flex items-baseline gap-2 mt-1">
              <span
                class="text-3xl md:text-4xl font-extrabold tabular-nums leading-none"
                :class="isDark ? 'text-amber-400' : 'text-amber-600'"
              >
                {{ summary.notScanned }}
              </span>
              <span
                class="text-xs font-bold px-2 py-0.5 rounded-full"
                :class="isDark ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-700'"
              >
                {{ summary.notScannedPct }}%
              </span>
            </div>
            <div class="text-[11px] font-medium mt-1.5" :class="isDark ? 'text-slate-500' : 'text-slate-400'">
              Menunggu di meja panitia
            </div>
          </div>
          <div
            :class="[
              'w-12 h-12 rounded-2xl flex items-center justify-center shrink-0',
              isDark ? 'bg-amber-500/15 text-amber-400' : 'bg-amber-50 text-amber-600',
            ]"
          >
            <Icon icon="solar:clock-circle-bold-duotone" class="w-6 h-6" />
          </div>
        </div>

        <!-- Status Merah / Keuangan -->
        <div
          :class="[
            'rounded-2xl p-4 md:px-5 border flex items-center justify-between gap-3',
            isDark
              ? 'bg-[#171E26] border-rose-900/50'
              : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
          ]"
        >
          <div>
            <div class="text-xs font-semibold" :class="isDark ? 'text-rose-400' : 'text-rose-700'">
              {{ mode === "arrival" ? "Antre Keuangan" : "Status Merah" }}
            </div>
            <div
              class="text-3xl md:text-4xl font-extrabold tabular-nums mt-1 leading-none"
              :class="isDark ? 'text-rose-400' : 'text-rose-600'"
            >
              {{ mode === "arrival" ? summary.waitingFinance : summary.red }}
            </div>
            <div class="text-[11px] font-medium mt-1.5" :class="isDark ? 'text-slate-500' : 'text-slate-400'">
              Diarahkan ke Bagian Keuangan
            </div>
          </div>
          <div
            :class="[
              'w-12 h-12 rounded-2xl flex items-center justify-center shrink-0',
              isDark ? 'bg-rose-500/15 text-rose-400' : 'bg-rose-50 text-rose-600',
            ]"
          >
            <Icon icon="solar:shield-warning-bold-duotone" class="w-6 h-6" />
          </div>
        </div>
      </section>

      <!-- Main 2-Column Body (Fits comfortably in 1 viewport on desktop/fullscreen) -->
      <main class="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
        <!-- LEFT 7 COLS: Jenjang Progress Charts (MA & MTs) + Compact Latest Scan Strip -->
        <section class="lg:col-span-7 flex flex-col gap-4 min-h-0">
          <!-- 2 Clean Progress Cards: MA & MTs -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 min-h-0">
            <!-- Santri MA -->
            <div
              :class="[
                'rounded-2xl p-5 border flex flex-col justify-between min-h-[260px]',
                isDark
                  ? 'bg-[#171E26] border-slate-800/90'
                  : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
              ]"
            >
              <div class="flex items-center justify-between">
                <div>
                  <div class="text-sm font-extrabold tracking-tight">Santri MA</div>
                  <div class="text-xs" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                    Madrasah Aliyah (Kelas X–XII)
                  </div>
                </div>
                <span
                  class="px-2.5 py-1 rounded-full text-xs font-bold tabular-nums"
                  :class="isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700'"
                >
                  {{ maLevel.total }} Santri
                </span>
              </div>

              <div class="my-4 flex items-center justify-center">
                <div class="relative w-40 h-40 xl:w-44 xl:h-44">
                  <Doughnut :data="maChartData" :options="chartOptions" />
                  <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span class="text-3xl xl:text-4xl font-extrabold tabular-nums tracking-tight">
                      {{ maLevel.scannedPct }}%
                    </span>
                    <span
                      class="text-[11px] font-semibold mt-0.5"
                      :class="isDark ? 'text-slate-400' : 'text-slate-500'"
                    >
                      Sudah Scan
                    </span>
                  </div>
                </div>
              </div>

              <div
                class="pt-3.5 border-t grid grid-cols-2 gap-3"
                :class="isDark ? 'border-slate-800' : 'border-slate-100'"
              >
                <div
                  class="rounded-xl px-3 py-2"
                  :class="isDark ? 'bg-emerald-500/10' : 'bg-emerald-50/70'"
                >
                  <div class="text-[11px] font-semibold" :class="isDark ? 'text-emerald-300' : 'text-emerald-700'">
                    Sudah Scan
                  </div>
                  <div
                    class="text-xl font-extrabold tabular-nums"
                    :class="isDark ? 'text-emerald-400' : 'text-emerald-700'"
                  >
                    {{ maLevel.scanned }}
                  </div>
                </div>
                <div
                  class="rounded-xl px-3 py-2"
                  :class="isDark ? 'bg-slate-800/70' : 'bg-slate-50'"
                >
                  <div class="text-[11px] font-semibold" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                    Belum Scan
                  </div>
                  <div class="text-xl font-extrabold tabular-nums">
                    {{ maLevel.notScanned }}
                  </div>
                </div>
              </div>
            </div>

            <!-- Santri MTs -->
            <div
              :class="[
                'rounded-2xl p-5 border flex flex-col justify-between min-h-[260px]',
                isDark
                  ? 'bg-[#171E26] border-slate-800/90'
                  : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
              ]"
            >
              <div class="flex items-center justify-between">
                <div>
                  <div class="text-sm font-extrabold tracking-tight">Santri MTs</div>
                  <div class="text-xs" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                    Madrasah Tsanawiyah (Kelas VII–IX)
                  </div>
                </div>
                <span
                  class="px-2.5 py-1 rounded-full text-xs font-bold tabular-nums"
                  :class="isDark ? 'bg-sky-500/15 text-sky-300' : 'bg-sky-50 text-sky-700'"
                >
                  {{ mtsLevel.total }} Santri
                </span>
              </div>

              <div class="my-4 flex items-center justify-center">
                <div class="relative w-40 h-40 xl:w-44 xl:h-44">
                  <Doughnut :data="mtsChartData" :options="chartOptions" />
                  <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span class="text-3xl xl:text-4xl font-extrabold tabular-nums tracking-tight">
                      {{ mtsLevel.scannedPct }}%
                    </span>
                    <span
                      class="text-[11px] font-semibold mt-0.5"
                      :class="isDark ? 'text-slate-400' : 'text-slate-500'"
                    >
                      Sudah Scan
                    </span>
                  </div>
                </div>
              </div>

              <div
                class="pt-3.5 border-t grid grid-cols-2 gap-3"
                :class="isDark ? 'border-slate-800' : 'border-slate-100'"
              >
                <div
                  class="rounded-xl px-3 py-2"
                  :class="isDark ? 'bg-sky-500/10' : 'bg-sky-50/70'"
                >
                  <div class="text-[11px] font-semibold" :class="isDark ? 'text-sky-300' : 'text-sky-700'">
                    Sudah Scan
                  </div>
                  <div
                    class="text-xl font-extrabold tabular-nums"
                    :class="isDark ? 'text-sky-400' : 'text-sky-700'"
                  >
                    {{ mtsLevel.scanned }}
                  </div>
                </div>
                <div
                  class="rounded-xl px-3 py-2"
                  :class="isDark ? 'bg-slate-800/70' : 'bg-slate-50'"
                >
                  <div class="text-[11px] font-semibold" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                    Belum Scan
                  </div>
                  <div class="text-xl font-extrabold tabular-nums">
                    {{ mtsLevel.notScanned }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Compact Latest Scan Status Strip (replaces oversized empty placeholder) -->
          <div
            v-if="spotlightScan"
            @click="showScanPopup(spotlightScan)"
            :class="[
              'rounded-2xl px-5 py-4 border flex items-center justify-between gap-4 shrink-0 cursor-pointer transition hover:shadow-md',
              spotlightScan.color === 'green'
                ? isDark
                  ? 'bg-emerald-950/40 border-emerald-700/60'
                  : 'bg-emerald-50/80 border-emerald-200'
                : isDark
                ? 'bg-rose-950/40 border-rose-700/60'
                : 'bg-rose-50/80 border-rose-200',
            ]"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <div
                :class="[
                  'w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 text-white shadow-sm',
                  spotlightScan.color === 'green' ? 'bg-emerald-600' : 'bg-rose-600',
                ]"
              >
                <Icon
                  :icon="spotlightScan.color === 'green' ? 'solar:check-circle-bold' : 'solar:danger-circle-bold'"
                  class="w-7 h-7"
                />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span
                    :class="spotlightScan.color === 'green' ? 'bg-emerald-600' : 'bg-rose-600'"
                    class="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider text-white"
                  >
                    {{ spotlightScan.color === "green" ? "HIJAU" : "MERAH" }}
                  </span>
                  <span class="text-base font-extrabold truncate">
                    {{ spotlightScan.student?.fullName }}
                  </span>
                </div>
                <div
                  class="text-xs font-medium mt-0.5 truncate"
                  :class="isDark ? 'text-slate-300' : 'text-slate-600'"
                >
                  NIS {{ spotlightScan.student?.nisSantri || spotlightScan.student?.nis || "-" }}
                  • {{ spotlightScan.student?.className || "-" }}
                  • Kamar {{ spotlightScan.student?.roomName || "-" }}
                </div>
              </div>
            </div>

            <div class="text-right shrink-0 hidden sm:block">
              <div
                class="text-xs font-bold"
                :class="
                  spotlightScan.color === 'green'
                    ? isDark
                      ? 'text-emerald-300'
                      : 'text-emerald-700'
                    : isDark
                    ? 'text-rose-300'
                    : 'text-rose-700'
                "
              >
                {{ spotlightScan.title }}
              </div>
              <div class="text-[11px] font-mono tabular-nums mt-0.5" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                {{ formatTimeOnly(spotlightScan.scannedAt) }}
              </div>
            </div>
          </div>

          <!-- Slim Ready Status Bar when no scan yet -->
          <div
            v-else
            :class="[
              'rounded-2xl px-5 py-3.5 border flex items-center justify-between gap-4 shrink-0',
              isDark
                ? 'bg-[#171E26] border-slate-800/90'
                : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
            ]"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div
                :class="[
                  'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                  isDark ? 'bg-slate-800 text-emerald-400' : 'bg-[#602515]/10 text-[#602515]',
                ]"
              >
                <Icon icon="solar:qr-code-bold-duotone" class="w-5 h-5" />
              </div>
              <div class="min-w-0">
                <div class="text-sm font-bold truncate">Siap Memindai Kartu Santri</div>
                <div class="text-xs truncate" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                  Pop-up status Hijau / Merah akan muncul otomatis saat kartu dipindai di meja panitia.
                </div>
              </div>
            </div>
            <span
              class="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold shrink-0"
              :class="isDark ? 'text-emerald-400' : 'text-emerald-700'"
            >
              <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              Siaga
            </span>
          </div>
        </section>

        <!-- RIGHT 5 COLS: Live Recent Scans Feed -->
        <section
          :class="[
            'lg:col-span-5 rounded-2xl p-5 border flex flex-col min-h-[280px] lg:min-h-0',
            isDark
              ? 'bg-[#171E26] border-slate-800/90'
              : 'bg-white border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
          ]"
        >
          <div class="flex items-center justify-between mb-3.5 shrink-0">
            <div class="flex items-center gap-2">
              <Icon
                icon="solar:history-bold-duotone"
                class="w-5 h-5"
                :class="isDark ? 'text-amber-400' : 'text-[#602515]'"
              />
              <h2 class="text-sm font-extrabold tracking-tight">Pemindaian Terakhir</h2>
            </div>
            <span
              class="text-[11px] font-medium tabular-nums"
              :class="isDark ? 'text-slate-400' : 'text-slate-500'"
            >
              Update {{ lastUpdatedText || "-" }}
            </span>
          </div>

          <div
            v-if="liveScans.length === 0"
            class="flex-1 flex flex-col items-center justify-center text-center px-4 py-8"
          >
            <div
              :class="[
                'w-12 h-12 rounded-2xl flex items-center justify-center mb-3',
                isDark ? 'bg-slate-800/80 text-slate-500' : 'bg-slate-100 text-slate-400',
              ]"
            >
              <Icon icon="solar:scanner-bold-duotone" class="w-6 h-6" />
            </div>
            <div class="text-sm font-bold" :class="isDark ? 'text-slate-300' : 'text-slate-700'">
              Belum ada pemindaian
            </div>
            <p class="text-xs mt-1 max-w-xs" :class="isDark ? 'text-slate-500' : 'text-slate-400'">
              Daftar santri yang baru memindai kartu akan tampil secara berurutan di sini.
            </p>
          </div>

          <div v-else class="flex-1 space-y-2.5 overflow-y-auto pr-1 min-h-0">
            <div
              v-for="item in liveScans.slice(0, 10)"
              :key="item.id || item.scannedAt"
              @click="showScanPopup(item)"
              :class="[
                'p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition',
                isDark
                  ? 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                  : 'bg-slate-50/80 border-slate-200/70 hover:bg-white hover:shadow-xs',
              ]"
            >
              <div class="flex items-center gap-3 min-w-0">
                <div
                  :class="[
                    'w-9 h-9 rounded-xl flex items-center justify-center text-xs font-extrabold shrink-0',
                    item.color === 'green'
                      ? isDark
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-emerald-100 text-emerald-700'
                      : isDark
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-rose-100 text-rose-700',
                  ]"
                >
                  {{ getInitials(item.student?.fullName) }}
                </div>
                <div class="min-w-0">
                  <div class="font-bold text-sm truncate">
                    {{ item.student?.fullName }}
                  </div>
                  <div
                    class="text-xs truncate"
                    :class="isDark ? 'text-slate-400' : 'text-slate-500'"
                  >
                    {{ item.student?.nisSantri || item.student?.nis || "-" }} •
                    {{ item.student?.className || "-" }} •
                    {{ item.student?.roomName || "-" }}
                  </div>
                </div>
              </div>

              <div class="text-right shrink-0">
                <span
                  :class="
                    item.color === 'green'
                      ? isDark
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-100 text-emerald-800'
                      : isDark
                      ? 'bg-rose-600 text-white'
                      : 'bg-rose-100 text-rose-800'
                  "
                  class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold"
                >
                  <span
                    class="w-1.5 h-1.5 rounded-full"
                    :class="item.color === 'green' ? 'bg-emerald-500' : 'bg-rose-500'"
                  ></span>
                  {{ item.color === "green" ? "HIJAU" : "MERAH" }}
                </span>
                <div
                  class="text-[10px] font-mono tabular-nums mt-1"
                  :class="isDark ? 'text-slate-500' : 'text-slate-400'"
                >
                  {{ formatTimeOnly(item.scannedAt) }}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>

    <!-- Animated Scan Status Pop-up Overlay -->
    <Transition name="scan-popup">
      <div
        v-if="popupVisible && popupScan"
        @click="closeScanPopup"
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-md p-4 md:p-8"
      >
        <div
          :key="popupKey"
          @click.stop
          :class="[
            'relative w-full max-w-2xl rounded-3xl overflow-hidden shadow-2xl border-2',
            isDark ? 'bg-[#171E26] text-white' : 'bg-white text-slate-900',
            popupScan.color === 'green'
              ? 'border-emerald-500 shadow-emerald-500/25'
              : 'border-rose-500 shadow-rose-500/25',
          ]"
        >
          <!-- Colored Status Banner Top -->
          <div
            :class="[
              'relative px-7 pt-8 pb-7 text-center text-white',
              popupScan.color === 'green'
                ? 'bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700'
                : 'bg-gradient-to-br from-rose-500 via-rose-600 to-red-700',
            ]"
          >
            <button
              @click="closeScanPopup"
              class="absolute top-4 right-4 w-9 h-9 rounded-full bg-black/20 hover:bg-black/35 flex items-center justify-center text-white/90 transition"
              title="Tutup"
            >
              <Icon icon="solar:close-circle-bold" class="w-5 h-5" />
            </button>

            <!-- Animated Icon Halo -->
            <div class="w-24 h-24 md:w-28 md:h-28 mx-auto rounded-full bg-white/20 flex items-center justify-center relative mb-4">
              <span
                class="absolute inset-0 rounded-full animate-ping opacity-35"
                :class="popupScan.color === 'green' ? 'bg-emerald-200' : 'bg-rose-200'"
              ></span>
              <Icon
                :icon="popupScan.color === 'green' ? 'solar:check-circle-bold' : 'solar:danger-circle-bold'"
                :class="[
                  'w-16 h-16 md:w-20 md:h-20 text-white relative z-10',
                  popupScan.color === 'green' ? 'animate-pop-icon' : 'animate-shake-icon',
                ]"
              />
            </div>

            <div class="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-black/20 text-xs font-extrabold uppercase tracking-widest mb-2.5">
              <span>STATUS {{ popupScan.color === "green" ? "HIJAU" : "MERAH" }}</span>
              <span>•</span>
              <span>{{ popupScan.mode === "departure" ? "KEPULANGAN" : "KEDATANGAN" }}</span>
            </div>

            <h2 class="text-3xl md:text-4xl font-black tracking-tight leading-tight">
              {{ popupScan.title }}
            </h2>
            <p class="text-white/95 text-base md:text-lg font-medium mt-1.5 max-w-xl mx-auto">
              {{ popupScan.message }}
            </p>
          </div>

          <!-- Student Identity Details -->
          <div class="px-7 py-6">
            <div class="text-center mb-5">
              <div
                class="text-[11px] font-bold uppercase tracking-wider"
                :class="isDark ? 'text-slate-400' : 'text-slate-500'"
              >
                Nama Santri
              </div>
              <div class="text-2xl md:text-3xl font-extrabold tracking-tight mt-0.5">
                {{ popupScan.student?.fullName }}
              </div>
            </div>

            <div
              class="grid grid-cols-3 gap-3 rounded-2xl p-4 text-center"
              :class="isDark ? 'bg-slate-800/70' : 'bg-slate-50 border border-slate-200/70'"
            >
              <div>
                <div class="text-[11px] font-semibold uppercase" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                  NIS Santri
                </div>
                <div class="text-base md:text-lg font-extrabold font-mono mt-0.5">
                  {{ popupScan.student?.nisSantri || popupScan.student?.nis || "-" }}
                </div>
              </div>
              <div class="border-x" :class="isDark ? 'border-slate-700' : 'border-slate-200'">
                <div class="text-[11px] font-semibold uppercase" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                  Kelas
                </div>
                <div class="text-base md:text-lg font-extrabold mt-0.5">
                  {{ popupScan.student?.className || "-" }}
                </div>
              </div>
              <div>
                <div class="text-[11px] font-semibold uppercase" :class="isDark ? 'text-slate-400' : 'text-slate-500'">
                  Kamar
                </div>
                <div class="text-base md:text-lg font-extrabold mt-0.5">
                  {{ popupScan.student?.roomName || "-" }}
                </div>
              </div>
            </div>

            <!-- Auto-close Countdown Bar -->
            <div
              class="mt-5 h-1.5 w-full rounded-full overflow-hidden"
              :class="isDark ? 'bg-slate-800' : 'bg-slate-100'"
            >
              <div
                :class="popupScan.color === 'green' ? 'bg-emerald-500' : 'bg-rose-500'"
                class="h-full rounded-full animate-countdown-5s"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.scan-popup-enter-active {
  transition: opacity 0.22s ease, transform 0.34s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.scan-popup-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease-in;
}
.scan-popup-enter-from {
  opacity: 0;
  transform: scale(0.86);
}
.scan-popup-leave-to {
  opacity: 0;
  transform: scale(0.94);
}

@keyframes popIcon {
  0% {
    transform: scale(0.45);
    opacity: 0;
  }
  70% {
    transform: scale(1.12);
    opacity: 1;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}

@keyframes shakeIcon {
  0%, 100% {
    transform: translateX(0);
  }
  15% {
    transform: translateX(-8px) rotate(-4deg);
  }
  30% {
    transform: translateX(8px) rotate(4deg);
  }
  45% {
    transform: translateX(-6px) rotate(-3deg);
  }
  60% {
    transform: translateX(6px) rotate(3deg);
  }
  75% {
    transform: translateX(-3px);
  }
}

@keyframes countdown5s {
  from {
    width: 100%;
  }
  to {
    width: 0%;
  }
}

.animate-pop-icon {
  animation: popIcon 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}

.animate-shake-icon {
  animation: shakeIcon 0.55s ease-in-out;
}

.animate-countdown-5s {
  animation: countdown5s 5s linear forwards;
}
</style>
