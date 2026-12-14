/* Browser/C boundary. The C engine owns transaction parsing and aggregation;
   this adapter marshals UTF-8, signed cents and calendar dates across Wasm. */
'use strict';
async function createBudget(bytes) {
  let c, current, summary, names;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const str = p => {
    const mem = new Uint8Array(c.memory.buffer), stop = mem.indexOf(0, p);
    if (stop < 0) throw Error('Invalid text returned by C engine.');
    return dec.decode(mem.subarray(p, stop));
  };
  const monthKey = m => m ? String(m).slice(0,4)+'-'+String(m).slice(4,6) : null;
  const iso = d => d ? monthKey(Math.trunc(d/100))+'-'+String(d).slice(-2) : null;
  const imports = {
    budget: {
      entry(desc,key,raw,cents,day) {
        current.entries.push({date:iso(day),key:str(key),description:str(desc),cents,source:current.source,raw:str(raw)});
      },
      report_entry(desc,key,raw,cents,day,source) {
        current.report=true;
        const saved=p=>str(p).replace(/^'(?=[=+@\-\t\r'])/,'');
        current.entries.push({date:iso(day),key:saved(key),description:saved(desc),raw:saved(raw),cents,source:source?saved(source):current.source});
      },
      bank_detected(){current.detectedBank=true;},
      period(label,day) { current.period={label:str(label),end:iso(day)}; },
      month(m,count,total) { summary.months.set(monthKey(m), {count,total}); },
      group(id,count,total,trend,datedCents,ptr) {
        const changes=Array.from(new BigInt64Array(c.memory.buffer,ptr,summary.trendMonths.length),Number);
        if(summary.noComparison)trend=null;
        summary.groups.push({...names[id],count,total,trend,changes,datedCents}); summary.total+=total;
      }
    },
    wasi_snapshot_preview1: { random_get(ptr,n) {
      for(let i=0;i<n;i+=65536) crypto.getRandomValues(new Uint8Array(c.memory.buffer,ptr+i,Math.min(65536,n-i)));
      return 0;
    }}
  };
  const result=await WebAssembly.instantiate(bytes,imports);
  c=(result.instance||result).exports;c._initialize();
  function alloc(n) {const p=c.allocate(n);if(!p)throw Error('Not enough memory to process the statement.');return p;}
  function parse(kind,text,source,opts) {
    if(text.includes('\0')) throw Error('Input contains a NUL byte. Save text as UTF-8 and retry.');
    const data=enc.encode(text), p=alloc(data.length+1);
    current={entries:[],source,period:null};
    try {
      const mem=new Uint8Array(c.memory.buffer);mem.set(data,p);mem[p+data.length]=0;
      const rc=kind==='parse_pdf'?c.parse_pdf(p,opts.year,+opts.charges,+opts.prefix,+!!opts.bank,+!!opts.card):kind==='period'?(c.pdf_period(p,opts.year),0):c.parse_csv(p,opts.year,+opts.charges,opts.bank?1:opts.autoBank?2:0,opts.end||0);
      if(rc)throw Error(rc===-2?'CSV has an unclosed quoted field.':'Not enough memory to read this file.');
      return current;
    } finally {c.release(p);current=null;}
  }
  function aggregate(rows,latest) {
    const months=[...new Set(rows.filter(e=>e.date).map(e=>e.date.slice(0,7)))].sort();
    const monthCount=months.length;
    const single=new Set(rows.map(e=>e.file??e.source)).size<=1;
    const window=[];
    if(!single&&monthCount){
      let [year,month]=months.at(-1).split('-').map(Number);
      for(let i=0;i<6;i++){
        const label=year+'-'+String(month).padStart(2,'0');
        if(label<months[0])break;
        window.unshift(label);
        if(--month===0){year--;month=12;}
      }
    }
    const undated=new Set(rows.filter(e=>!e.date).map(e=>e.key));
    rows=rows.filter(e=>e.key!=='');
    const ids=new Map();names=[];summary={groups:[],trendMonths:window.slice(1),noComparison:!single&&window.length<2,months:new Map(),latest:latest||null,total:0};
    const p=alloc(rows.length*24);
    try {
      const view=new DataView(c.memory.buffer);rows.forEach((e,i)=>{
        if(!ids.has(e.key)){ids.set(e.key,names.length);names.push({key:e.key,description:e.description,sources:new Set()});}
        const id=ids.get(e.key);names[id].sources.add(e.source);
        const offset=p+i*24, date=e.date?Number(e.date.replaceAll('-','')):0;
        view.setInt32(offset,id,true);view.setInt32(offset+4,date,true);
        view.setInt32(offset+8,window.indexOf(e.date?.slice(0,7)),true);
        view.setBigInt64(offset+16,BigInt(e.cents),true);
      });
      const rc=c.summarize(p,rows.length,window.length);
      if(rc)throw Error('Combined amounts exceed the supported cent range.');
      if(!latest) for(const m of summary.months.keys())summary.latest=m;
      for(const g of summary.groups)g.monthlyAverage=!monthCount||undated.has(g.key)&&g.datedCents===0?null:g.datedCents/monthCount;
      summary.groups.sort((a,b)=>Math.abs(b.total)-Math.abs(a.total));
      return summary;
    } finally {c.release(p);summary=null;names=null;}
  }
  // Spending excludes blank group keys (income), just as the dashboard does.
  function recoverSpending(bank,readRegular,bankColumns){
    if(bank.report||bank.entries.some(e=>e.key!==''&&e.cents>0))return bank;
    const regular=readRegular();
    if((bankColumns&&bank.entries.some(e=>e.key===''&&e.cents<0))||!regular.entries.some(e=>e.key!==''&&e.cents>0))return bank;
    return {...regular,regularFallback:true,detectedBank:false};
  }
  function bankMode(text,opts){
    if(!opts.bank&&!opts.autoBank)return false;
    // A card's payment instructions can mention deposits or withdrawals.
    // Require evidence in the table or at the start of a dated transaction.
    const marker=/\b(?:deposits?|withdraw(?:als?|ls?|s)?)\b/i;
    const dated=/^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|[a-z]{3,9}\.?[ -]*\d{1,2}(?:\s+\d{4})?|\d{1,2}[ -]*[a-z]{3,9})(?:\s+|$)/i;
    const lines=text.split(/[\r\n]+/).map(line=>line.replace(/[,"|]/g,' ').trim().replace(/\s+/g,' '));
    return lines.some((line,i)=>{
      if(!marker.test(line))return false;
      if(dated.test(line))return /^(?:ach |direct )?(?:deposits?|withdraw(?:als?|ls?|s)?)\b/i.test(line.replace(dated,''));
      const heading=/^(?:(?:posting|post|transaction|effective|activity|value|posted|trans) )?(?:date|description|details|transactions?)\b/i;
      if(heading.test(line)&&!/(?:\b(?:payment|due|you|your|will|may|account|funds|interest)\b|[.!?]$)/i.test(line))return true;
      if(/^(?:deposits?|withdrawals?)(?: (?:debits?|credits?|withdrawals?|deposits?|amount|balance|date|description))*$/i.test(line))
        return [line,lines[i-1],lines[i+1]].some(v=>v&&/\b(?:date|description|transactions?)\b/i.test(v));
      return false;
    });
  }
  function cardHeader(text){
    // A wrapped header may have neighboring column names on each line.
    return /^[ \t]*card(?:[ \t]+|[^\n]*\n[ \t]*)ending(?:[ \t]+|[^\n]*\n[ \t]*)in\b/im.test(text);
  }
  function pdfPages(pages,source,opts){
    const text=pages.map(pdfTextLines).join('\n');
    return parsePdfText(text,source,opts,cardHeader(text),pages);
  }
  function parsePdfText(text,source,opts,card=cardHeader(text),pages=null){
    const bank=!card&&bankMode(text,opts);
    const regular=()=>parse('parse_pdf',text,source,{...opts,card,bank:false,autoBank:false});
    const table=bank&&pages?bankTableInput(pages):null;
    let result;
    if(table){
      const period=parse('period',text,source,opts).period;
      result=parse('parse_csv',table.csv,source,{...opts,bank:true,end:period?Number(period.end.replaceAll('-','')):0});
      result.period=period;
    }else result=bank?parse('parse_pdf',text,source,{...opts,bank:true}):regular();
    if(bank)result=recoverSpending(result,regular,table?.bankColumns);
    return {...result,detectedBank:bank&&!result.regularFallback,hasText:!!text.trim()};
  }
  function csvFile(text,source,opts) {
    const bank=!/^\s*"?card\s+ending\s+in\b/im.test(text)&&bankMode(text,opts);
    let r=parse('parse_csv',text,source,{...opts,bank,autoBank:false});
    if(bank&&!r.report&&!r.entries.some(e=>e.key!==''&&e.cents>0)){
      const bankColumns=text.split(/\r\n|[\r\n]/).some(line=>{
        const cells=line.split(',').map(v=>v.trim().replace(/^"|"$/g,'').trim());
        return cells.some(v=>/^(?:(?:transaction|posting|post) )?date$|^(?:description|details|transactions?)$/i.test(v))&&clearBankColumns(cells);
      });
      r=recoverSpending(r,()=>parse('parse_csv',text,source,{...opts,bank:false,autoBank:false}),bankColumns);
    }
    return {...r,detectedBank:bank&&!r.report&&!r.regularFallback};
  }
  function statementRows(result,file) {
    const kind=result.report?'report':result.detectedBank?'bank':/\.pdf$/i.test(file.name)?'pdf':'other';
    return result.entries.map(row=>({...row,file,kind}));
  }
  function review(rows,override){
    // The upload itself is the key: two distinct PDFs may share a filename.
    const targets=new Map(),pdfTotals=new Map(),bankAmounts=new Map();
    if(override){
      for(const row of rows)if(row.kind==='pdf'&&row.date){
        const ym=Number(row.date.slice(0,7).replace('-',''));
        if(ym>(targets.get(row.file)||0))targets.set(row.file,ym);
      }
      for(const [file,ym] of targets)targets.set(file,c.next_month(ym));
    }
    const entries=rows.map(row=>{
      const target=targets.get(row.file);
      const entry=target?{...row,date:iso(c.in_month(row.date?Number(row.date.replaceAll('-','')):0,target))}:row;
      if(entry.kind==='pdf'&&entry.date){
        if(!pdfTotals.has(entry.file))pdfTotals.set(entry.file,new Map());
        const month=entry.date.slice(0,7), totals=pdfTotals.get(entry.file);
        totals.set(month,(totals.get(month)||0)+entry.cents);
      }else if(entry.kind==='bank'){
        if(!bankAmounts.has(entry.cents))bankAmounts.set(entry.cents,[]);
        bankAmounts.get(entry.cents).push(entry);
      }
      return entry;
    });
    const matches=[];
    for(const [file,totals] of pdfTotals)for(const [month,cents] of totals){
      const payments=bankAmounts.get(cents);
      if(payments)matches.push({file,month,cents,payments});
    }
    return {entries,targets,matches,hasPDF:pdfTotals.size>0,hasBank:bankAmounts.size>0};
  }
  return {statementRows,review,csvFile,pdfPages,detailCsv,csvRows:(t,s,o)=>csvFile(t,s,o).entries,pdfRows:parsePdfText,aggregate,pdfTextLines,csvCell};
}
/* Keep each glyph run's X position so an empty debit/credit cell stays empty. */
function pageRows(items) {
 const rows=[];
 const sorted=items.filter(i=>i.transform&&i.str?.trim()).slice().sort((a,b)=>b.transform[5]-a.transform[5]||a.transform[4]-b.transform[4]);
 for(const i of sorted){const y=i.transform[5];let row=rows.at(-1);if(!row||Math.abs(row.y-y)>3){row={y,items:[]};rows.push(row);}row.items.push(i);}
 return rows.map(r=>r.items.sort((a,b)=>a.transform[4]-b.transform[4]));
}
function lineOf(items){let line='',right=null;for(const i of items){const x=i.transform[4];line+=(line&&right!==null&&x-right>1.5&&!/\s$/.test(line)&&!/^\s/.test(i.str)?' ':'')+i.str;right=x+(i.width||0);}return line.trim();}
function pdfTextLines(items){return pageRows(items).map(lineOf).join('\n');}
function clearBankColumns(labels){
 const has=re=>labels.some(v=>re.test(v));
 const explicit=has(/^(?:deposits?|withdraw(?:als?)?|withdrawls?|money (?:in|out))(?: amount)?$/i);
 const debit=has(/^debits?(?: amount)?$/i),credit=has(/^credits?(?: amount)?$/i);
 return explicit||(debit&&credit)||((debit||credit)&&has(/^(?:running |available |ending )?balance$/i));
}
function tableHeader(row) {
 const cols=[];
 for(const i of row){
  const re=/\b(transaction\s+date|post(?:ing)?\s+date|date|transaction\s+(?:details|description)|description|details|transactions?|withdraw(?:als?)?|debits?|money\s+out|deposits?|credits?|money\s+in|(?:running\s+)?balance)\b/gi;
  for(const match of i.str.matchAll(re)){
   const name=match[0].toLowerCase();
   const kind=name.includes('date')?'date':/withdraw|debit|money\s+out/.test(name)?'out':/deposit|credit|money\s+in/.test(name)?'in':name.includes('balance')?'balance':'desc';
   const x=i.transform[4]+(i.width||0)*(match.index+match[0].length/2)/i.str.length;
   if(!cols.some(c=>c.kind===kind))cols.push({kind,x,label:name});
  }
 }
 const has=k=>cols.some(c=>c.kind===k);
 return has('date')&&(has('in')||has('out'))?cols.sort((a,b)=>a.x-b.x):null;
}
function bankTableInput(pages){
 const rows=pages.flatMap(pageRows);
 const headers=rows.map(tableHeader);
 if(!headers.some(Boolean))return null;
 const data=[['Date','Description','Withdrawal','Deposit','Raw']];
 let cols=null;
 for(let n=0;n<rows.length;n++){
  const row=rows[n];
  if(headers[n]){cols=headers[n];continue;}if(!cols)continue;
  const raw=lineOf(row), values={date:[],desc:[],out:[],in:[],balance:[]};
  // The first field is the date; retain remaining description runs until a money column.
  const monetary=cols.filter(c=>['out','in','balance'].includes(c.kind));
  const firstMoney=monetary[0], before=cols.filter(c=>c.x<firstMoney.x).at(-1);
  const start=before?(firstMoney.x+before.x)/2:firstMoney.x-30;
  for(const i of row){
   const mid=i.transform[4]+(i.width||0)/2;
   if(mid<start || !/^[\s$()+,.\d\-–]+$/.test(i.str)){values.desc.push(i);continue;}
   const nearest=monetary.reduce((a,c)=>Math.abs(mid-c.x)<Math.abs(mid-a.x)?c:a);
   values[nearest.kind].push(i);
  }
  const prefix=lineOf(values.desc);
  const m=prefix.match(/^\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s*[/-]\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?|[A-Za-z]{3,9}\.?[ -]*\d{1,2}(?:,?\s+\d{4})?|\d{1,2}[ -]*[A-Za-z]{3,9}\.?(?:,?\s+\d{4})?)(?=\s|$)\s*(.*)$/);
  if(m)data.push([m[1],m[2],lineOf(values.out),lineOf(values.in),raw]);
 }
 const csv=data.map(r=>r.map(v=>'"'+v.replace(/"/g,'""')+'"').join(',')).join('\n');
 return {csv,bankColumns:headers.some(cols=>cols&&clearBankColumns(cols.map(c=>c.label)))};
}
function detailCsv(entries){
 const header='Date,Source file,Group key,Description,Amount,Raw';
 const rows=entries.map(e=>[csvCell(e.date),csvCell(e.source),csvCell(e.key),csvCell(e.description),(e.cents/100).toFixed(2),csvCell(e.raw)].join(','));
 return [header,...rows].join('\r\n');
}
function csvCell(v){let s=String(v??'');if(/^[=+@\-\t\r']/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}

if(typeof module!=='undefined')module.exports=createBudget;
