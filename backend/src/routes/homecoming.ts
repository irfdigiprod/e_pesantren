import { Hono, type Context } from "hono";
import crypto from "node:crypto";
import { and, desc, eq, inArray, or, sql, like, asc } from "drizzle-orm";
import { db } from "../db";
import {
  homecomingPeriods,
  homecomingCards,
  homecomingLogs,
  students,
  classes,
  rooms,
  parents,
  users,
  settings,
  academicPeriods,
  rolePermissions,
  userPermissions,
} from "../db/schema";
import { authMiddleware } from "../middleware/auth";
import { checkUserRoutePermission } from "../utils/effective-permissions";
import { broadcastToAll } from "../websocket";
import type { JWTPayload } from "../utils/jwt";

const homecomingRoute = new Hono();

homecomingRoute.use("*", authMiddleware);

// ==================== HELPERS ====================

const ROUTE_KESANTRIAN = "/apps/homecoming";
const ROUTE_FINANCE = "/apps/homecoming/finance";

async function hasRoutePermission(
  user: JWTPayload,
  routePath: string,
): Promise<boolean> {
  if (user.role === "admin") return true;
  return checkUserRoutePermission(user.userId, user.role, routePath);
}

async function getCapabilities(user: JWTPayload) {
  const [canManageKesantrian, canManageFinance] = await Promise.all([
    hasRoutePermission(user, ROUTE_KESANTRIAN),
    hasRoutePermission(user, ROUTE_FINANCE),
  ]);
  return { canManageKesantrian, canManageFinance };
}

function forbidden(c: Context, message = "Forbidden: Akses ditolak") {
  return c.json({ success: false, message }, 403);
}

function generateCardToken(periodId: number): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `HC-${periodId}-${rand}`;
}

function formatDateOnly(val: Date | string | null | undefined): string {
  if (!val) return "";
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const str = String(val);
  return str.length >= 10 ? str.slice(0, 10) : str;
}

