import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD");

const vehicleInput = z.object({
  name: z.string().trim().min(1, "请给爱车起个名字").max(40),
  model: z.string().trim().max(60).default(""),
  plate: z.string().trim().max(20).default(""),
  energy: z.enum(schema.ENERGY_TYPES).default("fuel"),
  purchaseDate: dateStr.nullable().default(null),
  currentMileage: z.number().int().min(0).max(9999999).default(0),
  note: z.string().trim().max(500).default(""),
});

const logInput = z.object({
  vehicleId: z.number().int().positive(),
  type: z.enum(schema.LOG_TYPES),
  date: dateStr,
  mileage: z.number().int().min(0).max(9999999).nullable().default(null),
  cost: z.number().min(0).max(99999999).default(0),
  quantity: z.number().min(0).max(99999).nullable().default(null),
  title: z.string().trim().max(80).default(""),
  vendor: z.string().trim().max(60).default(""),
  note: z.string().trim().max(500).default(""),
});

const reminderInput = z.object({
  vehicleId: z.number().int().positive(),
  title: z.string().trim().min(1, "请填写提醒事项").max(60),
  kind: z.enum(schema.REMINDER_KINDS).default("other"),
  dueDate: dateStr.nullable().default(null),
  dueMileage: z.number().int().min(0).max(9999999).nullable().default(null),
  note: z.string().trim().max(300).default(""),
});

const vehicleOut = z.object({
  id: z.number(),
  name: z.string(),
  model: z.string(),
  plate: z.string(),
  energy: z.enum(schema.ENERGY_TYPES),
  purchaseDate: z.string().nullable(),
  currentMileage: z.number(),
  note: z.string(),
});

const logOut = z.object({
  id: z.number(),
  vehicleId: z.number(),
  type: z.enum(schema.LOG_TYPES),
  date: z.string(),
  mileage: z.number().nullable(),
  cost: z.number(),
  quantity: z.number().nullable(),
  title: z.string(),
  vendor: z.string(),
  note: z.string(),
});

const reminderOut = z.object({
  id: z.number(),
  vehicleId: z.number(),
  title: z.string(),
  kind: z.enum(schema.REMINDER_KINDS),
  dueDate: z.string().nullable(),
  dueMileage: z.number().nullable(),
  note: z.string(),
  done: z.boolean(),
});

const okOut = z.object({ ok: z.boolean() });

const NEXT_REMINDER_TITLE: Partial<Record<string, string>> = {
  maintenance: "下次保养",
  inspection: "下次年检",
  insurance: "保险续保",
};

