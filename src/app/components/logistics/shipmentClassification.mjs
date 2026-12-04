export const isCompletedLogisticsShipment = shipment => ['delivered','picked_up'].includes(shipment.status);
export const isActiveLogisticsShipment = shipment => ['pending','in_transit'].includes(shipment.status);
