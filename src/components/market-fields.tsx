import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { formatGuard } from "@/lib/cost/button-quote";
import { DEFAULT_MARKET, MARKETS, marketKey } from "@/lib/markets";

export function MarketFields({
  limitDefault,
  limitMax,
  initialLimit,
  initialMarket,
  showMarket = true,
}: {
  limitDefault?: number;
  limitMax?: number;
  initialLimit?: number;
  initialMarket?: string;
  showMarket?: boolean;
}) {
  const [market, setMarket] = useState(initialMarket ?? marketKey(DEFAULT_MARKET));
  const [limit, setLimit] = useState(String(initialLimit ?? limitDefault ?? ""));
  const [refresh, setRefresh] = useState(false);
  return (
    <div className="flex flex-wrap items-end gap-3">
      {showMarket ? (
        <label className="text-sm">
          <span className="label">Market</span>
          <select name="market" value={market} onChange={(event) => setMarket(event.target.value)} className="select w-auto min-w-40">
            {MARKETS.map((item) => (
              <option key={marketKey(item)} value={marketKey(item)}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {limitDefault && limitMax ? (
        <label className="text-sm">
          <span className="label">Row limit</span>
          <input
            name="limit"
            type="number"
            min={1}
            max={limitMax}
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
            className="input w-28 font-mono"
          />
        </label>
      ) : null}
      <label className="flex items-center gap-2 pb-2 text-[13px]">
        <input type="checkbox" name="refresh" checked={refresh} onChange={(event) => setRefresh(event.target.checked)} />
        Bypass cache
      </label>
    </div>
  );
}

export function RunButton({
  pending,
  label,
  quote,
  name,
  value,
}: {
  pending: boolean;
  label: string;
  quote?: (form: HTMLFormElement) => number | null;
  name?: string;
  value?: string;
}) {
  const formStatus = useFormStatus();
  const busy = pending || formStatus.pending;
  const ref = useRef<HTMLButtonElement>(null);
  const quoteRef = useRef(quote);
  const [chip, setChip] = useState<string | null>(null);
  quoteRef.current = quote;

  useEffect(() => {
    const form = ref.current?.form;
    if (!form || !quoteRef.current) return;
    const update = () => {
      const amount = quoteRef.current?.(form);
      setChip(amount !== null && amount !== undefined && amount > 0 ? formatGuard(amount) : null);
    };
    update();
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    return () => {
      form.removeEventListener("input", update);
      form.removeEventListener("change", update);
    };
  }, []);

  return (
    <button
      ref={ref}
      type="submit"
      name={name}
      value={value}
      disabled={busy}
      className="btn btn-primary"
      title={chip ? "Pre-flight guard if this misses cache. Not an invoice." : undefined}
    >
      <span>{busy ? "Running…" : label}</span>
      {!pending && chip ? <span className="btn-cost">{chip}</span> : null}
    </button>
  );
}
