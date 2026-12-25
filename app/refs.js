// Shared money helpers: numbering, formatting, finance settings, printable documents.
import { withTimeout, friendly } from './utils.js';
import { CONFIG } from './config.js';
import { escapeHTML as e } from './utils.js';

// Company details printed on documents. Starts from config, replaced by the Settings row once loaded.
export const COMPANY = { legalName: CONFIG.legalName, phone: CONFIG.phone, website: CONFIG.website, email: '', address: 'Plot 4416 Buwule Road, Bunamwaya · P.O. Box 2477 Kampala', tin: '1046100228', registration_no: '' };
export async function loadCompany(client) {
  try {
    const { data } = await withTimeout(client.from('settings').select('*').maybeSingle());
    if (data) Object.assign(COMPANY, { legalName: data.company_name || COMPANY.legalName, phone: data.phone || COMPANY.phone, website: data.website || COMPANY.website, email: data.email || '', address: data.address || COMPANY.address, tin: data.tin || COMPANY.tin, registration_no: data.registration_no || '', payment_terms: data.payment_terms || '' });
  } catch { /* keep config defaults */ }
  return COMPANY;
}

export const money = (n, cur = 'UGX') => `${cur} ${Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: cur === 'USD' ? 2 : 0, maximumFractionDigits: cur === 'USD' ? 2 : 0 })}`;
export const num = v => (v === '' || v == null) ? null : Number(v);
export const txt = v => (v == null ? '' : String(v).trim()) || null;
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
export const addDays = (iso, d) => { const x = new Date(iso); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
export const readable = d => d ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Africa/Kampala' }).format(new Date(d)) : '';

// Next reference like SMQ-2026-004. Callers retry on a unique clash.
export async function nextRefs(client, table, column, prefix) {
  const year = new Date().getFullYear();
  const { data, error } = await withTimeout(client.from(table).select(column).like(column, `${prefix}-${year}-%`));
  if (error) throw new Error(friendly(error.message));
  const max = (data || []).reduce((m, r) => Math.max(m, Number(String(r[column]).split('-')[2]) || 0), 0);
  return n => `${prefix}-${year}-${String(max + 1 + n).padStart(3, '0')}`;
}
export async function insertWithRef(client, table, column, prefix, values) {
  const ref = await nextRefs(client, table, column, prefix);
  for (let i = 0; i < 5; i++) {
    const { data, error } = await withTimeout(client.from(table).insert({ ...values, [column]: ref(i) }).select().single());
    if (!error) return data;
    if (!/duplicate|unique/i.test(error.message) || i === 4) throw new Error(friendly(error.message));
  }
}
export async function financeSettings(client) {
  const { data, error } = await withTimeout(client.from('finance_settings').select('*').eq('id', true).maybeSingle());
  if (error) throw new Error(error.message);
  return data || { booking_percent: 40, preproduction_percent: 40, completion_percent: 20, quote_valid_days: 14 };
}
export function payDetails(fs) {
  return [fs.bank_details, fs.momo_details, fs.airtel_details].filter(Boolean).map(x => `<p>${e(x)}</p>`).join('') || '<p>[Payment details to be added in Quotes, Quote settings]</p>';
}
export function whatsappTo(phone, message) {
  const p = String(phone || '').replace(/\D/g, '').replace(/^0/, '256');
  window.open(`https://wa.me/${p}?text=${encodeURIComponent(message)}`, '_blank');
}

// Branded document (quote, invoice, receipt) in its own window, with Download PDF, Share and Print.
// Follows the Sembule brand guide: black and deep green, gold accents, Axiforma.
// auto: 'share' or 'download' runs that action as soon as the PDF is ready. wa: { phone, text } is the prepared WhatsApp message.
export function printDocument({ title, heading, reference, metaLines = [], party = {}, partyLabel = 'BILL TO', body, notify, filename, auto = null, wa = null, terms = null }) {
  const asset = p => new URL(p, location.href).href;
  const w = window.open('', '_blank');
  if (!w) { notify?.('Allow pop-ups to open the document.'); return; }
  const back = location.href;
  const file = (filename || `${reference} ${party.organisation || party.name || ''}`).trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_') + '.pdf';
  w.document.write(documentHTML({ asset, title, heading, reference, metaLines, party, partyLabel, body, file, back, auto, wa, terms }));
  w.document.close();
}
export function documentHTML({ asset, title, heading, reference, metaLines, party, partyLabel, body, file, back, auto = null, wa = null, terms = null }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} | ${e(CONFIG.name)}</title><style id="css">
   @font-face{font-family:Axiforma;src:url(${asset('./assets/fonts/Axiforma-Regular.ttf')})}
   @font-face{font-family:Axiforma;font-weight:600;src:url(${asset('./assets/fonts/Axiforma-SemiBold.ttf')})}
   @font-face{font-family:Axiforma;font-weight:700;src:url(${asset('./assets/fonts/Axiforma-Bold.ttf')})}
   :root{--g:#04592A;--gold:#BF9000;--k:#0b0b0b}
   *{box-sizing:border-box}body{margin:0;background:#e9ece9;font-family:Axiforma,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
   .bar{position:sticky;top:0;z-index:5;display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:12px;background:#0b0b0b}
   .bar button{font:600 13px Axiforma,sans-serif;border:0;border-radius:8px;padding:12px 18px;cursor:pointer;min-height:44px}
   .bar .pri{background:var(--gold);color:#000}.bar .sec{background:#1f2a22;color:#fff}
   .page{width:210mm;min-height:297mm;margin:18px auto;background:#fff;position:relative;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,.18);display:flex;flex-direction:column}
   .top{overflow:hidden;background:linear-gradient(120deg,#0b0b0b 0%,#0b0b0b 55%,#04592A 140%);color:#fff;padding:34px 44px 30px;position:relative}
   .top:after{content:"";position:absolute;left:0;right:0;bottom:0;height:5px;background:linear-gradient(90deg,var(--gold),#e2b93b 40%,var(--g))}
   .mark{position:absolute;right:-60px;top:-50px;width:260px;opacity:.10}
   .toprow{display:flex;justify-content:space-between;align-items:flex-start;position:relative}
   .logo{width:210px;display:block}.tag{font-size:7.5px;letter-spacing:3.2px;color:var(--gold);margin-top:10px}
   .doc{text-align:right}.doc h1{margin:0;font-size:30px;letter-spacing:5px;font-weight:700;color:var(--gold)}.doc .ref{font-size:13px;font-weight:600;margin-top:6px}.doc .m{font-size:10.5px;opacity:.8;margin-top:4px}
   .inner{padding:30px 44px 20px;flex:1}
   .parties{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-bottom:26px}.parties h3,.box h3{font-size:8.5px;letter-spacing:2.4px;color:var(--gold);margin:0 0 8px;font-weight:700}
   .parties .who{font-size:14px;font-weight:600;margin-bottom:3px}.parties p{margin:0;font-size:11px;line-height:1.7;color:#333}.parties .right{text-align:right}
   table{width:100%;border-collapse:collapse;font-size:11px}thead th{background:var(--g);color:#fff;text-align:left;padding:10px 12px;font-size:9px;letter-spacing:1.4px;font-weight:600}
   thead th:first-child{border-radius:6px 0 0 6px}thead th:last-child{border-radius:0 6px 6px 0}
   tbody td{padding:11px 12px;border-bottom:1px solid #e6e6e6;vertical-align:top}tbody tr:nth-child(even) td{background:#f7f9f7}td .details{color:#555;font-size:10px;margin-top:4px;line-height:1.55;font-weight:400}td small{display:block;color:#666;font-size:9.5px;margin-top:3px;line-height:1.5}
   .num{text-align:right;white-space:nowrap}
   .totals{display:flex;justify-content:flex-end;margin-top:14px}.totals table{width:300px}.totals td{padding:7px 12px;border:0;background:none!important}
   .totals .grand td{background:var(--k)!important;color:#fff;font-weight:700;font-size:14px;padding:13px 12px}.totals .grand td:first-child{border-radius:6px 0 0 6px}.totals .grand td:last-child{border-radius:0 6px 6px 0;color:var(--gold)}
   .grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:24px}.box{border:1px solid #e3e3e3;border-top:3px solid var(--g);border-radius:8px;padding:14px 16px}.box.gold{border-top-color:var(--gold)}
   .box p{margin:0 0 6px;font-size:10.5px;line-height:1.65;white-space:pre-line}.box strong{color:var(--g)}
   .stamp{display:inline-block;margin-top:22px;border:2px solid var(--g);color:var(--g);padding:8px 18px;border-radius:6px;font-weight:700;letter-spacing:3px;font-size:13px;transform:rotate(-3deg)}
   .foot{background:#0b0b0b;color:#cfcfcf;padding:16px 44px;font-size:10px;letter-spacing:.2px;display:flex;justify-content:space-between;align-items:center;gap:10px}.foot b{color:var(--gold);letter-spacing:2.6px;font-size:8.5px}
   .terms{margin-top:20px;padding:10px 16px;border-left:3px solid var(--gold);background:#faf8f1;border-radius:0 8px 8px 0}.terms h3{font-size:8.5px;letter-spacing:2.4px;color:var(--gold);margin:0 0 4px;font-weight:700}.terms p{margin:0;font-size:10.5px;line-height:1.65;color:#444;white-space:pre-line}
   .sendnote{display:none;margin:12px auto;max-width:210mm;padding:14px 16px;border-radius:10px;background:#fff7dc;border:1px solid var(--gold);color:#222;font-size:14px;line-height:1.5}.sendnote.on{display:block}.sendnote a.wa,.sendnote button{display:inline-block;margin-top:8px;padding:14px 20px;min-height:48px;border-radius:8px;border:0;background:#04592A;color:#fff;font:600 14px Axiforma,sans-serif;text-decoration:none;cursor:pointer}
   @page{size:A4;margin:0}@media print{body{background:#fff}.bar,.sendnote{display:none!important}.page{margin:0;box-shadow:none;width:210mm;min-height:297mm}}
   @media(max-width:600px){.page{width:100%;margin:0;min-height:auto}.top,.inner,.foot{padding-left:20px;padding-right:20px}.logo{width:150px}.doc h1{font-size:22px}.parties,.grid{grid-template-columns:1fr}.parties .right{text-align:left}.totals table{width:100%}table{font-size:10px}thead th,tbody td{padding:9px 6px}thead th{letter-spacing:.6px}.foot{flex-direction:column;align-items:flex-start}}
  </style></head><body>
  <div class="bar"><button class="sec" id="bk">← Back to the OS</button><button class="pri" id="sh">Share / Save PDF</button><button class="sec" id="dl">Download PDF</button><button class="sec" id="pr">Print</button></div>
  <div class="sendnote" id="sendnote" role="status"></div>
  <div class="page" id="doc">
   <div class="top"><img class="mark" src="${asset('./assets/brand/mark-gold.png')}" alt=""><div class="toprow"><div><img class="logo" src="${asset('./assets/brand/logo-white.png')}" alt="${e(CONFIG.name)}"></div>
    <div class="doc"><h1>${e(heading)}</h1><div class="ref">${e(reference)}</div>${metaLines.map(l => `<div class="m">${l}</div>`).join('')}</div></div></div>
   <div class="inner"><div class="parties"><div><h3>${e(partyLabel)}</h3><div class="who">${e(party.organisation || party.name || '')}</div><p>${party.organisation && party.name ? e(party.name) + '<br>' : ''}${e(party.phone || '')}${party.email ? '<br>' + e(party.email) : ''}</p></div>
    <div class="right"><h3>FROM</h3><div class="who">${e(COMPANY.legalName)}</div><p>${COMPANY.address ? e(COMPANY.address) + '<br>' : ''}${e(COMPANY.phone)}${COMPANY.email ? '<br>' + e(COMPANY.email) : ''}<br>${e(COMPANY.website)}${COMPANY.tin ? '<br>TIN ' + e(COMPANY.tin) : ''}</p></div></div>
    ${body}${terms ? `<div class="terms"><h3>TERMS OF PAYMENT</h3><p>${e(terms)}</p></div>` : ''}</div>
   <div class="foot"><span>${e(COMPANY.legalName)} · ${e(COMPANY.phone)} · ${e(COMPANY.website)}${COMPANY.registration_no ? ' · Reg. ' + e(COMPANY.registration_no) : ''}</span><b>THE GIANTS OF MULTIMEDIA</b></div>
  </div>
  <script src="${asset('./assets/vendor/html2canvas-1.4.1.min.js')}"><\/script>
  <script src="${asset('./assets/vendor/jspdf-2.5.1.umd.min.js')}"><\/script>
  <script>
   // ONE page for Share, Download and Print. The page you see on a phone is a reading layout; the PDF and the print are made from an
   // isolated A4 copy (a hidden frame, always 210mm wide, never scrolled), so scrolling, the sticky button bar and the phone layout can never change them.
   const FILE=${JSON.stringify(file)},BACK=${JSON.stringify(back || '')};
   const PH=1122.5,PW=793.7;   // A4 at 96 dpi (297mm x 210mm)
   document.getElementById('bk').onclick=()=>{try{window.close()}catch(x){}setTimeout(()=>{if(BACK)location.href=BACK;else history.back()},250)};
   const busy=(b,t)=>{if(!b)return;b.disabled=!!t;if(t){b.dataset.l=b.textContent;b.textContent=t}else b.textContent=b.dataset.l};
   const libs=()=>window.html2canvas&&window.jspdf?Promise.resolve():new Promise((r,j)=>{let n=0;const t=setInterval(()=>{if(window.html2canvas&&window.jspdf){clearInterval(t);r()}else if(++n>100){clearInterval(t);j(new Error('libs'))}},100)});
   // 1. the A4 copy, in a hidden frame
   const makeSheet=()=>new Promise((res,rej)=>{
     const f=document.createElement('iframe');f.setAttribute('aria-hidden','true');f.id='sheetframe';f.style.cssText='position:fixed;left:-12000px;top:0;width:794px;height:1123px;border:0;visibility:hidden;pointer-events:none';
     const css=document.getElementById('css').textContent;
     f.onload=async()=>{try{const d=f.contentDocument;await Promise.all([d.fonts?d.fonts.ready:0,...[...d.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r}))]);paginate(d);res(f)}catch(x){rej(x)}};
     f.srcdoc='<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style><style>html,body{margin:0;background:#fff}.page{width:210mm!important;margin:0!important;box-shadow:none!important;min-height:297mm!important;overflow:hidden}</style></head><body>'+document.getElementById('doc').outerHTML+'</body></html>';
     document.body.appendChild(f);});
   // 2. page breaks only between table rows and boxes, never through the stamp, the totals or the parties block; the footer ends the last page
   function paginate(d){
     const page=d.getElementById('doc');page.style.height='auto';page.style.minHeight='297mm';
     const sel='tr,.box,.totals,.parties,.terms,.top,svg:not(svg svg),.stamp,.foot';
     const all=[...page.querySelectorAll(sel)].filter((el,_,arr)=>!arr.some(o=>o!==el&&o.contains(el)&&o.tagName!=='TABLE'));
     const top=el=>el.getBoundingClientRect().top-page.getBoundingClientRect().top;
     for(const el of all){
       const r=el.getBoundingClientRect(),h=r.height;if(h<2||h>PH*.92)continue;
       const y=top(el),end=(Math.floor((y+0.5)/PH)+1)*PH;
       if(y+h>end+0.5&&y<end){const push=Math.ceil(end-y)+8;
         if(el.tagName==='TR'){const sp=d.createElement('tr');sp.innerHTML='<td colspan="99" style="padding:0;border:0;background:#fff;height:'+push+'px"></td>';el.parentNode.insertBefore(sp,el)}
         else el.style.marginTop=(parseFloat(d.defaultView.getComputedStyle(el).marginTop)||0)+push+'px';}
     }
     const total=Math.max(page.scrollHeight,page.getBoundingClientRect().height),pages=Math.max(1,Math.ceil((total-3)/PH));
     page.style.height=(pages*297)+'mm';page.style.minHeight=(pages*297)+'mm';page.dataset.pages=pages;
     // what the tests (and anyone debugging) can read: no block may straddle a page edge, the header starts at the very top, the footer ends the last page
     const crossing=all.filter(el=>{const t=top(el),h=el.getBoundingClientRect().height;return h>2&&Math.floor((t+0.5)/PH)!==Math.floor((t+h-1)/PH)&&!el.classList.contains('top')}).map(el=>el.tagName+'.'+el.className);
     const ft=page.querySelector('.foot');d.defaultView.__sheet={pages,crossing,headerTop:Math.round(top(page.querySelector('.top'))),footerGap:ft?Math.round(pages*PH-(top(ft)+ft.getBoundingClientRect().height)):0};
   }
   // 3. the PDF: the sheet is drawn once and cut into whole A4 pages
   const makePdf=async()=>{await libs();const f=await makeSheet();try{
       const d=f.contentDocument,page=d.getElementById('doc'),pages=Number(page.dataset.pages)||1,H=Math.round(pages*PH),sc=pages>3?1.5:2;
       const canvas=await window.html2canvas(page,{scale:sc,useCORS:true,backgroundColor:'#ffffff',width:794,height:H,windowWidth:794,windowHeight:H,x:0,y:0,scrollX:0,scrollY:0});
       const {jsPDF}=window.jspdf,pdf=new jsPDF({unit:'mm',format:'a4',orientation:'portrait',compress:true}),ph=Math.round(canvas.height/pages);
       for(let i=0;i<pages;i++){const c=document.createElement('canvas');c.width=canvas.width;c.height=ph;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(canvas,0,i*ph,canvas.width,ph,0,0,c.width,ph);if(i)pdf.addPage();pdf.addImage(c.toDataURL('image/jpeg',0.93),'JPEG',0,0,210,297)}
       const px=(x,y)=>{const c=canvas.getContext('2d').getImageData(x,y,1,1).data;return c[0]+c[1]+c[2]},lastY=canvas.height-3;
       window.__lastPdf={pages,sheet:f.contentWindow.__sheet,topDark:px(6,6)<150,bottomDark:px(6,lastY)<150};
       return pdf.output('blob');}finally{f.remove()}};
   const AUTO=${JSON.stringify(auto)},WA=${JSON.stringify(wa).replace(/</g, '\\u003c')};
   const waUrl=()=>WA&&WA.phone?'https://wa.me/'+WA.phone+'?text='+encodeURIComponent(WA.text||''):'';
   const note=h=>{const n=document.getElementById('sendnote');n.innerHTML=h;n.className='sendnote on';n.scrollIntoView({block:'nearest'})};
   const saveFile=f=>{const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=FILE;document.body.appendChild(a);a.click();a.remove()};
   // Print: the same A4 sheet, printed from its own frame
   document.getElementById('pr').onclick=async e=>{const b=e.currentTarget;busy(b,'Preparing…');try{await libs().catch(()=>{});const f=await makeSheet();f.style.visibility='visible';const w=f.contentWindow;w.onafterprint=()=>f.remove();w.focus();w.print();setTimeout(()=>{if(f.isConnected&&!/iPhone|iPad|iPod/.test(navigator.userAgent))f.remove()},60000)}catch(x){alert('Could not prepare the print. Use Download PDF instead.')}busy(b)};
   document.getElementById('dl').onclick=async e=>{const b=e.currentTarget;busy(b,'Preparing…');try{saveFile(new File([await makePdf()],FILE,{type:'application/pdf'}))}catch(x){alert('The PDF could not be created. Try Print and choose Save as PDF.')}busy(b)};
   const doShare=async b=>{busy(b,'Preparing…');try{const blob=await makePdf();const f=new File([blob],FILE,{type:'application/pdf'});
     if(navigator.canShare&&navigator.canShare({files:[f]})){const d={files:[f],title:FILE};if(WA&&WA.text)d.text=WA.text;await navigator.share(d)}
     else{saveFile(f);if(waUrl())note('<b>The PDF has been downloaded.</b> The WhatsApp message is ready. Open WhatsApp, then attach the PDF from your downloads.<br><a class="wa" id="wa-open" target="_blank" rel="noopener" href="'+waUrl()+'">Open WhatsApp</a>');else alert('Sharing works from a phone. The PDF has been downloaded instead, attach it in WhatsApp or email.')}}
     catch(x){if(x&&x.name==='NotAllowedError'){note('<b>Your phone needs one more tap to share.</b><br><button type="button" id="share-again">Share the PDF</button>');document.getElementById('share-again').onclick=()=>doShare(document.getElementById('sh'))}else if(x&&x.name!=='AbortError')alert('Could not share. Use Download PDF instead.')}busy(b)};
   document.getElementById('sh').onclick=e=>doShare(e.currentTarget);
   window.addEventListener('load',()=>{if(AUTO==='share')doShare(document.getElementById('sh'));else if(AUTO==='download')document.getElementById('dl').click()});
  <\/script></body></html>`;
}

// Phone-friendly form popup. Replaces browser prompt(), which is unreliable in installed apps and has no date picker.
// fields: [{name,label,type,value,options,required,hint}] -> resolves to {name:value} or null if cancelled.
export function askForm({ title, intro = '', fields, submit = 'Save' }) {
  return new Promise(resolve => {
    const box = document.createElement('div'); box.className = 'ask-backdrop';
    const input = f => f.type === 'select' ? `<select name="${f.name}">${f.options.map(([v, t]) => `<option value="${e(v)}"${v === f.value ? ' selected' : ''}>${e(t)}</option>`).join('')}</select>`
      : f.type === 'checkbox' ? `<input name="${f.name}" type="checkbox"${f.value ? ' checked' : ''}>`
      : f.type === 'textarea' ? `<textarea name="${f.name}" rows="3">${e(f.value ?? '')}</textarea>`
      : `<input name="${f.name}" type="${f.type || 'text'}" value="${e(f.value ?? '')}"${f.required ? ' required' : ''}${f.min != null ? ` min="${f.min}"` : ''}>`;
    box.innerHTML = `<form class="ask-card"><h2>${e(title)}</h2>${intro ? `<p class="muted">${intro}</p>` : ''}${fields.map(f => `<label class="${f.type === 'checkbox' ? 'ask-check' : ''}">${f.type === 'checkbox' ? input(f) + ' ' + e(f.label) : e(f.label) + input(f)}${f.hint ? `<small>${e(f.hint)}</small>` : ''}</label>`).join('')}<p class="ask-error" hidden></p><div class="ask-actions"><button type="button" class="button secondary" data-x>Cancel</button><button class="button primary">${e(submit)}</button></div></form>`;
    document.body.appendChild(box);
    const form = box.querySelector('form'), done = v => { box.remove(); resolve(v); };
    form.error = msg => { const p = form.querySelector('.ask-error'); p.textContent = msg; p.hidden = !msg; };
    box.querySelector('[data-x]').onclick = () => done(null);
    box.addEventListener('click', ev => { if (ev.target === box) done(null); });
    form.onsubmit = ev => { ev.preventDefault(); const out = {}; fields.forEach(f => { const el = form.elements[f.name]; out[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim(); }); done(out); };
    fields.forEach(f => { if (f.onChange) form.elements[f.name]?.addEventListener('change', () => f.onChange(form.elements[f.name].value, form.elements)); });
    form.querySelector('input,select,textarea')?.focus();
  });
}
// Kampala wall-clock value for <input type="datetime-local"> from a stored timestamp.
export const kampalaInput = iso => iso ? new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString().slice(0, 16) : '';
export const fromKampala = v => v ? new Date(v + ':00+03:00').toISOString() : null;

// Private page links for clients (portal.html) and crew (call.html). Built from where the app is hosted.
export function shareLink(kind, token) { return new URL(`./${kind === 'call' ? 'call' : kind === 'brief' ? 'brief' : kind === 'client' ? 'client' : kind === 'review' ? 'review' : kind === 'delivery' ? 'delivery' : 'portal'}.html?t=${token}`, location.href).href; }
