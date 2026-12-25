import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ENERGY_TYPES = ["fuel", "electric", "hybrid"] as const;
export const LOG_TYPES = [
  "fuel",
  "charge",
  "maintenance",
  "repair",
  "inspection",
  "insurance",
  "wash",
  "parking",
  "other",
] as const;
export const REMINDER_KINDS = [
  "maintenance",
  "inspection",
  "insurance",
  "repair",
  "other",
] as const;

export const vehicles = sqliteTable("vehicles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  model: text("model").notNull().default(""),
  plate: text("plate").notNull().default(""),
  energy: text("energy", { enum: ENERGY_TYPES }).notNull().default("fuel"),
  purchaseDate: text("purchase_date"),
  currentMileage: integer("current_mileage").notNull().default(0),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const logs = sqliteTable("logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  vehicleId: integer("vehicle_id").notNull(),
  type: text("type", { enum: LOG_TYPES }).notNull(),
  date: text("date").notNull(),
  mileage: integer("mileage"),
  cost: real("cost").notNull().default(0),
  quantity: real("quantity"),
  title: text("title").notNull().default(""),
  vendor: text("vendor").notNull().default(""),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const reminders = sqliteTable("reminders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  vehicleId: integer("vehicle_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind", { enum: REMINDER_KINDS }).notNull().default("other"),
  dueDate: text("due_date"),
  dueMileage: integer("due_mileage"),
  note: text("note").notNull().default(""),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
