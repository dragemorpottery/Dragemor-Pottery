import { isPickup, pickupNote, pickupWhatsApp, pickupEmailText } from './delivery.js';
// Shared invoice and email flow for Stripe and direct PayPal payments.
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function euro(amount) {
  if (typeof amount !== 'number') {
    return '0,00 €';
  }

  return (
    (amount / 100)
      .toFixed(2)
      .replace('.', ',') + ' €'
  );
}

async function getNextInvoiceNumber(sql) {
  const year = new Date().getFullYear();

  const result = await sql`
    INSERT INTO invoice_counters (
      year,
      last_number
    )
    VALUES (
      ${year},
      1
    )
    ON CONFLICT (year)
    DO UPDATE SET
      last_number =
        invoice_counters.last_number + 1
    RETURNING last_number
  `;

  const number = result[0].last_number;

  return `DP-${year}-${String(number).padStart(4, '0')}`;
} 
export async function createInvoice(session, lineItems, existingSql) {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl && !existingSql) {
    throw new Error(
      'DATABASE_URL ist nicht eingerichtet.'
    );
  }

  const { neon } =
    await import('@neondatabase/serverless');

  const sql = existingSql || neon(databaseUrl);

  const existing = await sql`
    SELECT invoice_number
    FROM invoices
    WHERE stripe_session_id = ${session.id}
    LIMIT 1
  `;

  if (existing.length > 0) {
    return existing[0].invoice_number;
  }

  const invoiceNumber =
    await getNextInvoiceNumber(sql);

  const customer =
    session?.customer_details || {};

  const address =
    customer?.address || {};

  const customerAddress = [
    address?.line1,
    address?.line2,
    [address?.postal_code, address?.city]
      .filter(Boolean)
      .join(' '),
    address?.country,
  ]
    .filter(Boolean)
    .join('\n');

  const items = lineItems.map(item => ({
    description:
      item.description || 'Artikel',
    quantity: item.quantity || 1,
    amount_total:
      item.amount_subtotal ?? item.amount_total ?? 0,
  }));

  await sql`
    INSERT INTO invoices (
      invoice_number,
      stripe_session_id,
      customer_name,
      customer_email,
      customer_address,
      items,
      subtotal,
      shipping,
      total
    )
    VALUES (
      ${invoiceNumber},
      ${session.id},
      ${customer?.name || ''},
      ${customer?.email || session?.customer_email || ''},
      ${customerAddress},
      ${JSON.stringify(items)},
      ${session?.amount_subtotal || 0},
      ${session?.total_details?.amount_shipping || 0},
      ${session?.amount_total || 0}
    )
  `;

  return invoiceNumber;
} 

