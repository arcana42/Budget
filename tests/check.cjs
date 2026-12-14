const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const at=p=>path.resolve(__dirname,'../site',p);
globalThis.crypto??=require('node:crypto').webcrypto;
(async()=>{
 const B=await require(at('bridge.js'))(fs.readFileSync(at('budget.wasm')));
 const opts={charges:true,prefix:true,year:2026,bank:true};
 const csv=B.csvRows('\ufeffDate,Description,Amount\r\n2026-01-03,"09/09 09/10 SQ *POKE BROS","1,234.56"\r\n2026-02-03,WITHDRAWAL ACH AMAZON MKTPL*W4,-10.25\r\n2026-02-03,Deposit,99.99\r\n2026-02-03,Credit,-8.33','sample.csv',opts);
 assert.deepEqual(csv.map(x=>[x.key,x.cents,x.date]),[['POKE',123456,'2026-01-03'],['AMAZON',1025,'2026-02-03']]);
 assert.equal(B.csvRows('02/03/26,AUG 09 MARKET,12.34','generic.csv',opts)[0].key,'MARKET');
 assert.equal(B.csvRows('Description,Amount\n"Market, north\navenue",(3.56)','sample.csv',{...opts,charges:false})[0].cents,-356);
 assert.throws(()=>B.csvRows('Description,Amount\n"broken','x',opts),/unclosed/);
 const pdf=B.pdfRows('12/13/25-01/12/26\nDec 31 WITHDRAWAL ACH AMAZON -12.34 114.00\nJan 02 01/03 SQ *POKE BROS 20.00\nJan 03 beginning balance 500.00\nJan 06 5 Main Street 54321 25.00\nJan 07 Customer service 5.00','sample.pdf',opts);
 assert.deepEqual(pdf.entries.map(x=>[x.key,x.cents,x.date]),[['AMAZON',1234,'2025-12-31'],['POKE',2000,'2026-01-02']]);
 assert.deepEqual(B.pdfRows('Feb 01 WITHDRAWAL ACH MARKET -5.00','bank.pdf',{...opts,bank:false}).entries,[]);
 assert.equal(B.csvRows('Description,Amount\nACH MARKET,5.00','card.csv',{...opts,bank:false})[0].key,'ACH');
 assert.equal(B.csvRows('Description,Amount\nACH MARKET,5.00','bank.csv',opts)[0].key,'ACH');
 assert.equal(pdf.period.end,'2026-01-12');
 const a=B.aggregate(csv.concat(pdf.entries),'2026-02');
 assert.equal(a.total,127715);assert.equal(a.months.get('2026-01').total,125456);
 assert.deepEqual(a.groups.map(g=>[g.key,g.count,g.changes,g.trend]),[['POKE',2,[125456,-125456],0],['AMAZON',2,[-1234,1025],-104.5]]);
 const txn=(date,cents)=>({date,cents,key:'STORE',description:'Store',source:'test.csv'});
 const series=[40,20,10,10,0,15].map((v,i)=>({...txn('2026-0'+(i+1)+'-01',v*100),source:i+'.pdf'}));
 const six=B.aggregate(series.filter(e=>e.cents));
 assert.deepEqual(six.trendMonths,['2026-02','2026-03','2026-04','2026-05','2026-06']);
 assert.deepEqual(six.groups[0].changes,[-2000,-1000,0,-1000,1500]);
 assert.equal(six.groups[0].trend,-500);
 const single=B.aggregate(series.map(e=>({...e,source:'one.pdf'})));
 assert.deepEqual(single.trendMonths,[]);assert.equal(single.groups[0].trend,0);
 const split=B.aggregate([{...txn('2025-12-15',700),source:'old'},txn('2026-01-01',100),txn('2026-01-02',200)]);
 assert.deepEqual(split.groups[0].changes,[-400]);assert.equal(split.groups[0].trend,-400);
 const long=B.aggregate([...series,txn('2025-12-31',1234)]);
 assert.deepEqual(long.groups[0].changes,six.groups[0].changes);assert.equal(long.groups[0].total,six.groups[0].total+1234);
 assert.equal(B.aggregate([series[0],txn('2026-01-10',700)]).groups[0].trend,null);
 const skip=B.csvRows('Description,Amount\nThe Reiki,1.00\nsp THE yoga,1.00\nTST*THE SHOP,1.00\nSP*123 Store,1.00\nSPARK,1.00\nTHEATER,1.00\nSP: Cafe,1.00','names.csv',opts);
 assert.deepEqual(skip.map(e=>e.key),['REIKI','YOGA','SHOP','STORE','SPARK','THEATER','CAFE']);
 const avg=B.aggregate([txn('2026-01-02',3000),txn('2026-01-03',1000),{...txn('2026-02-03',2000),key:'ELSE'},{...txn('2026-03-03',-3000),key:''}]);
 assert.equal(avg.groups[0].monthlyAverage,4000/3);
 assert.equal(B.aggregate([txn(null,700)]).groups[0].monthlyAverage,null);
 assert.equal(B.aggregate([],null).latest,null);
 assert.equal(B.csvCell('=raw'),'"\'=raw"');
 const pdfjs=require(at('assets/pdf.min.js'));pdfjs.GlobalWorkerOptions.workerSrc=at('assets/pdf.worker.min.js');
 const doc=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(path.join(__dirname,'statement.pdf'))),isEvalSupported:false}).promise;
 try{const page=await doc.getPage(1),t=B.pdfTextLines((await page.getTextContent()).items),r=B.pdfRows(t,'fixture.pdf',opts);assert.deepEqual(r.entries.map(e=>[e.key,e.cents]),[['POKE',1525],['AMAZON',1025]]);}finally{await doc.destroy();}
 const bankCsv='Date,Transaction,Deposits,Balance,Withdrawals\n12/10/25,SQ *POKE BROS,,975.00,25.00\n01/02/26,Payroll,"1,234.56","2,209.56",\n01/03/26,Ending balance,,"2,209.56",\n01/04/26,AMAZON MKTPL*W4,,"2,199.31",10.25';
 const expected=[['2025-12-10','POKE','SQ *POKE BROS',2500],['2026-01-02','','Income',-123456],['2026-01-04','AMAZON','AMAZON MKTPL*W4',1025]];
 const checkBank=rows=>{
   assert.deepEqual(rows.map(e=>[e.date,e.key,e.description,e.cents]),expected);
   const a=B.aggregate(rows);assert.deepEqual([a.total,a.groups.length,a.months.get('2026-01').total],[3525,2,1025]);
   const lines=B.detailCsv(rows).split('\r\n');assert.equal(lines.length,4);
   assert.equal(lines[0],'Date,Source file,Group key,Description,Amount,Raw');
   assert.match(lines[2],/,"","Income",-1234\.56,/);assert.match(rows[1].raw,/Payroll/);
 };
 checkBank(B.csvRows(bankCsv,'table.csv',opts));
 const auto={...opts,bank:false,autoBank:true};
 const detected=B.csvFile(bankCsv,'checking.csv',auto);
 assert.equal(detected.detectedBank,true);checkBank(detected.entries);
 const runs=t=>[[{str:t,width:240,transform:[1,0,0,1,10,100]}]];
 const fallback=B.pdfPages(runs('Feb 01 WITHDRAWAL ACH MARKET -5.00'),'feb.pdf',auto);
 assert.equal(fallback.detectedBank,true);assert.deepEqual(fallback.entries,B.pdfPages(runs('Feb 01 WITHDRAWAL ACH MARKET -5.00'),'feb.pdf',opts).entries);
 assert.ok(!B.pdfPages(runs('Statement date and credit limit'),'notice.pdf',auto).detectedBank);
 // A credit card header can send every purchase into the bank credit column.
 const pos=(str,x,y)=>({str,width:str.length*4,transform:[1,0,0,1,x,y]});
 const fauxCard=[[pos('Date',10,120),pos('Description',80,120),pos('Credit',260,120),
                  pos('Feb 01',10,100),pos('Coffee',80,100),pos('27.65',260,100)]];
 for(const mode of [opts,auto]){
   const fixed=B.pdfPages(fauxCard,'charges.pdf',mode);
   assert.equal(fixed.detectedBank,false);
   assert.equal(B.aggregate(fixed.entries).total,2765);assert.equal(fixed.entries.length,1);
   assert.equal(B.statementRows(fixed,{name:'charges.pdf'},true)[0].kind,'pdf');
   const fixedCsv=B.csvFile('Date,Description,Credit,Amount\n02/01/26,Coffee,27.65,27.65','charges.csv',mode);
   assert.equal(fixedCsv.detectedBank,false);assert.equal(B.aggregate(fixedCsv.entries).total,2765);
   const income=B.csvFile('Date,Description,Deposit,Balance\n02/01/26,Payroll,27.65,1000.00','bank.csv',mode);
   assert.ok(!income.regularFallback);assert.deepEqual(income.entries.map(e=>[e.key,e.cents]),[['',-2765]]);
   const depositPdf=[[...fauxCard[0]]];depositPdf[0][2]=pos('Deposit',260,120);
   const incomePdf=B.pdfPages(depositPdf,'bank.pdf',mode);
   assert.ok(!incomePdf.regularFallback);assert.equal(B.aggregate(incomePdf.entries).total,0);
 }
 assert.ok(!B.pdfPages(fauxCard,'charges.pdf',{...opts,bank:false}).regularFallback);
 const wells=[[pos('Card',10,140),pos('Transaction',75,140),pos('Posting',145,140),
   pos('Ending in',10,130),pos('Date',75,130),pos('Date',145,130),pos('Description',220,130),pos('Amount',360,130),
   pos('0042',10,110),pos('09/30',75,110),pos('10/01',145,110),pos('TST*SABABA',220,110),pos('27.65',360,110),
   pos('0042',10,90),pos('10/02',75,90),pos('10/03',145,90),pos('Online PaYmEnT',220,90),pos('100.00',360,90)]];
 for(const mode of [opts,auto,{...opts,bank:false}]){
   const card=B.pdfPages(wells,'wells.pdf',mode);
   assert.deepEqual(card.entries.map(e=>[e.date,e.key,e.cents]),[['2026-09-30','SABABA',2765]]);
   assert.match(card.entries[0].raw,/^0042 /);
   assert.equal(B.statementRows(card,{name:'wells.pdf'})[0].kind,'pdf');
   const flat=B.pdfRows('Card Ending In Transaction Date Posting Date Description Amount\n****4321 09/30 10/01 Market 13.00\n4321 10/01 10/01 PAYMENT - THANK YOU 13.00','flat.pdf',mode);
   assert.deepEqual(flat.entries.map(e=>e.key),['MARKET']);
   const cc=B.csvFile('Card Ending In,Transaction Date,Posting Date,Description,Amount\n0007,09/30,10/01,Cafe,5.00\n0007,10/02,10/03,Payment received,5.00','wf.csv',mode);
   assert.deepEqual(cc.entries.map(e=>[e.date,e.key]),[['2026-09-30','CAFE']]);
   assert.equal(B.pdfRows('0123 02/01 Shop 7.00','unmarked.pdf',mode).entries.length,0);
   assert.equal(B.pdfRows('02/01 Payment 7.00\n02/02 Prepayment 8.00','card.pdf',mode).entries.length,1);
 }
 assert.equal(B.csvFile('Date,Description,Withdraw\n01/02/26,Card payment,27.65','check.csv',opts).entries[0].cents,2765);
 assert.equal(B.pdfRows('02/01 WITHDRAWAL ACH Card payment -27.65','checking.pdf',opts).entries[0].cents,2765);
 const merchant=B.csvFile('Description,Amount\nTST*SABABA,12.34\nAmazon.com*8742F5SW3,20.00\nSQ *POKE BROS,11.25\nTST*AB12,8.00','card.csv',auto);
 assert.deepEqual(merchant.entries.map(e=>e.key),['SABABA','Amazon.com','POKE','TST']);assert.ok(!merchant.detectedBank);
 const numbered=B.csvFile('Description,Amount\n1234 8AJ2 Cafe,1.00\nAB12 Shop,1.00\nTST*X9 Market,1.00\n456 99,1.00\n987*123 Bakery,1.00','codes.csv',opts);
 assert.deepEqual(numbered.entries.map(e=>e.key),['CAFE','SHOP','MARKET','UNGROUPED','BAKERY']);
 const citi=['Citi Credit Card','Payment due date 10/30/2026','You may withdraw funds from your deposit account.','Sale Date Post Date Description Amount','09/02 09/03 123XYZ CAFE 7.65','09/03 09/04 ONLINE PAYMENT 30.00'];
 const sample=citi.map(t=>runs(t)[0]);
 const checked=B.pdfPages(sample,'citi.pdf',opts),unchecked=B.pdfPages(sample,'citi.pdf',{...opts,bank:false});
 assert.deepEqual(checked.entries,unchecked.entries);
 assert.equal(checked.detectedBank,false);assert.deepEqual(checked.entries.map(e=>[e.key,e.cents]),[['CAFE',765]]);
 assert.equal(B.statementRows(checked,{name:'citi.pdf'})[0].kind,'pdf');
 const edited=[{date:'2026-03-01',key:'Dining Out',description:'TST*SABABA',raw:'=original, row\nline two',source:'my checking.csv',cents:1234},
 {date:null,key:'',description:'Income',raw:'Deposit',source:'Bank.pdf',cents:-2000},
 {date:'2026-03-02',key:'Custom * Key',description:'balance',raw:'quoted "memo"',source:'Card.pdf',cents:999}];
 for(const mode of [auto,opts]){
   const imported=B.csvFile(B.detailCsv(edited),'renamed-report.csv',mode);
   assert.deepEqual(imported.entries,edited);assert.ok(!imported.detectedBank);
 }
 assert.equal(B.csvFile('Date,Description,Amount\n01/01/26,WITHDRAWAL ACH MARKET,-6.00','no-header-bank.csv',auto).detectedBank,true);
 assert.ok(!B.csvFile('Date,Description,Amount\n01/01/26,Refund,-6.00','credit.csv',auto).detectedBank);
 const tableDoc=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(path.join(__dirname,'bank-table.pdf'))),isEvalSupported:false}).promise;
 try{const pages=[];for(let p=1;p<=tableDoc.numPages;p++)pages.push((await(await tableDoc.getPage(p)).getTextContent()).items);
 const result=B.pdfPages(pages,'table.pdf',opts);assert.equal(result.period.end,'2026-01-15');checkBank(result.entries);const automatic=B.pdfPages(pages,'table.pdf',auto);assert.equal(automatic.detectedBank,true);checkBank(automatic.entries);}
 finally{await tableDoc.destroy();}
 // Use different uploads with the same name: statement identity is not its filename.
 const makePDF=(lines,file)=>B.statementRows(B.pdfPages(lines.map(t=>runs(t)[0]),file.name,auto),file,false);
 const summer={name:'statement.pdf'},spring={name:'statement.pdf'},other={name:'other.pdf'};
 const rowsA=makePDF(['Jun 30 Coffee 12.00','Jul 31 Books 18.00'],summer);
 const rowsB=makePDF(['Feb 19 Dinner 10.00','Mar 31 Store 35.00'],spring);
 const rowsC=makePDF(['Jul 14 Food 11.99'],other);
 const bankFile={name:'bank.csv'};
 const bankResult=B.csvFile('Date,Description,Withdrawals,Deposits\n09/05/26,Card payment,30.00,\n09/06/26,Second payment,30.00,\n05/06/26,Transfer,45.00,\n09/07/26,Coffee,12.00,\n09/08/26,Deposit,,11.99\n09/09/26,Near miss,12.01,',bankFile.name,auto);
 const bankRows=B.statementRows(bankResult,bankFile,false);
 const reportFile={name:'report.csv'},saved=B.statementRows(B.csvFile(B.detailCsv(rowsA),reportFile.name,auto),reportFile,false);
 const ordinary={name:'cc.csv'},cardCsvRows=B.statementRows(B.csvFile('Date,Description,Amount\n10/01/26,Shop,45.00',ordinary.name,auto),ordinary,false);
 const batch=[...rowsA,...rowsB,...rowsC,...bankRows,...saved,...cardCsvRows];
 const updated=B.review(batch,true),plain=B.review(batch,false);
 assert.deepEqual(updated.entries.slice(0,5).map(e=>e.date),['2026-08-30','2026-08-31','2026-04-19','2026-04-30','2026-08-14']);
 assert.deepEqual(updated.entries.slice(5),batch.slice(5));
 assert.deepEqual(updated.matches.map(m=>[m.file===summer,m.month,m.cents,m.payments.map(e=>e.description)]),[[true,'2026-08',3000,['Card payment','Second payment']],[false,'2026-04',4500,['Transfer']]]);
 assert.deepEqual(plain.matches.map(m=>[m.month,m.cents]),[['2026-06',1200]]);
 assert.deepEqual(plain.entries,batch);
 assert.deepEqual(B.review(batch,true).entries,updated.entries);
 assert.equal(B.aggregate(batch).total,B.aggregate(updated.entries).total);
 assert.deepEqual(B.csvFile(B.detailCsv(updated.entries),'out.csv',auto).entries.map(e=>e.date),updated.entries.map(e=>e.date));
 assert.equal(B.review(rowsA.concat(rowsB),true).matches.length,0);
 assert.equal(B.review(bankRows,true).matches.length,0);
 const shift=d=>B.review([{...txn(d,100),kind:'pdf',file:summer}],true).entries[0].date;
 assert.equal(shift('2026-12-31'),'2027-01-31');assert.equal(shift('2028-01-31'),'2028-02-29');assert.equal(shift(null),null);
 console.log('PASS: compiled C/Wasm, CSV, PDF extraction, merchant/date rules, monthly totals, trends and export escaping.');
})().catch(e=>{console.error(e);process.exitCode=1;});
