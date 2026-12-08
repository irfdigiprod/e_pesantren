<script setup>
import { Icon } from "@iconify/vue";
import { ref, computed, onMounted, watch } from "vue";
import { rolesApi, structuralApi, usersApi } from "@/services/api";
import StatusModal from "@/components/ui/StatusModal.vue";

// Tab state: "structural" (utama) | "role" (role akun dasar) | "user" (override per user)
const activeTab = ref("structural");

// ==================== TAB 1: JABATAN STRUKTURAL ====================
const structuralRoles = ref([]);
const structuralSearch = ref("");
const selectedStructuralRoleId = ref(null);
const structuralPermissions = ref([]);
const structuralHasSavedConfig = ref(false);
const structuralLoading = ref(false);
const structuralRolesLoading = ref(false);
const copyFromRoleId = ref("");
const syncingDefaults = ref(false);

const selectedStructuralRole = computed(
  () =>
    structuralRoles.value.find((r) => r.id === selectedStructuralRoleId.value) ||
    null
);

const LEVEL_LABELS = {
  1: "Level 1 — Pimpinan Pesantren",
  2: "Level 2 — Kepala Divisi / Bagian / Madrasah",
  3: "Level 3 — Kepala PJ / Koordinator Unit",
  4: "Level 4 — Staf Struktural / Anggota Unit",
  5: "Level 5 — Fungsional / Pengajar / Musyrif",
};

const groupedStructuralRoles = computed(() => {
  const q = structuralSearch.value.trim().toLowerCase();
  const filtered = q
    ? structuralRoles.value.filter(
        (r) =>
          r.name?.toLowerCase().includes(q) ||
          r.code?.toLowerCase().includes(q) ||
          r.unitName?.toLowerCase().includes(q)
      )
    : structuralRoles.value;

  const groups = {};
  for (const r of filtered) {
    const lvl = r.rankLevel || 5;
    if (!groups[lvl]) groups[lvl] = [];
    groups[lvl].push(r);
  }
  return Object.keys(groups)
    .map(Number)
    .sort((a, b) => a - b)
    .map((level) => ({
      level,
      label: LEVEL_LABELS[level] || `Level ${level}`,
      items: groups[level],
    }));
});

const groupedStructuralPermissions = computed(() => {
  const groups = {};
  structuralPermissions.value.forEach((p) => {
    const cat = p.category || "Lainnya";
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(p);
  });
  return groups;
});

// ==================== TAB 2: ROLE AKUN DASAR ====================
const selectedRole = ref("staff");
const rolePermissions = ref([]);
const roleLoading = ref(false);

const roles = [
  { value: "staff", label: "Pegawai (Default)" },
  { value: "admin", label: "Administrator" },
  { value: "teacher", label: "Guru (Lama)" },
  { value: "clinic", label: "Klinik (Lama)" },
  { value: "student", label: "Santri" },
  { value: "parent", label: "Wali Santri" },
];

const PROTECTED_ADMIN_ROUTES = ["/security/users", "/security/roles"];

function isProtectedForAdmin(path) {
  return (
    selectedRole.value === "admin" && PROTECTED_ADMIN_ROUTES.includes(path)
  );
}

const groupedRolePermissions = computed(() => {
  const groups = {};
  rolePermissions.value.forEach((p) => {
    const cat = p.category || "Lainnya";
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(p);
  });
  return groups;
});

// ==================== TAB 3: OVERRIDE PER USER ====================
const users = ref([]);
const selectedUserId = ref(null);
const userPermissions = ref([]);
const userLoading = ref(false);
const searchQuery = ref("");

const groupedUserPermissions = computed(() => {
  const groups = {};
  userPermissions.value.forEach((p) => {
    const cat = p.category || "Lainnya";
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(p);
  });
  return groups;
});

const filteredUsers = computed(() => {
  if (!searchQuery.value) return users.value;
  const q = searchQuery.value.toLowerCase();
  return users.value.filter(
    (u) =>
      u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q)
  );
});

const selectedUser = computed(
  () => users.value.find((u) => u.id === selectedUserId.value) || null
);

// Status modal
const statusModal = ref({
  show: false,
  type: "success",
  title: "",
  message: "",
});

function showModal(type, title, message) {
  statusModal.value = { show: true, type, title, message };
}

// ==================== LOADERS & ACTIONS ====================