export async function createInvoicePdf(session, lineItems, invoiceNumber, {requireLogo = false} = {}) {
  const { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, moveTo, appendBezierCurve, closePath, clip, endPath } = await import('pdf-lib');
  const { readFile } = await import('node:fs/promises');
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const green=rgb(.20,.29,.23), ink=rgb(.19,.22,.20), muted=rgb(.35,.39,.35);
  const gold=rgb(.62,.49,.30), pale=rgb(.94,.96,.93), rule=rgb(.84,.86,.82);
  const sandbox=process.env.VERCEL_ENV==='preview' || process.env.PAYPAL_ENV==='sandbox' || session.sandbox===true;
  // Accept the existing legacy typo until the production variable can be renamed safely.
  const taxNumber=String(process.env.INVOICE_TAX_NUMBER||'').trim() || String(process.env.INNVOICE_TAX_NUMBER||'').trim();
  const date=new Date(session.invoice_date || (session.created ? session.created*1000 : Date.now())).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Berlin'});
  let logo;
  try { logo=await doc.embedPng(await readFile(new URL('../bilder/logo.png',import.meta.url))); } catch (e) { if(requireLogo) throw new Error('Original-Logo konnte nicht geladen werden'); console.warn('Rechnungslogo konnte nicht geladen werden:', e.message); }
  const clean=(value,font=regular)=>Array.from(String(value??'').replace(/[\r\n\t]+/g,' ')).map(ch=>{try{font.encodeText(ch);return ch;}catch{return '?';}}).join('');
  const correction=String(session.correction_of||'');
  const W=595.28,H=841.89,L=48,R=W-48;
  let page,y;
  const text=(value,x,at,size=10,font=regular,color=ink)=>page.drawText(clean(value,font),{x,y:at,size,font,color});
  const right=(value,x,at,size=10,font=regular,color=ink)=>{const s=clean(value,font);text(s,x-font.widthOfTextAtSize(s,size),at,size,font,color);};
  const line=(at,color=rule)=>page.drawLine({start:{x:L,y:at},end:{x:R,y:at},thickness:.65,color});
  const wrap=(value,max,size=10,font=regular)=>{
    const words=clean(value,font).split(/\s+/),lines=[];let current='';
    for(const word of words){
      const combined=current?current+' '+word:word;
      if(font.widthOfTextAtSize(combined,size)<=max){current=combined;continue;}
      if(current){lines.push(current);current='';}
      for(const ch of word){if(current&&font.widthOfTextAtSize(current+ch,size)>max){lines.push(current);current='';}current+=ch;}
    }
    if(current)lines.push(current);return lines.length?lines:[''];
  };
  function newPage(first=false){
    page=doc.addPage([W,H]);
    if(logo){
      // A circular clipping path removes the original image's square corners,
      // without changing the source logo, adding a border or distorting it.
      const r=31,cx=R-r,cy=H-39-r,k=r*0.5522847498307936;
      const scale=Math.max(2*r/logo.width,2*r/logo.height);
      const w=logo.width*scale,h=logo.height*scale;
      page.pushOperators(pushGraphicsState(),moveTo(cx+r,cy),
        appendBezierCurve(cx+r,cy+k,cx+k,cy+r,cx,cy+r),
        appendBezierCurve(cx-k,cy+r,cx-r,cy+k,cx-r,cy),
        appendBezierCurve(cx-r,cy-k,cx-k,cy-r,cx,cy-r),
        appendBezierCurve(cx+k,cy-r,cx+r,cy-k,cx+r,cy),
        closePath(),clip(),endPath());
      page.drawImage(logo,{x:cx-w/2,y:cy-h/2,width:w,height:h});
      page.pushOperators(popGraphicsState());
    }
    text('DRAGEMOR POTTERY',L,H-53,21,serif,green);
    text('Handgefertigte Unikate',L,H-72,10,regular,muted);
    line(H-101,gold);
    if(sandbox)text('TESTRECHNUNG · Keine echte Bestellung',L,H-120,10,bold,muted);
    text((correction?'Stornorechnung':'Rechnung')+(first?'':' · Fortsetzung'),L,H-151,25,serif,green);
    right(invoiceNumber,R,H-151,13,bold,green);
    text('Rechnungsdatum: '+date,L,H-173,10);
    text('Franca Bennin · Damm 1 · 24803 Tielen',L,H-194,10);
    if(!sandbox && taxNumber)text('Steuernummer: '+taxNumber,L,H-210,9);
    if(sandbox)text('Steuernummer: in dieser Testrechnung nicht ausgewiesen',L,H-210,9,regular,muted);
    y=H-234;
  }
  function tableHeader(){
    page.drawRectangle({x:L,y:y-8,width:R-L,height:25,color:pale});
    text('Artikel',L+8,y,10,bold,green);right('Menge',L+300,y,9,bold,green);
    right('Einzelpreis',R-96,y,9,bold,green);right('Betrag',R-8,y,9,bold,green);
    y-=29;
  }
  newPage(true);
  text('RECHNUNG AN',L,y,9,bold,muted);y-=17;
  const customer=session.customer_details||{}, addr=customer.address||{};
  for(const entry of [customer.name,addr.line1,addr.line2,[addr.postal_code,addr.city].filter(Boolean).join(' '),addr.country==='DE'?'Deutschland':addr.country].filter(Boolean)){
    for(const row of wrap(entry,R-L,10)){if(y<115)newPage();text(row,L,y,10);y-=14;}
  }
  const method=session.payment_method==='paypal'||String(session.id||'').startsWith('paypal_')?'PayPal':null;
  if(correction){y-=7;for(const row of wrap('Storno zu Rechnung '+correction,R-L,10,bold)){text(row,L,y,10,bold,green);y-=14;}text('Bestellung storniert - keine Zahlung erforderlich.',L,y,10);y-=14;}
  if(!correction&&session.payment_status==='paid'){y-=7;text('Zahlungsstatus: Bezahlt'+(method?' · '+method:''),L,y,10,bold,green);y-=14;}
  if(!correction&&session.payment_method==='cash'&&session.payment_status!=='paid'){y-=7;text('Zahlungsstatus: Offen - Barzahlung bei Abholung',L,y,10,bold,green);y-=14;}
  y-=20;if(y<150)newPage();tableHeader();
  for(const item of lineItems){
    const quantity=Number(item.quantity)||1,total=Number(item.amount_subtotal??item.amount_total??0);
    const unit=Number.isFinite(Number(item.price?.unit_amount))&&item.price?.unit_amount!=null?Number(item.price.unit_amount):total/quantity;
    const rows=wrap(item.description||'Artikel',248,10);
    for(let i=0;i<rows.length;i++){
      if(y<105){newPage();tableHeader();}
      text(rows[i],L+8,y,10);
      if(i===0){right(String(quantity),L+300,y,10);right(euro(unit),R-96,y,10);right(euro(total),R-8,y,10);}
      y-=14;
    }
    y-=5;line(y+2);y-=9;
  }
  if(y<245)newPage();
  y-=9;
  const summary=(label,value)=>{text(label,R-212,y,10);right(value,R-8,y,10);y-=18;};
  summary('Zwischensumme',euro(Number(session.amount_subtotal||0)));
  summary(isPickup(session)?'Selbstabholung':'Versand',euro(Number(session.total_details?.amount_shipping||0)));
  const discount=Number(session.total_details?.amount_discount||0);
  if(discount>0)summary('Gutschein','-'+euro(discount));
  y-=9;
  page.drawRectangle({x:R-225,y:y-11,width:225,height:30,color:pale});
  text('Gesamtbetrag',R-212,y,12,bold,green);right(euro(Number(session.amount_total||0)),R-8,y,13,bold,green);y-=39;
  text('Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG.',L,y,10,regular,muted);y-=27;
  text(correction?'Die ursprüngliche Rechnung wird vollständig aufgehoben.':'Vielen Dank für dein Vertrauen in meine Handwerkskunst.',L,y,12,serif,green);
  const pages=doc.getPages();for(let i=0;i<pages.length;i++){page=pages[i];line(66,gold);text('Dragemor Pottery · kontakt@dragemor-pottery.de',L,48,9,regular,muted);text('www.dragemor-pottery.de',L,34,9,regular,muted);right((i+1)+' / '+pages.length,R,34,9,regular,muted);}
  return Buffer.from(await doc.save());
}

