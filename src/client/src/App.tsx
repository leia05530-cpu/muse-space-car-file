import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Vehicle = State["vehicles"][number];
type Log = State["logs"][number];
type Reminder = State["reminders"][number];
type LogType = Log["type"];
type Energy = Vehicle["energy"];

const ENERGY_LABEL: Record<Energy, string> = {
  fuel: "燃油",
  electric: "纯电",
  hybrid: "混动",
};

const TYPE_LABEL: Record<LogType, string> = {
  fuel: "加油",
  charge: "充电",
  maintenance: "保养",
  repair: "维修",
  inspection: "年检",
  insurance: "保险",
  wash: "洗车",
  parking: "停车",
  other: "其他",
};

const TYPE_COLOR: Record<LogType, string> = {
  fuel: "#f5a623",
  charge: "#2dd4bf",
  maintenance: "#60a5fa",
  repair: "#f97066",
  inspection: "#a78bfa",
  insurance: "#34d399",
  wash: "#38bdf8",
  parking: "#94a3b8",
  other: "#cbd5e1",
};

const ALL_TYPES = Object.keys(TYPE_LABEL) as LogType[];
const NEXT_DUE_TYPES: LogType[] = ["maintenance", "inspection", "insurance"];

function todayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysUntil(dateStr: string): number {
  const a = new Date(`${todayStr()}T00:00:00`).getTime();
  const b = new Date(`${dateStr}T00:00:00`).getTime();
  return Math.round((b - a) / 86400000);
}

function fmtMoney(n: number): string {
  return `¥${n.toLocaleString("zh-CN", { maximumFractionDigits: n % 1 === 0 ? 0 : 2 })}`;
}

function fmtKm(n: number): string {
  return n.toLocaleString("zh-CN");
}

