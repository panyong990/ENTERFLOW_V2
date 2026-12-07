function verifiedDecimal(value,status){
  if(status!=="verified" || value==null ||
    !["number","string"].includes(typeof value)) return null;

  const text=String(value);

  if(!/^[0-9]+(?:[.][0-9]{1,4})?$/.test(text) ||
    !Number.isFinite(Number(text))) return null;

  const [whole,fraction=""]=text.split(".");

  return BigInt(whole)*10000n +
    BigInt(fraction.padEnd(4,"0"));
}

export function verifiedNumber(value,status){
  return verifiedDecimal(value,status)===null
    ?null:Number(value);
}

export function classifyMaterial(material){
  const exactQuantity=verifiedDecimal(
    material.qtyInStock,material.quantityStatus
  );

  const exactThreshold=verifiedDecimal(
    material.threshold,material.thresholdStatus
  );

  const quantity=exactQuantity===null
    ?null:Number(material.qtyInStock);

  const threshold=exactThreshold===null
    ?null:Number(material.threshold);

  const status=exactQuantity===null?"unknown":
    exactQuantity===0n?"out":
    exactThreshold===null?"unknown":
    exactQuantity<=exactThreshold?"low":"healthy";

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
