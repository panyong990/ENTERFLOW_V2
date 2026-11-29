import { id, one, rows, requireThat } from './core.js';

export const DELIVERY_METHOD_NAMES = ['Company Vehicle', 'Lalamove', 'AP Cargo', 'Fast Cargo', 'Client Pick-up'];

export async function configuredDeliveryMethod(c, methodId) {
  requireThat(id(methodId), 'DELIVERY_METHOD_REQUIRED');
  const method = await one(c, 'SELECT CAST(delivery_method_id AS CHAR) deliveryMethodId,method_name deliveryMethodLabel FROM delivery_method WHERE delivery_method_id=? AND is_active=1 FOR SHARE', [methodId]);
  requireThat(method && DELIVERY_METHOD_NAMES.includes(method.deliveryMethodLabel), 'DELIVERY_METHOD_REQUIRED');
  return method;
}

// The existing creation audit carries revision-specific presentation metadata.
// Delivery is independent of optional monetary addons and survives free shipping.
export async function quotationDeliveryMethod(c, quotationId, required = true) {
  const snapshot = await one(c, `SELECT
    JSON_UNQUOTE(JSON_EXTRACT(after_value,'$.deliveryMethodId')) deliveryMethodId,
    JSON_UNQUOTE(JSON_EXTRACT(after_value,'$.deliveryMethodLabel')) deliveryMethodLabel
    FROM audit_event WHERE subject_type='quotation' AND subject_id=?
      AND action IN ('quotation.drafted','quotation.sent')
      AND JSON_CONTAINS_PATH(after_value,'one','$.deliveryMethodId')
    ORDER BY audit_event_id DESC LIMIT 1`, [quotationId]);
  let method = snapshot;
  if (!snapshot) {
    // Compatibility with historical priced-shipping snapshots. This extension
    // table is optional on shared databases; its absence never invents a method.
    let methods = [];
    try {
      methods = await rows(c, `SELECT CAST(dm.delivery_method_id AS CHAR) deliveryMethodId,dm.method_name deliveryMethodLabel
        FROM quotation_addon qa LEFT JOIN delivery_method dm ON dm.method_name=qa.label
        WHERE qa.quotation_id=? AND qa.addon_type='shipping' ORDER BY qa.quotation_addon_id`, [quotationId]);
    } catch (error) {
      if (error?.code !== 'ER_NO_SUCH_TABLE') throw error;
    }
    method = methods.length === 1 ? methods[0] : null;
  }
  const valid = method && id(method.deliveryMethodId) && DELIVERY_METHOD_NAMES.includes(method.deliveryMethodLabel);
  if (required) {
    requireThat(valid, 'DELIVERY_METHOD_REQUIRED');
    const configured = await configuredDeliveryMethod(c, method.deliveryMethodId);
    requireThat(configured.deliveryMethodLabel === method.deliveryMethodLabel, 'DELIVERY_METHOD_REQUIRED');
  }
  return valid ? method : { deliveryMethodId: null, deliveryMethodLabel: null };
}
