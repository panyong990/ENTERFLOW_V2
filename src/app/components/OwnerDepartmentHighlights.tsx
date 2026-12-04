import { useEffect, useState } from "react";
import {
  ArrowRight,
  TrendingUp,
  ShoppingCart,
  Factory,
  Boxes,
  Truck,
  Wallet,
} from "lucide-react";
import { api } from "../api/client";

export type DepartmentView =
  | "revenue"
  | "sales"
  | "production"
  | "inventory"
  | "logistics"
  | "payments";

type DepartmentData = {
  generatedAt: string;
  sales: {
    pendingInquiries: number;
    sentQuotations: number;
  };
  inventory: {
    trackedMaterials: number;
    confirmedStockAlerts: number;
    unverifiedMaterials: number;
  };
};

function validCount(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0;
}

export function OwnerDepartmentHighlights({
  values,
  revision,
  onNavigate,
}: {
  values: Record<string, string>;
  revision: number;
  onNavigate: (view: DepartmentView) => void;
}) {
  const [data, setData] =
    useState<DepartmentData | null>(null);

  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;

    async function load() {
      if (inFlight || controller.signal.aborted) return;

      inFlight = true;

      try {
        const result = await api<DepartmentData>(
          "/api/owner/analytics/departments",
          { signal: controller.signal },
        );

        if (controller.signal.aborted) return;

        if (
          !validCount(result.sales.pendingInquiries) ||
          !validCount(result.sales.sentQuotations) ||
          !validCount(result.inventory.trackedMaterials) ||
          !validCount(result.inventory.confirmedStockAlerts) ||
          !validCount(result.inventory.unverifiedMaterials) ||
          result.inventory.confirmedStockAlerts +
            result.inventory.unverifiedMaterials >
            result.inventory.trackedMaterials
        ) {
          throw new Error("Invalid department totals");
        }

        setData(result);
        setError(false);
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError(true);
        }
      } finally {
        inFlight = false;
      }
    }

    void load();

    const refreshVisible = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };

    const timer = window.setInterval(
      refreshVisible, 30000,
    );

    window.addEventListener("focus", refreshVisible);
    document.addEventListener(
      "visibilitychange", refreshVisible,
    );

    return () => {
      controller.abort();
      window.clearInterval(timer);

      window.removeEventListener(
        "focus", refreshVisible,
      );

      document.removeEventListener(
        "visibilitychange", refreshVisible,
      );
    };
  }, [revision]);

  const count = (value?: number) =>
    value == null
      ? "—"
      : value.toLocaleString("en-PH");

  const highlights = [
    {
      id: "revenue" as const,
      name: "Revenue",
      icon: TrendingUp,
      rows: [
        ["Invoiced sales this period", values.invoicedSales],
      ],
    },
    {
      id: "sales" as const,
      name: "Sales",
      icon: ShoppingCart,
      rows: [
        ["Pending inquiries", count(data?.sales.pendingInquiries)],
        ["Current sent quotations", count(data?.sales.sentQuotations)],
      ],
    },
    {
      id: "production" as const,
      name: "Production",
      icon: Factory,
      rows: [
        ["Active job orders", values.activeJobs],
        ["Overdue job orders", values.overdueJobs],
      ],
    },
    {
      id: "inventory" as const,
      name: "Inventory",
      icon: Boxes,
      rows: [
        ["Tracked raw materials", count(data?.inventory.trackedMaterials)],
        ["Confirmed low / out of stock", count(data?.inventory.confirmedStockAlerts)],
        ["Unverified stock assessment", count(data?.inventory.unverifiedMaterials)],
      ],
    },
    {
      id: "logistics" as const,
      name: "Logistics",
      icon: Truck,
      rows: [
        ["Ready for dispatch (JOs)", values.readyForDispatchJobs],
        ["In transit (shipments)", values.inTransitShipments],
      ],
    },
    {
      id: "payments" as const,
      name: "Payments",
      icon: Wallet,
      rows: [
        ["Outstanding balance", values.outstandingReceivables],
        ["Overdue balance", values.overdueReceivables],
      ],
    },
  ];

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-syne text-base font-bold text-slate-900">
        Department Overview
      </h3>

      <p className="mt-1 font-dm text-xs text-slate-500">
        Current business health, except where a reporting
        period is indicated.
      </p>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-amber-50 p-3 font-dm text-xs text-amber-800"
        >
          Sales and inventory summaries are unavailable.
          Refresh the overview to retry.
        </p>
      )}

      {!data && !error && (
        <p role="status" className="mt-3 font-dm text-xs text-slate-500">
          Loading sales and inventory summaries...
        </p>
      )}

      <div className="mt-4 grid grid-cols-1 items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
        {highlights.map(department => {
          const Icon = department.icon;

          return (
            <div
              key={department.id}
              className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/40 p-3"
            >
              <button
                type="button"
                onClick={() => onNavigate(department.id)}
                aria-label={`Open ${department.name} Analytics tab`}
                className="flex w-full items-center gap-2 rounded-md text-left focus-visible:ring-2"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-[#1A2B4A]">
                  <Icon size={14} aria-hidden="true" />
                </span>

                <span className="flex-1 font-syne text-sm font-bold text-slate-900">
                  {department.name}
                </span>

                <ArrowRight
                  size={14}
                  className="text-slate-400"
                  aria-hidden="true"
                />
              </button>

              <div className="mt-2 space-y-1.5">
                {department.rows.map(([label, value]) => (
                  <div
                    key={label}
                    className="flex items-start justify-between gap-3 font-dm text-xs"
                  >
                    <span className="text-slate-500">
                      {label}
                    </span>

                    <strong className="text-right tabular-nums text-slate-900">
                      {value ?? "—"}
                    </strong>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {!!data?.inventory.unverifiedMaterials && (
        <p className="mt-2 rounded-lg bg-amber-50 p-3 font-dm text-xs leading-relaxed text-amber-800">
          Some materials have unverified stock quantities
          or thresholds. Confirmed stock alerts may not
          represent all affected materials.
        </p>
      )}

      <p className="mt-3 font-dm text-[11px] text-slate-500">
        Department links open the corresponding Analytics
        tabs. Detailed live reporting is being connected
        separately.
      </p>
    </section>
  );
}
