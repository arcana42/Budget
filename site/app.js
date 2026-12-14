'use strict';
(async function start(){
const response=await fetch(new URL('budget.wasm',document.baseURI));
if(!response.ok)throw Error('Could not load the compiled C module.');
const B=await createBudget(await response.arrayBuffer());
const $=id=>document.getElementById(id),colors=['#2563eb','#4f8fff','#7cb4ff','#1747a8','#9ccaff','#667de1','#adb8ff','#317bba','#82a4cc','#526988','#c6ddff'];

let originals=[],overrideApplied=false,files=[],entries=[],period=null,stats=B.aggregate([]),tab='summary',busy=false;
const fmt=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function status(s){$('status').textContent=s;}
function fileList(){const box=$('fileList');box.replaceChildren();files.forEach((f,i)=>{const row=el('div',undefined,'file');row.append(el('span',f.name));const b=el('button','×');b.setAttribute('aria-label','Remove '+f.name);b.disabled=busy;b.onclick=()=>{files.splice(i,1);fileList();status('File list changed. Analyze again to update results.');};row.append(b);box.append(row);});}
function add(list){for(const f of list){if(!/\.(csv|pdf)$/i.test(f.name)){status('Please select CSV or PDF files.');continue;}if(!files.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified))files.push(f);}fileList();}
$('files').onchange=e=>{add(e.target.files);e.target.value='';};$('drop').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('files').click();}};for(const event of ['dragover','dragleave','drop'])$('drop').addEventListener(event,e=>{e.preventDefault();$('drop').classList.toggle('drag',event==='dragover');if(event==='drop'&&!busy)add(e.dataTransfer.files);});
async function pdfFile(f,opts){if(!window.pdfjsLib)throw Error('PDF reader could not load.');pdfjsLib.GlobalWorkerOptions.workerSrc='assets/pdf.worker.min.js';const pdf=await pdfjsLib.getDocument({data:new Uint8Array(await f.arrayBuffer()),isEvalSupported:false}).promise;const pages=[];try{for(let p=1;p<=pdf.numPages;p++){const page=await pdf.getPage(p),content=await page.getTextContent();pages.push(content.items);}}finally{await pdf.destroy();}return B.pdfPages(pages,f.name,opts);}
function lock(v){busy=v;for(const id of ['compute','clear','bank','override','files'])$(id).disabled=v;$('compute').textContent=v?'Analyzing…':'Analyze statements';fileList();}
$('compute').onclick=async()=>{
 if(!files.length){status('Add one or more CSV/PDF files first.');return;}
 const selected=[...files],next=[],warnings=[],notices=[];
 const opts={charges:true,prefix:true,year:new Date().getFullYear(),bank:$('bank').checked};
 let best=null;
 lock(true);
 try{
   for(const f of selected){
     status('Reading '+f.name+'…');
     try{
       const result=/\.pdf$/i.test(f.name)?await pdfFile(f,opts):B.csvFile(await f.text(),f.name,opts);
       if(result.hasText===false){warnings.push(f.name+': no extractable text was found. If this is an image-only scan, OCR is needed.');continue;}
       if(result.regularFallback)notices.push(f.name+': used the regular parser because bank mode found no spending.');
       if(result.period&&(!best||result.period.end>best.end))best=result.period;
       for(const row of B.statementRows(result,f))next.push(row);
       if(!result.entries.length)warnings.push(f.name+': no transaction rows matched the date/amount filters. PDF transaction rows must start with a date and include a two-decimal amount.');
     }catch(e){warnings.push(f.name+': '+e.message);}
   }
   originals=next;period=best;applyOptions();
   status([entries.length+' transactions from '+selected.length+' selected files.',...notices,...(warnings.length?['Some files need attention:',...warnings]:[])].join('\n'));
 }catch(e){status('Analysis failed: '+e.message);}finally{lock(false);}
};
function applyOptions(){
 const reviewed=B.review(originals,$('override').checked);
 entries=reviewed.entries;overrideApplied=reviewed.targets.size>0;
 const list=$('matchList');list.replaceChildren();
 const message=$('matchStatus');
 message.hidden=reviewed.matches.length>0;
 message.textContent=message.hidden?'':!reviewed.hasBank||!reviewed.hasPDF?'Add a dated card PDF and a bank statement to compare amounts.':'No bank transaction matches a PDF monthly total.';
 if(reviewed.matches.length){
   const matched=new Set();
   for(const {payments} of reviewed.matches)for(const payment of payments)matched.add(payment);
   const items=el('ul');
   for(const row of matched){
     const item=el('li');
     item.append(el('strong',row.description),el('span',fmt(row.cents)+' · '+(row.date||'Undated')+' · '+row.source));
     items.append(item);
   }
   list.append(items);
 }
 render();
}
$('override').onchange=applyOptions;
function render(){stats=B.aggregate(entries,overrideApplied?null:period?.end.slice(0,7));$('total').textContent=fmt(stats.total);$('counts').textContent=entries.length+' transactions · '+stats.groups.length+' groups';const latest=stats.months.get(stats.latest);$('monthTotal').textContent=fmt(latest?.total||0);$('monthLabel').textContent=stats.latest?stats.latest+' · '+(latest?.count||0)+' transactions':'No dated transactions';const dated=[...stats.months.values()];$('avg').textContent=fmt(dated.length?dated.reduce((a,b)=>a+b.total,0)/dated.length:0);$('avgLabel').textContent=dated.length?dated.length+' months · '+(dated.reduce((a,b)=>a+b.count,0)/dated.length).toFixed(2)+' transactions / month':'Across months with transactions';$('export').disabled=!entries.length;drawChart();drawMonths();table();}
function drawChart(){
 const groups=stats.groups.filter(g=>g.total>0),list=groups.slice(0,10);
 if(groups.length>10)list.push({key:'OTHER',total:groups.slice(10).reduce((a,g)=>a+g.total,0),other:true});
 const total=list.reduce((a,g)=>a+g.total,0),stops=[];let angle=0;
 const legend=$('legend');legend.replaceChildren();
 if(list.length){
   const table=el('table'),head=table.createTHead().insertRow();
   for(const name of ['Merchant','Share','Avg / month'])head.append(el('th',name));
   const body=table.createTBody();
   list.forEach((g,i)=>{
     const pct=g.total/total*100;stops.push(colors[i]+' '+angle+'% '+(angle+pct)+'%');angle+=pct;
     const row=body.insertRow(),label=row.insertCell(),swatch=el('span',undefined,'swatch');
     swatch.style.background=colors[i];label.append(swatch,document.createTextNode(g.key));
     row.insertCell().textContent=pct.toFixed(1)+'%';
     row.insertCell().textContent=g.other||g.monthlyAverage==null?'—':fmt(g.monthlyAverage);
     row.title=fmt(g.total)+' total';
   });
   legend.append(table);
 }
 $('donut').style.background=total?'conic-gradient('+stops.join(',')+')':'#1e2d47';
 $('donutText').textContent=total?fmt(total)+'\npositive totals':'No data';
}
function drawMonths(){$('monthly').replaceChildren();const sorted=[...stats.months].sort(([a],[b])=>a.localeCompare(b)),max=Math.max(1,...sorted.map(([,v])=>Math.abs(v.total)));for(const [m,v]of sorted){const row=el('div',undefined,'barrow'),labels=el('div',undefined,'barlabels'),bar=el('div',undefined,'bar'),fill=el('div');labels.append(el('span',m),el('span',fmt(v.total)));fill.style.width=Math.abs(v.total)/max*100+'%';if(v.total<0)fill.style.background='#a6a1e8';bar.append(fill);row.append(labels,bar);$('monthly').append(row);}if(!sorted.length)$('monthly').append(el('p','No dated transactions yet.','muted'));}
const delta=value=>value==null?'—':(value>0?'+':'')+fmt(value);
function table(){
 const query=$('search').value.toUpperCase(),summary=tab==='summary';
 const months=stats.trendMonths;
 const labels=months.map(m=>new Date(m+'-01T00:00:00Z').toLocaleDateString('en-US',{month:'short',year:'2-digit',timeZone:'UTC'}));
 const titles=summary?['Group',...labels.map(label=>'Δ '+label),'Trend','Count','Total']:['Date','Group','Description','Amount','Source'];
 const help=$('trendHelp');help.hidden=!summary;
 help.textContent=months.length?'Each Δ compares that month’s spending with the previous month. Trend averages the changes shown, including zeros.':stats.noComparison?'Trend needs two different months of dated transactions.':'Trend is $0.00 for a single statement.';
 const header=el('tr');
 function cls(i){
   if(!summary)return i===3?'num':i===2?'desc':'';
   return i===0?'':i===months.length+1?'num trend':'num';
 }
 titles.forEach((title,i)=>header.append(el('th',title,cls(i))));
 $('thead').replaceChildren(header);$('tbody').replaceChildren();
 const list=summary?stats.groups.filter(g=>g.key.toUpperCase().includes(query)):entries.filter(e=>(e.key+' '+e.description+' '+e.source).toUpperCase().includes(query));
 for(const g of list){
   const row=el('tr'),cells=summary?[g.key,...g.changes.map(delta),delta(g.trend),g.count,fmt(g.total)]:[g.date||'—',g.key,g.description,fmt(g.cents),g.source];
   cells.forEach((v,i)=>row.append(el('td',String(v),cls(i))));$('tbody').append(row);
 }
 if(!list.length){
   const row=el('tr'),cell=el('td',entries.length?'No matching rows.':'Your transactions will appear here.');
   cell.colSpan=titles.length;row.append(cell);$('tbody').append(row);
 }
}
$('search').oninput=table;for(const [id,t]of [['summaryTab','summary'],['detailTab','detail']])$(id).onclick=()=>{tab=t;$('summaryTab').classList.toggle('active',t==='summary');$('detailTab').classList.toggle('active',t==='detail');table();};
$('bank').onchange=()=>{if(files.length)status('Click Analyze statements to apply the statement type.');};
$('clear').onclick=()=>{files=[];originals=[];period=null;$('override').checked=false;fileList();applyOptions();status('Session cleared. Add statements to begin again.');};
$('export').onclick=()=>{const blob=new Blob([B.detailCsv(entries)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='budget_report_'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};render();

})().catch(error=>{
 document.getElementById('status').textContent='Unable to start the dashboard: '+error.message+' Serve this folder over HTTP or HTTPS.';
 document.getElementById('compute').disabled=true;
});
