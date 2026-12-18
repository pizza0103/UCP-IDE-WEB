// One-off generator for external-format test CSVs (not project formats). Output dir = argv[2].
import {writeFileSync,mkdirSync} from 'node:fs';
const out=process.argv[2];mkdirSync(out,{recursive:true});const w=(f,t)=>writeFileSync(out+'/'+f,t);
let seed=7;const rnd=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
const h2=n=>n.toString(16).toUpperCase().padStart(2,'0');
const rev8=l=>{let r=0;for(let k=0;k<8;k++){r=(r<<1)|(l&1);l>>=1;}return r;};
const ones=v=>{let c=0;for(v>>>=0;v;v>>>=1)c+=v&1;return c;};
// 1) CAN: SavvyCAN/GVRET-style ECU log (car powertrain), byte columns
{let t=1000000;const rows=['Time Stamp,ID,Extended,Dir,Bus,LEN,D1,D2,D3,D4,D5,D6,D7,D8'];
 for(let i=0;i<400;i++){const kind=i%4;t+=2500+Math.floor(rnd()*200);
  let id,ext='false',b;
  if(kind===0){id='0C9';const rpm=Math.round((800+i*10)*4);b=[0,0,rpm>>8&255,rpm&255,0,0,0,0];}
  else if(kind===1){id='1F5';b=[Math.floor(i/4)%256,0x12];}
  else if(kind===2){id='3E9';const sp=Math.round(i*0.3*100);b=[sp>>8,sp&255,0,0];}
  else {id='18FEF100';ext='true';b=[0xFF,i&255,(i>>8)&255,0xFF,0xFF,0xFF,0xFF,0xFF];}
  let len=b.length;
  if(i===41)len=6;            // DLC 6 but only 2 bytes recorded
  if(i===97)id='ZZZ';         // unreadable ID
  if(kind===0&&i>=300&&i<316)continue; // 0x0C9 silent for 4 periods (timing gap)
  rows.push([t,id,ext,'Rx',0,len,...Array.from({length:8},(_,k)=>b[k]===undefined?'':h2(b[k]))].join(','));}
 w('CAN_SAVVYCAN_ECU_LOG.csv',rows.join('\n')+'\n');}
// 2) CAN: candump -L text log
{let t=1436509052.249713;const rows=[];for(let i=0;i<120;i++){t+=0.01;const id=['244','1A0','5D2'][i%3];const d=Array.from({length:i%3===2?3:8},()=>h2(Math.floor(rnd()*256))).join('');rows.push(`(${t.toFixed(6)}) can0 ${id}#${d}`);}
 w('CAN_CANDUMP_vcan.log',rows.join('\n')+'\n');}
// 3) CAN: headerless car-hacking style rows (timestamp,id,dlc,8 bytes,flag)
{let t=1478198376.389427;const rows=[];for(let i=0;i<150;i++){t+=0.000512;const id=['0316','018f','0260','02a0'][i%4];const d=Array.from({length:8},()=>h2(Math.floor(rnd()*256)).toLowerCase());rows.push([t.toFixed(6),id,8,...d,'R'].join(','));}
 w('CAN_HEADERLESS_ECU.csv',rows.join('\n')+'\n');}
// 4) RS-232: GPS receiver serial log (NMEA 0183 GGA/RMC)
{const cs=s=>h2([...s].reduce((c,ch)=>c^ch.charCodeAt(0),0));const rows=['time_ms,port,line'];
 for(let i=0;i<200;i++){const ss=String(i%60).padStart(2,'0'),mm=String(30+Math.floor(i/60)).padStart(2,'0');
  const lat=(3734+i*0.01).toFixed(3),lon=(12659+i*0.012).toFixed(3);
  const body=i%2?`GPRMC,12${mm}${ss}.00,A,${lat},N,${lon},E,${(10+i%5).toFixed(1)},${(90+i%10).toFixed(1)},181226,,,A`:`GPGGA,12${mm}${ss}.00,${lat},N,${lon},E,1,08,0.9,${(50+i%7).toFixed(1)},M,20.1,M,,`;
  let line=`$${body}*${cs(body)}`;
  if(i===57)line=line.slice(0,-2)+(cs(body)==='00'?'11':'00'); // corrupted checksum
  if(i===120)line=`$${body}`;                                    // checksum missing
  rows.push(`${i*1000},COM3,"${line}"`);}
 w('RS232_NMEA_GPS_LOG.csv',rows.join('\n')+'\n');}