function parseMySqlTimestampUtc(val: Date | string | null | undefined): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  const raw = String(val).trim();
  if (!raw) return null;
  const normalized = raw.includes("T")
    ? raw.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(raw)
      ? raw
      : `${raw}Z`
    : `${raw.replace(" ", "T")}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function computeLateMinutes(
  arrivedAt: Date,
  returnDeadlineDate: Date | string,
  returnDeadlineTime: string | null | undefined,
): number {
  const dateStr = formatDateOnly(returnDeadlineDate);
  if (!dateStr) return 0;
  const timePart = (returnDeadlineTime || "17:00").trim();
  const normalizedTime = /^\d{2}:\d{2}$/.test(timePart)
    ? `${timePart}:00`
    : /^\d{2}:\d{2}:\d{2}$/.test(timePart)
      ? timePart
      : "17:00:00";
  // Pondok beroperasi di WIB (Asia/Jakarta, UTC+07:00)
  const deadline = new Date(`${dateStr}T${normalizedTime}+07:00`);
  if (Number.isNaN(deadline.getTime())) return 0;
  const diffMs = arrivedAt.getTime() - deadline.getTime();
  return diffMs > 0 ? Math.floor(diffMs / 60000) : 0;
}

function extractRows(rawResult: any): any[] {
  if (!rawResult) return [];
  if (Array.isArray(rawResult)) {
    if (Array.isArray(rawResult[0])) return rawResult[0];
    return rawResult;
  }
  return [];
}

function academicYearVariants(year: string): string[] {
  const trimmed = year.trim();
  if (!trimmed) return [];
  return Array.from(
    new Set([trimmed, trimmed.replace(/\//g, "-"), trimmed.replace(/-/g, "/")]),
  );
}

async function generateCardsForPeriod(
  periodId: number,
  options?: { gender?: string; classIds?: number[]; academicYear?: string | null },
) {
  const conditions: any[] = [eq(students.status, "active")];
  if (options?.gender && (options.gender === "male" || options.gender === "female")) {
    conditions.push(eq(students.gender, options.gender));
  }
  if (options?.classIds && options.classIds.length > 0) {
    conditions.push(inArray(students.classId, options.classIds));
  } else if (options?.academicYear) {
    const variants = academicYearVariants(options.academicYear);
    if (variants.length > 0) {
      const yearClasses = await db
        .select({ id: classes.id })
        .from(classes)
        .where(inArray(classes.academicYear, variants));
      const yearClassIds = yearClasses.map((c) => c.id);
      if (yearClassIds.length === 0) {
        return { created: 0, total: 0 };
      }
      conditions.push(inArray(students.classId, yearClassIds));
    }
  }

  const activeStudents = await db
    .select({ id: students.id })
    .from(students)
    .where(and(...conditions))
    .orderBy(asc(students.fullName));

  if (activeStudents.length === 0) return { created: 0, total: 0 };

  const existingCards = await db
    .select({ studentId: homecomingCards.studentId })
    .from(homecomingCards)
    .where(eq(homecomingCards.periodId, periodId));

  const existingSet = new Set(existingCards.map((c) => c.studentId));
  let seq = existingCards.length;
  const year = new Date().getFullYear();

  const toInsert = activeStudents
    .filter((s) => !existingSet.has(s.id))
    .map((s) => {
      seq += 1;
      return {
        periodId,
        studentId: s.id,
        cardNumber: `PRP-${year}-${String(periodId).padStart(2, "0")}-${String(seq).padStart(4, "0")}`,
        cardToken: generateCardToken(periodId),
        financeStatus: "green" as const, // Default HIJAU sesuai alur yang disetujui
        departureStatus: "pending" as const,
        arrivalStatus: "pending" as const,
        lateMinutes: 0,
      };
    });

  if (toInsert.length > 0) {
    // Batch insert in chunks of 100
    for (let i = 0; i < toInsert.length; i += 100) {
      await db.insert(homecomingCards).values(toInsert.slice(i, i + 100));
    }
  }

  return {
    created: toInsert.length,
    total: existingCards.length + toInsert.length,
  };
}

// ==================== CAPABILITIES ====================

homecomingRoute.get("/me/capabilities", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  return c.json({
    success: true,
    data: {
      role: user.role,
      ...caps,
      hasAnyAccess: caps.canManageKesantrian || caps.canManageFinance,
    },
  });
});

// ==================== PERIODS ====================

homecomingRoute.get("/periods", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  if (!caps.canManageKesantrian && !caps.canManageFinance) {
    return forbidden(c, "Anda tidak memiliki akses ke modul Kepulangan");
  }

  const academicYear = (c.req.query("academicYear") || "").trim();
  const semesterParam = c.req.query("semester");
  const genderParam = (c.req.query("gender") || "").trim();

  const periodConditions: any[] = [];
  if (academicYear) {
    const variants = academicYearVariants(academicYear);
    if (variants.length > 0) {
      periodConditions.push(inArray(homecomingPeriods.academicYear, variants));
    }
  }
  if (semesterParam && !Number.isNaN(Number(semesterParam))) {
    periodConditions.push(eq(homecomingPeriods.semester, Number(semesterParam)));
  }
  if (genderParam === "all" || genderParam === "male" || genderParam === "female") {
    periodConditions.push(eq(homecomingPeriods.gender, genderParam));
  }

  const periods = await db
    .select()
    .from(homecomingPeriods)
    .where(periodConditions.length > 0 ? and(...periodConditions) : undefined)
    .orderBy(desc(homecomingPeriods.createdAt), desc(homecomingPeriods.id));

  // Aggregate summary counts per period
  const countRows = await db
    .select({
      periodId: homecomingCards.periodId,
      total: sql<number>`COUNT(*)`,
      greenCount: sql<number>`SUM(CASE WHEN ${homecomingCards.financeStatus} = 'green' THEN 1 ELSE 0 END)`,
      redCount: sql<number>`SUM(CASE WHEN ${homecomingCards.financeStatus} = 'red' THEN 1 ELSE 0 END)`,
      departedCount: sql<number>`SUM(CASE WHEN ${homecomingCards.departureStatus} = 'departed' THEN 1 ELSE 0 END)`,
      admittedCount: sql<number>`SUM(CASE WHEN ${homecomingCards.arrivalStatus} = 'admitted' THEN 1 ELSE 0 END)`,
      waitingFinanceCount: sql<number>`SUM(CASE WHEN ${homecomingCards.arrivalStatus} = 'arrived_waiting_finance' THEN 1 ELSE 0 END)`,
    })
    .from(homecomingCards)
    .groupBy(homecomingCards.periodId);

  const countMap = new Map(countRows.map((r) => [r.periodId, r]));

  const data = periods.map((p) => {
    const stats = countMap.get(p.id);
    return {
      ...p,
      departureDate: formatDateOnly(p.departureDate),
      returnDeadlineDate: formatDateOnly(p.returnDeadlineDate),
      summary: {
        total: Number(stats?.total || 0),
        green: Number(stats?.greenCount || 0),
        red: Number(stats?.redCount || 0),
        departed: Number(stats?.departedCount || 0),
        admitted: Number(stats?.admittedCount || 0),
        waitingFinance: Number(stats?.waitingFinanceCount || 0),
      },
    };
  });

  return c.json({ success: true, data });
});

homecomingRoute.post("/periods", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(c, "Hanya admin/petugas kesantrian yang dapat membuat periode kepulangan");
  }

  const body = await c.req.json();
  const name = String(body.name || "").trim();
  const description = body.description ? String(body.description).trim() : null;
  const departureDate = String(body.departureDate || "").trim();
  const departureTime = String(body.departureTime || "08:00").trim();
  const returnDeadlineDate = String(body.returnDeadlineDate || "").trim();
  const returnDeadlineTime = String(body.returnDeadlineTime || "17:00").trim();
  const status = ["draft", "active", "closed"].includes(body.status)
    ? (body.status as "draft" | "active" | "closed")
    : "active";
  const gender: "all" | "male" | "female" =
    body.gender === "male" || body.gender === "female" ? body.gender : "all";

  let academicYear: string | null = body.academicYear
    ? String(body.academicYear).trim()
    : null;
  let semester: number | null =
    body.semester !== undefined && body.semester !== null && body.semester !== ""
      ? Number(body.semester)
      : null;

  if (!academicYear || !semester) {
    const activeAcademic = await db.query.academicPeriods.findFirst({
      where: eq(academicPeriods.status, "active"),
      orderBy: [desc(academicPeriods.academicYear), desc(academicPeriods.semester)],
    });
    if (activeAcademic) {
      if (!academicYear) academicYear = activeAcademic.academicYear;
      if (!semester) semester = activeAcademic.semester;
    }
  }

  if (!name || !departureDate || !returnDeadlineDate) {
    return c.json(
      {
        success: false,
        message: "Nama periode, tanggal pulang, dan batas tanggal kembali wajib diisi",
      },
      400,
    );
  }

  const [inserted] = await db
    .insert(homecomingPeriods)
    .values({
      name,
      description,
      departureDate: new Date(`${departureDate}T00:00:00Z`),
      departureTime,
      returnDeadlineDate: new Date(`${returnDeadlineDate}T00:00:00Z`),
      returnDeadlineTime,
      status,
      gender,
      academicYear,
      semester,
      createdBy: user.userId,
    })
    .$returningId();

  const periodId = inserted.id;
  const autoGenerate = body.autoGenerateCards !== false;
  let generated = { created: 0, total: 0 };

  if (autoGenerate) {
    generated = await generateCardsForPeriod(periodId, {
      gender,
      academicYear,
      classIds: Array.isArray(body.classIds) ? body.classIds.map(Number) : undefined,
    });
  }

  const [period] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, periodId));

  return c.json(
    {
      success: true,
      message: `Periode kepulangan berhasil dibuat untuk ${generated.created} santri aktif`,
      data: {
        ...period,
        departureDate: formatDateOnly(period.departureDate),
        returnDeadlineDate: formatDateOnly(period.returnDeadlineDate),
        generatedCards: generated.created,
      },
    },
    201,
  );
});

homecomingRoute.put("/periods/:id", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(c, "Hanya admin/petugas kesantrian yang dapat mengubah periode");
  }

  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ success: false, message: "ID periode tidak valid" }, 400);
  }

  const [existing] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, id));
  if (!existing) {
    return c.json({ success: false, message: "Periode tidak ditemukan" }, 404);
  }

  const body = await c.req.json();
  const updateData: any = {};
  if (body.name !== undefined) updateData.name = String(body.name).trim();
  if (body.description !== undefined)
    updateData.description = body.description ? String(body.description).trim() : null;
  if (body.departureDate)
    updateData.departureDate = new Date(`${String(body.departureDate).slice(0, 10)}T00:00:00Z`);
  if (body.departureTime !== undefined)
    updateData.departureTime = String(body.departureTime).trim();
  if (body.returnDeadlineDate)
    updateData.returnDeadlineDate = new Date(
      `${String(body.returnDeadlineDate).slice(0, 10)}T00:00:00Z`,
    );
  if (body.returnDeadlineTime !== undefined)
    updateData.returnDeadlineTime = String(body.returnDeadlineTime).trim();
  if (body.status && ["draft", "active", "closed"].includes(body.status)) {
    updateData.status = body.status;
  }

  await db
    .update(homecomingPeriods)
    .set(updateData)
    .where(eq(homecomingPeriods.id, id));

  const [updated] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, id));

  return c.json({
    success: true,
    message: "Periode perpulangan berhasil diperbarui",
    data: {
      ...updated,
      departureDate: formatDateOnly(updated.departureDate),
      returnDeadlineDate: formatDateOnly(updated.returnDeadlineDate),
    },
  });
});

homecomingRoute.delete("/periods/:id", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(c, "Hanya admin/petugas kesantrian yang dapat menghapus periode");
  }

  const id = Number(c.req.param("id"));
  const [existing] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, id));
  if (!existing) {
    return c.json({ success: false, message: "Periode tidak ditemukan" }, 404);
  }

  await db.delete(homecomingPeriods).where(eq(homecomingPeriods.id, id));
  return c.json({ success: true, message: "Periode perpulangan berhasil dihapus" });
});

homecomingRoute.post("/periods/:id/sync-students", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(c, "Hanya admin/petugas kesantrian yang dapat sinkronisasi santri");
  }

  const id = Number(c.req.param("id"));
  const [existing] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, id));
  if (!existing) {
    return c.json({ success: false, message: "Periode tidak ditemukan" }, 404);
  }

  const result = await generateCardsForPeriod(id, {
    gender: existing.gender,
    academicYear: existing.academicYear,
  });
  return c.json({
    success: true,
    message:
      result.created > 0
        ? `Berhasil menambahkan ${result.created} santri aktif baru`
        : "Semua santri aktif sudah terdaftar pada periode ini",
    data: result,
  });
});

// ==================== CARDS LIST & PRINT ====================

homecomingRoute.get("/periods/:id/cards", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  if (!caps.canManageKesantrian && !caps.canManageFinance) {
    return forbidden(c);
  }

  const periodId = Number(c.req.param("id"));
  if (!Number.isInteger(periodId) || periodId <= 0) {
    return c.json({ success: false, message: "ID periode tidak valid" }, 400);
  }

  const search = (c.req.query("search") || "").trim();
  const classId = c.req.query("classId");
  const roomId = c.req.query("roomId");
  const gender = c.req.query("gender");
  const financeStatus = c.req.query("financeStatus");
  const departureStatus = c.req.query("departureStatus");
  const arrivalStatus = c.req.query("arrivalStatus");

  const conditions: any[] = [eq(homecomingCards.periodId, periodId)];

  if (financeStatus === "green" || financeStatus === "red") {
    conditions.push(eq(homecomingCards.financeStatus, financeStatus));
  }
  if (departureStatus === "pending" || departureStatus === "departed") {
    conditions.push(eq(homecomingCards.departureStatus, departureStatus));
  }
  if (
    arrivalStatus === "pending" ||
    arrivalStatus === "arrived_waiting_finance" ||
    arrivalStatus === "admitted"
  ) {
    conditions.push(eq(homecomingCards.arrivalStatus, arrivalStatus));
  }
  if (classId && !Number.isNaN(Number(classId))) {
    conditions.push(eq(students.classId, Number(classId)));
  }
  if (roomId && !Number.isNaN(Number(roomId))) {
    conditions.push(eq(students.roomId, Number(roomId)));
  }
  if (gender === "male" || gender === "female") {
    conditions.push(eq(students.gender, gender));
  }
  if (search) {
    const pattern = `%${search}%`;
    conditions.push(
      or(
        like(students.fullName, pattern),
        like(students.nis, pattern),
        like(students.nisSantri, pattern),
        like(homecomingCards.cardNumber, pattern),
        like(homecomingCards.cardToken, pattern),
      ),
    );
  }

  const rows = await db
    .select({
      id: homecomingCards.id,
      periodId: homecomingCards.periodId,
      studentId: homecomingCards.studentId,
      cardNumber: homecomingCards.cardNumber,
      cardToken: homecomingCards.cardToken,
      financeStatus: homecomingCards.financeStatus,
      financeNote: homecomingCards.financeNote,
      financeUpdatedAt: homecomingCards.financeUpdatedAt,
      financeUpdatedBy: homecomingCards.financeUpdatedBy,
      departureStatus: homecomingCards.departureStatus,
      departedAt: homecomingCards.departedAt,
      arrivalStatus: homecomingCards.arrivalStatus,
      firstArrivedAt: homecomingCards.firstArrivedAt,
      admittedAt: homecomingCards.admittedAt,
      lateMinutes: homecomingCards.lateMinutes,
      studentName: students.fullName,
      nis: students.nis,
      nisSantri: students.nisSantri,
      gender: students.gender,
      photo: students.photo,
      classId: students.classId,
      className: classes.name,
      roomId: students.roomId,
      roomName: rooms.name,
      roomBuilding: rooms.building,
      financeUpdaterName: users.name,
    })
    .from(homecomingCards)
    .innerJoin(students, eq(homecomingCards.studentId, students.id))
    .leftJoin(classes, eq(students.classId, classes.id))
    .leftJoin(rooms, eq(students.roomId, rooms.id))
    .leftJoin(users, eq(homecomingCards.financeUpdatedBy, users.id))
    .where(and(...conditions))
    .orderBy(asc(classes.name), asc(students.fullName));

  const categoryConditions: any[] = [eq(homecomingCards.periodId, periodId)];
  if (classId && !Number.isNaN(Number(classId))) {
    categoryConditions.push(eq(students.classId, Number(classId)));
  }
  if (roomId && !Number.isNaN(Number(roomId))) {
    categoryConditions.push(eq(students.roomId, Number(roomId)));
  }
  if (gender === "male" || gender === "female") {
    categoryConditions.push(eq(students.gender, gender));
  }

  // Summary reflects active category filters (gender, class, room)
  const [summaryRow] = await db
    .select({
      total: sql<number>`COUNT(*)`,
      green: sql<number>`SUM(CASE WHEN ${homecomingCards.financeStatus} = 'green' THEN 1 ELSE 0 END)`,
      red: sql<number>`SUM(CASE WHEN ${homecomingCards.financeStatus} = 'red' THEN 1 ELSE 0 END)`,
      departed: sql<number>`SUM(CASE WHEN ${homecomingCards.departureStatus} = 'departed' THEN 1 ELSE 0 END)`,
      pendingDeparture: sql<number>`SUM(CASE WHEN ${homecomingCards.departureStatus} = 'pending' THEN 1 ELSE 0 END)`,
      admitted: sql<number>`SUM(CASE WHEN ${homecomingCards.arrivalStatus} = 'admitted' THEN 1 ELSE 0 END)`,
      waitingFinance: sql<number>`SUM(CASE WHEN ${homecomingCards.arrivalStatus} = 'arrived_waiting_finance' THEN 1 ELSE 0 END)`,
      pendingArrival: sql<number>`SUM(CASE WHEN ${homecomingCards.arrivalStatus} = 'pending' THEN 1 ELSE 0 END)`,
      lateCount: sql<number>`SUM(CASE WHEN ${homecomingCards.lateMinutes} > 0 THEN 1 ELSE 0 END)`,
    })
    .from(homecomingCards)
    .innerJoin(students, eq(homecomingCards.studentId, students.id))
    .where(and(...categoryConditions));

  // Hide internal financeNote if caller does not have Finance permission
  const sanitizedRows = rows.map((r) => ({
    ...r,
    financeNote: caps.canManageFinance ? r.financeNote : null,
  }));

  return c.json({
    success: true,
    data: sanitizedRows,
    summary: {
      total: Number(summaryRow?.total || 0),
      green: Number(summaryRow?.green || 0),
      red: Number(summaryRow?.red || 0),
      departed: Number(summaryRow?.departed || 0),
      pendingDeparture: Number(summaryRow?.pendingDeparture || 0),
      admitted: Number(summaryRow?.admitted || 0),
      waitingFinance: Number(summaryRow?.waitingFinance || 0),
      pendingArrival: Number(summaryRow?.pendingArrival || 0),
      lateCount: Number(summaryRow?.lateCount || 0),
    },
  });
});

homecomingRoute.get("/periods/:id/print-cards", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(c, "Hanya admin/petugas kesantrian yang dapat mencetak kartu");
  }

  const periodId = Number(c.req.param("id"));
  const [period] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, periodId));
  if (!period) {
    return c.json({ success: false, message: "Periode tidak ditemukan" }, 404);
  }

  const classId = c.req.query("classId");
  const roomId = c.req.query("roomId");
  const gender = c.req.query("gender");
  const cardIdsRaw = c.req.query("cardIds");

  const conditions: any[] = [eq(homecomingCards.periodId, periodId)];
  if (classId && !Number.isNaN(Number(classId))) {
    conditions.push(eq(students.classId, Number(classId)));
  }
  if (roomId && !Number.isNaN(Number(roomId))) {
    conditions.push(eq(students.roomId, Number(roomId)));
  }
  if (gender === "male" || gender === "female") {
    conditions.push(eq(students.gender, gender));
  }
  if (cardIdsRaw) {
    const ids = cardIdsRaw
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((x) => Number.isInteger(x) && x > 0);
    if (ids.length > 0) {
      conditions.push(inArray(homecomingCards.id, ids));
    }
  }

  const cards = await db
    .select({
      id: homecomingCards.id,
      cardNumber: homecomingCards.cardNumber,
      cardToken: homecomingCards.cardToken,
      studentId: homecomingCards.studentId,
      studentName: students.fullName,
      nis: students.nis,
      nisSantri: students.nisSantri,
      gender: students.gender,
      photo: students.photo,
      className: classes.name,
      roomName: rooms.name,
      roomBuilding: rooms.building,
      fatherName: parents.fatherName,
      motherName: parents.motherName,
      parentPhone: parents.phone,
    })
    .from(homecomingCards)
    .innerJoin(students, eq(homecomingCards.studentId, students.id))
    .leftJoin(classes, eq(students.classId, classes.id))
    .leftJoin(rooms, eq(students.roomId, rooms.id))
    .leftJoin(parents, eq(students.parentId, parents.id))
    .where(and(...conditions))
    .orderBy(asc(classes.name), asc(students.fullName));

  // Fetch institution settings for kop surat / mini-kop on A5 card
  const settingKeys = [
    "institution_name",
    "foundation_name",
    "institution_logo",
    "institution_address",
    "institution_phone",
    "letterhead_image",
    "letterhead_kesantrian",
    "letterhead_kepulangan",
  ];
  const settingRows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, settingKeys));
  const institution = settingRows.reduce(
    (acc, row) => {
      acc[row.key] = row.value || "";
      return acc;
    },
    {} as Record<string, string>,
  );

  return c.json({
    success: true,
    data: {
      period: {
        ...period,
        departureDate: formatDateOnly(period.departureDate),
        returnDeadlineDate: formatDateOnly(period.returnDeadlineDate),
      },
      institution,
      cards,
    },
  });
});

// ==================== FINANCE STATUS CONTROL (BAGIAN KEUANGAN) ====================

homecomingRoute.patch("/cards/:cardId/finance-status", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_FINANCE))) {
    return forbidden(
      c,
      "Hanya Bagian Keuangan atau Admin yang dapat mengubah status Hijau/Merah",
    );
  }

  const cardId = Number(c.req.param("cardId"));
  if (!Number.isInteger(cardId) || cardId <= 0) {
    return c.json({ success: false, message: "ID kartu tidak valid" }, 400);
  }

  const body = await c.req.json();
  const financeStatus = body.financeStatus;
  if (financeStatus !== "green" && financeStatus !== "red") {
    return c.json(
      { success: false, message: "Status harus bernilai 'green' atau 'red'" },
      400,
    );
  }
  const financeNote =
    body.financeNote !== undefined
      ? String(body.financeNote || "").trim().slice(0, 255) || null
      : undefined;

  const [existing] = await db
    .select()
    .from(homecomingCards)
    .where(eq(homecomingCards.id, cardId));
  if (!existing) {
    return c.json({ success: false, message: "Kartu santri tidak ditemukan" }, 404);
  }

  const now = new Date();
  now.setMilliseconds(0);

  await db.transaction(async (tx) => {
    const updateValues: any = {
      financeStatus,
      financeUpdatedBy: user.userId,
      financeUpdatedAt: now,
    };
    if (financeNote !== undefined) {
      updateValues.financeNote = financeNote;
    }

    await tx
      .update(homecomingCards)
      .set(updateValues)
      .where(eq(homecomingCards.id, cardId));

    await tx.insert(homecomingLogs).values({
      periodId: existing.periodId,
      cardId: existing.id,
      studentId: existing.studentId,
      actorUserId: user.userId,
      action: "finance_status_changed",
      financeStatusSnapshot: financeStatus,
      previousState: existing.financeStatus,
      nextState: financeStatus,
      note:
        financeNote !== undefined
          ? financeNote
          : `Status diubah dari ${existing.financeStatus.toUpperCase()} menjadi ${financeStatus.toUpperCase()}`,
    });
  });

  broadcastToAll({
    type: "homecoming_finance_updated",
    data: { periodId: existing.periodId, cardId: existing.id, financeStatus },
  });

  const [updated] = await db
    .select()
    .from(homecomingCards)
    .where(eq(homecomingCards.id, cardId));

  return c.json({
    success: true,
    message:
      financeStatus === "green"
        ? "Status keuangan diperbarui ke Hijau"
        : "Status keuangan diperbarui ke Merah",
    data: updated,
  });
});

homecomingRoute.post("/periods/:id/finance-status/bulk", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_FINANCE))) {
    return forbidden(
      c,
      "Hanya Bagian Keuangan atau Admin yang dapat mengubah status secara massal",
    );
  }

  const periodId = Number(c.req.param("id"));
  const body = await c.req.json();
  const financeStatus = body.financeStatus;
  if (financeStatus !== "green" && financeStatus !== "red") {
    return c.json(
      { success: false, message: "Status harus bernilai 'green' atau 'red'" },
      400,
    );
  }

  const cardIds: number[] = Array.isArray(body.cardIds)
    ? body.cardIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
    : [];
  const nisList: string[] = Array.isArray(body.nisList)
    ? body.nisList
        .map((s: any) => String(s || "").trim())
        .filter((s: string) => s.length > 0)
    : [];
  const note = body.financeNote
    ? String(body.financeNote).trim().slice(0, 255)
    : `Update massal ke ${financeStatus.toUpperCase()}`;

  let targetCards: Array<{
    id: number;
    studentId: number;
    financeStatus: "green" | "red";
    nis: string;
    nisSantri: string | null;
  }> = [];

  if (cardIds.length > 0) {
    targetCards = await db
      .select({
        id: homecomingCards.id,
        studentId: homecomingCards.studentId,
        financeStatus: homecomingCards.financeStatus,
        nis: students.nis,
        nisSantri: students.nisSantri,
      })
      .from(homecomingCards)
      .innerJoin(students, eq(homecomingCards.studentId, students.id))
      .where(
        and(
          eq(homecomingCards.periodId, periodId),
          inArray(homecomingCards.id, cardIds),
        ),
      );
  } else if (nisList.length > 0) {
    targetCards = await db
      .select({
        id: homecomingCards.id,
        studentId: homecomingCards.studentId,
        financeStatus: homecomingCards.financeStatus,
        nis: students.nis,
        nisSantri: students.nisSantri,
      })
      .from(homecomingCards)
      .innerJoin(students, eq(homecomingCards.studentId, students.id))
      .where(
        and(
          eq(homecomingCards.periodId, periodId),
          or(
            inArray(students.nis, nisList),
            inArray(students.nisSantri, nisList),
          ),
        ),
      );
  } else {
    return c.json(
      { success: false, message: "Pilih minimal satu santri atau masukkan daftar NIS" },
      400,
    );
  }

  if (targetCards.length === 0) {
    return c.json(
      { success: false, message: "Tidak ada kartu santri yang cocok pada periode ini" },
      404,
    );
  }

  const now = new Date();
  now.setMilliseconds(0);

  await db.transaction(async (tx) => {
    const matchedIds = targetCards.map((t) => t.id);
    await tx
      .update(homecomingCards)
      .set({
        financeStatus,
        financeNote: note,
        financeUpdatedBy: user.userId,
        financeUpdatedAt: now,
      })
      .where(inArray(homecomingCards.id, matchedIds));

    const logRows = targetCards.map((t) => ({
      periodId,
      cardId: t.id,
      studentId: t.studentId,
      actorUserId: user.userId,
      action: "finance_status_changed" as const,
      financeStatusSnapshot: financeStatus as "green" | "red",
      previousState: t.financeStatus,
      nextState: financeStatus,
      note,
    }));

    for (let i = 0; i < logRows.length; i += 100) {
      await tx.insert(homecomingLogs).values(logRows.slice(i, i + 100));
    }
  });

  const matchedNis = new Set<string>();
  for (const t of targetCards) {
    if (t.nis) matchedNis.add(t.nis);
    if (t.nisSantri) matchedNis.add(t.nisSantri);
  }
  const notFoundNis = nisList.filter((n) => !matchedNis.has(n));

  broadcastToAll({
    type: "homecoming_finance_updated",
    data: { periodId, updatedCount: targetCards.length, financeStatus },
  });

  return c.json({
    success: true,
    message: `Berhasil memperbarui ${targetCards.length} santri menjadi ${financeStatus === "green" ? "HIJAU" : "MERAH"}`,
    data: {
      updatedCount: targetCards.length,
      notFoundNis,
    },
  });
});

// ==================== QR SCAN LOOKUP & PROCESS ====================

async function findCardByTokenOrNis(code: string, periodId?: number) {
  const cleanCode = code.trim();
  if (!cleanCode) return null;

  // 1. Exact cardToken match (QR scan)
  const byToken = await db
    .select({
      card: homecomingCards,
      period: homecomingPeriods,
      studentName: students.fullName,
      nis: students.nis,
      nisSantri: students.nisSantri,
      gender: students.gender,
      photo: students.photo,
      className: classes.name,
      roomName: rooms.name,
      roomBuilding: rooms.building,
    })
    .from(homecomingCards)
    .innerJoin(homecomingPeriods, eq(homecomingCards.periodId, homecomingPeriods.id))
    .innerJoin(students, eq(homecomingCards.studentId, students.id))
    .leftJoin(classes, eq(students.classId, classes.id))
    .leftJoin(rooms, eq(students.roomId, rooms.id))
    .where(
      or(
        eq(homecomingCards.cardToken, cleanCode),
        eq(homecomingCards.cardNumber, cleanCode),
      ),
    )
    .limit(1);

  if (byToken.length > 0) return byToken[0];

  // 2. Fallback: lookup by NIS / NIS Santri within periodId (or latest active period)
  let targetPeriodId = periodId;
  if (!targetPeriodId) {
    const [latestActive] = await db
      .select({ id: homecomingPeriods.id })
      .from(homecomingPeriods)
      .where(eq(homecomingPeriods.status, "active"))
      .orderBy(desc(homecomingPeriods.createdAt), desc(homecomingPeriods.id))
      .limit(1);
    targetPeriodId = latestActive?.id;
  }
  if (!targetPeriodId) return null;

  const byNis = await db
    .select({
      card: homecomingCards,
      period: homecomingPeriods,
      studentName: students.fullName,
      nis: students.nis,
      nisSantri: students.nisSantri,
      gender: students.gender,
      photo: students.photo,
      className: classes.name,
      roomName: rooms.name,
      roomBuilding: rooms.building,
    })
    .from(homecomingCards)
    .innerJoin(homecomingPeriods, eq(homecomingCards.periodId, homecomingPeriods.id))
    .innerJoin(students, eq(homecomingCards.studentId, students.id))
    .leftJoin(classes, eq(students.classId, classes.id))
    .leftJoin(rooms, eq(students.roomId, rooms.id))
    .where(
      and(
        eq(homecomingCards.periodId, targetPeriodId),
        or(eq(students.nis, cleanCode), eq(students.nisSantri, cleanCode)),
      ),
    )
    .limit(1);

  return byNis[0] || null;
}

homecomingRoute.get("/scan/:code", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  if (!caps.canManageKesantrian && !caps.canManageFinance) {
    return forbidden(c);
  }

  const code = decodeURIComponent(c.req.param("code") || "").trim();
  const periodIdParam = c.req.query("periodId");
  const periodId = periodIdParam ? Number(periodIdParam) : undefined;

  const found = await findCardByTokenOrNis(code, periodId);
  if (!found) {
    return c.json(
      {
        success: false,
        message: "Kartu QR / NIS tidak ditemukan pada periode perpulangan ini",
      },
      404,
    );
  }

  return c.json({
    success: true,
    data: {
      id: found.card.id,
      periodId: found.card.periodId,
      periodName: found.period.name,
      periodStatus: found.period.status,
      departureDate: formatDateOnly(found.period.departureDate),
      returnDeadlineDate: formatDateOnly(found.period.returnDeadlineDate),
      returnDeadlineTime: found.period.returnDeadlineTime,
      cardNumber: found.card.cardNumber,
      cardToken: found.card.cardToken,
      financeStatus: found.card.financeStatus,
      financeNote: caps.canManageFinance ? found.card.financeNote : null,
      departureStatus: found.card.departureStatus,
      departedAt: found.card.departedAt,
      arrivalStatus: found.card.arrivalStatus,
      firstArrivedAt: found.card.firstArrivedAt,
      admittedAt: found.card.admittedAt,
      lateMinutes: found.card.lateMinutes,
      student: {
        id: found.card.studentId,
        fullName: found.studentName,
        nis: found.nis,
        nisSantri: found.nisSantri,
        gender: found.gender,
        photo: found.photo,
        className: found.className,
        roomName: found.roomName,
        roomBuilding: found.roomBuilding,
      },
    },
  });
});

homecomingRoute.post("/scan/:code/process", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(
      c,
      "Hanya petugas Kesantrian atau Admin yang dapat memproses scan pulang/datang",
    );
  }

  const code = decodeURIComponent(c.req.param("code") || "").trim();
  const body = await c.req.json();
  const mode = body.mode;
  const periodId = body.periodId ? Number(body.periodId) : undefined;

  if (mode !== "departure" && mode !== "arrival") {
    return c.json(
      {
        success: false,
        message: "Mode scan harus 'departure' (perpulangan) atau 'arrival' (kedatangan)",
      },
      400,
    );
  }

  const found = await findCardByTokenOrNis(code, periodId);
  if (!found) {
    return c.json(
      {
        success: false,
        message: "Kartu QR / NIS tidak ditemukan pada periode perpulangan ini",
      },
      404,
    );
  }

  if (found.period.status === "closed") {
    return c.json(
      {
        success: false,
        message: "Periode perpulangan ini sudah ditutup",
      },
      400,
    );
  }

  const now = new Date();
  now.setMilliseconds(0);

  const outcome = await db.transaction(async (tx) => {
    // Row lock so concurrent scans on the same card serialize and always evaluate live DB finance_status
    const lockedRaw = await tx.execute(
      sql`SELECT id, period_id, student_id, finance_status, departure_status, departed_at, arrival_status, first_arrived_at, admitted_at, late_minutes FROM homecoming_cards WHERE id = ${found.card.id} FOR UPDATE`,
    );
    const lockedRows = extractRows(lockedRaw);
    const live = lockedRows[0];
    if (!live) {
      throw new Error("Kartu santri tidak ditemukan saat proses transaksi");
    }

    const liveFinanceStatus: "green" | "red" =
      live.finance_status === "red" ? "red" : "green";
    const liveDepartureStatus: "pending" | "departed" =
      live.departure_status === "departed" ? "departed" : "pending";
    const liveArrivalStatus: "pending" | "arrived_waiting_finance" | "admitted" =
      live.arrival_status === "admitted"
        ? "admitted"
        : live.arrival_status === "arrived_waiting_finance"
          ? "arrived_waiting_finance"
          : "pending";
    const existingFirstArrivedAt = parseMySqlTimestampUtc(live.first_arrived_at);
    const existingDepartedAt = parseMySqlTimestampUtc(live.departed_at);
    const existingAdmittedAt = parseMySqlTimestampUtc(live.admitted_at);

    // ===== MODE: PERPULANGAN (DEPARTURE) =====
    if (mode === "departure") {
      if (liveFinanceStatus === "red") {
        await tx.insert(homecomingLogs).values({
          periodId: found.card.periodId,
          cardId: found.card.id,
          studentId: found.card.studentId,
          actorUserId: user.userId,
          action: "scan_departure_red",
          financeStatusSnapshot: "red",
          previousState: liveDepartureStatus,
          nextState: liveDepartureStatus,
          note: "Scan pulang ditahan: diarahkan ke Bagian Keuangan",
        });

        return {
          allowed: false,
          alreadyProcessed: false,
          color: "red" as const,
          mode,
          title: "Arahkan ke Bagian Keuangan",
          message:
            "Mohon arahkan santri ke Bagian Keuangan terlebih dahulu, lalu pindai ulang setelah selesai.",
          departureStatus: liveDepartureStatus,
          departedAt: existingDepartedAt,
          arrivalStatus: liveArrivalStatus,
          firstArrivedAt: existingFirstArrivedAt,
          admittedAt: existingAdmittedAt,
          lateMinutes: Number(live.late_minutes || 0),
        };
      }

      // HIJAU -> boleh pulang
      if (liveDepartureStatus === "departed") {
        return {
          allowed: true,
          alreadyProcessed: true,
          color: "green" as const,
          mode,
          title: "Sudah Tercatat Pulang",
          message:
            "Data perpulangan santri ini sudah tercatat sebelumnya.",
          departureStatus: "departed" as const,
          departedAt: existingDepartedAt,
          arrivalStatus: liveArrivalStatus,
          firstArrivedAt: existingFirstArrivedAt,
          admittedAt: existingAdmittedAt,
          lateMinutes: Number(live.late_minutes || 0),
        };
      }

      await tx
        .update(homecomingCards)
        .set({
          departureStatus: "departed",
          departedAt: now,
          departedBy: user.userId,
        })
        .where(eq(homecomingCards.id, found.card.id));

      await tx.insert(homecomingLogs).values({
        periodId: found.card.periodId,
        cardId: found.card.id,
        studentId: found.card.studentId,
        actorUserId: user.userId,
        action: "scan_departure_green",
        financeStatusSnapshot: "green",
        previousState: liveDepartureStatus,
        nextState: "departed",
        note: "Scan pulang berhasil (HIJAU)",
      });

      return {
        allowed: true,
        alreadyProcessed: false,
        color: "green" as const,
        mode,
        title: "Boleh Pulang",
        message: "Data perpulangan berhasil dicatat. Santri dipersilakan pulang.",
        departureStatus: "departed" as const,
        departedAt: now,
        arrivalStatus: liveArrivalStatus,
        firstArrivedAt: existingFirstArrivedAt,
        admittedAt: existingAdmittedAt,
        lateMinutes: Number(live.late_minutes || 0),
      };
    }

    // ===== MODE: KEDATANGAN (ARRIVAL) =====
    const effectiveFirstArrivedAt = existingFirstArrivedAt || now;
    const computedLateMinutes = computeLateMinutes(
      effectiveFirstArrivedAt,
      found.period.returnDeadlineDate,
      found.period.returnDeadlineTime,
    );

    if (liveFinanceStatus === "red") {
      // Tetap catat jam tiba fisik (firstArrivedAt) agar antre di keuangan tidak merugikan jam kedatangan
      const nextArrivalStatus =
        liveArrivalStatus === "admitted" ? "admitted" : "arrived_waiting_finance";

      await tx
        .update(homecomingCards)
        .set({
          firstArrivedAt: effectiveFirstArrivedAt,
          arrivalStatus: nextArrivalStatus,
          lateMinutes: computedLateMinutes,
        })
        .where(eq(homecomingCards.id, found.card.id));

      await tx.insert(homecomingLogs).values({
        periodId: found.card.periodId,
        cardId: found.card.id,
        studentId: found.card.studentId,
        actorUserId: user.userId,
        action: "scan_arrival_red",
        financeStatusSnapshot: "red",
        previousState: liveArrivalStatus,
        nextState: nextArrivalStatus,
        note: "Tiba fisik tercatat, diarahkan ke Bagian Keuangan sebelum masuk asrama",
      });

      return {
        allowed: false,
        alreadyProcessed: false,
        arrivedAtRecorded: true,
        color: "red" as const,
        mode,
        title: "Arahkan ke Bagian Keuangan",
        message:
          "Waktu kedatangan telah tercatat. Mohon arahkan santri ke Bagian Keuangan terlebih dahulu sebelum masuk asrama.",
        departureStatus: liveDepartureStatus,
        departedAt: existingDepartedAt,
        arrivalStatus: nextArrivalStatus,
        firstArrivedAt: effectiveFirstArrivedAt,
        admittedAt: existingAdmittedAt,
        lateMinutes: computedLateMinutes,
        isLate: computedLateMinutes > 0,
      };
    }

    // HIJAU -> boleh masuk asrama
    if (liveArrivalStatus === "admitted") {
      return {
        allowed: true,
        alreadyProcessed: true,
        color: "green" as const,
        mode,
        title: "Sudah Masuk Asrama",
        message:
          "Data kedatangan santri ini sudah tercatat sebelumnya.",
        departureStatus: liveDepartureStatus,
        departedAt: existingDepartedAt,
        arrivalStatus: "admitted" as const,
        firstArrivedAt: effectiveFirstArrivedAt,
        admittedAt: existingAdmittedAt,
        lateMinutes: Number(live.late_minutes || computedLateMinutes),
        isLate: Number(live.late_minutes || computedLateMinutes) > 0,
      };
    }

    await tx
      .update(homecomingCards)
      .set({
        firstArrivedAt: effectiveFirstArrivedAt,
        arrivalStatus: "admitted",
        admittedAt: now,
        admittedBy: user.userId,
        lateMinutes: computedLateMinutes,
      })
      .where(eq(homecomingCards.id, found.card.id));

    await tx.insert(homecomingLogs).values({
      periodId: found.card.periodId,
      cardId: found.card.id,
      studentId: found.card.studentId,
      actorUserId: user.userId,
      action: "scan_arrival_green",
      financeStatusSnapshot: "green",
      previousState: liveArrivalStatus,
      nextState: "admitted",
      note:
        computedLateMinutes > 0
          ? `Masuk asrama berhasil (HIJAU, terlambat ${computedLateMinutes} menit dari batas kembali)`
          : "Masuk asrama berhasil (HIJAU, tepat waktu)",
    });

    return {
      allowed: true,
      alreadyProcessed: false,
      color: "green" as const,
      mode,
      title: "Silakan Masuk Asrama",
      message:
        computedLateMinutes > 0
          ? `Data kedatangan tercatat (terlambat ${computedLateMinutes} menit). Santri dipersilakan masuk asrama.`
          : "Data kedatangan tercatat tepat waktu. Santri dipersilakan masuk asrama.",
      departureStatus: liveDepartureStatus,
      departedAt: existingDepartedAt,
      arrivalStatus: "admitted" as const,
      firstArrivedAt: effectiveFirstArrivedAt,
      admittedAt: now,
      lateMinutes: computedLateMinutes,
      isLate: computedLateMinutes > 0,
    };
  });

  const responsePayload = {
    ...outcome,
    cardId: found.card.id,
    cardNumber: found.card.cardNumber,
    cardToken: found.card.cardToken,
    periodId: found.card.periodId,
    periodName: found.period.name,
    scannedAt: new Date().toISOString(),
    student: {
      id: found.card.studentId,
      fullName: found.studentName,
      nis: found.nis,
      nisSantri: found.nisSantri,
      gender: found.gender,
      photo: found.photo,
      className: found.className,
      roomName: found.roomName,
      roomBuilding: found.roomBuilding,
    },
  };

  broadcastToAll({
    type: "homecoming_scan",
    data: responsePayload,
  });

  return c.json({
    success: true,
    data: responsePayload,
  });
});

// ==================== AUDIT LOGS ====================

homecomingRoute.get("/periods/:id/logs", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  if (!caps.canManageKesantrian && !caps.canManageFinance) {
    return forbidden(c);
  }

  const periodId = Number(c.req.param("id"));
  const limit = Math.min(Number(c.req.query("limit") || 100), 300);

  const logs = await db
    .select({
      id: homecomingLogs.id,
      action: homecomingLogs.action,
      financeStatusSnapshot: homecomingLogs.financeStatusSnapshot,
      previousState: homecomingLogs.previousState,
      nextState: homecomingLogs.nextState,
      note: homecomingLogs.note,
      createdAt: homecomingLogs.createdAt,
      cardNumber: homecomingCards.cardNumber,
      studentName: students.fullName,
      nis: students.nis,
      nisSantri: students.nisSantri,
      actorName: users.name,
      actorRole: users.role,
    })
    .from(homecomingLogs)
    .innerJoin(homecomingCards, eq(homecomingLogs.cardId, homecomingCards.id))
    .innerJoin(students, eq(homecomingLogs.studentId, students.id))
    .leftJoin(users, eq(homecomingLogs.actorUserId, users.id))
    .where(eq(homecomingLogs.periodId, periodId))
    .orderBy(desc(homecomingLogs.createdAt), desc(homecomingLogs.id))
    .limit(limit);

  // Sanitize finance_status_changed notes for non-finance viewers
  const sanitized = logs.map((l) => ({
    ...l,
    note:
      l.action === "finance_status_changed" && !caps.canManageFinance
        ? `Status diubah menjadi ${l.financeStatusSnapshot.toUpperCase()}`
        : l.note,
  }));

  return c.json({ success: true, data: sanitized });
});

// ==================== KOP SURAT KEPULANGAN ====================

homecomingRoute.get("/kop-settings", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  if (!caps.canManageKesantrian && !caps.canManageFinance) {
    return forbidden(c);
  }

  const keys = ["letterhead_kepulangan", "letterhead_kesantrian", "letterhead_image"];
  const rows = await db.select().from(settings).where(inArray(settings.key, keys));
  const map = rows.reduce((acc, r) => {
    acc[r.key] = r.value || "";
    return acc;
  }, {} as Record<string, string>);

  const kepulanganLogo = map.letterhead_kepulangan || "";
  const kesantrianLogo = map.letterhead_kesantrian || "";
  const academicLogo = map.letterhead_image || "";
  const activeLogo = kepulanganLogo || kesantrianLogo || academicLogo || "";
  const source = kepulanganLogo
    ? "kepulangan"
    : kesantrianLogo
      ? "kesantrian"
      : academicLogo
        ? "academic"
        : "none";

  return c.json({
    success: true,
    data: {
      kepulanganLogo,
      kesantrianLogo,
      academicLogo,
      activeLogo,
      source,
    },
  });
});

homecomingRoute.put("/kop-settings", async (c) => {
  const user = c.get("user");
  if (!(await hasRoutePermission(user, ROUTE_KESANTRIAN))) {
    return forbidden(c, "Hanya admin/petugas kesantrian yang dapat mengatur kop surat kartu");
  }

  const body = await c.req.json();
  const value = String(body.logoUrl || "").trim();

  const existing = await db
    .select()
    .from(settings)
    .where(eq(settings.key, "letterhead_kepulangan"));

  if (existing.length === 0) {
    await db.insert(settings).values({
      key: "letterhead_kepulangan",
      value,
      description: "Gambar Kop Surat Kartu Kepulangan Santri",
    });
  } else {
    await db
      .update(settings)
      .set({ value })
      .where(eq(settings.key, "letterhead_kepulangan"));
  }

  return c.json({
    success: true,
    message: value
      ? "Kop surat kartu kepulangan berhasil disimpan"
      : "Kop surat kartu dikembalikan ke pengaturan kop yang sudah ada",
  });
});

// ==================== MONITOR DISPLAY (EXTEND SCREEN) ====================

function classifyEducationLevel(
  className: string | null | undefined,
  classGrade: number | null | undefined,
): "MA" | "MTs" | "OTHER" {
  const name = String(className || "").trim();
  if (/mts/i.test(name) || /\b(7|8|9|vii|viii|ix)\b/i.test(name)) {
    return "MTs";
  }
  if (
    /\bma\b/i.test(name) ||
    /\b(10|11|12|x|xi|xii)\b/i.test(name) ||
    /^(x|xi|xii)[-\s]/i.test(name)
  ) {
    return "MA";
  }
  if (typeof classGrade === "number") {
    if (classGrade >= 7 && classGrade <= 9) return "MTs";
    if (classGrade >= 10 && classGrade <= 12) return "MA";
  }
  return "OTHER";
}

homecomingRoute.get("/periods/:id/monitor", async (c) => {
  const user = c.get("user");
  const caps = await getCapabilities(user);
  if (!caps.canManageKesantrian && !caps.canManageFinance) {
    return forbidden(c);
  }

  const periodId = Number(c.req.param("id"));
  if (!Number.isInteger(periodId) || periodId <= 0) {
    return c.json({ success: false, message: "ID periode tidak valid" }, 400);
  }

  const mode: "departure" | "arrival" =
    c.req.query("mode") === "arrival" ? "arrival" : "departure";
  const gender = (c.req.query("gender") || "").trim();

  const [period] = await db
    .select()
    .from(homecomingPeriods)
    .where(eq(homecomingPeriods.id, periodId));
  if (!period) {
    return c.json({ success: false, message: "Periode tidak ditemukan" }, 404);
  }

  const cardConditions: any[] = [eq(homecomingCards.periodId, periodId)];
  if (gender === "male" || gender === "female") {
    cardConditions.push(eq(students.gender, gender));
  }

  const cardRows = await db
    .select({
      id: homecomingCards.id,
      financeStatus: homecomingCards.financeStatus,
      departureStatus: homecomingCards.departureStatus,
      arrivalStatus: homecomingCards.arrivalStatus,
      lateMinutes: homecomingCards.lateMinutes,
      className: classes.name,
      classGrade: classes.grade,
    })
    .from(homecomingCards)
    .innerJoin(students, eq(homecomingCards.studentId, students.id))
    .leftJoin(classes, eq(students.classId, classes.id))
    .where(and(...cardConditions));

  const initBucket = () => ({
    total: 0,
    scanned: 0,
    notScanned: 0,
    scannedPct: 0,
    notScannedPct: 0,
    green: 0,
    red: 0,
    waitingFinance: 0,
  });

  const summary = {
    total: 0,
    green: 0,
    red: 0,
    departed: 0,
    pendingDeparture: 0,
    admitted: 0,
    waitingFinance: 0,
    pendingArrival: 0,
    scanned: 0,
    notScanned: 0,
    scannedPct: 0,
    notScannedPct: 0,
    lateCount: 0,
  };

  const maStats = initBucket();
  const mtsStats = initBucket();
  const otherStats = initBucket();

  for (const row of cardRows) {
    summary.total += 1;
    if (row.financeStatus === "green") summary.green += 1;
    else summary.red += 1;
    if (row.departureStatus === "departed") summary.departed += 1;
    else summary.pendingDeparture += 1;
    if (row.arrivalStatus === "admitted") summary.admitted += 1;
    else if (row.arrivalStatus === "arrived_waiting_finance") summary.waitingFinance += 1;
    else summary.pendingArrival += 1;
    if (row.lateMinutes > 0) summary.lateCount += 1;

    const isScanned =
      mode === "departure"
        ? row.departureStatus === "departed"
        : row.arrivalStatus === "admitted";

    if (isScanned) summary.scanned += 1;
    else summary.notScanned += 1;

    const lvl = classifyEducationLevel(row.className, row.classGrade);
    const bucket = lvl === "MA" ? maStats : lvl === "MTs" ? mtsStats : otherStats;
    bucket.total += 1;
    if (isScanned) bucket.scanned += 1;
    else bucket.notScanned += 1;
    if (row.financeStatus === "green") bucket.green += 1;
    else bucket.red += 1;
    if (row.arrivalStatus === "arrived_waiting_finance") bucket.waitingFinance += 1;
  }

  const finalizePct = (b: ReturnType<typeof initBucket>) => {
    if (b.total > 0) {
      b.scannedPct = Math.round((b.scanned / b.total) * 100);
      b.notScannedPct = 100 - b.scannedPct;
    }
    return b;
  };

  if (summary.total > 0) {
    summary.scannedPct = Math.round((summary.scanned / summary.total) * 100);
    summary.notScannedPct = 100 - summary.scannedPct;
  }

  // Recent scan events for feed (filtered by mode and gender)
  const scanActions =
    mode === "departure"
      ? (["scan_departure_green", "scan_departure_red"] as const)
      : (["scan_arrival_green", "scan_arrival_red"] as const);

  const logConditions: any[] = [
    eq(homecomingLogs.periodId, periodId),
    inArray(homecomingLogs.action, [...scanActions]),
  ];
  if (gender === "male" || gender === "female") {
    logConditions.push(eq(students.gender, gender));
  }

  const recentLogs = await db
    .select({
      id: homecomingLogs.id,
      action: homecomingLogs.action,
      color: homecomingLogs.financeStatusSnapshot,
      createdAt: homecomingLogs.createdAt,
      cardNumber: homecomingCards.cardNumber,
      lateMinutes: homecomingCards.lateMinutes,
      studentId: students.id,
      studentName: students.fullName,
      nis: students.nis,
      nisSantri: students.nisSantri,
      gender: students.gender,
      className: classes.name,
      roomName: rooms.name,
    })
    .from(homecomingLogs)
    .innerJoin(homecomingCards, eq(homecomingLogs.cardId, homecomingCards.id))
    .innerJoin(students, eq(homecomingLogs.studentId, students.id))
    .leftJoin(classes, eq(students.classId, classes.id))
    .leftJoin(rooms, eq(students.roomId, rooms.id))
    .where(and(...logConditions))
    .orderBy(desc(homecomingLogs.createdAt), desc(homecomingLogs.id))
    .limit(10);

  const recentScans = recentLogs.map((l) => {
    const isGreen = l.color === "green";
    return {
      id: l.id,
      mode,
      color: l.color,
      allowed: isGreen,
      title: isGreen
        ? mode === "departure"
          ? "Boleh Pulang"
          : "Silakan Masuk Asrama"
        : "Arahkan ke Bagian Keuangan",
      message: isGreen
        ? mode === "departure"
          ? "Status santri aman. Santri dipersilakan pulang."
          : "Status santri aman. Santri dipersilakan masuk asrama."
        : "Mohon arahkan santri ke Bagian Keuangan terlebih dahulu.",
      cardNumber: l.cardNumber,
      lateMinutes: l.lateMinutes,
      scannedAt: l.createdAt,
      student: {
        id: l.studentId,
        fullName: l.studentName,
        nis: l.nis,
        nisSantri: l.nisSantri,
        gender: l.gender,
        className: l.className,
        roomName: l.roomName,
      },
    };
  });

  const settingRows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, ["institution_name", "foundation_name", "institution_logo"]));
  const institution = settingRows.reduce((acc, row) => {
    acc[row.key] = row.value || "";
    return acc;
  }, {} as Record<string, string>);

  return c.json({
    success: true,
    data: {
      period: {
        ...period,
        departureDate: formatDateOnly(period.departureDate),
        returnDeadlineDate: formatDateOnly(period.returnDeadlineDate),
      },
      mode,
      gender: gender || "all",
      institution,
      summary,
      levels: {
        MA: finalizePct(maStats),
        MTs: finalizePct(mtsStats),
        OTHER: finalizePct(otherStats),
      },
      recentScans,
    },
  });
});

export default homecomingRoute;
