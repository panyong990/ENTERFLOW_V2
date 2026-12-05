export function verifiedNumber(value,status){
  if(status!=="verified" || value==null) return null;

  if(typeof value!=="number" &&
    (typeof value!=="string" || !/^\d+(\.\d+)?$/.test(value)))
    return null;

  const n=Number(value);
  return Number.isFinite(n) && n>=0 ? n : null;
}

export function classifyMaterial(material){
  const quantity=verifiedNumber(
    material.qtyInStock,material.quantityStatus
  );
  const threshold=verifiedNumber(
    material.threshold,material.thresholdStatus
  );

  const status=quantity===null?"unknown":
    quantity===0?"out":
    threshold===null?"unknown":
    quantity<=threshold?"low":"healthy";

  return {...material,quantity,verifiedThreshold:threshold,status};
}

export function buildInventoryOverview(payload){
  if(!payload || !Array.isArray(payload.materials))
    throw new Error("Invalid inventory response");

  const ids=new Set();
  const counts={healthy:0,low:0,out:0,unknown:0};
  const groups=new Map();

  const materials=payload.materials.map(material=>{
    if(!material || typeof material.id!=="string" ||
       !material.id || ids.has(material.id) ||
       typeof material.name!=="string" || !material.name.trim())
      throw new Error("Invalid material record");

    ids.add(material.id);

    const row=classifyMaterial(material);
    counts[row.status]++;

    const key=String(material.categoryId ?? "uncategorized");
    const label=String(material.category || "Uncategorized")
      .replace(/_/g," ")
      .replace(/\b\w/g,c=>c.toUpperCase());

    if(!groups.has(key))
      groups.set(key,{
        key,label,total:0,
        healthy:0,low:0,out:0,unknown:0
      });

    const group=groups.get(key);
    group.total++;
    group[row.status]++;

    return {...row,categoryKey:key,categoryLabel:label};
  });

  return {
    total:materials.length,
    counts,
    materials,
    categories:[...groups.values()].sort(
      (a,b)=>b.total-a.total || a.label.localeCompare(b.label)
    )
  };
}
