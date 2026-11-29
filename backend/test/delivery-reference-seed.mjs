export const requiredDeliveryMethods = ['Company Vehicle','Lalamove','AP Cargo','Fast Cargo','Client Pick-up'];

// Caller must acquire this connection through the shared Phase 2 TLS/identity guard.
// This operation is authorized solely for missing reference rows, never order repair.
export async function seedMissingDeliveryMethods(c) {
  await c.beginTransaction();
  try {
    const inserted=[];
    for (const method of requiredDeliveryMethods) {
      const [existing] = await c.execute('SELECT CAST(delivery_method_id AS CHAR) id,method_name label,is_active active FROM delivery_method WHERE method_name=? FOR UPDATE',[method]);
      if (existing.length) continue;
      const [result] = await c.execute('INSERT INTO delivery_method(method_name,is_active) VALUES (?,1)',[method]);
      if (result.affectedRows !== 1 || result.warningStatus !== 0) throw new Error('Reference insert verification failed');
      inserted.push(method);
    }
    const [after] = await c.execute('SELECT CAST(delivery_method_id AS CHAR) id,method_name label,is_active active FROM delivery_method ORDER BY delivery_method_id');
    if (requiredDeliveryMethods.some(method => !after.some(row=>row.label===method && Number(row.active)===1))) throw new Error('Missing/inactive reference method; existing records preserved');
    await c.commit();
    return {referenceSeedCommitted:true,inserted,deliveryMethods:after};
  } catch (error) { await c.rollback(); throw error; }
}
