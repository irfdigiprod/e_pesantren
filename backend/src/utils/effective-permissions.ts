import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  rolePermissions,
  userPermissions,
  structuralRolePermissions,
} from "../db/schema/permissions";
import {
  structuralRoles,
  structuralUnits,
  teacherStructuralAssignments,
} from "../db/schema/structural-roles";
import { teachers } from "../db/schema/teachers";
import { getDefaultPermission, BASE_EMPLOYEE_ROUTES } from "./permissions";

let structuralPermTableEnsured = false;

export async function ensureStructuralPermissionsTable(): Promise<void> {
  if (structuralPermTableEnsured) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`structural_role_permissions\` (
        \`id\` int AUTO_INCREMENT NOT NULL,
        \`structural_role_id\` int NOT NULL,
        \`route_path\` varchar(255) NOT NULL,
        \`route_label\` varchar(255),
        \`route_category\` varchar(100),
        \`is_allowed\` boolean NOT NULL DEFAULT true,
        \`created_at\` timestamp DEFAULT (now()),
        \`updated_at\` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT \`structural_role_permissions_id\` PRIMARY KEY(\`id\`),
        CONSTRAINT \`uq_srp_role_route\` UNIQUE(\`structural_role_id\`,\`route_path\`)
      );
    `);
    structuralPermTableEnsured = true;
  } catch (err) {
    console.warn("ensureStructuralPermissionsTable warning:", err);
  }
}

export interface ActiveStructuralRoleSummary {
  id: number;
  code: string;
  name: string;
  rankLevel: number;
  scope: string;
  unitName: string | null;
}

const PROTECTED_ADMIN_ROUTES = ["/security/users", "/security/roles"];

const ACADEMIC_ROUTES = [
  "/apps/students",
  "/apps/attendance",
  "/apps/academic/classes",
  "/apps/academic/subjects",
  "/apps/academic/schedules",
  "/apps/academic/grades",
  "/apps/academic/report-card",
  "/apps/academic/homeroom-notes",
];

const TAHFIDZ_MEMBER_ROUTES = [
  "/apps/halaqah",
  "/apps/tahfidz/dashboard",
  "/apps/tahfidz/halaqah",
  "/apps/tahfidz/exams",
  "/apps/tahfidz/rekap-ujian",
  "/apps/tahfidz/reports",
  "/apps/tahfidz/mading",
  "/apps/tahfidz/mading-kelas",
  "/apps/tahfidz/mading-sertifikasi",
];

const TAHFIDZ_HEAD_ROUTES = [
  ...TAHFIDZ_MEMBER_ROUTES,
  "/apps/tahfidz/monitoring",
  "/apps/tahfidz/settings",
];

const PENGASUHAN_ROUTES = [
  "/apps/students",
  "/apps/attendance",
  "/apps/students/leaves",
  "/apps/homecoming",
  "/apps/rooms",
  "/apps/rewards/entry",
  "/apps/rewards/warnings",
  "/apps/rewards/reports",
  "/apps/rewards/rules",
];

const CLINIC_ROUTES = [
  "/apps/clinic/dashboard",
  "/apps/clinic/patients",
  "/apps/clinic/medicines",
  "/apps/clinic/pharmacies",
  "/apps/clinic/reports",
  "/apps/clinic/inpatients",
  "/apps/clinic/rooms",
  "/apps/clinic/examinations",
];

const FINANCE_ROUTES = [
  "/apps/homecoming/finance",
  "/apps/savings/manage",
  "/apps/salary-report",
];

/**
 * Default menu presets per structural role code.
 * Used when admin has not yet saved custom entries in `structural_role_permissions`
 * and when running preset initialization.
 */