// 5) ARINC 429: monitor log with separate fields (octal label, binary data)
{const rows=['time,channel,label,sdi,data,ssm,parity'];
 for(let i=0;i<300;i++){const label=['203','206','210','310','377'][i%5];const data=Math.floor(rnd()*0x7ffff);let ssm=3;if(i===66)ssm=0;if(i===150)ssm=1;
  const raw=((ssm<<29)|(data<<10)|((i%2)<<8)|rev8(parseInt(label,8)))>>>0;let p=ones(raw)%2?0:1;if(i===88)p^=1;
  rows.push([(i*0.0125).toFixed(4),1,label,i%2,data.toString(2).padStart(19,'0'),ssm.toString(2).padStart(2,'0'),p].join(','));}
 w('ARINC429_FIELD_MONITOR_LOG.csv',rows.join('\n')+'\n');}
// 6) ARINC 429: raw word log, semicolon separated
{const rows=['Time(s);Rx Port;Word'];
 for(let i=0;i<200;i++){const raw=((3<<29)|(((i*37)&0x7ffff)<<10)|rev8([0o310,0o311,0o312][i%3]))>>>0;let word=(raw|((ones(raw)%2?0:1)<<31))>>>0;if(i===45)word=(word^(1<<15))>>>0;
  rows.push(`${(i*0.02).toFixed(3)};2;0x${word.toString(16).toUpperCase().padStart(8,'0')}`);}
 w('ARINC429_RAW_WORD_LOG.csv',rows.join('\n')+'\n');}
// 7) MIL-STD-1553B: bus monitor log (command word, T/R, data words in one cell, status)
{const rows=['time_us,bus,cmd,rt,tr,sa,wc,data,status'];
 for(let i=0;i<160;i++){const rt=[3,7,12,20][i%4],tr=i%4===1?'T':'R',sa=[2,5,9,14][i%4],wc=[2,4,1,3][i%4];
  const cmd=(rt<<11)|((tr==='T'?1:0)<<10)|(sa<<5)|wc;let words=Array.from({length:wc},()=>Math.floor(rnd()*65536).toString(16).toUpperCase().padStart(4,'0'));
  let status=rt<<11;if(i===33)words=words.slice(0,-1);if(i===77)status|=1<<10;if(i===110)status|=1<<3;
  rows.push([i*1000+Math.floor(rnd()*30),i%9===0?'B':'A','0x'+cmd.toString(16).toUpperCase().padStart(4,'0'),rt,tr,sa,wc,'"'+words.join(' ')+'"','0x'+status.toString(16).toUpperCase().padStart(4,'0')].join(','));}
 w('MIL1553_BUS_MONITOR_LOG.csv',rows.join('\n')+'\n');}
// 8) Non-protocol CSV (weather) for app-screen guidance checks
{const rows=['date,temperature_c,humidity_pct,pressure_hpa'];for(let i=0;i<50;i++)rows.push(`2026-12-${String(1+i%28).padStart(2,'0')},${(3+rnd()*5).toFixed(1)},${Math.floor(40+rnd()*40)},${(1010+rnd()*10).toFixed(1)}`);w('NON_PROTOCOL_WEATHER.csv',rows.join('\n')+'\n');}
// ---- Real-tool header labels (layout follows each tool's export; values are synthetic, labels are what matters) ----
// 9) CAN: PCAN-View style trace export (semicolon, time offset in ms, bytes spaced)
{let t=0;const rows=['Message Number;Time Offset (ms);Type;ID (hex);Data Length;Data (hex)'];
 for(let i=0;i<200;i++){t+=i%2?10:9.9;const id=['0C9','1F5','3E9','7DF'][i%4];const n=i%4===3?3:8;let d=Array.from({length:n},()=>h2(Math.floor(rnd()*256)));
  if(i===22)d=d.slice(0,5); // DLC 8 written, 5 bytes recorded
  rows.push([i+1,t.toFixed(1),'Rx',id,n,d.join(' ')].join(';'));}
 w('CAN_PCAN_VIEW_TRACE.csv',rows.join('\n')+'\n');}