function parseNum(s: string): number | null {
  if (!s.trim()) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

type Urgency = { level: "overdue" | "soon" | "ok"; label: string; sortKey: number };

function reminderUrgency(r: Reminder, vehicle: Vehicle): Urgency {
  const days = r.dueDate ? daysUntil(r.dueDate) : null;
  const kmLeft = r.dueMileage != null ? r.dueMileage - vehicle.currentMileage : null;
  const parts: string[] = [];
  if (days != null) {
    parts.push(days < 0 ? `已逾期 ${-days} 天` : days === 0 ? "今天到期" : `还剩 ${days} 天`);
  }
  if (kmLeft != null) {
    parts.push(kmLeft < 0 ? `已超 ${fmtKm(-kmLeft)} km` : `还剩 ${fmtKm(kmLeft)} km`);
  }
  const overdue = (days != null && days < 0) || (kmLeft != null && kmLeft < 0);
  const soon =
    !overdue && ((days != null && days <= 30) || (kmLeft != null && kmLeft <= 1000));
  const sortKey = Math.min(
    days ?? Number.POSITIVE_INFINITY,
    kmLeft != null ? kmLeft / 50 : Number.POSITIVE_INFINITY,
  );
  return {
    level: overdue ? "overdue" : soon ? "soon" : "ok",
    label: parts.join(" · ") || "未设到期",
    sortKey,
  };
}

function carAge(purchaseDate: string | null): string | null {
  if (!purchaseDate) return null;
  const days = -daysUntil(purchaseDate);
  if (days < 0) return null;
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  if (years > 0) return `车龄 ${years} 年${months > 0 ? ` ${months} 个月` : ""}`;
  return `车龄 ${Math.max(months, 0)} 个月`;
}

type Modal =
  | { kind: "vehicle"; vehicle?: Vehicle }
  | { kind: "log"; type?: LogType; log?: Log }
  | { kind: "reminder"; reminder?: Reminder }
  | null;

type Tab = "overview" | "logs" | "reminders";

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [modal, setModal] = useState<Modal>(null);
  const [notice, setNotice] = useState("");
  const [logFilter, setLogFilter] = useState<LogType | "all">("all");
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [mileageDraft, setMileageDraft] = useState<string | null>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 3200);
  };

  const deleteLog = useMutation({
    mutationFn: (id: number) => api.deleteLog({ id }),
    onSuccess: () => {
      setConfirmKey(null);
      showNotice("记录已删除");
    },
    onError: (e) => showNotice(`删除失败：${e.message}`),
    onSettled: invalidate,
  });
  const deleteReminder = useMutation({
    mutationFn: (id: number) => api.deleteReminder({ id }),
    onSuccess: () => {
      setConfirmKey(null);
      showNotice("提醒已删除");
    },
    onError: (e) => showNotice(`删除失败：${e.message}`),
    onSettled: invalidate,
  });
  const toggleReminder = useMutation({
    mutationFn: (args: { id: number; done: boolean }) => api.toggleReminder(args),
    onError: (e) => showNotice(`操作失败：${e.message}`),
    onSettled: invalidate,
  });
  const setMileage = useMutation({
    mutationFn: (args: { vehicleId: number; mileage: number }) => api.setMileage(args),
    onSuccess: () => {
      setMileageDraft(null);
      showNotice("里程已更新");
    },
    onError: (e) => showNotice(`更新失败：${e.message}`),
    onSettled: invalidate,
  });

  const data = state.data;
  const vehicles = data?.vehicles ?? [];
  const vehicle =
    vehicles.find((v) => v.id === selectedId) ?? vehicles[0] ?? null;

  const vehicleLogs = useMemo(
    () => (data && vehicle ? data.logs.filter((l) => l.vehicleId === vehicle.id) : []),
    [data, vehicle],
  );
  const vehicleReminders = useMemo(
    () =>
      data && vehicle
        ? data.reminders.filter((r) => r.vehicleId === vehicle.id)
        : [],
    [data, vehicle],
  );
  const activeReminders = useMemo(() => {
    if (!vehicle) return [];
    return vehicleReminders
      .filter((r) => !r.done)
      .map((r) => ({ r, u: reminderUrgency(r, vehicle) }))
      .sort((a, b) => a.u.sortKey - b.u.sortKey);
  }, [vehicleReminders, vehicle]);
  const doneReminders = vehicleReminders.filter((r) => r.done);
  const alertCount = activeReminders.filter((x) => x.u.level !== "ok").length;

  const stats = useMemo(() => {
    const monthPrefix = todayStr().slice(0, 7);
    const totalCost = vehicleLogs.reduce((s, l) => s + l.cost, 0);
    const monthCost = vehicleLogs
      .filter((l) => l.date.startsWith(monthPrefix))
      .reduce((s, l) => s + l.cost, 0);
    const mileages = vehicleLogs
      .map((l) => l.mileage)
      .filter((m): m is number => m != null);
    const span =
      mileages.length >= 2 ? Math.max(...mileages) - Math.min(...mileages) : 0;
    const perKm = span > 0 ? totalCost / span : null;

    const energyLogs = vehicleLogs
      .filter(
        (l) =>
          (l.type === "fuel" || l.type === "charge") &&
          l.mileage != null &&
          l.quantity != null &&
          l.quantity > 0,
      )
      .sort((a, b) => (a.mileage ?? 0) - (b.mileage ?? 0));
    let consumption: number | null = null;
    if (energyLogs.length >= 2) {
      const first = energyLogs[0];
      const last = energyLogs[energyLogs.length - 1];
      if (first?.mileage != null && last?.mileage != null && last.mileage > first.mileage) {
        const qty = energyLogs
          .slice(1)
          .reduce((s, l) => s + (l.quantity ?? 0), 0);
        consumption = (qty / (last.mileage - first.mileage)) * 100;
      }
    }

    const byType = ALL_TYPES.map((t) => ({
      type: t,
      cost: vehicleLogs.filter((l) => l.type === t).reduce((s, l) => s + l.cost, 0),
    }))
      .filter((x) => x.cost > 0)
      .sort((a, b) => b.cost - a.cost);

    const months: { key: string; label: string; cost: number }[] = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      months.push({
        key,
        label: `${d.getMonth() + 1}月`,
        cost: vehicleLogs
          .filter((l) => l.date.startsWith(key))
          .reduce((s, l) => s + l.cost, 0),
      });
    }
    return { totalCost, monthCost, perKm, consumption, byType, months };
  }, [vehicleLogs]);

  if (state.isPending) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 py-16 text-center text-[var(--dim)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        正在打开档案…
      </div>
    );
  }
  if (state.error || !data) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 py-16 text-center">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="text-[var(--text)]">档案没打开</p>
        <p className="mt-1 text-sm text-[var(--dim)]">{state.error?.message ?? ""}</p>
        <button
          type="button"
          onClick={() => state.refetch()}
          className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2 font-medium text-[var(--on-accent)]"
        >
          重试
        </button>
      </div>
    );
  }

  const closeModal = () => setModal(null);
  const afterSave = (msg: string) => {
    closeModal();
    showNotice(msg);
    invalidate();
  };

  const quickTypes: LogType[] =
    vehicle?.energy === "electric"
      ? ["charge", "maintenance", "repair", "insurance"]
      : vehicle?.energy === "hybrid"
        ? ["fuel", "charge", "maintenance", "repair"]
        : ["fuel", "maintenance", "repair", "insurance"];

  const filteredLogs =
    logFilter === "all"
      ? vehicleLogs
      : vehicleLogs.filter((l) => l.type === logFilter);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-32">
        {!vehicle ? (
          <section className="pt-10">
            <div className="rounded-3xl bg-[var(--cluster-bg)] px-6 py-10 text-[var(--cluster-text)]">
              <p className="num text-sm tracking-widest text-[var(--cluster-accent)]">
                GARAGE
              </p>
              <h1 className="mt-2 text-3xl font-semibold leading-snug">
                先把爱车
                <br />
                登记进档案
              </h1>
              <p className="mt-3 max-w-sm text-sm leading-relaxed text-[var(--cluster-dim)]">
                保养、年检、保险到期前提醒你；加油充电、维修花了多少，一笔笔算清每公里成本。
              </p>
              <button
                type="button"
                onClick={() => setModal({ kind: "vehicle" })}
                className="mt-6 rounded-full bg-[var(--cluster-accent)] px-6 py-3 font-semibold text-[#1a1206]"
              >
                添加我的车
              </button>
            </div>
            <ul className="mt-6 space-y-3 text-sm text-[var(--dim)]">
              <li className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                按里程 + 日期双维度提醒：下次保养、年检、保险续保，先到先报。
              </li>
              <li className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                油费 / 电费自动估算百公里消耗，维修保养一并计入每公里成本。
              </li>
              <li className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                可登记多辆车，燃油、纯电、混动各记各的账。
              </li>
            </ul>
          </section>
        ) : (
          <>
            {/* 车辆切换 */}
            <div className="flex flex-wrap items-center gap-2 pt-4">
              {vehicles.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={v.id === vehicle.id}
                  onClick={() => setSelectedId(v.id)}
                  className={`rounded-full px-4 py-2 text-sm font-medium ${
                    v.id === vehicle.id
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "bg-[var(--surface)] text-[var(--dim)]"
                  }`}
                >
                  {v.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setModal({ kind: "vehicle" })}
                className="rounded-full border border-dashed border-[var(--border)] px-4 py-2 text-sm text-[var(--dim)]"
              >
                + 添加车辆
              </button>
            </div>

            {tab === "overview" && (
              <>
                {/* 仪表盘 */}
                <section
                  aria-label="车辆仪表盘"
                  className="mt-4 overflow-hidden rounded-3xl bg-[var(--cluster-bg)] text-[var(--cluster-text)]"
                >
                  <div className="flex items-start justify-between gap-3 px-5 pt-5">
                    <div>
                      <h1 className="text-xl font-semibold">{vehicle.name}</h1>
                      <p className="mt-0.5 text-sm text-[var(--cluster-dim)]">
                        {[vehicle.model, vehicle.plate, ENERGY_LABEL[vehicle.energy], carAge(vehicle.purchaseDate)]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setModal({ kind: "vehicle", vehicle })}
                      className="shrink-0 rounded-full bg-[var(--cluster-surface)] px-3 py-1.5 text-sm text-[var(--cluster-dim)]"
                    >
                      档案
                    </button>
                  </div>

                  <div className="px-5 pb-2 pt-4">
                    <p className="text-xs tracking-widest text-[var(--cluster-dim)]">
                      当前里程 KM
                    </p>
                    <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
                      <p className="num text-5xl font-semibold leading-none text-[var(--cluster-accent)]">
                        {fmtKm(vehicle.currentMileage)}
                      </p>
                      {mileageDraft == null ? (
                        <button
                          type="button"
                          onClick={() =>
                            setMileageDraft(String(vehicle.currentMileage))
                          }
                          className="rounded-full bg-[var(--cluster-surface)] px-3 py-1.5 text-sm text-[var(--cluster-text)]"
                        >
                          更新里程
                        </button>
                      ) : (
                        <form
                          className="flex items-center gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const n = parseNum(mileageDraft);
                            if (n == null || n < 0) {
                              showNotice("里程请填不小于 0 的数字");
                              return;
                            }
                            setMileage.mutate({
                              vehicleId: vehicle.id,
                              mileage: Math.round(n),
                            });
                          }}
                        >
                          <label className="sr-only" htmlFor="mileage-input">
                            新的里程读数
                          </label>
                          <input
                            id="mileage-input"
                            inputMode="numeric"
                            value={mileageDraft}
                            onChange={(e) => setMileageDraft(e.target.value)}
                            className="num w-32 rounded-lg bg-[var(--cluster-surface)] px-3 py-2 text-[var(--cluster-text)] outline-none"
                          />
                          <button
                            type="submit"
                            disabled={setMileage.isPending}
                            className="rounded-full bg-[var(--cluster-accent)] px-4 py-2 text-sm font-semibold text-[#1a1206]"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            onClick={() => setMileageDraft(null)}
                            className="px-2 py-2 text-sm text-[var(--cluster-dim)]"
                          >
                            取消
                          </button>
                        </form>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 border-t border-white/10 px-5 py-4">
                    {activeReminders[0] ? (
                      <button
                        type="button"
                        onClick={() => setTab("reminders")}
                        className="flex w-full items-center justify-between gap-3 text-left"
                      >
                        <span className="shrink-0">
                          <span className="block text-xs tracking-widest text-[var(--cluster-dim)]">
                            最近到期
                          </span>
                          <span className="mt-0.5 block whitespace-nowrap font-medium">
                            {activeReminders[0].r.title}
                          </span>
                        </span>
                        <span
                          className={`num text-right text-lg font-semibold ${
                            activeReminders[0].u.level === "overdue"
                              ? "text-[#f97066]"
                              : activeReminders[0].u.level === "soon"
                                ? "text-[var(--cluster-accent)]"
                                : "text-[#2dd4bf]"
                          }`}
                        >
                          {activeReminders[0].u.label}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setModal({ kind: "reminder" })}
                        className="flex w-full items-center justify-between gap-3 text-left"
                      >
                        <span className="text-sm text-[var(--cluster-dim)]">
                          还没有到期提醒，保养 / 年检 / 保险别错过
                        </span>
                        <span className="shrink-0 rounded-full bg-[var(--cluster-surface)] px-3 py-1.5 text-sm">
                          添加提醒
                        </span>
                      </button>
                    )}
                  </div>
                </section>

                {/* 快捷记一笔 */}
                <section aria-label="快捷记录" className="mt-5">
                  <div className="grid grid-cols-4 gap-2">
                    {quickTypes.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setModal({ kind: "log", type: t })}
                        className="rounded-2xl bg-[var(--surface)] px-2 py-3.5 text-center"
                      >
                        <span
                          aria-hidden
                          className="mx-auto mb-1.5 block h-2 w-2 rounded-full"
                          style={{ background: TYPE_COLOR[t] }}
                        />
                        <span className="text-sm font-medium">记{TYPE_LABEL[t]}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setModal({ kind: "log", type: "other" })}
                    className="mt-2 w-full rounded-2xl bg-[var(--surface)] py-3 text-sm text-[var(--dim)]"
                  >
                    + 其他记录（洗车 / 停车 / 年检…）
                  </button>
                </section>

                {/* 成本读数 */}
                <section aria-label="成本概览" className="mt-5">
                  <div className="grid grid-cols-2 gap-2">
                    <StatCard label="本月支出" value={fmtMoney(stats.monthCost)} />
                    <StatCard label="累计支出" value={fmtMoney(stats.totalCost)} />
                    <StatCard
                      label={
                        vehicle.energy === "electric"
                          ? "平均电耗（估算）"
                          : "平均油耗（估算）"
                      }
                      value={
                        stats.consumption != null
                          ? `${stats.consumption.toFixed(1)} ${vehicle.energy === "electric" ? "kWh" : "L"}/100km`
                          : "—"
                      }
                      hint={
                        stats.consumption == null
                          ? "记两次带里程和数量的加油/充电后自动算"
                          : undefined
                      }
                    />
                    <StatCard
                      label="每公里成本"
                      value={
                        stats.perKm != null ? `¥${stats.perKm.toFixed(2)}/km` : "—"
                      }
                      hint={
                        stats.perKm == null
                          ? "有两条带里程的记录后自动算"
                          : "含油电、保养、维修等全部支出"
                      }
                    />
                  </div>
                </section>

                {/* 到期提醒预览 */}
                {activeReminders.length > 0 && (
                  <section aria-label="到期提醒" className="mt-6">
                    <div className="flex items-center justify-between">
                      <h2 className="font-semibold">到期提醒</h2>
                      <button
                        type="button"
                        onClick={() => setTab("reminders")}
                        className="px-2 py-1 text-sm text-[var(--accent)]"
                      >
                        全部
                      </button>
                    </div>
                    <ul className="mt-2 space-y-2">
                      {activeReminders.slice(0, 3).map(({ r, u }) => (
                        <ReminderRow
                          key={r.id}
                          reminder={r}
                          urgency={u}
                          onToggle={() =>
                            toggleReminder.mutate({ id: r.id, done: true })
                          }
                        />
                      ))}
                    </ul>
                  </section>
                )}

                {/* 支出构成 */}
                {stats.byType.length > 0 && (
                  <section aria-label="支出构成" className="mt-6 rounded-3xl bg-[var(--surface)] p-5">
                    <h2 className="font-semibold">钱花在哪</h2>
                    <ul className="mt-3 space-y-3">
                      {stats.byType.map(({ type, cost }) => (
                        <li key={type}>
                          <div className="flex items-baseline justify-between text-sm">
                            <span>{TYPE_LABEL[type]}</span>
                            <span className="num text-[var(--dim)]">
                              {fmtMoney(cost)}
                              {stats.totalCost > 0 &&
                                ` · ${Math.round((cost / stats.totalCost) * 100)}%`}
                            </span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${stats.totalCost > 0 ? Math.max(3, (cost / stats.totalCost) * 100) : 0}%`,
                                background: TYPE_COLOR[type],
                              }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>

                    <h3 className="mt-6 text-sm font-medium text-[var(--dim)]">
                      近 6 个月支出
                    </h3>
                    <div className="mt-3 flex items-end gap-2" aria-hidden>
                      {stats.months.map((m) => {
                        const max = Math.max(...stats.months.map((x) => x.cost), 1);
                        return (
                          <div key={m.key} className="flex flex-1 flex-col items-center gap-1">
                            <span className="num text-[11px] text-[var(--dim)]">
                              {m.cost > 0 ? fmtMoney(m.cost) : ""}
                            </span>
                            <div
                              className="w-full rounded-t-md bg-[var(--accent)]"
                              style={{
                                height: `${Math.max(4, (m.cost / max) * 72)}px`,
                                opacity: m.cost > 0 ? 1 : 0.25,
                              }}
                            />
                            <span className="text-[11px] text-[var(--dim)]">{m.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {vehicleLogs.length === 0 && (
                  <p className="mt-6 rounded-3xl bg-[var(--surface)] px-5 py-6 text-center text-sm leading-relaxed text-[var(--dim)]">
                    还没有记录。加完油、做完保养随手记一笔，
                    <br />
                    油耗和每公里成本会自动算出来。
                  </p>
                )}
                {vehicle.note && (
                  <p className="mt-4 rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm text-[var(--dim)]">
                    备注：{vehicle.note}
                  </p>
                )}
              </>
            )}

            {tab === "logs" && (
              <section aria-label="用车记录" className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">
                    用车记录
                    <span className="num ml-2 text-sm font-normal text-[var(--dim)]">
                      {vehicleLogs.length} 笔 · {fmtMoney(stats.totalCost)}
                    </span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setModal({ kind: "log", type: quickTypes[0] })}
                    className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
                  >
                    + 记一笔
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <FilterChip
                    label="全部"
                    active={logFilter === "all"}
                    onClick={() => setLogFilter("all")}
                  />
                  {ALL_TYPES.filter((t) =>
                    vehicleLogs.some((l) => l.type === t),
                  ).map((t) => (
                    <FilterChip
                      key={t}
                      label={TYPE_LABEL[t]}
                      active={logFilter === t}
                      onClick={() => setLogFilter(t)}
                    />
                  ))}
                </div>
                {filteredLogs.length === 0 ? (
                  <p className="mt-6 rounded-3xl bg-[var(--surface)] px-5 py-8 text-center text-sm text-[var(--dim)]">
                    {vehicleLogs.length === 0
                      ? "还没有记录，点「记一笔」开始。"
                      : "这个分类下还没有记录。"}
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {filteredLogs.map((l) => (
                      <li key={l.id} className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 font-medium">
                              <span
                                aria-hidden
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ background: TYPE_COLOR[l.type] }}
                              />
                              <span className="truncate">
                                {l.title || TYPE_LABEL[l.type]}
                              </span>
                              {l.title && (
                                <span className="shrink-0 text-xs text-[var(--dim)]">
                                  {TYPE_LABEL[l.type]}
                                </span>
                              )}
                            </p>
                            <p className="num mt-1 text-sm text-[var(--dim)]">
                              {[
                                l.date,
                                l.mileage != null ? `${fmtKm(l.mileage)} km` : null,
                                l.quantity != null
                                  ? `${l.quantity} ${l.type === "charge" ? "kWh" : "L"}`
                                  : null,
                                l.vendor || null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                            {l.note && (
                              <p className="mt-1 text-sm text-[var(--dim)]">{l.note}</p>
                            )}
                          </div>
                          <p className="num shrink-0 font-semibold">{fmtMoney(l.cost)}</p>
                        </div>
                        <div className="mt-2 flex justify-end gap-1">
                          <button
                            type="button"
                            aria-label={`编辑记录 ${l.title || TYPE_LABEL[l.type]}`}
                            onClick={() => setModal({ kind: "log", log: l })}
                            className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
                          >
                            编辑
                          </button>
                          {confirmKey === `log-${l.id}` ? (
                            <>
                              <button
                                type="button"
                                onClick={() => deleteLog.mutate(l.id)}
                                disabled={deleteLog.isPending}
                                className="rounded-full bg-[var(--danger)] px-3 py-1 text-sm font-medium text-white"
                              >
                                确认删除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(null)}
                                className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              aria-label={`删除记录 ${l.title || TYPE_LABEL[l.type]}`}
                              onClick={() => setConfirmKey(`log-${l.id}`)}
                              className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {tab === "reminders" && (
              <section aria-label="到期提醒列表" className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">到期提醒</h2>
                  <button
                    type="button"
                    onClick={() => setModal({ kind: "reminder" })}
                    className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
                  >
                    + 添加提醒
                  </button>
                </div>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  按日期或里程到期，先到先提醒；30 天内或 1000 km 内会标黄，逾期标红。
                </p>
                {activeReminders.length === 0 ? (
                  <p className="mt-6 rounded-3xl bg-[var(--surface)] px-5 py-8 text-center text-sm leading-relaxed text-[var(--dim)]">
                    没有待办的提醒。
                    <br />
                    记保养 / 年检 / 保险时填上「下次到期」，这里会自动出现。
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {activeReminders.map(({ r, u }) => (
                      <ReminderRow
                        key={r.id}
                        reminder={r}
                        urgency={u}
                        onToggle={() =>
                          toggleReminder.mutate({ id: r.id, done: true })
                        }
                        onEdit={() => setModal({ kind: "reminder", reminder: r })}
                        confirmDelete={confirmKey === `rem-${r.id}`}
                        onAskDelete={() => setConfirmKey(`rem-${r.id}`)}
                        onCancelDelete={() => setConfirmKey(null)}
                        onDelete={() => deleteReminder.mutate(r.id)}
                        deleting={deleteReminder.isPending}
                      />
                    ))}
                  </ul>
                )}
                {doneReminders.length > 0 && (
                  <>
                    <h3 className="mt-6 text-sm font-medium text-[var(--dim)]">
                      已完成
                    </h3>
                    <ul className="mt-2 space-y-2 opacity-60">
                      {doneReminders.map((r) => (
                        <li
                          key={r.id}
                          className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface)] px-4 py-3"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium line-through">
                              {r.title}
                            </span>
                            <span className="num block text-sm text-[var(--dim)]">
                              {[
                                r.dueDate,
                                r.dueMileage != null
                                  ? `${fmtKm(r.dueMileage)} km`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                          <span className="flex shrink-0 gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                toggleReminder.mutate({ id: r.id, done: false })
                              }
                              className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
                            >
                              恢复
                            </button>
                            {confirmKey === `rem-${r.id}` ? (
                              <button
                                type="button"
                                onClick={() => deleteReminder.mutate(r.id)}
                                className="rounded-full bg-[var(--danger)] px-3 py-1 text-sm font-medium text-white"
                              >
                                确认删除
                              </button>
                            ) : (
                              <button
                                type="button"
                                aria-label={`删除提醒 ${r.title}`}
                                onClick={() => setConfirmKey(`rem-${r.id}`)}
                                className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
                              >
                                删除
                              </button>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* 底部导航 */}
      {vehicle && (
        <nav
          aria-label="主要分区"
          className="fixed inset-x-0 bottom-0 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
        >
          <div className="mx-auto grid max-w-3xl grid-cols-3">
            {(
              [
                ["overview", "总览"],
                ["logs", "记录"],
                ["reminders", "提醒"],
              ] as [Tab, string][]
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                aria-pressed={tab === t}
                onClick={() => setTab(t)}
                className={`relative py-3.5 text-sm font-medium ${
                  tab === t ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                {label}
                {t === "reminders" && alertCount > 0 && (
                  <span className="num absolute right-[calc(50%-2rem)] top-2 rounded-full bg-[var(--danger)] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">
                    {alertCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </nav>
      )}

      {notice && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-24 z-50 mx-auto max-w-sm rounded-full bg-[var(--text)] px-4 py-2.5 text-center text-sm text-[var(--bg)] shadow-lg"
        >
          {notice}
        </div>
      )}

      {modal?.kind === "vehicle" && (
        <Sheet
          title={modal.vehicle ? "车辆档案" : "添加车辆"}
          onClose={closeModal}
        >
          <VehicleForm
            vehicle={modal.vehicle}
            onDone={(msg, id) => {
              if (id) setSelectedId(id);
              afterSave(msg);
            }}
            onDeleted={() => {
              setSelectedId(null);
              afterSave("车辆已删除");
            }}
          />
        </Sheet>
      )}
      {modal?.kind === "log" && vehicle && (
        <Sheet
          title={modal.log ? "编辑记录" : `记${TYPE_LABEL[modal.type ?? "other"]}`}
          onClose={closeModal}
        >
          <LogForm
            vehicle={vehicle}
            initialType={modal.type ?? modal.log?.type ?? "other"}
            log={modal.log}
            onDone={afterSave}
          />
        </Sheet>
      )}
      {modal?.kind === "reminder" && vehicle && (
        <Sheet
          title={modal.reminder ? "编辑提醒" : "添加提醒"}
          onClose={closeModal}
        >
          <ReminderForm
            vehicle={vehicle}
            reminder={modal.reminder}
            onDone={afterSave}
          />
        </Sheet>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-3xl bg-[var(--surface)] p-4">
      <p className="text-xs tracking-wide text-[var(--dim)]">{label}</p>
      <p className="num mt-1.5 text-xl font-semibold">{value}</p>
      {hint && <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">{hint}</p>}
    </div>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full px-3.5 py-1.5 text-sm ${
        active
          ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
          : "bg-[var(--surface)] text-[var(--dim)]"
      }`}
    >
      {label}
    </button>
  );
}

function ReminderRow({
  reminder,
  urgency,
  onToggle,
  onEdit,
  confirmDelete,
  onAskDelete,
  onCancelDelete,
  onDelete,
  deleting,
}: {
  reminder: Reminder;
  urgency: Urgency;
  onToggle: () => void;
  onEdit?: () => void;
  confirmDelete?: boolean;
  onAskDelete?: () => void;
  onCancelDelete?: () => void;
  onDelete?: () => void;
  deleting?: boolean;
}) {
  const color =
    urgency.level === "overdue"
      ? "var(--danger)"
      : urgency.level === "soon"
        ? "var(--accent)"
        : "var(--ok)";
  return (
    <li className="rounded-2xl bg-[var(--surface)] px-4 py-3">
      <div className="flex items-start gap-3">
        <button
          type="button"
          aria-label={`完成提醒 ${reminder.title}`}
          onClick={onToggle}
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs"
          style={{ borderColor: color, color }}
        >
          ✓
        </button>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{reminder.title}</p>
          <p className="num mt-0.5 text-sm" style={{ color }}>
            {urgency.label}
          </p>
          <p className="num mt-0.5 text-sm text-[var(--dim)]">
            {[
              reminder.dueDate ? `到期 ${reminder.dueDate}` : null,
              reminder.dueMileage != null
                ? `到期 ${fmtKm(reminder.dueMileage)} km`
                : null,
              reminder.note || null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>
      {onEdit && (
        <div className="mt-2 flex justify-end gap-1">
          <button
            type="button"
            aria-label={`编辑提醒 ${reminder.title}`}
            onClick={onEdit}
            className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
          >
            编辑
          </button>
          {confirmDelete ? (
            <>
              <button
                type="button"
                onClick={onDelete}
                disabled={deleting}
                className="rounded-full bg-[var(--danger)] px-3 py-1 text-sm font-medium text-white"
              >
                确认删除
              </button>
              <button
                type="button"
                onClick={onCancelDelete}
                className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={`删除提醒 ${reminder.title}`}
              onClick={onAskDelete}
              className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
            >
              删除
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 bg-black/55"
      />
      <div className="relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] px-5 pb-safe pt-4 sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="关闭表单"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
          >
            ✕
          </button>
        </div>
        <div className="pb-6">{children}</div>
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-[var(--text)] outline-none focus:border-[var(--accent)]";
const labelCls = "mb-1 block text-sm text-[var(--dim)]";

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      {children}
    </div>
  );
}

function FormError({ msg }: { msg: string }) {
  if (!msg) return null;
  return (
    <p role="alert" className="rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--danger)]">
      {msg}
    </p>
  );
}

function VehicleForm({
  vehicle,
  onDone,
  onDeleted,
}: {
  vehicle?: Vehicle;
  onDone: (msg: string, id?: number) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(vehicle?.name ?? "");
  const [model, setModel] = useState(vehicle?.model ?? "");
  const [plate, setPlate] = useState(vehicle?.plate ?? "");
  const [energy, setEnergy] = useState<Energy>(vehicle?.energy ?? "fuel");
  const [purchaseDate, setPurchaseDate] = useState(vehicle?.purchaseDate ?? "");
  const [mileage, setMileage] = useState(
    vehicle ? String(vehicle.currentMileage) : "",
  );
  const [note, setNote] = useState(vehicle?.note ?? "");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        model: model.trim(),
        plate: plate.trim(),
        energy,
        purchaseDate: purchaseDate || null,
        currentMileage: Math.round(parseNum(mileage) ?? 0),
        note: note.trim(),
      };
      if (vehicle) {
        await api.updateVehicle({ id: vehicle.id, ...payload });
        return vehicle.id;
      }
      const res = await api.addVehicle(payload);
      return res.id;
    },
    onSuccess: (id) => onDone(vehicle ? "档案已保存" : "车辆已添加", id),
    onError: (e) => setError(e.message),
  });
  const del = useMutation({
    mutationFn: () => api.deleteVehicle({ id: vehicle?.id ?? 0 }),
    onSuccess: onDeleted,
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("请给爱车起个名字，比如「小白」或直接写车型");
      return;
    }
    setError("");
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="爱车名字 *">
        <input
          {...FIELDS.addVehicle.name}
          aria-label="爱车名字"
          placeholder="比如：小白 / Model Y"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="车型">
          <input
            {...FIELDS.addVehicle.model}
            aria-label="车型"
            placeholder="品牌 + 车型"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="车牌">
          <input
            {...FIELDS.addVehicle.plate}
            aria-label="车牌"
            placeholder="京A·12345"
            value={plate}
            onChange={(e) => setPlate(e.target.value)}
            className={inputCls}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="能源类型">
          <select
            aria-label="能源类型"
            value={energy}
            onChange={(e) => setEnergy(e.target.value as Energy)}
            className={inputCls}
          >
            {(Object.keys(ENERGY_LABEL) as Energy[]).map((k) => (
              <option key={k} value={k}>
                {ENERGY_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="当前里程（km）">
          <input
            {...FIELDS.addVehicle.currentMileage}
            aria-label="当前里程（公里）"
            inputMode="numeric"
            placeholder="0"
            value={mileage}
            onChange={(e) => setMileage(e.target.value)}
            className={`${inputCls} num`}
          />
        </Field>
      </div>
      <Field label="购车日期">
        <input
          aria-label="购车日期"
          type="date"
          value={purchaseDate}
          onChange={(e) => setPurchaseDate(e.target.value)}
          className={`${inputCls} num`}
        />
      </Field>
      <Field label="备注">
        <textarea
          {...FIELDS.addVehicle.note}
          aria-label="备注"
          placeholder="保险公司、4S 店、轮胎型号…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className={inputCls}
        />
      </Field>
      <FormError msg={error} />
      <button
        type="submit"
        disabled={save.isPending}
        className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-60"
      >
        {save.isPending ? "保存中…" : vehicle ? "保存档案" : "添加车辆"}
      </button>
      {vehicle &&
        (confirmDelete ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => del.mutate()}
              disabled={del.isPending}
              className="flex-1 rounded-full bg-[var(--danger)] py-2.5 font-medium text-white"
            >
              确认删除这辆车及全部记录
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="rounded-full px-4 py-2.5 text-[var(--dim)]"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="w-full py-2 text-sm text-[var(--danger)]"
          >
            删除这辆车
          </button>
        ))}
    </form>
  );
}

function LogForm({
  vehicle,
  initialType,
  log,
  onDone,
}: {
  vehicle: Vehicle;
  initialType: LogType;
  log?: Log;
  onDone: (msg: string) => void;
}) {
  const [type, setType] = useState<LogType>(log?.type ?? initialType);
  const [date, setDate] = useState(log?.date ?? todayStr());
  const [mileage, setMileage] = useState(
    log?.mileage != null ? String(log.mileage) : String(vehicle.currentMileage || ""),
  );
  const [cost, setCost] = useState(log ? String(log.cost) : "");
  const [quantity, setQuantity] = useState(
    log?.quantity != null ? String(log.quantity) : "",
  );
  const [title, setTitle] = useState(log?.title ?? "");
  const [vendor, setVendor] = useState(log?.vendor ?? "");
  const [note, setNote] = useState(log?.note ?? "");
  const [nextDueDate, setNextDueDate] = useState("");
  const [nextDueMileage, setNextDueMileage] = useState("");
  const [error, setError] = useState("");

  const showQuantity = type === "fuel" || type === "charge";
  const showNextDue = !log && NEXT_DUE_TYPES.includes(type);

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        vehicleId: vehicle.id,
        type,
        date,
        mileage: parseNum(mileage) != null ? Math.round(parseNum(mileage) ?? 0) : null,
        cost: parseNum(cost) ?? 0,
        quantity: showQuantity ? parseNum(quantity) : null,
        title: title.trim(),
        vendor: vendor.trim(),
        note: note.trim(),
      };
      if (log) {
        await api.updateLog({ id: log.id, ...payload });
        return "记录已保存";
      }
      const res = await api.addLog({
        ...payload,
        nextDueDate: showNextDue && nextDueDate ? nextDueDate : null,
        nextDueMileage:
          showNextDue && parseNum(nextDueMileage) != null
            ? Math.round(parseNum(nextDueMileage) ?? 0)
            : null,
      });
      return res.reminderCreated ? "已记录，下次到期提醒也建好了" : "已记录";
    },
    onSuccess: (msg) => onDone(msg),
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!date) {
      setError("请选择日期");
      return;
    }
    if (cost.trim() && parseNum(cost) == null) {
      setError("金额请填数字");
      return;
    }
    setError("");
    save.mutate();
  };

  const baseMileage = parseNum(mileage) ?? vehicle.currentMileage;

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="记录类型">
        {ALL_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={type === t}
            onClick={() => setType(t)}
            className={`rounded-full px-3.5 py-1.5 text-sm ${
              type === t
                ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                : "bg-[var(--surface-2)] text-[var(--dim)]"
            }`}
          >
            {TYPE_LABEL[t]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="日期 *">
          <input
            aria-label="日期"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={`${inputCls} num`}
          />
        </Field>
        <Field label="当时里程（km）">
          <input
            {...FIELDS.addLog.mileage}
            aria-label="当时里程（公里）"
            inputMode="numeric"
            placeholder="选填"
            value={mileage}
            onChange={(e) => setMileage(e.target.value)}
            className={`${inputCls} num`}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="金额（元）">
          <input
            {...FIELDS.addLog.cost}
            aria-label="金额（元）"
            inputMode="decimal"
            placeholder="0"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            className={`${inputCls} num`}
          />
        </Field>
        {showQuantity && (
          <Field label={type === "fuel" ? "加油量（升）" : "充电量（度）"}>
            <input
              {...FIELDS.addLog.quantity}
              aria-label={type === "fuel" ? "加油量（升）" : "充电量（度）"}
              inputMode="decimal"
              placeholder="选填，填了能算消耗"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className={`${inputCls} num`}
            />
          </Field>
        )}
      </div>
      {showQuantity && parseNum(cost) != null && parseNum(quantity) ? (
        <p className="num text-sm text-[var(--dim)]">
          单价约 ¥{((parseNum(cost) ?? 0) / (parseNum(quantity) ?? 1)).toFixed(2)}/
          {type === "fuel" ? "升" : "度"}
        </p>
      ) : null}
      <Field label="项目">
        <input
          {...FIELDS.addLog.title}
          aria-label="项目"
          placeholder={
            type === "maintenance"
              ? "比如：小保养 换机油机滤"
              : type === "repair"
                ? "比如：换刹车片"
                : "选填"
          }
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={inputCls}
        />
      </Field>
      <Field label="地点 / 商家">
        <input
          {...FIELDS.addLog.vendor}
          aria-label="地点或商家"
          placeholder="选填"
          value={vendor}
          onChange={(e) => setVendor(e.target.value)}
          className={inputCls}
        />
      </Field>
      {showNextDue && (
        <div className="rounded-2xl bg-[var(--accent-soft)] p-4">
          <p className="text-sm font-medium">下次{TYPE_LABEL[type]}到期（选填）</p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">
            填了会自动生成到期提醒，日期和里程先到先报。
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="到期日期">
              <input
                aria-label="下次到期日期"
                type="date"
                value={nextDueDate}
                onChange={(e) => setNextDueDate(e.target.value)}
                className={`${inputCls} num`}
              />
            </Field>
            <Field label="到期里程（km）">
              <input
                {...FIELDS.addLog.nextDueMileage}
                aria-label="下次到期里程（公里）"
                inputMode="numeric"
                placeholder="选填"
                value={nextDueMileage}
                onChange={(e) => setNextDueMileage(e.target.value)}
                className={`${inputCls} num`}
              />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setNextDueDate(addDays(date || todayStr(), 182))}
              className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm"
            >
              半年后
            </button>
            <button
              type="button"
              onClick={() => setNextDueDate(addDays(date || todayStr(), 365))}
              className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm"
            >
              一年后
            </button>
            <button
              type="button"
              onClick={() => setNextDueMileage(String(baseMileage + 5000))}
              className="num rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm"
            >
              +5000 km
            </button>
            <button
              type="button"
              onClick={() => setNextDueMileage(String(baseMileage + 10000))}
              className="num rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm"
            >
              +10000 km
            </button>
          </div>
        </div>
      )}
      <Field label="备注">
        <textarea
          {...FIELDS.addLog.note}
          aria-label="备注"
          placeholder="选填"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className={inputCls}
        />
      </Field>
      <FormError msg={error} />
      <button
        type="submit"
        disabled={save.isPending}
        className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-60"
      >
        {save.isPending ? "保存中…" : log ? "保存修改" : "记下来"}
      </button>
    </form>
  );
}

function ReminderForm({
  vehicle,
  reminder,
  onDone,
}: {
  vehicle: Vehicle;
  reminder?: Reminder;
  onDone: (msg: string) => void;
}) {
  const [title, setTitle] = useState(reminder?.title ?? "");
  const [kind, setKind] = useState<Reminder["kind"]>(reminder?.kind ?? "maintenance");
  const [dueDate, setDueDate] = useState(reminder?.dueDate ?? "");
  const [dueMileage, setDueMileage] = useState(
    reminder?.dueMileage != null ? String(reminder.dueMileage) : "",
  );
  const [note, setNote] = useState(reminder?.note ?? "");
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        vehicleId: vehicle.id,
        title: title.trim(),
        kind,
        dueDate: dueDate || null,
        dueMileage:
          parseNum(dueMileage) != null
            ? Math.round(parseNum(dueMileage) ?? 0)
            : null,
        note: note.trim(),
      };
      if (reminder) {
        await api.updateReminder({ id: reminder.id, ...payload });
        return "提醒已保存";
      }
      await api.addReminder(payload);
      return "提醒已添加";
    },
    onSuccess: (msg) => onDone(msg),
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("请填写提醒事项，比如「下次保养」");
      return;
    }
    if (!dueDate && parseNum(dueMileage) == null) {
      setError("到期日期和到期里程至少填一个");
      return;
    }
    setError("");
    save.mutate();
  };

  const presets: { label: string; title: string; kind: Reminder["kind"] }[] = [
    { label: "下次保养", title: "下次保养", kind: "maintenance" },
    { label: "年检", title: "年检", kind: "inspection" },
    { label: "保险续保", title: "保险续保", kind: "insurance" },
  ];

  return (
    <form onSubmit={submit} className="space-y-4">
      {!reminder && (
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setTitle(p.title);
                setKind(p.kind);
              }}
              className="rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm text-[var(--dim)]"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
      <Field label="提醒事项 *">
        <input
          {...FIELDS.addReminder.title}
          aria-label="提醒事项"
          placeholder="比如：下次保养 / 换轮胎"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={inputCls}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="到期日期">
          <input
            aria-label="到期日期"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className={`${inputCls} num`}
          />
        </Field>
        <Field label="到期里程（km）">
          <input
            {...FIELDS.addReminder.dueMileage}
            aria-label="到期里程（公里）"
            inputMode="numeric"
            placeholder={`当前 ${fmtKm(vehicle.currentMileage)}`}
            value={dueMileage}
            onChange={(e) => setDueMileage(e.target.value)}
            className={`${inputCls} num`}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setDueDate(addDays(todayStr(), 30))}
          className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm"
        >
          30 天后
        </button>
        <button
          type="button"
          onClick={() => setDueDate(addDays(todayStr(), 182))}
          className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm"
        >
          半年后
        </button>
        <button
          type="button"
          onClick={() => setDueDate(addDays(todayStr(), 365))}
          className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm"
        >
          一年后
        </button>
        <button
          type="button"
          onClick={() =>
            setDueMileage(String(vehicle.currentMileage + 5000))
          }
          className="num rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm"
        >
          当前 +5000 km
        </button>
      </div>
      <Field label="备注">
        <textarea
          {...FIELDS.addReminder.note}
          aria-label="备注"
          placeholder="选填"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className={inputCls}
        />
      </Field>
      <FormError msg={error} />
      <button
        type="submit"
        disabled={save.isPending}
        className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-60"
      >
        {save.isPending ? "保存中…" : reminder ? "保存修改" : "添加提醒"}
      </button>
    </form>
  );
}
