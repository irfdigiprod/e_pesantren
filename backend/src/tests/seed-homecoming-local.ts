import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { eq, and } from "drizzle-orm";
import { db } from "../db";
import {
  users,
  classes,
  rooms,
  parents,
  students,
  settings,
  academicPeriods,
  userPermissions,
  homecomingPeriods,
  homecomingCards,
  homecomingLogs,
} from "../db/schema";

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
  fullName: string,
  role: "admin" | "teacher" | "student" | "parent" | "staff" | "clinic",
  passwordHash: string,
) {
  const existing = await db.select().from(users).where(eq(users.email, email));
  if (existing.length > 0) return existing[0];
  const [inserted] = await db
    .insert(users)
    .values({
      email,
      password: passwordHash,
      name: fullName,
      role,
      isActive: true,
    })
    .$returningId();
  const [row] = await db.select().from(users).where(eq(users.id, inserted.id));
  return row;
}

async function grantPermission(userId: number, routePath: string, isAllowed: boolean) {
  const existing = await db
    .select()
    .from(userPermissions)
    .where(and(eq(userPermissions.userId, userId), eq(userPermissions.routePath, routePath)));
  if (existing.length === 0) {
    await db.insert(userPermissions).values({ userId, routePath, isAllowed });
  } else {
    await db
      .update(userPermissions)
      .set({ isAllowed })
      .where(eq(userPermissions.id, existing[0].id));
  }
}