async function loadStructuralRoles(keepSelection = true) {
  structuralRolesLoading.value = true;
  try {
    const res = await rolesApi.getStructuralRoles();
    if (res.success) {
      structuralRoles.value = res.data || [];
      if (
        (!keepSelection ||
          !structuralRoles.value.some(
            (r) => r.id === selectedStructuralRoleId.value
          )) &&
        structuralRoles.value.length > 0
      ) {
        selectedStructuralRoleId.value = structuralRoles.value[0].id;
      }
    }
  } catch (e) {
    console.error("Failed to load structural roles:", e);
  } finally {
    structuralRolesLoading.value = false;
  }
}

async function loadStructuralRolePermissions() {
  if (!selectedStructuralRoleId.value) return;
  structuralLoading.value = true;
  copyFromRoleId.value = "";
  try {
    const res = await rolesApi.getStructuralRolePermissions(
      selectedStructuralRoleId.value
    );
    if (res.success) {
      structuralPermissions.value = res.data || [];
      structuralHasSavedConfig.value = Boolean(res.hasSavedConfig);
    }
  } catch (e) {
    console.error("Failed to load structural role permissions:", e);
    showModal("error", "Gagal Memuat", "Gagal memuat hak akses jabatan");
  } finally {
    structuralLoading.value = false;
  }
}

async function saveStructuralRolePermissions() {
  if (!selectedStructuralRoleId.value) return;
  structuralLoading.value = true;
  try {
    const permissions = structuralPermissions.value.map((p) => ({
      path: p.path,
      isAllowed: Boolean(p.isAllowed),
    }));
    const res = await rolesApi.updateStructuralRolePermissions(
      selectedStructuralRoleId.value,
      permissions
    );
    if (res.success) {
      structuralHasSavedConfig.value = true;
      await loadStructuralRoles(true);
      showModal(
        "success",
        "Berhasil",
        res.message || "Hak akses jabatan berhasil disimpan"
      );
    } else {
      showModal("error", "Gagal", res.message || "Gagal menyimpan hak akses");
    }
  } catch (e) {
    showModal("error", "Gagal", e.message || "Terjadi kesalahan saat menyimpan");
  } finally {
    structuralLoading.value = false;
  }
}

async function copyFromSelectedRole() {
  if (!selectedStructuralRoleId.value || !copyFromRoleId.value) return;
  structuralLoading.value = true;
  try {
    const res = await rolesApi.copyStructuralRolePermissions(
      selectedStructuralRoleId.value,
      Number(copyFromRoleId.value)
    );
    if (res.success) {
      await loadStructuralRolePermissions();
      await loadStructuralRoles(true);
      showModal("success", "Berhasil", res.message);
    }
  } catch (e) {
    showModal("error", "Gagal", e.message || "Gagal menyalin hak akses");
  } finally {
    structuralLoading.value = false;
  }
}

async function syncDefaultCatalogAndPresets() {
  syncingDefaults.value = true;
  try {
    await structuralApi.seedDefaults();
    const res = await rolesApi.seedStructuralPresets(false);
    await loadStructuralRoles(true);
    if (selectedStructuralRoleId.value) {
      await loadStructuralRolePermissions();
    }
    showModal(
      "success",
      "Sinkronisasi Berhasil",
      res.message || "Daftar jabatan bawaan dan hak akses berhasil disinkronkan"
    );
  } catch (e) {
    showModal(
      "error",
      "Gagal Sinkronisasi",
      e.message || "Terjadi kesalahan saat sinkronisasi jabatan"
    );
  } finally {
    syncingDefaults.value = false;
  }
}

function selectAllStructural(isAllowed) {
  structuralPermissions.value.forEach((p) => {
    p.isAllowed = isAllowed;
  });
}

function toggleStructuralCategory(category, isAllowed) {
  structuralPermissions.value.forEach((p) => {
    if ((p.category || "Lainnya") === category) {
      p.isAllowed = isAllowed;
    }
  });
}

// Role akun dasar
async function loadRolePermissions() {
  roleLoading.value = true;
  try {
    const res = await rolesApi.getRolePermissions(selectedRole.value);
    if (res.success) {
      rolePermissions.value = res.data;
    } else {
      showModal("error", "Gagal Memuat", res.message || "Gagal memuat pengaturan");
    }
  } catch (e) {
    showModal("error", "Error", "Terjadi kesalahan saat memuat pengaturan role");
  } finally {
    roleLoading.value = false;
  }
}

