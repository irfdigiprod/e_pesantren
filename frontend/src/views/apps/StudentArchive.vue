<template>
  <div>
    <DataTable
      :title="pageConfig.title"
      :description="pageConfig.description"
      :icon="pageConfig.icon"
      :items="students"
      :columns="columns"
      :loading="loading"
      v-model:viewMode="viewMode"
      v-model:search="filters.search"
      searchPlaceholder="Cari nama, NISN, atau No. Santri..."
      :pagination="pagination"
      @update:search="onSearchInput"
      @update:limit="changeLimit"
      @page-change="changePage"
    >
      <!-- Header Actions -->
      <template #header-actions>
        <button
          @click="openTransitionModal"
          class="flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white transition-colors"
          style="background: #602515"
        >
          <Icon icon="solar:user-plus-bold-duotone" class="text-lg" />
          <span>{{
            isMutasi ? "Catat Mutasi Santri" : "Luluskan Santri"
          }}</span>
        </button>
      </template>

      <!-- Filter Dropdown -->
      <template #filters>
        <div class="space-y-4">
          <div v-if="isMutasi">
            <label
              class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5"
              >Jenis Mutasi</label
            >
            <select
              v-model="filters.mutasiType"
              @change="fetchStudents(1)"
              class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800 bg-white"
            >
              <option value="transferred,dropped">
                Semua (Pindah & Keluar)
              </option>
              <option value="transferred">Pindah</option>
              <option value="dropped">Keluar</option>
            </select>
          </div>

          <div>
            <label
              class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5"
              >Jenis Kelamin</label
            >
            <select
              v-model="filters.gender"
              @change="fetchStudents(1)"
              class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800 bg-white"
            >
              <option value="">Semua</option>
              <option value="male">Laki-laki</option>
              <option value="female">Perempuan</option>
            </select>
          </div>

          <button
            @click="resetFilters"
            class="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            Reset Filter
          </button>
        </div>
      </template>

      <!-- Cell: FullName -->
      <template #cell-fullName="{ item }">
        <div class="flex items-center gap-3">
          <div
            class="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-semibold text-xs shrink-0"
          >
            {{ getInitials(item.fullName) }}
          </div>
          <div>
            <div class="font-medium text-slate-800">{{ item.fullName }}</div>
            <div v-if="item.nis" class="text-xs text-slate-400 font-mono">
              NIS: {{ item.nis }}
            </div>
          </div>
        </div>
      </template>

      <!-- Cell: No. Santri -->
      <template #cell-nisSantri="{ item }">
        <span class="font-mono text-slate-600 text-xs">{{
          item.nisSantri || "-"
        }}</span>
      </template>

      <!-- Cell: NISN -->
      <template #cell-nisn="{ item }">
        <span class="font-mono text-slate-600 text-xs">{{
          item.nisn || "-"
        }}</span>
      </template>

      <!-- Cell: Gender -->
      <template #cell-gender="{ item }">
        <span
          class="px-2 py-0.5 rounded-full text-xs font-medium"
          :class="
            item.gender === 'male'
              ? 'bg-sky-50 text-sky-700'
              : item.gender === 'female'
                ? 'bg-pink-50 text-pink-700'
                : 'bg-amber-50 text-amber-700'
          "
        >
          {{
            item.gender === "male"
              ? "Laki-laki"
              : item.gender === "female"
                ? "Perempuan"
                : "Belum diisi"
          }}
        </span>
      </template>

      <!-- Cell: Kelas Terakhir -->
      <template #cell-lastClass="{ item }">
        <div v-if="item.class" class="text-sm text-slate-700">
          <span class="font-medium">{{ item.class.name }}</span>
          <div v-if="item.class.academicYear" class="text-xs text-slate-400">
            TA {{ item.class.academicYear }}
          </div>
        </div>
        <span v-else class="text-slate-400 text-xs">-</span>
      </template>

      <!-- Cell: Status -->
      <template #cell-status="{ item }">
        <span
          class="px-2.5 py-1 rounded-full text-xs font-medium"
          :class="{
            'bg-blue-100 text-blue-700': item.status === 'graduated',
            'bg-amber-100 text-amber-700': item.status === 'transferred',
            'bg-red-100 text-red-700': item.status === 'dropped',
          }"
        >
          {{ formatStatus(item.status) }}
        </span>
      </template>

      <!-- Cell: Tanggal -->
      <template #cell-effectiveDate="{ item }">
        <span class="text-xs text-slate-600">
          {{
            formatDate(
              item.latestStatusHistory?.effectiveFrom || item.updatedAt,
            )
          }}
        </span>
      </template>

      <!-- Cell: Alasan / Keterangan -->
      <template #cell-reason="{ item }">
        <span
          class="text-xs text-slate-600 line-clamp-2 max-w-[240px]"
          :title="item.latestStatusHistory?.reason || ''"
        >
          {{ item.latestStatusHistory?.reason || "-" }}
        </span>
      </template>

      <!-- Cell: Actions -->
      <template #cell-actions="{ item }">
        <div class="flex justify-end gap-1.5">
          <button
            @click="viewProfile(item)"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-900 hover:bg-amber-100 transition-colors border border-amber-200"
            title="Lihat Profil & Riwayat Historikal"
          >
            <Icon icon="solar:history-bold-duotone" class="text-sm" />
            Riwayat
          </button>
          <button
            @click="confirmRestore(item)"
            class="p-1.5 rounded-lg text-xs text-emerald-700 hover:bg-emerald-50 border border-transparent hover:border-emerald-200 transition-colors"
            title="Kembalikan ke Santri Aktif"
          >
            <Icon icon="solar:restart-bold-duotone" class="text-base" />
          </button>
        </div>
      </template>

      <!-- Grid View Card -->
      <template #grid-item="{ item }">
        <div
          class="bg-white rounded-xl border border-slate-200 p-4 hover:shadow-md transition-shadow flex flex-col justify-between gap-3"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div
                class="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-semibold text-sm shrink-0"
              >
                {{ getInitials(item.fullName) }}
              </div>
              <div class="min-w-0">
                <div class="font-semibold text-slate-800 truncate">
                  {{ item.fullName }}
                </div>
                <div class="text-xs text-slate-500 font-mono truncate">
                  {{ item.nisn ? `NISN: ${item.nisn}` : `NIS: ${item.nis}` }}
                </div>
              </div>
            </div>
            <span
              class="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
              :class="{
                'bg-blue-100 text-blue-700': item.status === 'graduated',
                'bg-amber-100 text-amber-700': item.status === 'transferred',
                'bg-red-100 text-red-700': item.status === 'dropped',
              }"
            >
              {{ formatStatus(item.status) }}
            </span>
          </div>

          <div class="text-xs text-slate-600 space-y-1 border-t pt-2.5">
            <div class="flex justify-between">
              <span class="text-slate-400">No. Santri:</span>
              <span class="font-mono">{{ item.nisSantri || "-" }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-400">Kelas Terakhir:</span>
              <span>{{
                item.class
                  ? `${item.class.name}${item.class.academicYear ? ` (${item.class.academicYear})` : ""}`
                  : "-"
              }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-400">{{
                isMutasi ? "Tgl Mutasi:" : "Tgl Lulus:"
              }}</span>
              <span>{{
                formatDate(
                  item.latestStatusHistory?.effectiveFrom || item.updatedAt,
                )
              }}</span>
            </div>
            <div
              v-if="item.latestStatusHistory?.reason"
              class="text-slate-500 italic pt-1 line-clamp-2"
            >
              "{{ item.latestStatusHistory.reason }}"
            </div>
          </div>

          <div class="flex gap-2">
            <button
              @click="viewProfile(item)"
              class="flex-1 py-2 rounded-lg text-xs font-medium bg-amber-50 text-amber-900 hover:bg-amber-100 transition-colors border border-amber-200 flex items-center justify-center gap-1.5"
            >
              <Icon icon="solar:history-bold-duotone" class="text-sm" />
              Lihat Riwayat
            </button>
            <button
              @click="confirmRestore(item)"
              class="px-3 py-2 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors border border-emerald-200"
              title="Kembalikan ke Santri Aktif"
            >
              <Icon icon="solar:restart-bold-duotone" class="text-sm" />
            </button>
          </div>
        </div>
      </template>
    </DataTable>

    <!-- Modal: Tambah Mutasi / Luluskan Santri -->
    <div
      v-if="transitionModal.show"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div
        class="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden"
      >
        <div class="flex items-center justify-between px-6 py-4 border-b">
          <div>
            <h3 class="text-base font-semibold text-slate-800">
              {{
                isMutasi ? "Catat Mutasi / Keluar Santri" : "Luluskan Santri"
              }}
            </h3>
            <p class="text-xs text-slate-500">
              Cari santri aktif lalu tentukan detail
              {{ isMutasi ? "mutasi" : "kelulusan" }}.
            </p>
          </div>
          <button
            @click="transitionModal.show = false"
            class="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"
          >
            <Icon icon="solar:close-circle-line-duotone" class="text-xl" />
          </button>
        </div>

        <form @submit.prevent="submitTransition" class="p-6 space-y-4">
          <div
            v-if="transitionModal.error"
            class="p-3 rounded-lg bg-red-50 text-red-700 text-xs border border-red-200"
          >
            {{ transitionModal.error }}
          </div>

          <!-- 1. Cari & Pilih Santri Aktif -->
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5"
              >Cari Santri Aktif (Nama / NISN / No. Santri) *</label
            >
            <div v-if="transitionModal.selectedStudent" class="mb-2">
              <div
                class="flex items-center justify-between p-3 rounded-xl bg-amber-50 border border-amber-200"
              >
                <div>
                  <div class="font-semibold text-sm text-slate-800">
                    {{ transitionModal.selectedStudent.fullName }}
                  </div>
                  <div class="text-xs text-slate-500 font-mono">
                    No. Santri:
                    {{ transitionModal.selectedStudent.nisSantri || "-" }} •
                    NISN: {{ transitionModal.selectedStudent.nisn || "-" }}
                    <span v-if="transitionModal.selectedStudent.class">
                      • Kelas {{ transitionModal.selectedStudent.class.name }}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  @click="clearSelectedStudent"
                  class="text-xs text-amber-900 hover:underline font-medium"
                >
                  Ganti
                </button>
              </div>
            </div>

            <div v-else class="relative">
              <input
                v-model="candidateQuery"
                @input="onCandidateSearch"
                type="text"
                placeholder="Ketik nama santri, NISN, atau No. Santri..."
                class="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800"
              />
              <div
                v-if="loadingCandidates"
                class="text-xs text-slate-400 mt-1.5"
              >
                Mencari santri aktif...
              </div>
              <div
                v-else-if="candidateResults.length > 0"
                class="mt-1.5 max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y bg-white shadow-sm"
              >
                <button
                  v-for="s in candidateResults"
                  :key="s.id"
                  type="button"
                  @click="selectCandidate(s)"
                  class="w-full px-3.5 py-2 text-left hover:bg-amber-50/60 transition-colors flex items-center justify-between"
                >
                  <div>
                    <div class="text-sm font-medium text-slate-800">
                      {{ s.fullName }}
                    </div>
                    <div class="text-xs text-slate-500 font-mono">
                      No. Santri: {{ s.nisSantri || "-" }} | NISN:
                      {{ s.nisn || "-" }}
                    </div>
                  </div>
                  <span
                    v-if="s.class"
                    class="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600"
                  >
                    {{ s.class.name }}
                  </span>
                </button>
              </div>
              <div
                v-else-if="candidateQuery.trim().length > 0"
                class="text-xs text-slate-400 mt-1.5"
              >
                Santri aktif tidak ditemukan.
              </div>
            </div>
          </div>

          <!-- 2. Status & Tanggal -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div v-if="isMutasi">
              <label class="block text-xs font-semibold text-slate-600 mb-1.5"
                >Jenis Mutasi *</label
              >
              <select
                v-model="transitionForm.status"
                class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800 bg-white"
              >
                <option value="transferred">Pindah (Mutasi Keluar)</option>
                <option value="dropped">Keluar / Berhenti</option>
              </select>
            </div>
            <div v-else>
              <label class="block text-xs font-semibold text-slate-600 mb-1.5"
                >Status Baru</label
              >
              <input
                type="text"
                value="Lulus (Alumni)"
                disabled
                class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-600"
              />
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-600 mb-1.5"
                >{{ isMutasi ? "Tanggal Mutasi" : "Tanggal Lulus" }} *</label
              >
              <input
                v-model="transitionForm.effectiveDate"
                type="date"
                required
                class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800"
              />
            </div>
          </div>

          <!-- 3. Mutasi Ke / Melanjutkan Ke -->
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">
              {{
                isMutasi
                  ? "Mutasi Ke / Alasan Mutasi *"
                  : "Melanjutkan Ke"
              }}
            </label>
            <select
              v-model="transitionForm.destination"
              :required="isMutasi"
              class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800 bg-white"
            >
              <option value="" disabled>
                {{
                  isMutasi ? "Pilih tujuan / alasan mutasi..." : "Pilih tujuan..."
                }}
              </option>
              <option
                v-for="opt in destinationOptions"
                :key="opt"
                :value="opt"
              >
                {{ opt }}
              </option>
            </select>
          </div>

          <!-- 4. Nama Lembaga Tujuan & Catatan -->
          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5">
              {{
                isMutasi
                  ? "Nama Sekolah / Pesantren Tujuan"
                  : "Nama Kampus / Instansi Tujuan"
              }}
            </label>
            <input
              v-model="transitionForm.institutionName"
              type="text"
              :placeholder="
                isMutasi
                  ? 'Contoh: MAN 1 Jakarta / PP Al-Munawwir'
                  : 'Contoh: UIN Sunan Gunung Djati'
              "
              class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800"
            />
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-600 mb-1.5"
              >Catatan / No. Surat Keterangan</label
            >
            <textarea
              v-model="transitionForm.notes"
              rows="2"
              placeholder="Nomor surat mutasi/kelulusan atau catatan tambahan..."
              class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-amber-800"
            ></textarea>
          </div>

          <div class="flex justify-end gap-2 pt-2 border-t">
            <button
              type="button"
              @click="transitionModal.show = false"
              class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="submit"
              :disabled="savingTransition || !transitionModal.selectedStudent"
              class="px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50"
              style="background: #602515"
            >
              {{ savingTransition ? "Menyimpan..." : "Simpan Status" }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Confirm Restore Modal -->
    <ConfirmModal
      :isOpen="restoreConfirm.show"
      title="Kembalikan ke Santri Aktif?"
      :message="`Yakin ingin mengembalikan ${restoreConfirm.item?.fullName || 'santri ini'} ke status Aktif?`"
      confirmText="Ya, Aktifkan"
      @confirm="executeRestore"
      @cancel="restoreConfirm.show = false"
    />

    <!-- Status Modal -->
    <StatusModal
      :isOpen="statusModal.show"
      :type="statusModal.type"
      :title="statusModal.title"
      :message="statusModal.message"
      @close="statusModal.show = false"
    />
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Icon } from "@iconify/vue";
import DataTable from "@/components/ui/DataTable.vue";
import ConfirmModal from "@/components/ui/ConfirmModal.vue";
import StatusModal from "@/components/ui/StatusModal.vue";
import { studentsApi } from "@/services/api.js";