export async function seedHomecomingLocal() {
  // Safety guard: only run on local isolated test DB
  const dbUrl = process.env.DATABASE_URL || "";
  if (
    !dbUrl.includes("pesantren_kepulangan_lokal") &&
    !dbUrl.includes("pesantren_perpulangan_lokal")
  ) {
    throw new Error("Refusing to seed: DATABASE_URL is not an isolated local test DB");
  }

  const passwordHash = await bcrypt.hash(TEST_PASS, 10);

  // 1. Institution settings for A5 card mini-kop
  await upsertSetting("foundation_name", "YAYASAN MINHAJUL HAQ", "Nama Yayasan");
  await upsertSetting("institution_name", "PONDOK PESANTREN MINHAJUL HAQ", "Nama Pesantren");
  await upsertSetting(
    "institution_address",
    "Jl. Raya Wanayasa, Purwakarta, Jawa Barat",
    "Alamat Pesantren",
  );

  // 2. Synthetic Users
  const adminUser = await upsertUser("admin.uji@simulasi.local", "Administrator", "admin", passwordHash);
  const kesantrianUser = await upsertUser("kesantrian.uji@simulasi.local", "Ustadz Kesantrian", "staff", passwordHash);
  const keuanganUser = await upsertUser("keuangan.uji@simulasi.local", "Staf Keuangan", "staff", passwordHash);
  const parentUser = await upsertUser("wali.uji@simulasi.local", "H. Abdullah", "parent", passwordHash);
  const studentUser = await upsertUser("santri.uji@simulasi.local", "Ahmad Fauzi", "student", passwordHash);

  // Explicit permission separation:
  // Kesantrian -> ONLY /apps/homecoming (cannot change finance status)
  await grantPermission(kesantrianUser.id, "/apps/homecoming", true);
  await grantPermission(kesantrianUser.id, "/apps/homecoming/finance", false);
  // Keuangan -> ONLY /apps/homecoming/finance (cannot scan departure/arrival gate)
  await grantPermission(keuanganUser.id, "/apps/homecoming", false);
  await grantPermission(keuanganUser.id, "/apps/homecoming/finance", true);

  // 2b. Seed active academic period (2026/2027 Semester 1)
  const existingAp = await db.select().from(academicPeriods);
  if (existingAp.length === 0) {
    await db.insert(academicPeriods).values([
      { academicYear: "2026/2027", semester: 1, status: "active" },
      { academicYear: "2025/2026", semester: 2, status: "archived" },
    ]);
  }

  // 3. Synthetic Classes & Rooms
  let existingClasses = await db.select().from(classes);
  if (existingClasses.length === 0) {
    await db.insert(classes).values([
      { name: "X-A Putra (MA)", grade: 10, academicYear: "2026/2027" },
      { name: "IX-A Putri (MTs)", grade: 9, academicYear: "2026/2027" },
    ]);
    existingClasses = await db.select().from(classes);
  }
  const classPutra = existingClasses[0];
  const classPutri = existingClasses[1] || existingClasses[0];

  let existingRooms = await db.select().from(rooms);
  if (existingRooms.length === 0) {
    await db.insert(rooms).values([
      { name: "Kamar Abu Bakar 01", building: "Asrama Putra", capacity: 12, status: "active" },
      { name: "Kamar Khadijah 01", building: "Asrama Putri", capacity: 12, status: "active" },
    ]);
    existingRooms = await db.select().from(rooms);
  }
  const roomPutra = existingRooms[0];
  const roomPutri = existingRooms[1] || existingRooms[0];

  // 4. Synthetic Parent
  let existingParents = await db.select().from(parents);
  if (existingParents.length === 0) {
    await db.insert(parents).values({
      userId: parentUser.id,
      fatherName: "H. Abdullah",
      motherName: "Hj. Aminah",
      phone: "081200000001",
    });
    existingParents = await db.select().from(parents);
  }
  const parentRow = existingParents[0];

  // 5. Synthetic Students
  const syntheticStudents = [
    { nis: "2026001", nisSantri: "MH-001", fullName: "Ahmad Fauzi", gender: "male" as const, classId: classPutra.id, roomId: roomPutra.id, userId: studentUser.id },
    { nis: "2026002", nisSantri: "MH-002", fullName: "Budi Santoso", gender: "male" as const, classId: classPutra.id, roomId: roomPutra.id },
    { nis: "2026003", nisSantri: "MH-003", fullName: "Cahya Pratama", gender: "male" as const, classId: classPutra.id, roomId: roomPutra.id },
    { nis: "2026004", nisSantri: "MH-004", fullName: "Daffa Ramadhan", gender: "male" as const, classId: classPutra.id, roomId: roomPutra.id },
    { nis: "2026005", nisSantri: "MH-005", fullName: "Eka Putri", gender: "female" as const, classId: classPutri.id, roomId: roomPutri.id },
    { nis: "2026006", nisSantri: "MH-006", fullName: "Fatimah Azzahra", gender: "female" as const, classId: classPutri.id, roomId: roomPutri.id },
    { nis: "2026007", nisSantri: "MH-007", fullName: "Gita Safitri", gender: "female" as const, classId: classPutri.id, roomId: roomPutri.id },
    { nis: "2026008", nisSantri: "MH-008", fullName: "Hafidz Maulana", gender: "male" as const, classId: classPutra.id, roomId: roomPutra.id },
  ];

  for (const s of syntheticStudents) {
    const exists = await db.select().from(students).where(eq(students.nis, s.nis));
    if (exists.length === 0) {
      await db.insert(students).values({
        ...s,
        parentId: parentRow.id,
        status: "active",
      });
    }
  }

  // 6. Seed 1 active Homecoming Period (if none)
  const existingPeriods = await db.select().from(homecomingPeriods);
  if (existingPeriods.length === 0) {
    const today = new Date();
    const returnDay = new Date(today.getTime() + 10 * 86400000);
    const [pIns] = await db
      .insert(homecomingPeriods)
      .values({
        name: "Kepulangan Libur Semester Ganjil 2026/2027",
        description: "Periode kepulangan santri libur akhir semester ganjil.",
        gender: "all",
        academicYear: "2026/2027",
        semester: 1,
        departureDate: today,
        departureTime: "08:00",
        returnDeadlineDate: returnDay,
        returnDeadlineTime: "17:00",
        status: "active",
        createdBy: adminUser.id,
      })
      .$returningId();

    const allStudents = await db.select().from(students).where(eq(students.status, "active"));
    const year = today.getFullYear();
    const cardsToInsert = allStudents.map((st, idx) => ({
      periodId: pIns.id,
      studentId: st.id,
      cardNumber: `PRP-${year}-${String(pIns.id).padStart(2, "0")}-${String(idx + 1).padStart(4, "0")}`,
      cardToken: `HC-${pIns.id}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
      financeStatus: "green" as const, // Default HIJAU
      departureStatus: "pending" as const,
      arrivalStatus: "pending" as const,
      lateMinutes: 0,
    }));
    await db.insert(homecomingCards).values(cardsToInsert);

    // Switch 2 sample students (NIS 2026002 & 2026006) to MERAH as if Bagian Keuangan toggled them
    const redTargets = allStudents.filter((st) => st.nis === "2026002" || st.nis === "2026006");
    const now = new Date();
    now.setMilliseconds(0);
    for (const st of redTargets) {
      const [card] = await db
        .select()
        .from(homecomingCards)
        .where(and(eq(homecomingCards.periodId, pIns.id), eq(homecomingCards.studentId, st.id)));
      if (card) {
        await db
          .update(homecomingCards)
          .set({
            financeStatus: "red",
            financeNote: "Perlu penyelesaian administrasi di Bagian Keuangan",
            financeUpdatedBy: keuanganUser.id,
            financeUpdatedAt: now,
          })
          .where(eq(homecomingCards.id, card.id));

        await db.insert(homecomingLogs).values({
          periodId: pIns.id,
          cardId: card.id,
          studentId: st.id,
          actorUserId: keuanganUser.id,
          action: "finance_status_changed",
          financeStatusSnapshot: "red",
          previousState: "green",
          nextState: "red",
          note: "Perlu penyelesaian administrasi di Bagian Keuangan",
        });
      }
    }
  }

  console.log("SEED_HOMECOMING_LOCAL_OK");
}

if (import.meta.main) {
  seedHomecomingLocal()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Seed error:", err);
      process.exit(1);
    });
}