async function saveRolePermissions() {
  roleLoading.value = true;
  try {
    const permissions = rolePermissions.value.map((p) => ({
      path: p.path,
      isAllowed: p.isAllowed,
    }));
    const res = await rolesApi.updateRolePermissions(
      selectedRole.value,
      permissions
    );
    if (res.success) {
      showModal("success", "Berhasil", "Pengaturan hak akses role berhasil disimpan");
    } else {
      showModal("error", "Gagal", res.message || "Gagal menyimpan pengaturan");
    }
  } catch (e) {
    showModal("error", "Gagal", "Terjadi kesalahan saat menyimpan pengaturan");
  } finally {
    roleLoading.value = false;
  }
}

function selectAllRole(isAllowed) {
  rolePermissions.value.forEach((p) => {
    if (isProtectedForAdmin(p.path)) {
      p.isAllowed = true;
      return;
    }
    p.isAllowed = isAllowed;
  });
}

function toggleCategoryRole(category, isAllowed) {
  rolePermissions.value.forEach((p) => {
    if ((p.category || "Lainnya") === category) {
      if (isProtectedForAdmin(p.path)) {
        p.isAllowed = true;
        return;
      }
      p.isAllowed = isAllowed;
    }
  });
}

// User overrides
async function loadUsers() {
  try {
    const res = await usersApi.getAll();
    if (res.success) {
      users.value = res.data;
    }
  } catch (e) {
    console.error("Failed to load users:", e);
  }
}

async function loadUserPermissions() {
  if (!selectedUserId.value) return;
  userLoading.value = true;
  try {
    const res = await rolesApi.getUserPermissions(selectedUserId.value);
    if (res.success) {
      userPermissions.value = res.data;
    }
  } catch (e) {
    showModal("error", "Error", "Terjadi kesalahan saat memuat pengaturan user");
  } finally {
    userLoading.value = false;
  }
}

function toggleUserOverride(perm) {
  if (perm.hasOverride) {
    perm.hasOverride = false;
    perm.isAllowed = null;
  } else {
    perm.hasOverride = true;
    perm.isAllowed = true;
  }
}

async function saveUserPermissions() {
  if (!selectedUserId.value) return;
  userLoading.value = true;
  try {
    const permissions = userPermissions.value.map((p) => ({
      path: p.path,
      isAllowed: p.isAllowed,
      hasOverride: p.hasOverride,
    }));
    const res = await rolesApi.updateUserPermissions(
      selectedUserId.value,
      permissions
    );
    if (res.success) {
      showModal("success", "Berhasil", "Pengaturan hak akses user berhasil disimpan");
    }
  } catch (e) {
    showModal("error", "Gagal", "Gagal menyimpan pengaturan");
  } finally {
    userLoading.value = false;
  }
}

function formatBaseRole(role) {
  const map = {
    admin: "Administrator",
    staff: "Pegawai",
    teacher: "Guru",
    clinic: "Klinik",
    student: "Santri",
    parent: "Wali Santri",
  };
  return map[role] || role;
}

watch(selectedStructuralRoleId, () => {
  if (selectedStructuralRoleId.value) loadStructuralRolePermissions();
});
watch(selectedRole, loadRolePermissions);
watch(selectedUserId, loadUserPermissions);

onMounted(async () => {
  await Promise.all([loadStructuralRoles(false), loadRolePermissions(), loadUsers()]);
  if (selectedStructuralRoleId.value) {
    await loadStructuralRolePermissions();
  }
});
</script>