const route = useRoute();
const router = useRouter();

const isMutasi = computed(() => route.meta?.archiveMode === "mutasi");

const pageConfig = computed(() =>
  isMutasi.value
    ? {
        title: "Mutasi Santri",
        description:
          "Arsip santri pindah dan keluar beserta riwayat historikalnya",
        icon: "solar:user-cross-rounded-line-duotone",
      }
    : {
        title: "Data Alumni",
        description:
          "Arsip santri yang telah lulus beserta riwayat historikalnya",
        icon: "solar:square-academic-cap-line-duotone",
      },
);

const destinationOptions = computed(() =>
  isMutasi.value
    ? [
        "Madrasah / Sekolah Lain (Kemenag / Kemendikbud)",
        "Pondok Pesantren Lain",
        "Pendidikan Kesetaraan / Paket",
        "Pindah Domisili Keluarga",
        "Mengundurkan Diri / Permintaan Orang Tua",
        "Dikeluarkan / Pelanggaran Tata Tertib",
        "Lainnya",
      ]
    : [
        "PTKIN (UIN / IAIN / STAIN)",
        "Perguruan Tinggi Negeri / Swasta (PTN / PTS)",
        "Universitas Luar Negeri / Timur Tengah",
        "Pondok Pesantren / Ma'had Aly",
        "Bekerja / Wirausaha",
        "Lainnya",
      ],
);

