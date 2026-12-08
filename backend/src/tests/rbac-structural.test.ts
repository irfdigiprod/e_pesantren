import { describe, test, expect, beforeAll } from "bun:test";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import rolesRoute from "../routes/roles";
import structuralRoute from "../routes/structural";
import homecomingRoute from "../routes/homecoming";
import { db } from "../db";
import { users, structuralRoles } from "../db/schema";
import { generateToken } from "../utils/jwt";
import { seedRbacLocal } from "./seed-rbac-local";

const app = new Hono();
app.route("/api/roles", rolesRoute);
app.route("/api/structural", structuralRoute);
app.route("/api/homecoming", homecomingRoute);

async function tokenFor(email: string) {
  const [u] = await db.select().from(users).where(eq(users.email, email));
  if (!u) throw new Error(`User not found: ${email}`);
  return { user: u, token: generateToken({ id: u.id, email: u.email, role: u.role }) };
}

async function getMyPerms(token: string) {
  const res = await app.request("/api/roles/my-permissions", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  return res.json();
}

beforeAll(async () => {
  await seedRbacLocal();
});

describe("Default Pegawai + Jabatan Struktural RBAC", () => {
  test("Pegawai baru tanpa jabatan hanya mendapat menu dasar Pegawai (least privilege)", async () => {
    const { token } = await tokenFor("pegawai.baru@pondok.local");
    const perms = await getMyPerms(token);
    expect(perms.data).toContain("/apps/teacher-attendance");
    expect(perms.data).toContain("/apps/attendance/permissions");
    expect(perms.data).toContain("/apps/chat");
    expect(perms.data).not.toContain("/apps/homecoming");
    expect(perms.data).not.toContain("/apps/homecoming/finance");
    expect(perms.data).not.toContain("/apps/clinic/dashboard");
    expect(perms.data).not.toContain("/security/roles");

    // Verify API enforcement matches menu
    const hcRes = await app.request("/api/homecoming/periods", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(hcRes.status).toBe(403);
  });

  test("Pegawai + Bagian Keuangan otomatis dapat Keuangan Perpulangan & Tabungan, tidak dapat Scan Gerbang / Klinik", async () => {
    const { token } = await tokenFor("keuangan@pondok.local");
    const perms = await getMyPerms(token);
    expect(perms.data).toContain("/apps/homecoming/finance");
    expect(perms.data).toContain("/apps/savings/manage");
    expect(perms.data).not.toContain("/apps/homecoming");
    expect(perms.data).not.toContain("/apps/clinic/dashboard");

    const capRes = await (
      await app.request("/api/homecoming/me/capabilities", {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    expect(capRes.data.canManageFinance).toBe(true);
    expect(capRes.data.canManageKesantrian).toBe(false);
  });

  test("Pegawai + Security otomatis dapat Perpulangan & Izin Pulang, tidak dapat Keuangan", async () => {
    const { token } = await tokenFor("security@pondok.local");
    const perms = await getMyPerms(token);
    expect(perms.data).toContain("/apps/homecoming");
    expect(perms.data).toContain("/apps/students/leaves");
    expect(perms.data).not.toContain("/apps/homecoming/finance");

    const capRes = await (
      await app.request("/api/homecoming/me/capabilities", {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    expect(capRes.data.canManageKesantrian).toBe(true);
    expect(capRes.data.canManageFinance).toBe(false);
  });

  test("Pegawai + Bagian Kesehatan otomatis dapat menu Klinik, tidak dapat Perpulangan/Keuangan", async () => {
    const { token } = await tokenFor("kesehatan@pondok.local");
    const perms = await getMyPerms(token);
    expect(perms.data).toContain("/apps/clinic/dashboard");
    expect(perms.data).toContain("/apps/clinic/patients");
    expect(perms.data).not.toContain("/apps/homecoming");
    expect(perms.data).not.toContain("/apps/homecoming/finance");
  });

  test("Rangkap Jabatan (Guru Diniyah + Musyrif Halaqah + PJ Keasramaan) menggabungkan akses ketiganya", async () => {
    const { token } = await tokenFor("rangkap@pondok.local");
    const perms = await getMyPerms(token);
    // Dari Guru Diniyah
    expect(perms.data).toContain("/apps/academic/grades");
    // Dari Musyrif Halaqah
    expect(perms.data).toContain("/apps/tahfidz/halaqah");
    // Dari PJ Keasramaan
    expect(perms.data).toContain("/apps/homecoming");
    expect(perms.data).toContain("/apps/rooms");
    // Tidak dapat Keuangan & Security
    expect(perms.data).not.toContain("/apps/homecoming/finance");
    expect(perms.data).not.toContain("/security/roles");
    expect(perms.activeStructuralRoles.length).toBe(3);
  });

  test("Pegawai + Bagian IT mendapat akses Security & Settings", async () => {
    const { token } = await tokenFor("it@pondok.local");
    const perms = await getMyPerms(token);
    expect(perms.data).toContain("/security/users");
    expect(perms.data).toContain("/security/roles");
    expect(perms.data).toContain("/settings/institution");
  });

  test("Transisi aman: Guru lama (teacher) tanpa jabatan struktural tetap tidak kehilangan akses dasar guru", async () => {
    const { token } = await tokenFor("guru.lama@pondok.local");
    const perms = await getMyPerms(token);
    expect(perms.data).toContain("/apps/academic/grades");
    expect(perms.data).not.toContain("/apps/homecoming/finance");
  });

  test("Dynamic sync jabatan pegawai langsung membuka & mencabut akses real-time", async () => {
    const { token: adminToken } = await tokenFor("admin@pondok.local");
    const { user: pegawaiBaru, token: pegToken } = await tokenFor("pegawai.baru@pondok.local");
    const [finRole] = await db
      .select()
      .from(structuralRoles)
      .where(eq(structuralRoles.code, "STAF_KEUANGAN"));
    expect(finRole).toBeTruthy();

    // Assign STAF_KEUANGAN to pegawai.baru
    const assignRes = await app.request(`/api/structural/employees/${pegawaiBaru.id}/sync`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ structuralRoleIds: [finRole.id] }),
    });
    expect(assignRes.status).toBe(200);

    const afterAssign = await getMyPerms(pegToken);
    expect(afterAssign.data).toContain("/apps/homecoming/finance");

    // Revoke back to [] (plain Pegawai)
    const revokeRes = await app.request(`/api/structural/employees/${pegawaiBaru.id}/sync`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ structuralRoleIds: [] }),
    });
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await getMyPerms(pegToken);
    expect(afterRevoke.data).not.toContain("/apps/homecoming/finance");
  });
});