export function getDefaultStructuralRoleRoutes(
  roleCode: string,
  allRoutePaths: string[] = [],
): string[] {
  const code = (roleCode || "").toUpperCase();

  switch (code) {
    case "IT_ADMIN":
      return allRoutePaths.length > 0
        ? [...allRoutePaths]
        : [
            ...BASE_EMPLOYEE_ROUTES,
            "/security/users",
            "/security/roles",
            "/apps/structural",
            "/settings/institution",
            "/settings/attendance",
            "/settings/academic",
            "/settings/information-board",
            "/analytics/overview",
            "/analytics/reports",
          ];

    case "MUDIR_PPMH":
    case "KEPALA_MS":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        ...ACADEMIC_ROUTES,
        ...TAHFIDZ_HEAD_ROUTES,
        ...PENGASUHAN_ROUTES,
        "/apps/teachers",
        "/apps/divisions",
        "/apps/attendance-recap",
        "/apps/attendance/approvals",
        "/analytics/overview",
        "/analytics/reports",
      ];

    case "SEKRETARIS_PESANTREN":
    case "SEKRETARIS_MS":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        "/apps/students",
        "/apps/teachers",
        "/apps/divisions",
        "/apps/attendance-recap",
        "/apps/attendance/approvals",
        "/apps/students/leaves",
        "/apps/homecoming",
      ];

    case "KEPALA_KEUANGAN":
    case "BENDAHARA_MS":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        ...FINANCE_ROUTES,
        "/settings/salary",
        "/settings/salary-grading",
      ];

    case "STAF_KEUANGAN":
      return [...BASE_EMPLOYEE_ROUTES, "/apps/homecoming/finance", "/apps/savings/manage"];

    case "KABAG_PENGASUHAN":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        ...PENGASUHAN_ROUTES,
        "/apps/attendance/approvals",
      ];

    case "PJ_KEASRAMAAN":
    case "PJ_MENTAL_RP":
    case "SEKSIE_ASRAMA":
    case "ANGGOTA_PENGASUHAN":
      return [...BASE_EMPLOYEE_ROUTES, ...PENGASUHAN_ROUTES];

    case "PJ_BAHASA":
    case "KEPALA_PJ_BAHASA":
    case "PJ_NASYATH":
    case "PJ_EKSKUL":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        "/apps/students",
        "/apps/attendance",
        "/apps/rewards/entry",
        "/apps/rewards/reports",
      ];

    case "SECURITY":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        "/apps/homecoming",
        "/apps/students/leaves",
      ];

    case "STAF_KESEHATAN":
      return [...BASE_EMPLOYEE_ROUTES, ...CLINIC_ROUTES];

    case "KABAG_PENDULUM":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        ...ACADEMIC_ROUTES,
        ...TAHFIDZ_HEAD_ROUTES,
        "/apps/teachers",
        "/apps/attendance-recap",
        "/apps/attendance/approvals",
      ];

    case "KEPALA_PJ_TAHFIZH":
    case "PJ_TAHFIZH":
      return [...BASE_EMPLOYEE_ROUTES, ...TAHFIDZ_HEAD_ROUTES, "/apps/students"];

    case "MUSYRIF_HALAQAH":
      return [...BASE_EMPLOYEE_ROUTES, ...TAHFIDZ_MEMBER_ROUTES, "/apps/students"];

    case "KAMAD_MA":
    case "KAMAD_MTS":
      return [
        ...BASE_EMPLOYEE_ROUTES,
        ...ACADEMIC_ROUTES,
        "/apps/teachers",
        "/apps/attendance-recap",
        "/apps/attendance/approvals",
        "/apps/students/leaves",
      ];

    case "TU_MA":
    case "TU_MTS":
    case "OP_MA":
    case "OP_MTS":
    case "ANGGOTA_PENDULUM":
    case "WALI_KELAS":
    case "GURU_DINIYAH":
    case "GURU_UMUM":
    case "GURU_BK":
      return [...BASE_EMPLOYEE_ROUTES, ...ACADEMIC_ROUTES];

    case "PJ_PERPUSTAKAAN":
      return [...BASE_EMPLOYEE_ROUTES, "/apps/students"];

    case "LAUNDRY":
    default:
      return [...BASE_EMPLOYEE_ROUTES];
  }
}

export async function getUserActiveStructuralRoles(
  userId: number,
): Promise<ActiveStructuralRoleSummary[]> {
  const teacherRow = await db.query.teachers.findFirst({
    where: eq(teachers.userId, userId),
    columns: { id: true },
  });
  if (!teacherRow) return [];

  const rows = await db
    .select({
      id: structuralRoles.id,
      code: structuralRoles.code,
      name: structuralRoles.name,
      rankLevel: structuralRoles.rankLevel,
      scope: structuralRoles.scope,
      unitName: structuralUnits.name,
    })
    .from(teacherStructuralAssignments)
    .innerJoin(
      structuralRoles,
      eq(teacherStructuralAssignments.structuralRoleId, structuralRoles.id),
    )
    .leftJoin(
      structuralUnits,
      eq(teacherStructuralAssignments.structuralUnitId, structuralUnits.id),
    )
    .where(
      and(
        eq(teacherStructuralAssignments.teacherId, teacherRow.id),
        eq(teacherStructuralAssignments.status, "active"),
        eq(structuralRoles.isActive, true),
      ),
    );

  // Deduplicate by structuralRole.id
  const uniqueMap = new Map<number, ActiveStructuralRoleSummary>();
  for (const r of rows) {
    if (!uniqueMap.has(r.id)) {
      uniqueMap.set(r.id, r);
    }
  }
  return Array.from(uniqueMap.values()).sort((a, b) => a.rankLevel - b.rankLevel);
}

/**
 * Resolves effective route permissions for a user across all routes.
 * Priority:
 * 1. Admin protected routes are always allowed.
 * 2. User-specific overrides (`user_permissions`) have highest priority.
 * 3. For employees (`staff`, `teacher`, `clinic`):
 *    - If they have >= 1 active structural role:
 *      BASE_EMPLOYEE_ROUTES ∪ union(permissions of all active structural roles)
 *    - If they have 0 active structural roles:
 *      - `staff` (default Pegawai): `role_permissions(staff)` or `BASE_EMPLOYEE_ROUTES`
 *      - Legacy `teacher`/`clinic`: `role_permissions(role)` or `getDefaultPermission(role, path)`
 * 4. For `student` & `parent`: `role_permissions(role)` or `getDefaultPermission(role, path)`
 */
