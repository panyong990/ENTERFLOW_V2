const PREFIX = "enterflow:stock-replenishment:v1:";

export function createStockReplenishmentRecovery(storage) {
  function key(requestId) {
    const id = String(requestId);

    if (!/^\d+$/.test(id)) {
      throw new Error("Invalid stock request identifier.");
    }

    return PREFIX + id;
  }

  function read(requestId) {
    const value = storage.getItem(key(requestId));

    if (value === null) return null;

    let record;

    try {
      record = JSON.parse(value);
    } catch {
      throw new Error("Stock adjustment recovery record is unreadable.");
    }

    if (
      record.requestId !== String(requestId) ||
      !record.command?.operationId ||
      !["pending", "acknowledged"].includes(record.state)
    ) {
      throw new Error("Invalid stock adjustment recovery record.");
    }

    return record;
  }

  function begin(requestId, command) {
    if (read(requestId)) {
      throw new Error(
        "A previous stock adjustment requires verification."
      );
    }

    if (
      command?.confirmed !== true ||
      typeof command.operationId !== "string" ||
      !command.operationId ||
      !Array.isArray(command.items) ||
      command.items.length === 0
    ) {
      throw new Error("Invalid stock adjustment command.");
    }

    const record = {
      requestId: String(requestId),
      state: "pending",
      createdAt: new Date().toISOString(),
      command: structuredClone(command)
    };

    // Persist before any network mutation.
    storage.setItem(key(requestId), JSON.stringify(record));

    return record;
  }

  function acknowledge(requestId, operationId) {
    const record = read(requestId);

    if (!record || record.command.operationId !== operationId) {
      throw new Error("Stock adjustment operation mismatch.");
    }

    const updated = {
      ...record,
      state: "acknowledged"
    };

    storage.setItem(key(requestId), JSON.stringify(updated));

    return updated;
  }

  function complete(requestId, operationId) {
    const record = read(requestId);

    if (
      !record ||
      record.state !== "acknowledged" ||
      record.command.operationId !== operationId
    ) {
      throw new Error(
        "Cannot clear an unverified stock adjustment."
      );
    }

    storage.removeItem(key(requestId));
  }

  function reject(requestId, operationId) {
    const record = read(requestId);

    if (
      !record ||
      record.state !== "pending" ||
      record.command.operationId !== operationId
    ) {
      throw new Error(
        "Cannot clear a confirmed or mismatched stock adjustment."
      );
    }

    storage.removeItem(key(requestId));
  }

  return { read, begin, acknowledge, complete, reject };
}

export function createScopedStockReplenishmentRecovery(
  storage, { userId, environment }
) {
  const account = String(userId ?? "").trim();
  const scope = String(environment ?? "").trim();

  if (!/^[1-9][0-9]*$/.test(account)) {
    throw new Error("Authenticated employee identity is required.");
  }

  if (!scope) {
    throw new Error("Recovery environment is required.");
  }

  const prefix =
    "enterflow:recovery-scope:v1:" +
    encodeURIComponent(scope) + ":" +
    account + ":";

  return createStockReplenishmentRecovery({
    getItem: key => storage.getItem(prefix + key),
    setItem: (key, value) => storage.setItem(prefix + key, value),
    removeItem: key => storage.removeItem(prefix + key)
  });
}
