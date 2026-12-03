import { useCallback, useEffect, useRef, useState } from "react";
import { listSalesClients } from "../api/salesClients.js";
import type { ApiError } from "../api/client";
import { listOwnerClients, type ClientDirectoryFilters, type ClientDirectoryResult } from "../api/ownerClients";

export function useClientDirectory(enabled: boolean, filters: ClientDirectoryFilters, owner: boolean) {
  const [data, setData] = useState<ClientDirectoryResult | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const sequence = useRef(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return undefined;
    }

    const token = ++sequence.current;
    const controller = new AbortController();
    setLoading(true);
    setError("");

    const list = owner ? listOwnerClients : listSalesClients;
    list(filters, controller.signal)
      .then(result => {
        if (token === sequence.current) setData(result as ClientDirectoryResult);
      })
      .catch((cause: ApiError) => {
        if (token === sequence.current && !controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Unable to load client records.");
        }
      })
      .finally(() => {
        if (token === sequence.current && !controller.signal.aborted) setLoading(false);
      });

    return () => {
      ++sequence.current;
      controller.abort();
    };
  // filterKey makes each filter value part of the request identity without
  // depending on a newly allocated filters object.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, filterKey, owner, version]);

  return { data, loading, error, refresh };
}
