import PDFDocument from "pdfkit";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {createRequire} from "node:module";

function loadReportFonts(){

  const regular=process.env.ENTERFLOW_REPORT_FONT_REGULAR;
  const bold=process.env.ENTERFLOW_REPORT_FONT_BOLD;

  let paths;

  if(regular || bold){

    if(!regular || !bold)
      throw Error("Both report fonts must be configured");

    paths={regular,bold};

  }else if(process.platform==="win32" && process.env.WINDIR){

    paths={
      regular:join(process.env.WINDIR,"Fonts","arial.ttf"),
      bold:join(process.env.WINDIR,"Fonts","arialbd.ttf")
    };

    if(!existsSync(paths.regular) || !existsSync(paths.bold))
      return null;

  }else{
    return null;
  }

  const require=createRequire(import.meta.url);
  const fontkit=createRequire(require.resolve("pdfkit"))("fontkit");

  return {
    paths,
    regular:fontkit.openSync(paths.regular),
    bold:fontkit.openSync(paths.bold)
  };
}


const navy="#1A2B4A";
const muted="#64748B";
const border="#E2E8F0";

export async function renderOwnerReportPdf(report){

  if(!report ||
    typeof report.title!=="string" ||
    !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(report.month) ||
    !Number.isFinite(Date.parse(report.generatedAt)) ||
    !Array.isArray(report.sections) ||
    !report.sections.length)
    throw Error("Invalid report document");

  if(report.sections.length>100 || report.sections.reduce((n,s)=>n+(s.rows?.length??0),0)>60000)
    throw Error("Report exceeds the supported record limit");


  const fonts=loadReportFonts();

  const regularFont=fonts?"ReportRegular":"Helvetica";
  const boldFont=fonts?"ReportBold":"Helvetica-Bold";

  function text(value){

    if(String(value??'').length>5000) throw Error('Report text exceeds the supported length');

    let result=String(value??"N/A")
      .normalize("NFC")
      .replace(/\t/g," ")
      .replace(/[\u2013\u2014]/g,"-");

    if(!fonts){

      result=result.replace(/\u20B1/g,"PHP ");

      if(/[^\x20-\x7E\xA0-\xFF\r\n]/.test(result))
        throw Error("Report requires a compatible Unicode font");

      return result;
    }

    for(const character of result){

      if(character==="\r" || character==="\n")
        continue;

      const code=character.codePointAt(0);

      if(code<32 ||
        !fonts.regular.hasGlyphForCodePoint(code) ||
        !fonts.bold.hasGlyphForCodePoint(code))
        throw Error("Report contains an unsupported character");
    }

    return result;
  }

  const doc=new PDFDocument({
    size:"A4",
    layout:report.orientation==='portrait'?'portrait':'landscape',
    margins:{top:36,left:40,right:40,bottom:28},
    bufferPages:true,
    autoFirstPage:false,
    info:{
      Title:text(report.title),
      Author:"ENTER-FLOW",
      Subject:"Management Report"
    }
  });

  if(fonts){
    doc.registerFont(regularFont,fonts.paths.regular);
    doc.registerFont(boldFont,fonts.paths.bold);
  }

  const chunks=[];

  const result=new Promise((resolve,reject)=>{
    let bytes=0;
    doc.on("data",chunk=>{
      bytes+=chunk.length;
      if(bytes>12*1024*1024){doc.destroy(Error('Report PDF size limit exceeded'));return;}
      chunks.push(chunk);
    });
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });

  const monthLabel=new Intl.DateTimeFormat("en-PH",{
    month:"long",year:"numeric",timeZone:"UTC"
  }).format(new Date(report.month+"-01T00:00:00Z"));

  const generated=new Intl.DateTimeFormat("en-PH",{
    dateStyle:"medium",
    timeStyle:"medium",
    timeZone:"Asia/Manila"
  }).format(new Date(report.generatedAt));

  const margin=40;
  let y=0;
  let width=0;
  let bottom=0;

  function line(x1,y1,x2,y2,color=border){
    doc.save().strokeColor(color).lineWidth(0.7)
      .moveTo(x1,y1).lineTo(x2,y2).stroke().restore();
  }

  function write(value,x,top,w,size=10,bold=false,color=navy,align='left'){
    doc.font(bold?boldFont:regularFont)
      .fontSize(size).fillColor(color)
      .text(text(value),x,top,{width:w,lineGap:2,align});
  }

  function measure(value,w,size=10,bold=false){
    doc.font(bold?boldFont:regularFont)
      .fontSize(size);

    return doc.heightOfString(text(value),{
      width:w,lineGap:2
    });
  }

  function newPage(){
    if(doc.bufferedPageRange().count>=300) throw Error('Report page limit exceeded');
    doc.addPage();

    width=doc.page.width-margin*2;
    bottom=doc.page.height-58;

    doc.save().fillColor("#C8102E")
      .moveTo(margin,49)
      .lineTo(margin+13,27)
      .lineTo(margin+26,49)
      .closePath().fill().restore();

    write("ENTER-FLOW",margin+35,29,300,20,true);

    write(
      "Order Management & Real-Time Monitoring",
      margin+35,54,400,9,false,muted
    );

    write(
      "MANAGEMENT REPORT",
      doc.page.width-200,35,160,9,true,muted
    );

    line(margin,78,doc.page.width-margin,78,navy);

    if(report.compact && doc.bufferedPageRange().count>1){
      write(report.title,margin,92,width/2,14,true);
      write('Reporting Period: '+monthLabel,margin+width/2,94,width/2,10,true);
      y=121;
      return;
    }

    write(report.title,margin,93,width,22,true);

    write(
      "Reporting Period: "+monthLabel,
      margin,126,width,10,true
    );

    write(
      "Generated: "+generated+" PHT",
      margin,144,width,9,false,muted
    );

    if(report.generatedBy){
      write("Generated By: "+report.generatedBy,
        margin,158,width,9,false,muted);
    }

    y=report.generatedBy?186:171;
  }

  function ensure(space){
    if(y+space>bottom)newPage();

    if(y+space>bottom)
      throw Error("Report content exceeds available page height");
  }

  function heading(title){
    const h=measure(title,width,13,true);

    ensure(h+20);
    write(title,margin,y,width,13,true);
    y+=h+12;
  }

  function paragraph(value){
    const h=measure(value,width,9);

    ensure(h+12);
    write(value,margin,y,width,9,false,muted);
    y+=h+12;
  }


  function donut(section){

    const rows=section.rows;

    if(!Array.isArray(rows) ||
       !rows.length || rows.length>5 ||
       rows.some(row=>
         !Array.isArray(row) ||
         row.length!==2 ||
         typeof row[0]!=="string" ||
         !Number.isSafeInteger(row[1]) ||
         row[1]<0
       ))
      throw Error("Invalid chart data");

    const total=rows.reduce((sum,row)=>sum+row[1],0);

    if(!Number.isSafeInteger(total))
      throw Error("Invalid chart total");

    const colors=[
      "#15803D",
      "#1A2B4A",
      "#6487B0",
      "#C49B59",
      "#CBD5E1"
    ];

    const chartHeight=154;
    const emptyMessage="No completed shipments in this reporting month.";

    ensure(
      measure(section.title,width,13,true)+12+
      chartHeight+
      (total?0:measure(emptyMessage,width,9)+12)
    );
    heading(section.title);

    const top=y;
    const cx=margin+105;
    const cy=top+78;
    const radius=56;

    doc.save()
      .strokeColor("#E2E8F0")
      .lineWidth(22)
      .circle(cx,cy,radius)
      .stroke()
      .restore();

    let angle=-Math.PI/2;

    rows.forEach((row,index)=>{

      if(!total || row[1]===0)return;

      const span=row[1]/total*Math.PI*2;

      doc.save()
        .strokeColor(colors[index])
        .lineWidth(22);

      if(row[1]===total){
        doc.circle(cx,cy,radius).stroke();
      }else{

        const steps=Math.max(
          2,Math.ceil(span/(Math.PI/90))
        );

        doc.moveTo(
          cx+radius*Math.cos(angle),
          cy+radius*Math.sin(angle)
        );

        for(let i=1;i<=steps;i++){
          const point=angle+span*i/steps;

          doc.lineTo(
            cx+radius*Math.cos(point),
            cy+radius*Math.sin(point)
          );
        }

        doc.stroke();
      }

      doc.restore();
      angle+=span;
    });

    doc.font(boldFont)
      .fontSize(24)
      .fillColor(navy)
      .text(String(total),cx-43,cy-20,{
        width:86,align:"center"
      });

    doc.font(regularFont)
      .fontSize(9)
      .fillColor(muted)
      .text("Completed",cx-43,cy+10,{
        width:86,align:"center"
      });

    const legendX=margin+220;
    const legendWidth=width-220;

    write("Delivery Method",legendX,top,
      legendWidth-150,10,true);

    write("Count",margin+width-140,top,60,10,true);

    write("Share",margin+width-65,top,60,10,true);

    line(legendX,top+20,margin+width,top+20);

    rows.forEach((row,index)=>{

      const rowY=top+29+index*24;

      doc.save().fillColor(colors[index])
        .circle(legendX+5,rowY+5,4)
        .fill().restore();

      write(row[0],legendX+16,rowY,
        legendWidth-170,10);

      write(row[1],margin+width-140,
        rowY,60,10,true);

      const share=total
        ?new Intl.NumberFormat("en-PH",{
          maximumFractionDigits:1
        }).format(row[1]/total*100)+"%"
        :"N/A";

      write(share,margin+width-65,rowY,60,10);
    });

    y=top+chartHeight;

    if(!total)
      paragraph("No completed shipments in this reporting month.");
  }

  function plot(section){
    const config=section.chart;
    if(!['line','bar','stacked'].includes(config?.type) ||
       !Array.isArray(config.columns) || !config.columns.length || config.columns.length>4 ||
       config.columns.some(i=>!Number.isInteger(i) || i<1 || i>=section.columns.length))
      throw Error('Invalid report chart');
    if(!section.rows.length)return;
    if(section.rows.length>32)throw Error('Chart category limit exceeded');
    const colors=['#1A2B4A','#15803D','#94A3B8','#DC2626'];
    const values=section.rows.map(row=>config.columns.map(i=>{
      if(row[i]==null)return null;
      if(config.money){
        const value=String(row[i]).replace(/[\u20B1,]/g,'').replace(/^PHP /,'');
        if(!/^\d+\.\d{2}$/.test(value))throw Error('Invalid monetary chart');
        return BigInt(value.replace('.',''));
      }
      if(typeof row[i]!=='number' || !Number.isFinite(row[i]) || row[i]<0)throw Error('Invalid numeric chart');
      return row[i];
    }));
    const zero=config.money?0n:0;
    const totals=values.map(row=>config.type==='stacked'
      ?row.reduce((sum,v)=>sum+(v??zero),zero)
      :row.reduce((max,v)=>v!=null && v>max?v:max,zero));
    let maximum=totals.reduce((max,v)=>v>max?v:max,zero);
    if(!config.money && !(config.type==='bar' && config.columns.length===1) &&
       values.every(row=>row.every(value=>value==null || Number.isInteger(value))))
      maximum=Math.ceil(maximum/4)*4;
    const scale=value=>maximum===zero?0:config.money
      ?Number(value*1000000n/maximum)/1000000:value/maximum;
    const axis=value=>{
      if(config.money){
        const amount=maximum*BigInt(value)/4n;
        return '\u20B1'+String(amount/100n).replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+String(amount%100n).padStart(2,'0');
      }
      return new Intl.NumberFormat('en-PH',{maximumFractionDigits:2}).format(maximum*value/4);
    };
    const horizontal=config.type==='bar' && config.columns.length===1;
    const height=horizontal?Math.max(85,values.length*23+8):140;
    const legendHeight=config.columns.length*14;
    ensure(measure(section.title+' - Chart',width,13,true)+height+legendHeight+32);
    heading(section.title+' - Chart');
    const top=y;
    config.columns.forEach((index,i)=>{
      doc.save().fillColor(colors[i]).rect(margin,top+i*14,8,8).fill().restore();
      write(section.columns[index].label,margin+14,top-1+i*14,width-20,9);
    });
    const plotTop=top+legendHeight+12;
    if(horizontal){
      const left=margin+215, available=width-235;
      values.forEach((row,i)=>{
        const rowY=plotTop+i*23;
        write(section.rows[i][0],margin,rowY,202,8.5);
        const value=row[0];
        line(left,rowY+15,left+available,rowY+15);
        if(value!=null && value>zero){
          doc.save().fillColor(colors[0]).rect(left,rowY+1,available*scale(value),12).fill().restore();
        }
        if(value==null)write('N/A',left,rowY,available,9,false,muted);
      });
    }else{
      const axisWidth=Math.max(52, ...[0,1,2,3,4].map(i=>{
        doc.font(regularFont).fontSize(8);
        return doc.widthOfString(text(axis(i)))+12;
      }));
      const left=margin+axisWidth, available=width-axisWidth-12;
      const plotHeight=100, base=plotTop+plotHeight;
      for(let tick=0;tick<=4;tick++){
        const tickY=base-tick/4*plotHeight;
        line(left,tickY,left+available,tickY);
        write(axis(tick),margin,tickY-4,axisWidth-8,8,false,muted);
      }
      const slot=available/values.length;
      const xAt=i=>left+slot*(i+0.5);
      config.columns.forEach((column,series)=>{
        let previous=null;
        values.forEach((row,i)=>{
          const value=row[series];
          if(value==null){previous=null;return;}
          const x=xAt(i), v=scale(value)*plotHeight;
          if(config.type==='line'){
            if(previous)line(previous.x,previous.y,x,base-v,colors[series]);
            doc.save().fillColor(colors[series]).circle(x,base-v,2).fill().restore();
            previous={x,y:base-v};
          }else{
            const stacked=config.type==='stacked';
            const prior=stacked?row.slice(0,series).reduce((sum,n)=>sum+(n??zero),zero):zero;
            const barWidth=slot*0.7/(stacked?1:config.columns.length);
            if(v>0)doc.save().fillColor(colors[series]).rect(
              left+slot*i+slot*0.15+(stacked?0:series*barWidth),
              base-v-scale(prior)*plotHeight,barWidth,v
            ).fill().restore();
          }
        });
      });
      const stride=Math.max(1,Math.ceil(values.length/12));
      values.forEach((_,i)=>{
        if(i%stride!==0 && i!==values.length-1)return;
        const raw=String(section.rows[i][0]);
        const caption=/^\d{4}-\d{2}-\d{2}$/.test(raw)?raw.slice(8):raw;
        write(caption,xAt(i)-slot/2,base+7,slot,8,false,muted);
      });
    }
    y=plotTop+height+8;
    if(maximum===zero)paragraph('No positive values in this reporting scope. N/A indicates unavailable measurements.');
  }

  function table(section,afterChart=false){

    if(section.columns.some(column=>column.format==='decimal-2')){
      section={...section,rows:section.rows.map(row=>row.map((value,i)=>
        value!=null && section.columns[i].format==='decimal-2'
          ?new Intl.NumberFormat('en-PH',{maximumFractionDigits:2}).format(value):value))};
    }

    if(section.layout==='series-grid'){
      if(section.columns.length!==2)throw Error('Invalid series grid');
      const rows=[];
      for(let offset=0;offset<section.rows.length;offset+=3){
        rows.push(Array.from({length:3},(_,i)=>section.rows[offset+i]??[null,null]).flat());
      }
      section={...section,columns:Array.from({length:3},()=>section.columns).flat(),rows};
    }
    if(section.layout==='summary-grid'){
      if(section.columns.length!==2)throw Error('Invalid summary grid');
      const rows=[];
      for(let offset=0;offset<section.rows.length;offset+=3)
        rows.push(Array.from({length:3},(_,i)=>section.rows[offset+i]??['','']).flat());
      section={...section,columns:Array.from({length:3},()=>section.columns).flat(),rows};
    }

    if(!Array.isArray(section.columns) ||
       !section.columns.length ||
       !Array.isArray(section.rows))
      throw Error("Invalid report table");

    const weights=section.columns.map(c=>{
      const weight=c.weight??1;

      if(!Number.isFinite(weight)||weight<=0)
        throw Error("Invalid column width");

      return weight;
    });

    // Reserve measured widths for currency cells explicitly marked noWrap.
    // Remaining columns share the available space using their existing weights.
    // Text / identifiers can still wrap; fonts and record contents never shrink.
    const minima=section.columns.map((column,i)=>{
      if(!column.noWrap)return 28;
      doc.font(regularFont).fontSize(9);
      return Math.max(28,...section.rows.map(row=>doc.widthOfString(text(row[i]))+14));
    });
    if(minima.reduce((n,value)=>n+value,0)>width)
      throw Error('Report table cannot fit readable columns');
    const widths=Array(weights.length).fill(null);
    let available=width, remainingWeight=weights.reduce((a,b)=>a+b,0);
    for(;;){
      const constrained=weights.map((weight,i)=>i).filter(i=>widths[i]===null && minima[i]>available*weights[i]/remainingWeight);
      if(!constrained.length)break;
      for(const i of constrained){widths[i]=minima[i];available-=minima[i];remainingWeight-=weights[i];}
    }
    for(let i=0;i<widths.length;i++)if(widths[i]===null)widths[i]=available*weights[i]/remainingWeight;
    const labels=section.columns.map(c=>c.label);
    const alignments=section.columns.map((column,i)=>column.align??(
      section.rows.some(row=>row[i]!=null && row[i]!=='N/A') &&
      section.rows.every(row=>row[i]==null || row[i]==='N/A' || typeof row[i]==='number' ||
        /^-?[\u20B1]?[\d,]+(?:\.\d+)?%?$/.test(String(row[i])))?'right':'left'));

    for(const row of section.rows){
      if(!Array.isArray(row)||row.length!==labels.length)
        throw Error("Report row does not match table columns");
    }

    function rowHeight(values,header=false){
      return Math.max(
        25,
        ...values.map((value,i)=>
          measure(value,widths[i]-14,9,header)+14
        )
      );
    }

    function drawRow(values,h,header=false,index=0){
      const fill=header?navy:
        index%2===0?"#FFFFFF":"#F8FAFC";

      doc.save().fillColor(fill)
        .rect(margin,y,width,h).fill().restore();

      let x=margin;

      values.forEach((value,i)=>{
        write(
          value,x+7,y+7,widths[i]-14,
          9,header,header?"#FFFFFF":"#334155",alignments[i]
        );

        x+=widths[i];
      });

      line(margin,y+h,margin+width,y+h);
      y+=h;
    }

    if(!section.rows.length){

      const message="No records for this reporting scope.";

      ensure(
        measure(section.title,width,13,true)+12+
        measure(message,width,9)+12
      );

      heading(section.title);
      paragraph(message);

      return;
    }

    const headerHeight=rowHeight(labels,true);
    const firstHeight=section.rows.length
      ?rowHeight(section.rows[0]):35;

    if(section.keepTogether){
      const fullHeight=measure(section.title,width,13,true)+12+headerHeight+
        section.rows.reduce((total,row)=>total+rowHeight(row),0)+(section.layout==='summary-grid'?10:18);
      const freshStart=report.compact?121:(report.generatedBy?186:171);
      if(fullHeight<=bottom-freshStart)ensure(fullHeight);
    }

    if(afterChart && y+headerHeight+firstHeight<=bottom){
      // The chart heading already names this data; avoid a duplicate heading.
    }else{
      ensure(measure(section.title,width,13,true)+12+headerHeight+firstHeight);
      heading(section.title);
    }

    drawRow(labels,headerHeight,true);



    section.rows.forEach((row,index)=>{

      const h=rowHeight(row);

      if(y+h>bottom){
        newPage();

        heading(section.title+" (continued)");

        ensure(headerHeight+h);
        drawRow(labels,headerHeight,true);
      }

      if(y+h>bottom)
        throw Error("A report row exceeds page height");

      drawRow(row,h,false,index);
    });

    y+=section.layout==='summary-grid'?10:18;
  }

  try{

    newPage();

    for(const section of report.sections){
      if(section.kind==="table"){
        if(section.chart==="donut")donut(section);
        else {
          if(section.chart)plot(section);
          table(section,Boolean(section.chart));
        }
      }else if(section.kind==="note"){
        paragraph(section.text);
      }else{
        throw Error("Unknown report section type");
      }
    }

    const pages=doc.bufferedPageRange();

    for(let i=0;i<pages.count;i++){
      doc.switchToPage(pages.start+i);

      const footer=doc.page.height-42;

      line(margin,footer-7,
        doc.page.width-margin,footer-7);

      doc.font(regularFont).fontSize(9)
        .fillColor(muted)
        .text("ENTER-FLOW | Confidential",
          margin,footer,{lineBreak:false});

      const pageText="Page "+(i+1)+" of "+pages.count;
      const pageWidth=doc.widthOfString(pageText);

      doc.text(
        pageText,
        doc.page.width-margin-pageWidth,
        footer,
        {lineBreak:false}
      );
    }

    doc.end();

  }catch(error){
    result.catch(()=>{});
    doc.destroy();
    throw error;
  }

  return result;
}