export async function resolveUserEffectivePermissions(
  userId: number,
  userRole: string,
  allRoutePaths: string[],
): Promise<{
  effectiveMap: Map<string, boolean>;
  activeStructuralRoles: ActiveStructuralRoleSummary[];
}> {
  await ensureStructuralPermissionsTable();

  const [rolePerms, userPerms, activeStructuralRoles] = await Promise.all([
    db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.role, userRole as any)),
    db
      .select()
      .from(userPermissions)
      .where(eq(userPermissions.userId, userId)),
    ["staff", "teacher", "clinic"].includes(userRole)
      ? getUserActiveStructuralRoles(userId)
      : Promise.resolve([]),
  ]);

  const rolePermMap = new Map<string, boolean>(
    rolePerms.map((p) => [p.routePath, Boolean(p.isAllowed)]),
  );
  const userPermMap = new Map<string, boolean>(
    userPerms.map((p) => [p.routePath, Boolean(p.isAllowed)]),
  );

  const effectiveMap = new Map<string, boolean>();

  if (userRole === "admin") {
    for (const path of allRoutePaths) {
      if (PROTECTED_ADMIN_ROUTES.includes(path)) {
        effectiveMap.set(path, true);
      } else if (userPermMap.has(path)) {
        effectiveMap.set(path, userPermMap.get(path)!);
      } else if (rolePermMap.has(path)) {
        effectiveMap.set(path, rolePermMap.get(path)!);
      } else {
        effectiveMap.set(path, true);
      }
    }
    return { effectiveMap, activeStructuralRoles };
  }

  // Employees with active structural roles -> union of base employee routes + all active structural role permissions
  if (
    ["staff", "teacher", "clinic"].includes(userRole) &&
    activeStructuralRoles.length > 0
  ) {
    const roleIds = activeStructuralRoles.map((r) => r.id);
    const savedRows = await db
      .select()
      .from(structuralRolePermissions)
      .where(inArray(structuralRolePermissions.structuralRoleId, roleIds));

    // Group saved rows by structuralRoleId
    const savedByRole = new Map<number, Map<string, boolean>>();
    for (const row of savedRows) {
      if (!savedByRole.has(row.structuralRoleId)) {
        savedByRole.set(row.structuralRoleId, new Map());
      }
      savedByRole.get(row.structuralRoleId)!.set(row.routePath, Boolean(row.isAllowed));
    }

    // Build union of allowed paths from base employee routes + every active structural role
    const unionAllowed = new Set<string>(BASE_EMPLOYEE_ROUTES);

    // Also include any explicitly allowed routes on base "staff" role_permissions if present
    if (userRole === "staff") {
      for (const [rp, allowed] of rolePermMap.entries()) {
        if (allowed) unionAllowed.add(rp);
        else unionAllowed.delete(rp);
      }
    }

    for (const sr of activeStructuralRoles) {
      const savedMap = savedByRole.get(sr.id);
      if (savedMap && savedMap.size > 0) {
        for (const [rp, allowed] of savedMap.entries()) {
          if (allowed) unionAllowed.add(rp);
        }
      } else {
        const presetRoutes = getDefaultStructuralRoleRoutes(sr.code, allRoutePaths);
        for (const rp of presetRoutes) {
          unionAllowed.add(rp);
        }
      }
    }

    for (const path of allRoutePaths) {
      if (userPermMap.has(path)) {
        effectiveMap.set(path, userPermMap.get(path)!);
      } else {
        effectiveMap.set(path, unionAllowed.has(path));
      }
    }

    return { effectiveMap, activeStructuralRoles };
  }

  // Fallback for: student, parent, staff without structural roles (base employee only), or legacy teacher/clinic without structural roles
  for (const path of allRoutePaths) {
    if (userPermMap.has(path)) {
      effectiveMap.set(path, userPermMap.get(path)!);
    } else if (rolePermMap.has(path)) {
      effectiveMap.set(path, rolePermMap.get(path)!);
    } else {
      effectiveMap.set(path, getDefaultPermission(userRole, path));
    }
  }

  return { effectiveMap, activeStructuralRoles };
}

/**
 * Checks whether a single routePath is permitted for a given user.
 */
export async function checkUserRoutePermission(
  userId: number,
  userRole: string,
  routePath: string,
): Promise<boolean> {
  if (userRole === "admin" && PROTECTED_ADMIN_ROUTES.includes(routePath)) {
    return true;
  }

  const { effectiveMap } = await resolveUserEffectivePermissions(
    userId,
    userRole,
    [routePath],
  );
  return Boolean(effectiveMap.get(routePath));
}
