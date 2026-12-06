import { useSalesReadResource } from "./sales/useSalesReadResource";
import { listSalesClients } from "../api/salesClients.js";
import { listOwnerClients, type ClientDirectoryFilters, type ClientDirectoryResult } from "../api/ownerClients";

export function useClientDirectory(enabled: boolean, filters: ClientDirectoryFilters, owner: boolean) {
  return useSalesReadResource<ClientDirectoryResult>(JSON.stringify([owner,filters]),enabled,async signal=>{
    const list=owner?listOwnerClients:listSalesClients;
    return await list(filters,signal) as ClientDirectoryResult;
  },{automatic:!owner});
}
