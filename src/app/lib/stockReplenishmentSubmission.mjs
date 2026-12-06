function scaled(value) {
  const text = String(value);

  if (!/^\d{1,11}(?:\.\d{1,4})?$/.test(text)) {
    throw new Error("Invalid recorded quantity.");
  }

  const [whole, fraction = ""] = text.split(".");

  return BigInt(whole) * 10000n +
    BigInt(fraction.padEnd(4, "0"));
}

export function matchesCommittedCommand(
  requestId, command, evidence
) {
  try {
    if (
      evidence?.state !== "committed" ||
      String(evidence.requestId) !== String(requestId) ||
      evidence.operationId !== command.operationId ||
      !Array.isArray(evidence.inventoryChanges) ||
      evidence.inventoryChanges.length !== command.items.length
    ) {
      return false;
    }

    const seen = new Set();

    for (const item of command.items) {
      const materialId = String(item.materialId);

      if (seen.has(materialId)) return false;

      seen.add(materialId);

      const matches = evidence.inventoryChanges.filter(
        change => String(change.materialId) === materialId
      );

      if (matches.length !== 1) return false;

      const change = matches[0];
      const expected = scaled(item.expectedQuantity);
      const added = scaled(item.addedQuantity);

      if (
        added <= 0n ||
        scaled(change.before) !== expected ||
        scaled(change.added) !== added ||
        scaled(change.after) !== expected + added ||
        change.operationKey !==
          "sr:" + command.operationId + ":" + materialId
      ) {
        return false;
      }
    }

    return true;

  } catch {
    return false;
  }
}

export function isDefinitiveReplenishmentRejection(error) {
  if (!error || typeof error !== "object") return false;

  // Only explicitly recognized business validation failures.
  // Generic HTTP failures are not sufficient.
  return (
    error.status === 400 &&
    error.code === "VALIDATION_ERROR"
  ) || (
    error.status === 409 &&
    error.code === "STALE_RECORD"
  );
}

export function createStockReplenishmentSubmission({
  recovery,
  process,
  verify,
  synchronize
}) {
  const active = new Set();

  async function exclusively(requestId, task) {
    const id = String(requestId);

    if (active.has(id)) {
      throw new Error("Stock adjustment is already processing.");
    }

    active.add(id);

    try {
      return await task(id);
    } finally {
      active.delete(id);
    }
  }

  async function reconcile(id) {
    const record = recovery.read(id);

    if (!record) {
      return { state: "idle" };
    }

    const command = record.command;
    let evidence;

    try {
      evidence = await verify(id, command.operationId);
    } catch {
      return {
        state: "verification_required",
        operationId: command.operationId
      };
    }

    if (evidence?.state === "not_recorded") {
      return {
        state: "verification_required",
        operationId: command.operationId
      };
    }

    if (!matchesCommittedCommand(id, command, evidence)) {
      return {
        state: "inconsistent",
        operationId: command.operationId
      };
    }

    recovery.acknowledge(id, command.operationId);

    try {
      await synchronize(id);
    } catch {
      return {
        state: "synchronization_required",
        operationId: command.operationId
      };
    }

    recovery.complete(id, command.operationId);

    return {
      state: "completed",
      operationId: command.operationId
    };
  }

  async function submit(requestId, command) {
    return exclusively(requestId, async id => {
      // Persist before attempting any mutation.
      recovery.begin(id, command);

      try {
        await process(id, {
          replenishment: command
        });
      } catch (error) {
        if (isDefinitiveReplenishmentRejection(error)) {
          let evidence;

          try {
            evidence = await verify(id, command.operationId);
          } catch {
            return {
              state: "verification_required",
              operationId: command.operationId
            };
          }

          if (
            evidence?.state === "not_recorded" &&
            String(evidence.requestId) === id &&
            evidence.operationId === command.operationId
          ) {
            // Require fresh inventory before allowing a corrected attempt.
            try {
              await synchronize(id);
            } catch {
              return {
                state: "verification_required",
                operationId: command.operationId
              };
            }

            recovery.reject(id, command.operationId);

            return {
              state: "rejected",
              operationId: command.operationId,
              code: error.code
            };
          }
        }

        // Unknown outcomes retain the original operation.
      }

      return reconcile(id);
    });
  }

  async function recover(requestId) {
    // Recovery never calls the mutation endpoint.
    return exclusively(requestId, reconcile);
  }

  return {
    submit,
    recover,
    isProcessing: id => active.has(String(id))
  };
}