const loading = ref(false);
const students = ref([]);
const viewMode = ref("table");

const filters = reactive({
  search: "",
  gender: "",
  mutasiType: "transferred,dropped",
});

const pagination = reactive({
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
});

const columns = computed(() => [
  { label: "Nama Santri", field: "fullName", sortable: true },
  { label: "No. Santri", field: "nisSantri" },
  { label: "NISN", field: "nisn" },
  { label: "Gender", field: "gender" },
  { label: "Kelas Terakhir", field: "lastClass" },
  { label: "Status", field: "status" },
  {
    label: isMutasi.value ? "Tgl Mutasi" : "Tgl Lulus",
    field: "effectiveDate",
  },
  { label: "Keterangan", field: "reason" },
  { label: "Aksi", field: "actions", align: "right" },
]);

// Transition Modal State
const transitionModal = reactive({
  show: false,
  selectedStudent: null,
  error: "",
});
const savingTransition = ref(false);
const candidateQuery = ref("");
const candidateResults = ref([]);
const loadingCandidates = ref(false);

const transitionForm = reactive({
  status: "transferred",
  effectiveDate: new Date().toISOString().split("T")[0],
  destination: "",
  institutionName: "",
  notes: "",
});

const restoreConfirm = reactive({ show: false, item: null });
const statusModal = reactive({
  show: false,
  type: "success",
  title: "",
  message: "",
});

