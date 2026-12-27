import { useEffect, useRef, useState } from "react";
import type { SessionUsage } from "@alamelu-pi/session-driver";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import FLAT_PLAN_PROVIDERS from "./flat-plan-providers.json";
import { contextInFull, full, planProviders, usageLine, usageTable } from "./thread-usage";

interface ThreadUsageLineProps {
  readonly usage: SessionUsage | undefined;
  readonly runtime: RuntimeSnapshot | undefined;
}

/** Context, tokens and cost of the open thread; a click shows them by model. */
export function ThreadUsageLine({ usage, runtime }: ThreadUsageLineProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  // Without the provider list a subscription would briefly look like a bill.
  if (!runtime || !usage) return null;
  const plans = planProviders(runtime, FLAT_PLAN_PROVIDERS);
  const line = usageLine(usage, plans);
  if (!line) return null;
  const context = contextInFull(usage.context);

  return (
    <div className="thread-usage" ref={containerRef}>
      <button
        aria-expanded={open}
        className="thread-usage__line"
        data-testid="thread-usage"
        title="Show usage by model"
        type="button"
        onClick={() => setOpen(!open)}
      >
        {line}
      </button>
      {open ? (
        <div aria-label="Usage of this thread" className="thread-usage__details" data-testid="thread-usage-details" role="dialog">
          <dl className="thread-usage__totals">
            {context ? <><dt>Context</dt><dd>{context}</dd></> : null}
            <dt>Input</dt><dd>{full(usage.input)}</dd>
            <dt>Output</dt><dd>{full(usage.output)}</dd>
            <dt>Cache read</dt><dd>{full(usage.cacheRead)}</dd>
            <dt>Cache write</dt><dd>{full(usage.cacheWrite)}</dd>
          </dl>
          <table className="thread-usage__models">
            <thead>
              <tr><th>Model</th><th>Replies</th><th>Tokens</th><th>Cost</th></tr>
            </thead>
            <tbody>
              {usageTable(usage, plans).map((row) => (
                <tr key={row.name}><td>{row.name}</td><td>{row.replies}</td><td>{row.tokens}</td><td>{row.cost}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="thread-usage__note">Amounts are pi's estimates at list price, not a bill. Plans are judged by the login you have today.</p>
        </div>
      ) : null}
    </div>
  );
}
