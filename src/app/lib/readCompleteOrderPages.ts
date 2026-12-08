type OrderPage<T> = { items: T[]; total: number; page: number; pageSize: number };

export async function readCompleteOrderPages<T extends { id: string }>(
  read: (page: number, pageSize: number) => Promise<OrderPage<T>>,
  signal: AbortSignal
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expectedTotal: number | undefined;
  const pageSize = 100;
  const fail = () => new Error("Order records changed or could not be verified. Refresh to retry.");

  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const result = await read(page, pageSize);
    signal.throwIfAborted();
    if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.total) || result.total < 0 ||
        result.page !== page || result.pageSize !== pageSize) throw fail();

    expectedTotal ??= result.total;
    if (result.total !== expectedTotal ||
        result.items.length !== Math.min(pageSize, expectedTotal - rows.length)) throw fail();

    for (const row of result.items) {
      if (typeof row?.id !== "string" || !/^[1-9]\d{0,19}$/.test(row.id) ||
          BigInt(row.id) > 18446744073709551615n || seen.has(row.id)) throw fail();
      seen.add(row.id);
      rows.push(row);
    }
    if (rows.length === expectedTotal) return rows;
  }
}
