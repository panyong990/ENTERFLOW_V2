import {renderOwnerReportPdf} from "../phase2/owner-report-pdf.js";
import {renderOwnerReportCsv} from "../phase2/owner-report-csv.js";

let activeGenerations=0;

export function createOwnerReportDownloadController({
  load,build,reportKey,clock=()=>new Date()
}){
  if(!/^[A-Za-z]+$/.test(reportKey))
    throw Error("Invalid report key");

  return async (req,res)=>{

    res.set("Cache-Control","no-store");
    res.set("X-Content-Type-Options","nosniff");

    function fail(status,code,message){
      return res.status(status).json({
        success:false,code,message
      });
    }

    if(!req.auth)
      return fail(401,"UNAUTHENTICATED",
        "Authentication required.");

    if(req.auth.accountType!=="employee" ||
       req.auth.roleCode!=="owner")
      return fail(403,"FORBIDDEN",
        "Owner access required.");

    const month=req.query?.month;
    const latest=new Date(
      clock().getTime()+28800000
    ).toISOString().slice(0,7);

    if(!req.query || Object.keys(req.query).some(key=>key!=='month') ||
       typeof month!=="string" ||
       !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month) ||
       month>latest)
      return fail(400,"VALIDATION_ERROR",
        "Invalid reporting period.");

    if(activeGenerations>=2)
      return fail(429,"REPORT_BUSY","Report generation is busy. Try again shortly.");
    activeGenerations++;
    try{

      // Read the existing analytics service only once.
      const result=await load({month},req.auth);

      if(result?.success!==true)
        throw Error("Report source unavailable");

      const accountId=String(req.auth.userId??"");

      if(!/^[1-9][0-9]{0,19}$/.test(accountId))
        throw Error("Invalid authenticated account");

      const model={
        ...await build(result.data),
        generatedBy:"Owner / CEO (Account ID "+accountId+")"
      };

      if(model.month!==month)
        throw Error("Report period mismatch");

      const pdf=await renderOwnerReportPdf(model);
      const csv=Buffer.from(
        renderOwnerReportCsv(model),"utf8"
      );

      if(pdf.length+csv.length>16*1024*1024)
        return fail(413,"REPORT_TOO_LARGE",
          "Report exceeds the supported export size.");

      const filename="EnterFlow_"+reportKey+"_"+month;

      return res.status(200).json({
        success:true,
        data:{
          title:model.title,
          month:model.month,
          generatedAt:model.generatedAt,
          generatedBy:model.generatedBy,
          pdf:{
            filename:filename+".pdf",
            mimeType:"application/pdf",
            base64:pdf.toString("base64")
          },
          csv:{
            filename:filename+".csv",
            mimeType:"text/csv;charset=utf-8",
            base64:csv.toString("base64")
          }
        }
      });

    }catch{
      return fail(503,"SERVICE_UNAVAILABLE",
        "Unable to generate a complete report.");
    }finally{
      activeGenerations--;
    }
  };
}