<template>
  <div class="p-4 md:p-6 space-y-6">
    <!-- Header -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div>
        <h1 class="text-xl font-bold text-slate-800">
          Hak Akses &amp; Jabatan
        </h1>
        <p class="text-sm text-slate-500">
          Atur menu aplikasi berdasarkan Jabatan Struktural pegawai, tipe akun dasar, atau pengecualian per akun.
        </p>
      </div>

      <button
        v-if="activeTab === 'structural'"
        @click="syncDefaultCatalogAndPresets"
        :disabled="syncingDefaults"
        class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold shadow-xs transition disabled:opacity-50"
      >
        <Icon
          :icon="syncingDefaults ? 'svg-spinners:ring-resize' : 'solar:refresh-bold'"
          class="w-4 h-4 text-[#602515]"
        />
        <span>Sinkron Jabatan Bawaan</span>
      </button>
    </div>

    <!-- Tabs -->
    <div class="flex overflow-x-auto bg-white rounded-2xl p-1.5 border border-slate-200 shadow-xs gap-1">
      <button
        @click="activeTab = 'structural'"
        :class="
          activeTab === 'structural'
            ? 'bg-[#602515] text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100'
        "
        class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition"
      >
        <Icon icon="solar:diagram-up-bold-duotone" class="w-4 h-4" />
        <span>Jabatan Struktural</span>
      </button>

      <button
        @click="activeTab = 'role'"
        :class="
          activeTab === 'role'
            ? 'bg-[#602515] text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100'
        "
        class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition"
      >
        <Icon icon="solar:shield-user-bold-duotone" class="w-4 h-4" />
        <span>Tipe Akun Dasar</span>
      </button>

      <button
        @click="activeTab = 'user'"
        :class="
          activeTab === 'user'
            ? 'bg-[#602515] text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100'
        "
        class="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition"
      >
        <Icon icon="solar:user-check-bold-duotone" class="w-4 h-4" />
        <span>Khusus per Pengguna</span>
      </button>
    </div>

    <!-- ================================================================ -->
    <!-- TAB 1: JABATAN STRUKTURAL (LEVEL 1 - 5)                          -->
    <!-- ================================================================ -->
    <div v-if="activeTab === 'structural'" class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Left: Daftar Jabatan Struktural Berlevel -->
      <div class="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col max-h-[75vh]">
        <div class="p-4 border-b border-slate-200 space-y-2.5">
          <div class="relative">
            <Icon
              icon="solar:magnifer-linear"
              class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            />
            <input
              v-model="structuralSearch"
              type="text"
              placeholder="Cari jabatan atau unit..."
              class="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-800 outline-none focus:bg-white focus:border-[#602515]"
            />
          </div>
          <p class="text-[11px] text-slate-500">
            Menu setiap pegawai otomatis menggabungkan seluruh jabatan aktif yang dipegang.
          </p>
        </div>

        <div class="flex-1 overflow-y-auto p-3 space-y-4">
          <div v-if="structuralRolesLoading" class="py-10 text-center text-xs text-slate-400">
            Memuat daftar jabatan...
          </div>

          <div
            v-else-if="groupedStructuralRoles.length === 0"
            class="py-10 text-center text-xs text-slate-400 space-y-2"
          >
            <p>Belum ada jabatan struktural.</p>
            <button
              @click="syncDefaultCatalogAndPresets"
              class="px-3 py-1.5 rounded-lg bg-[#602515] text-white font-semibold"
            >
              Isi Jabatan Bawaan
            </button>
          </div>

          <div v-for="grp in groupedStructuralRoles" :key="grp.level" class="space-y-1.5">
            <div class="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {{ grp.label }}
            </div>
            <button
              v-for="role in grp.items"
              :key="role.id"
              @click="selectedStructuralRoleId = role.id"
              :class="[
                'w-full text-left px-3 py-2.5 rounded-xl border transition flex items-center justify-between gap-2',
                selectedStructuralRoleId === role.id
                  ? 'bg-[#602515] text-white border-[#602515] shadow-sm'
                  : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200/80',
              ]"
            >
              <div class="min-w-0">
                <div class="text-xs font-bold truncate">{{ role.name }}</div>
                <div
                  class="text-[11px] truncate"
                  :class="selectedStructuralRoleId === role.id ? 'text-white/75' : 'text-slate-400'"
                >
                  {{ role.unitName || "Umum" }}
                </div>
              </div>
              <span
                :class="
                  selectedStructuralRoleId === role.id
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-600'
                "
                class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
              >
                {{ role.allowedCount }} menu
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- Right: Matriks Menu Jabatan Terpilih -->
      <div class="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
        <div
          v-if="selectedStructuralRole"
          class="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70"
        >
          <div>
            <div class="flex items-center gap-2">
              <h2 class="text-base font-bold text-slate-800">
                {{ selectedStructuralRole.name }}
              </h2>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#602515]/10 text-[#602515]">
                Level {{ selectedStructuralRole.rankLevel }}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              {{ selectedStructuralRole.description || selectedStructuralRole.unitName || "Atur menu yang dapat diakses oleh pemegang jabatan ini." }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <select
              v-model="copyFromRoleId"
              @change="copyFromSelectedRole"
              class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-700"
            >
              <option value="">Salin akses dari...</option>
              <option
                v-for="r in structuralRoles.filter((x) => x.id !== selectedStructuralRoleId)"
                :key="r.id"
                :value="r.id"
              >
                L{{ r.rankLevel }} — {{ r.name }}
              </option>
            </select>

            <button
              @click="selectAllStructural(true)"
              class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              Pilih Semua
            </button>
            <button
              @click="selectAllStructural(false)"
              class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              Kosongkan
            </button>
            <button
              @click="saveStructuralRolePermissions"
              :disabled="structuralLoading"
              class="px-4 py-1.5 rounded-lg bg-[#602515] hover:bg-[#7c321f] text-white text-xs font-bold shadow-xs transition disabled:opacity-50"
            >
              {{ structuralLoading ? "Menyimpan..." : "Simpan" }}
            </button>
          </div>
        </div>

        <div class="p-4 flex-1 overflow-y-auto max-h-[65vh]">
          <div v-if="structuralLoading" class="py-12 text-center text-sm text-slate-400">
            Memuat daftar menu...
          </div>
          <div v-else-if="!selectedStructuralRole" class="py-12 text-center text-sm text-slate-400">
            Pilih jabatan di sebelah kiri untuk mengatur hak akses menunya.
          </div>
          <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div
              v-for="(perms, category) in groupedStructuralPermissions"
              :key="category"
              class="rounded-xl border border-slate-200 p-3.5 space-y-2.5"
            >
              <div class="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 class="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {{ category }}
                </h3>
                <div class="flex gap-2 text-[11px]">
                  <button
                    @click="toggleStructuralCategory(category, true)"
                    class="text-emerald-700 hover:underline font-semibold"
                  >
                    Semua
                  </button>
                  <button
                    @click="toggleStructuralCategory(category, false)"
                    class="text-slate-400 hover:underline font-semibold"
                  >
                    Hapus
                  </button>
                </div>
              </div>
              <div class="space-y-1.5">
                <label
                  v-for="perm in perms"
                  :key="perm.path"
                  class="flex items-center gap-2.5 py-1 px-1.5 rounded-lg hover:bg-slate-50 cursor-pointer text-xs"
                >
                  <input
                    type="checkbox"
                    v-model="perm.isAllowed"
                    class="rounded text-[#602515] focus:ring-[#602515]"
                  />
                  <span class="font-medium text-slate-700">{{ perm.label }}</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ================================================================ -->
    <!-- TAB 2: TIPE AKUN DASAR                                           -->
    <!-- ================================================================ -->
    <div v-if="activeTab === 'role'" class="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="r in roles"
            :key="r.value"
            @click="selectedRole = r.value"
            :class="
              selectedRole === r.value
                ? 'bg-[#602515] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            "
            class="px-3.5 py-2 rounded-xl text-xs font-bold transition"
          >
            {{ r.label }}
          </button>
        </div>

        <div class="flex items-center gap-2">
          <button
            @click="selectAllRole(true)"
            class="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
          >
            Pilih Semua
          </button>
          <button
            @click="selectAllRole(false)"
            class="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
          >
            Kosongkan
          </button>
          <button
            @click="saveRolePermissions"
            :disabled="roleLoading"
            class="px-4 py-1.5 rounded-lg bg-[#602515] hover:bg-[#7c321f] text-white text-xs font-bold"
          >
            {{ roleLoading ? "Menyimpan..." : "Simpan" }}
          </button>
        </div>
      </div>

      <div
        v-if="selectedRole === 'staff'"
        class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"
      >
        Ini adalah menu dasar untuk seluruh <strong>Pegawai</strong> sebelum ditambahkan Jabatan Struktural (seperti Guru, IT, Keuangan, Kesehatan, Laundry, Security, dll.).
      </div>

      <div v-if="roleLoading" class="py-10 text-center text-sm text-slate-400">
        Memuat pengaturan...
      </div>
      <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div
          v-for="(perms, category) in groupedRolePermissions"
          :key="category"
          class="rounded-xl border border-slate-200 p-3.5 space-y-2"
        >
          <div class="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 class="text-xs font-bold uppercase text-slate-700">{{ category }}</h3>
            <div class="flex gap-2 text-[11px]">
              <button @click="toggleCategoryRole(category, true)" class="text-emerald-700 hover:underline">Semua</button>
              <button @click="toggleCategoryRole(category, false)" class="text-slate-400 hover:underline">Hapus</button>
            </div>
          </div>
          <label
            v-for="perm in perms"
            :key="perm.path"
            class="flex items-center gap-2.5 py-1 text-xs cursor-pointer"
          >
            <input
              type="checkbox"
              v-model="perm.isAllowed"
              :disabled="isProtectedForAdmin(perm.path)"
              class="rounded text-[#602515]"
            />
            <span class="text-slate-700">{{ perm.label }}</span>
          </label>
        </div>
      </div>
    </div>

    <!-- ================================================================ -->
    <!-- TAB 3: KHUSUS PER PENGGUNA (OVERRIDE)                            -->
    <!-- ================================================================ -->
    <div v-if="activeTab === 'user'" class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div class="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3 max-h-[72vh] flex flex-col">
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Cari nama atau email pengguna..."
          class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
        />
        <div class="flex-1 overflow-y-auto space-y-1.5">
          <button
            v-for="u in filteredUsers"
            :key="u.id"
            @click="selectedUserId = u.id"
            :class="
              selectedUserId === u.id
                ? 'bg-[#602515] text-white border-[#602515]'
                : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
            "
            class="w-full text-left px-3 py-2.5 rounded-xl border transition"
          >
            <div class="text-xs font-bold truncate">{{ u.name }}</div>
            <div
              class="text-[11px] truncate"
              :class="selectedUserId === u.id ? 'text-white/75' : 'text-slate-400'"
            >
              {{ formatBaseRole(u.role) }} • {{ u.email }}
            </div>
          </button>
        </div>
      </div>

      <div class="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div v-if="!selectedUser" class="py-16 text-center text-sm text-slate-400">
          Pilih pengguna di sebelah kiri untuk mengatur pengecualian hak akses khusus.
        </div>
        <template v-else>
          <div class="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h2 class="text-base font-bold text-slate-800">{{ selectedUser.name }}</h2>
              <p class="text-xs text-slate-500">
                {{ formatBaseRole(selectedUser.role) }}
                <template v-if="selectedUser.structuralRoles?.length">
                  • Jabatan: {{ selectedUser.structuralRoles.map((r) => r.roleName).join(", ") }}
                </template>
              </p>
            </div>
            <button
              @click="saveUserPermissions"
              :disabled="userLoading"
              class="px-4 py-2 rounded-xl bg-[#602515] hover:bg-[#7c321f] text-white text-xs font-bold"
            >
              {{ userLoading ? "Menyimpan..." : "Simpan Pengecualian" }}
            </button>
          </div>

          <div v-if="userLoading" class="py-10 text-center text-sm text-slate-400">
            Memuat pengaturan...
          </div>
          <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[58vh] overflow-y-auto">
            <div
              v-for="(perms, category) in groupedUserPermissions"
              :key="category"
              class="rounded-xl border border-slate-200 p-3 space-y-2"
            >
              <h3 class="text-xs font-bold uppercase text-slate-700 border-b border-slate-100 pb-1.5">
                {{ category }}
              </h3>
              <div
                v-for="perm in perms"
                :key="perm.path"
                class="flex items-center justify-between gap-2 py-1 text-xs"
              >
                <span class="text-slate-700 truncate">{{ perm.label }}</span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    @click="toggleUserOverride(perm)"
                    :class="
                      perm.hasOverride
                        ? 'bg-amber-100 text-amber-800 border-amber-300'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    "
                    class="px-2 py-0.5 rounded border text-[10px] font-bold"
                  >
                    {{ perm.hasOverride ? "Khusus" : "Ikut Jabatan" }}
                  </button>
                  <button
                    v-if="perm.hasOverride"
                    @click="perm.isAllowed = !perm.isAllowed"
                    :class="
                      perm.isAllowed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-rose-600 text-white'
                    "
                    class="px-2 py-0.5 rounded text-[10px] font-bold"
                  >
                    {{ perm.isAllowed ? "Izinkan" : "Tolak" }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>

    <StatusModal
      :show="statusModal.show"
      :type="statusModal.type"
      :title="statusModal.title"
      :message="statusModal.message"
      @close="statusModal.show = false"
    />
  </div>
</template>
