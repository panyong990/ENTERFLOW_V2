import { useCallback, useEffect, useRef, useState } from "react";
import {
  listOperationsOrderPage,
  type OperationsOrderNavigationQuery,
  type OperationsOrderRow
} from "../../api/operationsOrders";

type SectionState = {
  key: string;
  rows: OperationsOrderRow[];
  total: number | null;
  page: number;
  loading: boolean;
  error?: string;
};

export function useOperationsOrderSection(
  sessionKey: string,
  query: Omit<OperationsOrderNavigationQuery, "page">,
  append = false,
  enabled = true
) {
  const key = JSON.stringify([sessionKey, query, append, enabled]);
  const pageSize = query.pageSize ?? 10;

  const initial = (): SectionState => ({
    key,
    rows: [],
    total: null,
    page: 1,
    loading: enabled
  });

  const [state, setState] = useState<SectionState>(initial);
  const failedRequest = useRef<{
    key: string;
    page: number;
    merge: boolean;
    refreshLoaded: boolean;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);

  const visible = state.key === key ? state : initial();
  const latest = useRef(visible);
  latest.current = visible;

  const load = useCallback(async (
    page: number,
    merge = false,
    refreshLoaded = false
  ) => {
    if (!enabled) return;

    failedRequest.current = null;
    request.current?.abort();

    const controller = new AbortController();
    request.current = controller;
    const version = ++generation.current;

    setState(previous => ({
      ...(previous.key === key ? previous : {
        key,
        rows: [],
        total: null,
        page: 1
      }),
      loading: true,
      error: undefined
    }));

    try {
      let result = await listOperationsOrderPage(
        { ...query, page: refreshLoaded ? 1 : page },
        controller.signal
      );

      let refreshedRows = result.items;

      if (refreshLoaded && append) {
        const loadedPages = Math.max(1, page);

        const collected = new Map(
          result.items.map(row => [row.id, row])
        );

        for (
          let nextPage = 2;
          nextPage <= loadedPages &&
          nextPage <= Math.ceil(result.total / pageSize);
          nextPage++
        ) {
          if (
            controller.signal.aborted ||
            generation.current !== version
          ) return;

          const nextResult = await listOperationsOrderPage(
            { ...query, page: nextPage },
            controller.signal
          );

          if (nextResult.page !== nextPage) {
            // Dataset changed during retrieval.
            // Restart from a coherent first page.
            result = await listOperationsOrderPage(
              { ...query, page: 1 },
              controller.signal
            );

            collected.clear();

            for (const row of result.items) {
              collected.set(row.id, row);
            }

            break;
          }

          result = nextResult;

          for (const row of result.items) {
            collected.set(row.id, row);
          }
        }

        refreshedRows = [...collected.values()];
      }

      if (
        controller.signal.aborted ||
        generation.current !== version
      ) return;

      setState(previous => {
        const rows = refreshLoaded
          ? refreshedRows
          : merge &&
          previous.key === key &&
          result.page === previous.page + 1
          ? [...new Map(
              [...previous.rows, ...result.items]
                .map(row => [row.id, row])
            ).values()]
          : result.items;

        return {
          key,
          rows,
          total: result.total,
          page: result.page,
          loading: false
        };
      });
    } catch {
      if (
        controller.signal.aborted ||
        generation.current !== version
      ) return;

      failedRequest.current = {
        key,
        page,
        merge,
        refreshLoaded
      };

      setState(previous => ({
        ...previous,
        key,
        loading: false,
        error: "Unable to load records."
      }));
    } finally {
      if (request.current === controller) {
        request.current = null;
      }
    }
  }, [key]);

  useEffect(() => {
    if (!enabled) return;

    failedRequest.current = null;
    setState(initial());
    void load(1);

    const revalidate = () => {
      if (
        document.visibilityState !== "visible" ||
        request.current
      ) return;

      if (latest.current.error) return;

      void load(
        latest.current.page,
        false,
        append
      );
    };

    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);

    return () => {
      generation.current++;
      request.current?.abort();
      request.current = null;

      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [key, load]);

  const hasMore =
    visible.total !== null &&
    visible.page * pageSize < visible.total;

  const loadMore = () => {
    if (
      append &&
      hasMore &&
      !visible.error &&
      !visible.loading &&
      !request.current
    ) {
      void load(visible.page + 1, true);
    }
  };

  const goToPage = (page: number) => {
    if (
      !append &&
      Number.isSafeInteger(page) &&
      page >= 1 &&
      !visible.loading &&
      !request.current
    ) {
      void load(page);
    }
  };

  return {
    ...visible,
    pageSize,
    hasMore,
    loadMore,
    goToPage,
    retry: () => {
      if (request.current) return;

      const failed = failedRequest.current;

      if (failed?.key === key) {
        void load(
          failed.page,
          failed.merge,
          failed.refreshLoaded
        );
      } else {
        void load(
          visible.page,
          false,
          append
        );
      }
    }
  };
}