// 10) CAN: Kvaser-style CSV export (Chn, Identifier, Flg, DLC, D0..D7, Time, Dir)
{let t=0.5;const rows=['Chn,Identifier,Flg,DLC,D0,D1,D2,D3,D4,D5,D6,D7,Time,Dir'];
 for(let i=0;i<160;i++){t+=0.01;const id=['244','1A0','5D2','0F0'][i%4];const b=Array.from({length:8},()=>h2(Math.floor(rnd()*256)));
  rows.push([0,id,'',8,...b,t.toFixed(6),'R'].join(','));}
 w('CAN_KVASER_EXPORT.csv',rows.join('\n')+'\n');}
// 11) CAN: car ECU dataset whose header names are in no synonym list (Korean labels) -> found by values
{let t=1478198376.0;const rows=['시간,식별자,길이,데이터'];
 for(let i=0;i<150;i++){t+=0.000512;const id=['0316','018F','0260','02A0'][i%4];rows.push([t.toFixed(6),id,8,Array.from({length:8},()=>h2(Math.floor(rnd()*256))).join(' ')].join(','));}
 w('CAN_ECU_KOREAN_HEADER.csv',rows.join('\n')+'\n');}
// 12) ARINC 429: bus analyzer export with units in the header (Label (Octal), Word (Hex))
{const rows=['Timestamp (s),Rx Channel,Label (Octal),Word (Hex)'];
 for(let i=0;i<180;i++){const lab=[0o203,0o206,0o310][i%3];const raw=((3<<29)|(((i*91)&0x7ffff)<<10)|rev8(lab))>>>0;let word=(raw|((ones(raw)%2?0:1)<<31))>>>0;if(i===60)word=(word^(1<<31))>>>0;
  rows.push([(i*0.025).toFixed(3),3,lab.toString(8),word.toString(16).toUpperCase().padStart(8,'0')].join(','));}
 w('ARINC429_ANALYZER_EXPORT.csv',rows.join('\n')+'\n');}
// 13) MIL-STD-1553B: bus monitor export with numbered word columns (Command Word 1, Status Word 1)
{const rows=['Time Tag (us),Bus,Command Word 1,Status Word 1,Data Word Count,Data Words,Error Flags'];
 for(let i=0;i<120;i++){const rt=[4,9,15][i%3],sa=[1,3,6][i%3],wc=[2,3,1][i%3],tr=i%3===1?1:0;const cmd=(rt<<11)|(tr<<10)|(sa<<5)|wc;
  let words=Array.from({length:wc},()=>Math.floor(rnd()*65536).toString(16).toUpperCase().padStart(4,'0'));let st=rt<<11;if(i===40)st|=1<<3;if(i===81)words=words.slice(0,-1);
  rows.push([i*500,i%5?'A':'B',cmd.toString(16).toUpperCase().padStart(4,'0'),st.toString(16).toUpperCase().padStart(4,'0'),wc,'"'+words.join(' ')+'"',''].join(','));}
 w('MIL1553_MONITOR_EXPORT.csv',rows.join('\n')+'\n');}
// 14) RS-232: terminal program log; the text column is called "Received Data" (found by values)
{const cs=s=>h2([...s].reduce((c,ch)=>c^ch.charCodeAt(0),0));const rows=['Date Time,COM Port,Direction,Received Data'];
 for(let i=0;i<120;i++){const body=`GPVTG,${(90+i%10).toFixed(1)},T,,M,${(10+i%5).toFixed(1)},N,${(18+i%9).toFixed(1)},K,A`;let line=`$${body}*${cs(body)}`;if(i===30)line=line.slice(0,-2)+(cs(body)==='FF'?'00':'FF');
  rows.push([`2026-12-18 09:00:${String(i%60).padStart(2,'0')}.${String(i*7%1000).padStart(3,'0')}`,'COM5','RX','"'+line+'"'].join(','));}
 w('RS232_TERMINAL_LOG.csv',rows.join('\n')+'\n');}
