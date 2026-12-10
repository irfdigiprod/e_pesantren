import {
  mysqlTable,
  varchar,
  int,
  text,
  date,
  timestamp,
  mysqlEnum,
  uniqueIndex,
  index,
  foreignKey,
} from "drizzle-orm/mysql-core";
import { users } from "./users";
import { students } from "./students";

export const homecomingPeriods = mysqlTable(
  "homecoming_periods",
  {
    id: int("id").primaryKey().autoincrement(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    departureDate: date("departure_date").notNull(),
    departureTime: varchar("departure_time", { length: 10 }).default("08:00"),
    returnDeadlineDate: date("return_deadline_date").notNull(),
    returnDeadlineTime: varchar("return_deadline_time", { length: 10 }).default(
      "17:00",
    ),
    status: mysqlEnum("status", ["draft", "active", "closed"])
      .default("active")
      .notNull(),
    gender: mysqlEnum("gender", ["all", "male", "female"])
      .default("all")
      .notNull(),
    academicYear: varchar("academic_year", { length: 20 }),
    semester: int("semester"),
    createdBy: int("created_by"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_hc_periods_creator",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
  ],
);

export const homecomingCards = mysqlTable(
  "homecoming_cards",
  {
    id: int("id").primaryKey().autoincrement(),
    periodId: int("period_id").notNull(),
    studentId: int("student_id").notNull(),
    cardNumber: varchar("card_number", { length: 50 }).notNull(),
    cardToken: varchar("card_token", { length: 64 }).notNull().unique(),
    financeStatus: mysqlEnum("finance_status", ["green", "red"])
      .default("green")
      .notNull(),
    financeNote: varchar("finance_note", { length: 255 }),
    financeUpdatedBy: int("finance_updated_by"),
    financeUpdatedAt: timestamp("finance_updated_at"),
    departureStatus: mysqlEnum("departure_status", ["pending", "departed"])
      .default("pending")
      .notNull(),
    departedAt: timestamp("departed_at"),
    departedBy: int("departed_by"),
    arrivalStatus: mysqlEnum("arrival_status", [
      "pending",
      "arrived_waiting_finance",
      "admitted",
    ])
      .default("pending")
      .notNull(),
    firstArrivedAt: timestamp("first_arrived_at"),
    admittedAt: timestamp("admitted_at"),
    admittedBy: int("admitted_by"),
    lateMinutes: int("late_minutes").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow(),
  },
  (table) => [
    uniqueIndex("uq_hc_period_student").on(table.periodId, table.studentId),
    index("idx_hc_cards_period_finance").on(table.periodId, table.financeStatus),
    foreignKey({
      name: "fk_hc_cards_period",
      columns: [table.periodId],
      foreignColumns: [homecomingPeriods.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_hc_cards_student",
      columns: [table.studentId],
      foreignColumns: [students.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_hc_cards_fin_user",
      columns: [table.financeUpdatedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    foreignKey({
      name: "fk_hc_cards_dep_user",
      columns: [table.departedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    foreignKey({
      name: "fk_hc_cards_adm_user",
      columns: [table.admittedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
  ],
);

export const homecomingLogs = mysqlTable(
  "homecoming_logs",
  {
    id: int("id").primaryKey().autoincrement(),
    periodId: int("period_id").notNull(),
    cardId: int("card_id").notNull(),
    studentId: int("student_id").notNull(),
    actorUserId: int("actor_user_id"),
    action: mysqlEnum("action", [
      "finance_status_changed",
      "scan_departure_green",
      "scan_departure_red",
      "scan_arrival_green",
      "scan_arrival_red",
    ]).notNull(),
    financeStatusSnapshot: mysqlEnum("finance_status_snapshot", [
      "green",
      "red",
    ]).notNull(),
    previousState: varchar("previous_state", { length: 64 }),
    nextState: varchar("next_state", { length: 64 }),
    note: varchar("note", { length: 255 }),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (table) => [
    index("idx_hc_logs_period_created").on(table.periodId, table.createdAt),
    index("idx_hc_logs_card").on(table.cardId),
    foreignKey({
      name: "fk_hc_logs_period",
      columns: [table.periodId],
      foreignColumns: [homecomingPeriods.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_hc_logs_card",
      columns: [table.cardId],
      foreignColumns: [homecomingCards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_hc_logs_student",
      columns: [table.studentId],
      foreignColumns: [students.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_hc_logs_actor",
      columns: [table.actorUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
  ],
);

export type HomecomingPeriod = typeof homecomingPeriods.$inferSelect;
export type NewHomecomingPeriod = typeof homecomingPeriods.$inferInsert;
export type HomecomingCard = typeof homecomingCards.$inferSelect;
export type NewHomecomingCard = typeof homecomingCards.$inferInsert;
export type HomecomingLog = typeof homecomingLogs.$inferSelect;
export type NewHomecomingLog = typeof homecomingLogs.$inferInsert;
