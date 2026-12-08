import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db";
import {
  users,
  teachers,
  settings,
  structuralRoles,
  teacherStructuralAssignments,
} from "../db/schema";
import structuralRoute from "../routes/structural";
import rolesRoute from "../routes/roles";
import { generateToken } from "../utils/jwt";

const TEST_PASS = "TestLokal123!";

async function upsertSetting(key: string, value: string, description: string) {
  const existing = await db.select().from(settings).where(eq(settings.key, key));
  if (existing.length === 0) {
    await db.insert(settings).values({ key, value, description });
  } else {
    await db.update(settings).set({ value }).where(eq(settings.key, key));
  }
}

async function upsertUser(
  email: string,
  name: string,
  role: "admin" | "teacher" | "student" | "parent" | "staff" | "clinic",
  passwordHash: string,
) {
  const existing = await db.select().from(users).where(eq(users.email, email));
  if (existing.length > 0) return existing[0];
  const [ins] = await db
    .insert(users)
    .values({ email, password: passwordHash, name, role, isActive: true })
    .$returningId();
  const [row] = await db.select().from(users).where(eq(users.id, ins.id));
  return row;
}

async function assignRolesByCode(userId: number, name: string, email: string, roleCodes: string[]) {
  let teacherRow = await db.query.teachers.findFirst({
    where: eq(teachers.userId, userId),
  });
  if (!teacherRow) {
    const [ins] = await db
      .insert(teachers)
      .values({
        userId,
        fullName: name,
        email,
        employeeType: "staff",
        gender: "male",
        status: "active",
      })
      .$returningId();
    teacherRow = (await db.select().from(teachers).where(eq(teachers.id, ins.id)))[0];
  }

  await db
    .delete(teacherStructuralAssignments)
    .where(eq(teacherStructuralAssignments.teacherId, teacherRow.id));

  const allRoles = await db.select().from(structuralRoles);
  const byCode = new Map(allRoles.map((r) => [r.code, r]));

  const rows = roleCodes
    .map((code, idx) => {
      const role = byCode.get(code);
      if (!role) return null;
      return {
        teacherId: teacherRow!.id,
        structuralRoleId: role.id,
        structuralUnitId: role.defaultUnitId ?? null,
        isPrimary: idx === 0,
        status: "active" as const,
      };
    })
    .filter(Boolean) as any[];

  if (rows.length > 0) {
    await db.insert(teacherStructuralAssignments).values(rows);
  }
}

export async function seedRbacLocal() {
  const dbUrl = process.env.DATABASE_URL || "";
  if (!dbUrl.includes("pesantren_rbac_lokal")) {
    throw new Error("Refusing to seed: DATABASE_URL is not pesantren_rbac_lokal");
  }

  const passwordHash = await bcrypt.hash(TEST_PASS, 10);

  await upsertSetting("foundation_name", "YAYASAN MINHAJUL HAQ", "Nama Yayasan");
  await upsertSetting("institution_name", "PONDOK PESANTREN MINHAJUL HAQ", "Nama Pesantren");
  await upsertSetting("institution_address", "Jl. Raya Wanayasa, Purwakarta, Jawa Barat", "Alamat");

  const adminUser = await upsertUser("admin@pondok.local", "Administrator", "admin", passwordHash);

  // Seed default structural units, roles (including IT, Keuangan, Kesehatan, Musyrif Halaqah, Security, Laundry), and presets via routes
  const app = new Hono();
  app.route("/api/structural", structuralRoute);
  app.route("/api/roles", rolesRoute);
  const adminToken = generateToken({ id: adminUser.id, email: adminUser.email, role: adminUser.role });

  const seedStructRes = await app.request("/api/structural/seed-defaults", {
    method: "POST",
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (!seedStructRes.ok) {
    throw new Error("Failed to seed default structural roles: " + (await seedStructRes.text()));
  }

  const seedPresetRes = await app.request("/api/roles/structural/seed-presets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${adminToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ overwrite: false }),
  });
  if (!seedPresetRes.ok) {
    throw new Error("Failed to seed structural presets: " + (await seedPresetRes.text()));
  }

  // Create Pegawai (default staff) users with different structural roles
  const pegawaiBaru = await upsertUser("pegawai.baru@pondok.local", "Fulan (Pegawai Baru)", "staff", passwordHash);
  const laundryUser = await upsertUser("laundry@pondok.local", "Ridwan (Laundry)", "staff", passwordHash);
  const keuanganUser = await upsertUser("keuangan@pondok.local", "Siti Rahmah (Keuangan)", "staff", passwordHash);
  const securityUser = await upsertUser("security@pondok.local", "Hendra (Security)", "staff", passwordHash);
  const kesehatanUser = await upsertUser("kesehatan@pondok.local", "dr. Salman (Kesehatan)", "staff", passwordHash);
  const rangkapUser = await upsertUser("rangkap@pondok.local", "Ustadz Zaid (Rangkap)", "staff", passwordHash);
  const itUser = await upsertUser("it@pondok.local", "Farhan (Bagian IT)", "staff", passwordHash);
  await upsertUser("guru.lama@pondok.local", "Ustadz Hasan (Guru Lama)", "teacher", passwordHash);
  await upsertUser("wali@pondok.local", "H. Abdullah (Wali)", "parent", passwordHash);
  await upsertUser("santri@pondok.local", "Ahmad Fauzi (Santri)", "student", passwordHash);

  await assignRolesByCode(pegawaiBaru.id, pegawaiBaru.name!, pegawaiBaru.email, []);
  await assignRolesByCode(laundryUser.id, laundryUser.name!, laundryUser.email, ["LAUNDRY"]);
  await assignRolesByCode(keuanganUser.id, keuanganUser.name!, keuanganUser.email, ["STAF_KEUANGAN"]);
  await assignRolesByCode(securityUser.id, securityUser.name!, securityUser.email, ["SECURITY"]);
  await assignRolesByCode(kesehatanUser.id, kesehatanUser.name!, kesehatanUser.email, ["STAF_KESEHATAN"]);
  await assignRolesByCode(rangkapUser.id, rangkapUser.name!, rangkapUser.email, [
    "GURU_DINIYAH",
    "MUSYRIF_HALAQAH",
    "PJ_KEASRAMAAN",
  ]);
  await assignRolesByCode(itUser.id, itUser.name!, itUser.email, ["IT_ADMIN"]);

  console.log("SEED_RBAC_LOCAL_OK");
}

if (import.meta.main) {
  seedRbacLocal()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Seed RBAC error:", err);
      process.exit(1);
    });
}