export const Actions = {
  getState: defineAction({
    description: "读取全部车辆、用车记录与到期提醒。",
    request: z.object({}),
    response: z.object({
      vehicles: z.array(vehicleOut),
      logs: z.array(logOut),
      reminders: z.array(reminderOut),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [vehicleRows, logRows, reminderRows] = await Promise.all([
        db.select().from(schema.vehicles).orderBy(asc(schema.vehicles.id)),
        db
          .select()
          .from(schema.logs)
          .orderBy(desc(schema.logs.date), desc(schema.logs.id))
          .limit(1000),
        db
          .select()
          .from(schema.reminders)
          .orderBy(asc(schema.reminders.done), asc(schema.reminders.id)),
      ]);
      return {
        vehicles: vehicleRows.map((v) => ({
          id: v.id,
          name: v.name,
          model: v.model,
          plate: v.plate,
          energy: v.energy,
          purchaseDate: v.purchaseDate,
          currentMileage: v.currentMileage,
          note: v.note,
        })),
        logs: logRows.map((l) => ({
          id: l.id,
          vehicleId: l.vehicleId,
          type: l.type,
          date: l.date,
          mileage: l.mileage,
          cost: l.cost,
          quantity: l.quantity,
          title: l.title,
          vendor: l.vendor,
          note: l.note,
        })),
        reminders: reminderRows.map((r) => ({
          id: r.id,
          vehicleId: r.vehicleId,
          title: r.title,
          kind: r.kind,
          dueDate: r.dueDate,
          dueMileage: r.dueMileage,
          note: r.note,
          done: r.done,
        })),
      };
    },
  }),

  addVehicle: defineAction({
    description: "添加一辆车到档案（昵称、车型、车牌、能源类型、当前里程等）。",
    request: vehicleInput,
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.vehicles).values(args).returning();
      if (!row) throw new Error("添加车辆失败，请重试");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateVehicle: defineAction({
    description: "修改车辆档案信息。",
    request: vehicleInput.extend({ id: z.number().int().positive() }),
    response: okOut,
    async handler(ctx, args) {
      const { id, ...rest } = args;
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.vehicles)
        .set(rest)
        .where(eq(schema.vehicles.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteVehicle: defineAction({
    description: "删除一辆车及其全部记录与提醒。",
    request: z.object({ id: z.number().int().positive() }),
    response: okOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.logs).where(eq(schema.logs.vehicleId, args.id)),
        db
          .delete(schema.reminders)
          .where(eq(schema.reminders.vehicleId, args.id)),
        db.delete(schema.vehicles).where(eq(schema.vehicles.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setMileage: defineAction({
    description: "更新某辆车的当前里程读数。",
    request: z.object({
      vehicleId: z.number().int().positive(),
      mileage: z.number().int().min(0).max(9999999),
    }),
    response: okOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.vehicles)
        .set({ currentMileage: args.mileage })
        .where(eq(schema.vehicles.id, args.vehicleId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addLog: defineAction({
    description:
      "记一笔用车记录（加油/充电/保养/维修/年检/保险等）；带下次到期日期或里程时自动生成提醒，并同步车辆里程。",
    request: logInput.extend({
      nextDueDate: dateStr.nullable().default(null),
      nextDueMileage: z
        .number()
        .int()
        .min(0)
        .max(9999999)
        .nullable()
        .default(null),
    }),
    response: z.object({ id: z.number(), reminderCreated: z.boolean() }),
    async handler(ctx, args) {
      const { nextDueDate, nextDueMileage, ...log } = args;
      const db = ctx.db<typeof schema>();
      const [vehicle] = await db
        .select()
        .from(schema.vehicles)
        .where(eq(schema.vehicles.id, log.vehicleId));
      if (!vehicle) throw new Error("找不到这辆车");
      const [row] = await db.insert(schema.logs).values(log).returning();
      if (!row) throw new Error("保存记录失败，请重试");

      if (log.mileage != null && log.mileage > vehicle.currentMileage) {
        await db
          .update(schema.vehicles)
          .set({ currentMileage: log.mileage })
          .where(eq(schema.vehicles.id, log.vehicleId));
      }

      let reminderCreated = false;
      const title = NEXT_REMINDER_TITLE[log.type];
      if (title && (nextDueDate || nextDueMileage != null)) {
        await db.insert(schema.reminders).values({
          vehicleId: log.vehicleId,
          title,
          kind: log.type as "maintenance" | "inspection" | "insurance",
          dueDate: nextDueDate,
          dueMileage: nextDueMileage,
          note: log.title ? `上次：${log.title}（${log.date}）` : `上次：${log.date}`,
        });
        reminderCreated = true;
      }
      ctx.invalidateQueries();
      return { id: row.id, reminderCreated };
    },
  }),

  updateLog: defineAction({
    description: "修改一条用车记录。",
    request: logInput.extend({ id: z.number().int().positive() }),
    response: okOut,
    async handler(ctx, args) {
      const { id, ...rest } = args;
      const db = ctx.db<typeof schema>();
      await db.update(schema.logs).set(rest).where(eq(schema.logs.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteLog: defineAction({
    description: "删除一条用车记录。",
    request: z.object({ id: z.number().int().positive() }),
    response: okOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.logs).where(eq(schema.logs.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addReminder: defineAction({
    description: "添加一条到期提醒（按日期、按里程，或两者都填，先到先提醒）。",
    request: reminderInput,
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (!args.dueDate && args.dueMileage == null) {
        throw new Error("到期日期和到期里程至少填一个");
      }
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.reminders).values(args).returning();
      if (!row) throw new Error("添加提醒失败，请重试");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateReminder: defineAction({
    description: "修改一条到期提醒。",
    request: reminderInput.extend({ id: z.number().int().positive() }),
    response: okOut,
    async handler(ctx, args) {
      if (!args.dueDate && args.dueMileage == null) {
        throw new Error("到期日期和到期里程至少填一个");
      }
      const { id, ...rest } = args;
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reminders)
        .set(rest)
        .where(eq(schema.reminders.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleReminder: defineAction({
    description: "把提醒标记为已完成或恢复为未完成。",
    request: z.object({
      id: z.number().int().positive(),
      done: z.boolean(),
    }),
    response: okOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reminders)
        .set({ done: args.done })
        .where(eq(schema.reminders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteReminder: defineAction({
    description: "删除一条提醒。",
    request: z.object({ id: z.number().int().positive() }),
    response: okOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.reminders)
        .where(eq(schema.reminders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