let searchTimer = null;
let candidateTimer = null;

function onSearchInput(val) {
  filters.search = val;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    fetchStudents(1);
  }, 300);
}

function changeLimit(newLimit) {
  pagination.limit = newLimit;
  fetchStudents(1);
}

function changePage(newPage) {
  fetchStudents(newPage);
}

function resetFilters() {
  filters.search = "";
  filters.gender = "";
  filters.mutasiType = "transferred,dropped";
  fetchStudents(1);
}

function getInitials(name) {
  if (!name) return "?";
  return name
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();
}

function formatStatus(status) {
  const map = {
    graduated: "Lulus",
    transferred: "Pindah",
    dropped: "Keluar",
  };
  return map[status] || status;
}

function formatDate(val) {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function viewProfile(item) {
  const isMobile = route.path.startsWith("/mobile-dashboard");
  router.push({
    name: isMobile ? "MobileStudentProfile" : "StudentProfile",
    params: { id: item.id },
  });
}

function openTransitionModal() {
  transitionModal.selectedStudent = null;
  transitionModal.error = "";
  candidateQuery.value = "";
  candidateResults.value = [];
  transitionForm.status = isMutasi.value ? "transferred" : "graduated";
  transitionForm.effectiveDate = new Date().toISOString().split("T")[0];
  transitionForm.destination = "";
  transitionForm.institutionName = "";
  transitionForm.notes = "";
  transitionModal.show = true;
}

function clearSelectedStudent() {
  transitionModal.selectedStudent = null;
  candidateQuery.value = "";
  candidateResults.value = [];
}

function selectCandidate(student) {
  transitionModal.selectedStudent = student;
  candidateResults.value = [];
}

function onCandidateSearch() {
  clearTimeout(candidateTimer);
  const q = candidateQuery.value.trim();
  if (!q) {
    candidateResults.value = [];
    return;
  }
  candidateTimer = setTimeout(async () => {
    loadingCandidates.value = true;
    try {
      const res = await studentsApi.getAll({
        status: "active",
        search: q,
        limit: 15,
      });
      candidateResults.value = res.data || [];
    } catch (e) {
      console.error("Failed to search active students", e);
      candidateResults.value = [];
    } finally {
      loadingCandidates.value = false;
    }
  }, 300);
}

async function submitTransition() {
  if (!transitionModal.selectedStudent) return;
  savingTransition.value = true;
  transitionModal.error = "";
  try {
    await studentsApi.updateStatus(transitionModal.selectedStudent.id, {
      status: isMutasi.value ? transitionForm.status : "graduated",
      effectiveDate: transitionForm.effectiveDate,
      destination: transitionForm.destination,
      institutionName: transitionForm.institutionName,
      notes: transitionForm.notes,
    });
    transitionModal.show = false;
    statusModal.type = "success";
    statusModal.title = "Berhasil";
    statusModal.message = isMutasi.value
      ? "Data mutasi santri berhasil dicatat."
      : "Santri berhasil diluluskan ke data alumni.";
    statusModal.show = true;
    fetchStudents(1);
  } catch (e) {
    transitionModal.error = e.message || "Gagal menyimpan perubahan status";
  } finally {
    savingTransition.value = false;
  }
}

function confirmRestore(item) {
  restoreConfirm.item = item;
  restoreConfirm.show = true;
}

async function executeRestore() {
  if (!restoreConfirm.item) return;
  try {
    await studentsApi.updateStatus(restoreConfirm.item.id, {
      status: "active",
      notes: "Dikembalikan ke status Aktif",
    });
    restoreConfirm.show = false;
    restoreConfirm.item = null;
    statusModal.type = "success";
    statusModal.title = "Berhasil";
    statusModal.message = "Santri berhasil dikembalikan ke Data Santri Aktif.";
    statusModal.show = true;
    fetchStudents(1);
  } catch (e) {
    restoreConfirm.show = false;
    statusModal.type = "error";
    statusModal.title = "Gagal";
    statusModal.message = e.message || "Gagal mengembalikan status santri";
    statusModal.show = true;
  }
}

async function fetchStudents(page = 1) {
  loading.value = true;
  try {
    const params = {
      status: isMutasi.value ? filters.mutasiType : "graduated",
      page,
      limit: pagination.limit,
    };
    if (filters.search) params.search = filters.search;
    if (filters.gender) params.gender = filters.gender;

    const response = await studentsApi.getAll(params);
    students.value = response.data || [];

    if (response.pagination) {
      pagination.page = Number(response.pagination.page);
      pagination.limit = Number(response.pagination.limit);
      pagination.total = Number(response.pagination.total);
      pagination.totalPages = Number(response.pagination.total_pages);
    }
  } catch (error) {
    console.error("Error fetching archive students:", error);
    students.value = [];
  } finally {
    loading.value = false;
  }
}

watch(
  () => route.meta?.archiveMode,
  () => {
    resetFilters();
  },
);

onMounted(() => {
  fetchStudents(1);
});
</script>
