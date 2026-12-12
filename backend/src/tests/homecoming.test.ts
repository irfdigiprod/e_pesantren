import { describe, test, expect, beforeAll } from "bun:test";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import homecomingRoute from "../routes/homecoming";
import { db } from "../db";
import { users, homecomingPeriods, homecomingCards } from "../db/schema";
import { generateToken } from "../utils/jwt";
import { seedHomecomingLocal } from "./seed-homecoming-local";

const app = new Hono();
app.route("/api/homecoming", homecomingRoute);

let adminToken = "";
let kesantrianToken = "";
let keuanganToken = "";
let parentToken = "";
let studentToken = "";

async function tokenForEmail(email: string) {
  const [u] = await db.select().from(users).where(eq(users.email, email));
  if (!u) throw new Error(`Seeded user not found: ${email}`);
  return generateToken({ id: u.id, email: u.email, role: u.role });
}

async function req(path: string, token: string, init?: RequestInit) {
  return app.request(`/api/homecoming${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
}

beforeAll(async () => {
  await seedHomecomingLocal();
  adminToken = await tokenForEmail("admin.uji@simulasi.local");
  kesantrianToken = await tokenForEmail("kesantrian.uji@simulasi.local");
  keuanganToken = await tokenForEmail("keuangan.uji@simulasi.local");
  parentToken = await tokenForEmail("wali.uji@simulasi.local");
  studentToken = await tokenForEmail("santri.uji@simulasi.local");
});

describe("Homecoming QR Module (Perpulangan & Kedatangan)", () => {
  let testPeriodId = 0;
  let greenCard: any = null;
  let redCard: any = null;

  test("RBAC blocks parent and student with 403", async () => {
    const resParent = await req("/periods", parentToken);
    expect(resParent.status).toBe(403);

    const resStudent = await req("/periods", studentToken);
    expect(resStudent.status).toBe(403);
  });

  test("Capabilities accurately separate Kesantrian vs Keuangan", async () => {
    const kRes = await (await req("/me/capabilities", kesantrianToken)).json();
    expect(kRes.data.canManageKesantrian).toBe(true);
    expect(kRes.data.canManageFinance).toBe(false);

    const fRes = await (await req("/me/capabilities", keuanganToken)).json();
    expect(fRes.data.canManageKesantrian).toBe(false);
    expect(fRes.data.canManageFinance).toBe(true);
  });

  test("Creating a new period auto-generates cards with default HIJAU (green)", async () => {
    // Keuangan cannot create periods
    const blocked = await req("/periods", keuanganToken, {
      method: "POST",
      body: JSON.stringify({
        name: "Unauthorized Period",
        departureDate: "2026-12-10",
        returnDeadlineDate: "2026-12-20",
      }),
    });
    expect(blocked.status).toBe(403);

    // Kesantrian creates a period whose deadline is in the future (on-time arrival test)
    const createRes = await req("/periods", kesantrianToken, {
      method: "POST",
      body: JSON.stringify({
        name: "Uji Otomatis Perpulangan",
        departureDate: "2026-12-07",
        departureTime: "08:00",
        returnDeadlineDate: "2026-12-25",
        returnDeadlineTime: "17:00",
        status: "active",
      }),
    });
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    testPeriodId = createdJson.data.id;
    expect(createdJson.data.generatedCards).toBeGreaterThanOrEqual(8);

    const cardsRes = await (await req(`/periods/${testPeriodId}/cards`, adminToken)).json();
    expect(cardsRes.summary.total).toBeGreaterThanOrEqual(8);
    expect(cardsRes.summary.green).toBe(cardsRes.summary.total);
    expect(cardsRes.summary.red).toBe(0);

    greenCard = cardsRes.data[0];
    redCard = cardsRes.data[1];
  });

  test("Only Bagian Keuangan can toggle status HIJAU <-> MERAH via dropdown", async () => {
    // Kesantrian is forbidden from changing finance status
    const denied = await req(`/cards/${redCard.id}/finance-status`, kesantrianToken, {
      method: "PATCH",
      body: JSON.stringify({ financeStatus: "red" }),
    });
    expect(denied.status).toBe(403);

    // Bagian Keuangan changes student to MERAH with internal note
    const ok = await req(`/cards/${redCard.id}/finance-status`, keuanganToken, {
      method: "PATCH",
      body: JSON.stringify({
        financeStatus: "red",
        financeNote: "Tunggakan SPP (internal keuangan)",
      }),
    });
    expect(ok.status).toBe(200);
    const okJson = await ok.json();
    expect(okJson.data.financeStatus).toBe("red");

    // Verify Kesantrian cannot see internal financeNote on cards list or scan lookup
    const kesantrianCards = await (await req(`/periods/${testPeriodId}/cards`, kesantrianToken)).json();
    const targetForKesantrian = kesantrianCards.data.find((c: any) => c.id === redCard.id);
    expect(targetForKesantrian.financeStatus).toBe("red");
    expect(targetForKesantrian.financeNote).toBeNull();
  });

  test("Kesantrian Departure Scan: HIJAU allowed & idempotent, MERAH blocked neutrally", async () => {
    // Keuangan cannot process gate scan
    const finBlocked = await req(`/scan/${greenCard.cardToken}/process`, keuanganToken, {
      method: "POST",
      body: JSON.stringify({ mode: "departure" }),
    });
    expect(finBlocked.status).toBe(403);

    // HIJAU student scans departure -> allowed & departed
    const depGreen = await (
      await req(`/scan/${greenCard.cardToken}/process`, kesantrianToken, {
        method: "POST",
        body: JSON.stringify({ mode: "departure" }),
      })
    ).json();
    expect(depGreen.data.allowed).toBe(true);
    expect(depGreen.data.color).toBe("green");
    expect(depGreen.data.departureStatus).toBe("departed");
    expect(depGreen.data.alreadyProcessed).toBe(false);

    // Repeat scan is idempotent
    const depGreenRepeat = await (
      await req(`/scan/${greenCard.cardToken}/process`, kesantrianToken, {
        method: "POST",
        body: JSON.stringify({ mode: "departure" }),
      })
    ).json();
    expect(depGreenRepeat.data.allowed).toBe(true);
    expect(depGreenRepeat.data.alreadyProcessed).toBe(true);

    // MERAH student scans departure -> blocked, remains pending, neutral message (no nominal/SPP)
    const depRed = await (
      await req(`/scan/${redCard.cardToken}/process`, kesantrianToken, {
        method: "POST",
        body: JSON.stringify({ mode: "departure" }),
      })
    ).json();
    expect(depRed.data.allowed).toBe(false);
    expect(depRed.data.color).toBe("red");
    expect(depRed.data.departureStatus).toBe("pending");
    expect(depRed.data.message).not.toContain("SPP");
    expect(depRed.data.message).not.toContain("Rp");
  });

  test("Arrival flow: MERAH records firstArrivedAt -> Keuangan flips to HIJAU -> Re-scan admits & preserves firstArrivedAt", async () => {
    // Step 1: MERAH student arrives and scans at Kesantrian
    const arrRed = await (
      await req(`/scan/${redCard.cardToken}/process`, kesantrianToken, {
        method: "POST",
        body: JSON.stringify({ mode: "arrival" }),
      })
    ).json();
    expect(arrRed.data.allowed).toBe(false);
    expect(arrRed.data.color).toBe("red");
    expect(arrRed.data.arrivedAtRecorded).toBe(true);
    expect(arrRed.data.arrivalStatus).toBe("arrived_waiting_finance");
    expect(arrRed.data.firstArrivedAt).toBeTruthy();
    const lockedFirstArrival = arrRed.data.firstArrivedAt;

    // Step 2: Student goes to Bagian Keuangan; officer scans QR & flips MERAH -> HIJAU
    const lookupAtFinance = await (
      await req(`/scan/${redCard.cardToken}`, keuanganToken)
    ).json();
    expect(lookupAtFinance.data.financeStatus).toBe("red");
    expect(lookupAtFinance.data.financeNote).toBe("Tunggakan SPP (internal keuangan)");

    const flipRes = await req(`/cards/${redCard.id}/finance-status`, keuanganToken, {
      method: "PATCH",
      body: JSON.stringify({ financeStatus: "green", financeNote: "Lunas di meja keuangan" }),
    });
    expect(flipRes.status).toBe(200);

    // Step 3: Student returns to Kesantrian & re-scans the SAME A5 QR card
    const arrGreen = await (
      await req(`/scan/${redCard.cardToken}/process`, kesantrianToken, {
        method: "POST",
        body: JSON.stringify({ mode: "arrival" }),
      })
    ).json();
    expect(arrGreen.data.allowed).toBe(true);
    expect(arrGreen.data.color).toBe("green");
    expect(arrGreen.data.arrivalStatus).toBe("admitted");
    expect(arrGreen.data.firstArrivedAt).toBe(lockedFirstArrival);
    expect(arrGreen.data.lateMinutes).toBe(0);
  });

  test("Bulk NIS finance update & Print cards endpoint & Audit logs work", async () => {
    const bulkRes = await (
      await req(`/periods/${testPeriodId}/finance-status/bulk`, keuanganToken, {
        method: "POST",
        body: JSON.stringify({
          financeStatus: "red",
          nisList: ["MH-003", "MH-004", "9999999"],
          financeNote: "Batch uji",
        }),
      })
    ).json();
    expect(bulkRes.success).toBe(true);
    expect(bulkRes.data.updatedCount).toBe(2);
    expect(bulkRes.data.notFoundNis).toEqual(["9999999"]);

    const printRes = await (
      await req(`/periods/${testPeriodId}/print-cards`, kesantrianToken)
    ).json();
    expect(printRes.success).toBe(true);
    expect(printRes.data.cards.length).toBeGreaterThanOrEqual(8);
    expect(printRes.data.institution.institution_name).toBeTruthy();

    const logsRes = await (
      await req(`/periods/${testPeriodId}/logs`, adminToken)
    ).json();
    expect(logsRes.success).toBe(true);
    expect(logsRes.data.length).toBeGreaterThanOrEqual(6);

    // Filter summary by gender (Putra vs Putri)
    const maleCardsRes = await (
      await req(`/periods/${testPeriodId}/cards?gender=male`, adminToken)
    ).json();
    expect(maleCardsRes.summary.total).toBe(5);
    const femaleCardsRes = await (
      await req(`/periods/${testPeriodId}/cards?gender=female`, adminToken)
    ).json();
    expect(femaleCardsRes.summary.total).toBe(3);

    // Kop surat settings (save & read)
    const putKop = await req(`/kop-settings`, kesantrianToken, {
      method: "PUT",
      body: JSON.stringify({ logoUrl: "/api/uploads/image/kop-test.png" }),
    });
    expect(putKop.status).toBe(200);
    const getKop = await (await req(`/kop-settings`, kesantrianToken)).json();
    expect(getKop.data.kepulanganLogo).toBe("/api/uploads/image/kop-test.png");
    expect(getKop.data.source).toBe("kepulangan");
    // Reset kop surat
    await req(`/kop-settings`, kesantrianToken, {
      method: "PUT",
      body: JSON.stringify({ logoUrl: "" }),
    });

    // Period creation with gender=female + academicYear=2026/2027 + semester=1
    const femalePeriodRes = await (
      await req(`/periods`, kesantrianToken, {
        method: "POST",
        body: JSON.stringify({
          name: "Kepulangan Khusus Putri",
          gender: "female",
          academicYear: "2026/2027",
          semester: 1,
          departureDate: "2026-12-12",
          returnDeadlineDate: "2026-12-20",
        }),
      })
    ).json();
    expect(femalePeriodRes.data.generatedCards).toBe(3);
    expect(femalePeriodRes.data.gender).toBe("female");
    expect(femalePeriodRes.data.academicYear).toBe("2026/2027");
    await req(`/periods/${femalePeriodRes.data.id}`, kesantrianToken, {
      method: "DELETE",
    });

    // Monitor endpoint: summary, MA vs MTs percentages, recentScans
    const monitorRes = await (
      await req(`/periods/${testPeriodId}/monitor?mode=departure`, kesantrianToken)
    ).json();
    expect(monitorRes.success).toBe(true);
    expect(monitorRes.data.summary.total).toBeGreaterThanOrEqual(8);
    expect(monitorRes.data.levels.MA.total).toBe(5);
    expect(monitorRes.data.levels.MTs.total).toBe(3);
    expect(monitorRes.data.levels.MA.scannedPct + monitorRes.data.levels.MA.notScannedPct).toBe(100);
    expect(monitorRes.data.recentScans.length).toBeGreaterThanOrEqual(1);

    // Clean up temporary test period so local preview only shows the clean seeded period
    const delRes = await req(`/periods/${testPeriodId}`, kesantrianToken, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    const remaining = await db
      .select()
      .from(homecomingPeriods)
      .where(eq(homecomingPeriods.id, testPeriodId));
    expect(remaining.length).toBe(0);
    const remainingCards = await db
      .select()
      .from(homecomingCards)
      .where(eq(homecomingCards.periodId, testPeriodId));
    expect(remainingCards.length).toBe(0);
  });
});
