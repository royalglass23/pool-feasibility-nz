import { WIND_ZONE_COLOURS } from "@/modules/reporting/preliminary-feasibility-copy";

export function ReportWindZoneValue({
  category,
  label,
}: {
  category?: keyof typeof WIND_ZONE_COLOURS;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      {category && (
        <span
          aria-hidden="true"
          className="border-pool-900/25 size-3 shrink-0 rounded-sm border"
          style={{ backgroundColor: WIND_ZONE_COLOURS[category] }}
        />
      )}
      {label}
    </span>
  );
}