async function sendResendEmail({
  to,
  subject,
  text,
  html,
  attachments,
  idempotencyKey,
}) {
  const body = {
    from:
      'Dragemor Pottery <kontakt@dragemor-pottery.de>',
    to: Array.isArray(to) ? to : [to],
    subject,
    text,
  };

  if (html) {
    body.html = html;
  }
if (attachments?.length) {
  body.attachments = attachments;
} 
  const response = await fetch(
    'https://api.resend.com/emails',
    {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization:
          `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();

    throw new Error(
      `E-Mail konnte nicht gesendet werden: ${errorText}`
    );
  }
}

export async function sendInternalOrderEmail(
  session,
  lineItems
) {
  const customer =
    session?.customer_details || {};

  const address =
    customer?.address || {};

  const products = lineItems
    .map(item => {
      return `${item.description || 'Artikel'} – ${euro(
        item.amount_subtotal ?? item.amount_total
      )}`;
    })
    .join('\n');

  const total = euro(session?.amount_total);
  const voucherDiscount = Number(session?.total_details?.amount_discount || 0);
  const voucherLine = voucherDiscount > 0
    ? `\nGutschein:\n-${euro(voucherDiscount)}\n`
    : '';

  const emailText = `
${session.payment_method==='cash'?'Neue Abholbestellung – Barzahlung ausstehend':'Neue bezahlte Bestellung'} bei Dragemor Pottery

Bestellnummer:
${session?.id || 'Nicht angegeben'}

Produkte:
${products || 'Nicht angegeben'}

Zwischensumme:
${euro(session?.amount_subtotal)}

${isPickup(session)?'Selbstabholung in Tielen – Termin vereinbaren':'Versand'}:
${euro(session?.total_details?.amount_shipping)}
${voucherLine}
Gesamtbetrag:
${total}

Kunde:
${customer?.name || 'Nicht angegeben'}

E-Mail:
${customer?.email || 'Nicht angegeben'}

${isPickup(session)?'Rechnungsanschrift (kein Versand)':'Lieferadresse'}:
${address?.line1 || ''}
${address?.line2 || ''}
${address?.postal_code || ''} ${address?.city || ''}
${address?.country || ''}

Zahlungsstatus:
${session?.payment_status || 'Nicht angegeben'}
`.trim();

  await sendResendEmail({
    idempotencyKey: session.email_keys?.internal,
    to: [
  'kontakt@dragemor-pottery.de',
  process.env.ORDER_NOTIFICATION_EMAIL
].filter(Boolean), 
    subject:
      `Neue Bestellung – Dragemor Pottery – ${total}`,
    text: emailText,
  });
}

export async function sendCustomerOrderEmail(
  session,
  lineItems
) {
  const customer =
    session?.customer_details || {};

  const customerEmail =
    customer?.email || session?.customer_email;

  if (!customerEmail) {
    console.error(
      'Keine Kunden-E-Mail-Adresse vorhanden.'
    );
    return;
  }

  const firstName =
    customer?.name
      ?.trim()
      ?.split(/\s+/)[0] || '';

  const greeting =
    firstName
      ? `Hallo ${firstName},`
      : 'Hallo,';

  const productText = lineItems
    .map(item => {
      const quantity = item.quantity || 1;

      return `${
        item.description || 'Artikel'
      }${quantity > 1 ? ` × ${quantity}` : ''} – ${euro(
        item.amount_subtotal ?? item.amount_total
      )}`;
    })
    .join('\n');

  const productHtml = lineItems
    .map(item => {
      const quantity = item.quantity || 1;

      return `
        <tr>
          <td style="
            padding:10px 0;
            border-bottom:1px solid #d9dfd4;
            color:#354333;
          ">
            ${escapeHtml(item.description || 'Artikel')}
            ${
              quantity > 1
                ? ` × ${quantity}`
                : ''
            }
          </td>

          <td style="
            padding:10px 0;
            border-bottom:1px solid #d9dfd4;
            text-align:right;
            color:#354333;
            white-space:nowrap;
          ">
            ${euro(item.amount_subtotal ?? item.amount_total)}
          </td>
        </tr>
      `;
    })
    .join('');

  const subtotal =
    euro(session?.amount_subtotal);

  const shipping =
    euro(session?.total_details?.amount_shipping);
  const pickup=isPickup(session);
  const deliveryLabel=pickup?'Selbstabholung':'Versand';
  const deliveryTitle=pickup?'Dein Lieblingsstück wartet auf dich ✨':'Ein Stück Entschleunigung ist auf dem Weg zu dir ✨';

  const voucherDiscountAmount = Number(session?.total_details?.amount_discount || 0);
  const voucherDiscount = euro(voucherDiscountAmount);
  const voucherTextLine = voucherDiscountAmount > 0
    ? `\nGutschein: -${voucherDiscount}`
    : '';
  const voucherHtmlRow = voucherDiscountAmount > 0
    ? `<tr><td style="padding-top:8px;">Gutschein</td><td style="padding-top:8px;text-align:right;">-${voucherDiscount}</td></tr>`
    : '';

  const total =
    euro(session?.amount_total);

  const orderNumber =
    session?.id || 'Nicht angegeben';

  const text = `
${greeting}

danke von Herzen für deine Bestellung und dein Vertrauen in meine Arbeit!

Dass eines meiner Stücke bald ein neues Zuhause bei dir findet, bedeutet mir unheimlich viel.

Du hast dich für ein echtes Unikat entschieden – ein Stück, das mit seinen kleinen, feinen Eigenheiten und sichtbaren Spuren der Handarbeit die Schönheit des Unvollkommenen feiert. Jedes meiner Werke entsteht in liebevoller, autodidaktischer Handarbeit und ganz ohne Eile.

Ich hoffe, es bringt genau diese Ruhe und Erdung in deinen Alltag, die ich beim Töpfern gefühlt habe.

Deine Bestellung im Überblick

Bestellnummer:
${orderNumber}

${productText}

Zwischensumme: ${subtotal}
${deliveryLabel}: ${shipping}${voucherTextLine}
Gesamtbetrag: ${total}
${session.payment_method==='cash'?'Zahlungsart: Barzahlung bei Abholung (noch offen)':''}

${pickup?pickupEmailText(orderNumber):'Ich verpacke dein neues Lieblingsstück nun ganz behutsam, mit großer Sorgfalt und plastikfrei, damit es sicher bei dir ankommt.\n\nSobald dein Paket auf dem Weg zu dir ist, melde ich mich wieder bei dir.'}

Genieße deinen Tag und danke, dass du Teil meiner Reise bist.

Alles Liebe

Franca und André
von Dragemor Pottery
`.trim();

  const html = `
<!DOCTYPE html>
<html lang="de">
<body style="
  margin:0;
  padding:0;
  background:#eef2ea;
  font-family:Georgia,'Times New Roman',serif;
  color:#354333;
">

  <div style="
    max-width:650px;
    margin:0 auto;
    padding:35px 18px;
  ">

    <div style="
      background:#f8f6ef;
      border:1px solid #c99b5b;
      border-radius:20px;
      padding:38px 32px;
    ">

      <div style="
        text-align:center;
        margin-bottom:32px;
      ">

        <div style="
          color:#8a6937;
          font-size:14px;
          letter-spacing:2px;
          text-transform:uppercase;
          margin-bottom:10px;
        ">
          Dragemor Pottery
        </div>

        <h1 style="
          color:#354333;
          font-size:28px;
          font-weight:normal;
          line-height:1.3;
          margin:0;
        ">
          ${deliveryTitle}
        </h1>

      </div>

      <p>${escapeHtml(greeting)}</p>

      <p style="line-height:1.7;">
        danke von Herzen für deine Bestellung und
        dein Vertrauen in meine Arbeit!
      </p>

      <p style="line-height:1.7;">
        Dass eines meiner Stücke bald ein neues
        Zuhause bei dir findet, bedeutet mir
        unheimlich viel.
      </p>

      <p style="line-height:1.7;">
        Du hast dich für ein echtes Unikat
        entschieden – ein Stück, das mit seinen
        kleinen, feinen Eigenheiten und sichtbaren
        Spuren der Handarbeit die Schönheit des
        Unvollkommenen feiert. Jedes meiner Werke
        entsteht in liebevoller, autodidaktischer
        Handarbeit und ganz ohne Eile.
      </p>

      <p style="line-height:1.7;">
        Ich hoffe, es bringt genau diese Ruhe und
        Erdung in deinen Alltag, die ich beim
        Töpfern gefühlt habe.
      </p>

      <div style="
        margin:30px 0;
        padding:24px;
        background:#e9eee5;
        border-radius:14px;
      ">

        <h2 style="
          margin:0 0 18px;
          color:#7d5d2e;
          font-size:20px;
          font-weight:normal;
        ">
          Deine Bestellung im Überblick
        </h2>

        <p style="
          font-size:13px;
          color:#657060;
          word-break:break-all;
        ">
          Bestellnummer:<br>
          ${orderNumber}
        </p>

        <table style="
          width:100%;
          border-collapse:collapse;
          margin-top:18px;
        ">
          ${productHtml}

          <tr>
            <td style="padding-top:15px;">
              Zwischensumme
            </td>

            <td style="
              padding-top:15px;
              text-align:right;
            ">
              ${subtotal}
            </td>
          </tr>

          <tr>
            <td style="padding-top:8px;">
              ${deliveryLabel}
            </td>

            <td style="
              padding-top:8px;
              text-align:right;
            ">
              ${shipping}
            </td>
          </tr>

          ${voucherHtmlRow}

          <tr>
            <td style="
              padding-top:12px;
              font-weight:bold;
              color:#354333;
            ">
              Gesamtbetrag
            </td>

            <td style="
              padding-top:12px;
              text-align:right;
              font-weight:bold;
              color:#354333;
            ">
              ${total}
            </td>
          </tr>
        </table>

      </div>

      ${session.payment_method==='cash'?'<p><strong>Zahlung offen – Barzahlung bei Abholung.</strong></p>':''}
      ${pickup?'<p style="line-height:1.7;">'+escapeHtml(pickupNote(orderNumber))+'</p>'+(pickupWhatsApp(orderNumber)?'<p><a style="display:inline-block;background:#354333;color:#fff;padding:12px 19px;border-radius:20px;text-decoration:none;" href="'+escapeHtml(pickupWhatsApp(orderNumber))+'">Abholtermin über WhatsApp vereinbaren</a></p>':''):`<p style="line-height:1.7;">Ich verpacke dein neues Lieblingsstück nun ganz behutsam, mit großer Sorgfalt und plastikfrei, damit es sicher bei dir ankommt.</p><p style="line-height:1.7;">Sobald dein Paket auf dem Weg zu dir ist, melde ich mich wieder bei dir.</p>`}

      <p style="line-height:1.7;">
        Genieße deinen Tag und danke, dass du Teil
        meiner Reise bist.
      </p>

      <p style="
        margin-top:30px;
        line-height:1.7;
      ">
        Alles Liebe<br>
        <strong style="color:#7d5d2e;">
          Franca und André von Dragemor Pottery
        </strong>
      </p>

    </div>

  </div>

</body>
</html>
`.trim();

  await sendResendEmail({
    idempotencyKey: session.email_keys?.customer,
    to: customerEmail,
    subject:
      (session.sandbox?'[TEST] ':'')+deliveryTitle,
    text: (session.sandbox?'TESTBESTELLUNG – keine echte Bestellung, keine Zahlung erforderlich.\n\n':'')+text,
    html: session.sandbox?html.replace(/(<body[^>]*>)/i,'$1<p style="padding:12px;background:#fff3cd;text-align:center;">TESTBESTELLUNG – keine echte Bestellung, keine Zahlung erforderlich.</p>'):html,
  });
}

export async function sendInvoiceEmail(
  session,
  lineItems,
  invoiceNumber
) {
  const customer =
    session?.customer_details || {};

  const customerEmail =
    customer?.email || session?.customer_email;

  if (!customerEmail) {
    console.error(
      'Keine Kunden-E-Mail für Rechnung vorhanden.'
    );
    return;
  }

  const pdfBuffer = session.invoice_pdf_base64
    ? Buffer.from(session.invoice_pdf_base64, 'base64')
    : await createInvoicePdf(session, lineItems, invoiceNumber);

  const firstName =
    customer?.name
      ?.trim()
      ?.split(/\s+/)[0] || '';

  const greeting =
    firstName
      ? `Hallo ${firstName},`
      : 'Hallo,';

  const text = `
${greeting}

vielen Dank für deine Bestellung und dein Vertrauen in meine Handwerkskunst.

Ich freue mich, dass eines meiner handgefertigten Unikate bei dir ein neues Zuhause findet.

Im Anhang findest du die Rechnung zu deiner Bestellung.

Rechnungsnummer: ${invoiceNumber}
Gesamtbetrag: ${euro(session?.amount_total)}${session.payment_method==='cash'?'\nZahlung offen – Barzahlung bei Abholung.':''}${isPickup(session)?'\n\n'+pickupEmailText(session.id):''}

Ein kleiner Pflegehinweis:
Damit du lange Freude an deinem Unikat hast, beachte bitte die individuellen Pflegehinweise in der jeweiligen Produktbeschreibung.

Ich wünsche dir viele schöne Momente mit deinem neuen Lieblingsstück.

Alles Liebe
Franca
Dragemor Pottery

www.dragemor-pottery.de
`.trim();

  await sendResendEmail({
    idempotencyKey: session.email_keys?.invoice,
    to: customerEmail,
    subject: `${session.sandbox?'[TEST] ':''}Deine Rechnung ${invoiceNumber} – Dragemor Pottery`,
    text: (session.sandbox?'TESTRECHNUNG – keine echte Rechnung, keine Zahlung erforderlich.\n\n':'')+text,
    attachments: [
      {
        filename: `Rechnung-${invoiceNumber}.pdf`,
        content: pdfBuffer.toString('base64'),
      },
    ],
  });
} 


export async function sendCashCancellationEmail(session, originalNumber, correctionNumber, pdf){
  const email=session.customer_details?.email;
  if(!email)throw Error('Keine Kunden-E-Mail für Stornierung vorhanden.');
  const reference=originalNumber?'Die Rechnung '+originalNumber+' wird vollständig aufgehoben. Im Anhang findest du die Stornorechnung '+correctionNumber+'.':'Es wurde keine Rechnung ausgestellt.';
  await sendResendEmail({
    to:email,subject:'Deine Abholbestellung wurde storniert – Dragemor Pottery',
    text:'Hallo,\n\ndeine Abholbestellung wurde storniert. Es ist keine Zahlung erforderlich.\n'+reference+'\n\nAlles Liebe\nFranca\nDragemor Pottery',
    idempotencyKey:session.id+'-cancellation',
    attachments:pdf?[{filename:'Stornorechnung-'+correctionNumber+'.pdf',content:Buffer.from(pdf).toString('base64')}]:undefined
  });
}
