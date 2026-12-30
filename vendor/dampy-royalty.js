// KDP royalty estimator: Amazon's published rate tables plus the arithmetic. No page access here.
//
// Every table carries the official page it came from, the date of the copy that was read and the
// date it was read. A figure that could not be confirmed on an official page is null and shows in
// the app as missing. Sales numbers, exchange rates, VAT, tax and the subscription payout per page
// are never filled in: they are what the user types, and blank stays blank.
(function(root){
  'use strict';

  const SOURCES = Object.freeze({
    listPrice: {title:'KDP Help: eBook List Price Requirements', url:'https://kdp.amazon.com/en_US/help/topic/G200634560', copyDate:'2026-10-27', readOn:'2026-12-27'},
    ebookRoyalty: {title:'KDP Help: eBook Royalties', url:'https://kdp.amazon.com/en_US/help/topic/G200644210', copyDate:'2026-10-27', readOn:'2026-12-27'},
    // The copy of this page carried no date, so only the day it was read is known.
    delivery: {title:'KDP Digital Book Pricing Page', url:'https://kdp.amazon.com/help?topicId=A29FL26OKE7R7B', copyDate:null, readOn:'2026-12-27'},
    paperback: {title:'KDP Help: Paperback Printing Cost', url:'https://kdp.amazon.com/en_US/help/topic/G201834340', copyDate:'2026-10-27', readOn:'2026-12-27'},
    hardcover: {title:'KDP Help: Hardcover Printing Cost', url:'https://kdp.amazon.com/en_US/help/topic/GHT976ZKSKUXBB6H', copyDate:'2026-10-27', readOn:'2026-12-27'},
    kenp: {title:'KDP Help: Royalties in Kindle+', url:'https://kdp.amazon.com/en_US/help/topic/G201541130', copyDate:'2026-10-27', readOn:'2026-12-27'}
  });
  const MISSING = Object.freeze([
    {id:'ebookTax', label:'Tax in eBook prices for Canada, Brazil and Mexico',
      why:'Amazon’s price limits for these stores are known, but not whether they count tax. You type the tax inside your price, or 0. Where that would change the limit, the result is marked for a check in KDP.', url:'https://kdp.amazon.com/en_US/help/topic/G200634560'},
    {id:'ebookPrint', label:'Tax in the rule that a 70% eBook costs at least 20% less than print',
      why:'Amazon gives the rule but not a tax basis. DAMPY runs its own cautious check, with and without tax. It is not an Amazon-confirmed test.', url:'https://kdp.amazon.com/en_US/help/topic/G200634500'},
    {id:'kenpRate', label:'Kindle Unlimited payout per page read',
      why:'Amazon’s page gives the monthly fund total, not a rate per page. Your own rate is in KDP under Reports, Prior Months’ Royalties.', url:'https://kdp.amazon.com/en_US/help/topic/G201541130'}
  ]);
  // The only dated subscription figure on Amazon's page. Shown for context, never used in a sum.
  const FUND = Object.freeze({label:'Total KDP Select author earnings', amount:'$69.3 million', month:'September 2026', source:'kenp'});

  const STORES = Object.freeze({
    US:{name:'Amazon.com', currency:'USD'}, GB:{name:'Amazon.co.uk', currency:'GBP'}, IN:{name:'Amazon.in', currency:'INR'},
    CA:{name:'Amazon.ca', currency:'CAD'}, AU:{name:'Amazon.com.au', currency:'AUD'}, DE:{name:'Amazon.de', currency:'EUR'},
    FR:{name:'Amazon.fr', currency:'EUR'}, ES:{name:'Amazon.es', currency:'EUR'}, IT:{name:'Amazon.it', currency:'EUR'},
    NL:{name:'Amazon.nl', currency:'EUR'}, IE:{name:'Amazon.ie', currency:'EUR'}, BE:{name:'Amazon.com.be', currency:'EUR'},
    JP:{name:'Amazon.co.jp', currency:'JPY'}, BR:{name:'Amazon.com.br', currency:'BRL'}, MX:{name:'Amazon.com.mx', currency:'MXN'},
    PL:{name:'Amazon.pl', currency:'PLN'}, SE:{name:'Amazon.se', currency:'SEK'}
  });

  // eBook list prices in these stores include the tax. Amazon's price limits use that price, and the
  // royalty uses the price without the tax. Print is the other way round, see TAX_RULE. Verified by Dot
  // and passed on by the app's owner. Only Japan came with a rate; every other rate is the user's entry.
  const EBOOK_TAX = Object.freeze({GB:'VAT', DE:'VAT', FR:'VAT', ES:'VAT', IT:'VAT', NL:'VAT', AU:'GST', IN:'GST', JP:'consumption tax'});
  // Stores whose limits are known but not whether tax counts: no 0% and no other store's rule is assumed.
  const EBOOK_OPEN = Object.freeze(['CA', 'BR', 'MX']);
  const verified = (title, topic) => Object.freeze({title, url:'https://kdp.amazon.com/en_US/help/topic/' + topic, verifiedBy:'Dot', verifiedOn:'2026-12-27'});
  const TAX_RATES = Object.freeze({JP:Object.freeze({rate:10, source:verified('Amazon KDP help page on eBook prices and tax in Japan', 'G201849770')})});
  const INDIA_TRANSITION = Object.freeze({
    title:'KDP Help: Changes to Kindle eBooks in India',
    url:'https://kdp.amazon.com/en_US/help/topic/GK7ZLSRK7P8B9TV7',
    verifiedBy:'Dot', verifiedOn:'2026-12-28', lastSaleDay:'2027-02-26'
  });
  function currentPlanningMonth(now = new Date()){
    return String(now.getFullYear()).padStart(4, '0') + '-' + String(now.getMonth() + 1).padStart(2, '0');
  }
  function indiaDigitalStatus(month, throughCutoff = false){
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) return {status:'hold', reason:'Enter a valid planning month before counting Amazon.in digital royalties.'};
    if(month >= '2027-03') return {status:'closed', reason:'Amazon.in eBooks and Kindle Unlimited in India ended after 26 February 2027. Enter eligible Amazon.com sales separately if you hold the rights; do not transfer these figures automatically.'};
    if(month === '2027-02' && !throughCutoff) return {status:'hold', reason:'February 2027 is a partial month. Confirm that the entered Amazon.in sales and reads cover only the eligible period through 26 February.'};
    return {status:'open', reason:month === '2027-02' ? 'Only eligible Amazon.in activity through 26 February 2027 is counted.' : 'Amazon.in digital royalties are available in this planning month, subject to the ordinary eligibility rules.'};
  }
  const EBOOK_RULES = Object.freeze([...['G201645450', 'G200634560', 'G200644210', 'G202169970'].map(t => verified('Amazon KDP help page on eBook prices and tax (' + t + ')', t)),
    TAX_RATES.JP.source, verified('KDP Digital Book Pricing, section 4: 20% below print', 'G200634500')]);

  // min35: lowest 35% price for files under 3 MB, 3 to under 10 MB, and 10 MB or more.
  const EUR_EBOOK = {min35:[0.89,1.79,2.69], max35:215, min70:2.69, max70:12.99, perMb:0.12, minFee:0.01};
  const EBOOK = Object.freeze({
    US:{min35:[0.99,1.99,2.99], max35:200, min70:2.99, max70:12.99, perMb:0.15, minFee:0.01},
    IN:{min35:[49,69,99], max35:10999, min70:99, max70:599, perMb:7, minFee:1, selectFor70:true},
    CA:{min35:[0.99,1.99,2.99], max35:200, min70:2.99, max70:12.99, perMb:0.15, minFee:0.01},
    BR:{min35:[1.99,3.99,5.99], max35:400, min70:5.99, max70:31.99, perMb:0.30, minFee:0.01, selectFor70:true},
    GB:{min35:[0.77,1.25,1.49], max35:150, min70:1.77, max70:12.99, perMb:0.10, minFee:0.01},
    DE:EUR_EBOOK, FR:EUR_EBOOK, ES:EUR_EBOOK, IT:EUR_EBOOK, NL:EUR_EBOOK,
    JP:{min35:[99,99,99], max35:20000, min70:250, max70:1650, perMb:1, minFee:1, selectFor70:true, noFeeFromMb:10},
    MX:{min35:[11.99,23.99,34.99], max35:2500, min70:34.99, max70:199.99, perMb:1, minFee:1, selectFor70:true},
    AU:{min35:[0.99,1.99,3.99], max35:220, min70:3.99, max70:15.99, perMb:0.15, minFee:0.01}
  });

  // Print cost bands: [first page, last page, regular fixed, regular per page, large fixed, large per page].
  // Amazon charges a flat cost for short books, then a fixed cost plus a cost per page.
  const PB = {
    black:{US:[[24,108,2.30,0,2.84,0],[110,828,1.00,0.012,1.00,0.017]], CA:[[24,108,2.99,0,3.53,0],[110,828,1.26,0.016,1.26,0.021]],
      GB:[[24,108,1.93,0,2.15,0],[110,828,0.85,0.010,0.85,0.012]], EUR:[[24,108,2.05,0,2.48,0],[110,828,0.75,0.012,0.75,0.016]],
      PL:[[24,108,9.58,0,11.61,0],[110,828,3.51,0.056,3.51,0.075]], SE:[[24,108,22.84,0,27.67,0],[110,828,8.37,0.134,8.37,0.179]],
      AU:[[24,108,4.74,0,5.28,0],[110,828,2.42,0.022,2.42,0.027]], JP:[[24,108,422,0,530,0],[110,828,206,2,206,3]]},
    groundwood:{US:[[24,112,2.23,0,2.75,0],[114,828,1.00,0.0114,1.00,0.0162]], CA:[[24,112,2.90,0,3.42,0],[114,828,1.26,0.0152,1.26,0.0200]],
      GB:[[24,112,1.88,0,2.08,0],[114,828,0.85,0.0095,0.85,0.0114]], EUR:[[24,112,1.98,0,2.39,0],[114,828,0.75,0.0114,0.75,0.0152]],
      PL:[[24,112,9.26,0,11.21,0],[114,828,3.51,0.0532,3.51,0.0713]], SE:[[24,112,22.12,0,26.74,0],[114,828,8.37,0.1273,8.37,0.1701]],
      AU:[[24,112,4.62,0,5.14,0],[114,828,2.42,0.0209,2.42,0.0257]], JP:[[24,112,411.20,0,513.80,0],[114,828,206,1.9,206,2.85]]},
    standard:{US:[[72,600,1.00,0.0255,1.00,0.0402]], CA:[[72,600,1.26,0.037,1.26,0.052]], GB:[[72,600,0.85,0.020,0.85,0.027]],
      EUR:[[72,600,0.75,0.024,0.75,0.035]], PL:[[72,600,3.51,0.112,3.51,0.164]], SE:[[72,600,8.37,0.268,8.37,0.3691]],
      JP:[[72,600,206,3.5,206,4.5]]},
    premium:{US:[[24,40,3.60,0,4.20,0],[42,828,1.00,0.065,1.00,0.08]], CA:[[24,40,4.66,0,5.26,0],[42,828,1.26,0.085,1.26,0.10]],
      GB:[[24,40,2.59,0,3.24,0],[42,828,0.85,0.0435,0.85,0.0598]], EUR:[[24,40,2.85,0,3.61,0],[42,828,0.75,0.0525,0.75,0.0715]],
      PL:[[24,40,12.86,0,15.32,0],[42,828,3.51,0.267,3.51,0.337]], SE:[[24,40,30.65,0,36.51,0],[42,828,8.37,0.636,8.37,0.804]],
      AU:[[24,40,5.82,0,6.42,0],[42,828,2.42,0.085,2.42,0.100]], JP:[[24,40,475,0,475,0],[42,828,206,4,206,5]]}
  };
  const HC = {
    black:{US:[[75,108,6.80,0,7.49,0],[110,550,5.65,0.012,5.65,0.017]], GB:[[75,108,5.23,0,5.45,0],[110,550,4.15,0.010,4.15,0.012]],
      EUR:[[75,108,5.95,0,6.35,0],[110,550,4.65,0.012,4.65,0.016]], PL:[[75,108,27.85,0,29.87,0],[110,550,20.34,0.056,20.34,0.075]],
      SE:[[75,108,66.38,0,71.21,0],[110,550,48.49,0.134,48.49,0.179]]},
    premium:{US:[[75,550,5.65,0.065,5.65,0.080]], GB:[[75,550,4.15,0.045,4.15,0.060]], EUR:[[75,550,4.65,0.057,4.65,0.072]],
      PL:[[75,550,21.78,0.267,21.78,0.337]], SE:[[75,550,51.91,0.636,51.91,0.804]]}
  };
  // Print price points, one entry per store and format, in the store's own currency: list prices from
  // `from` get 60% and every price below it gets 50%, so PLN 39.99 is 50% and PLN 40.00 is 60%. Figures
  // verified by Dot, the rule by the announcement, both passed on by the app's owner. checkCuts() refuses an entry without an official page, a date or a cost table.
  // Hardcover for Canada and Australia has a price point too, but no printing cost in CAD or AUD, so
  // they stay out. No US cost or converted figure stands in for them. Japan has no hardcover.
  const PB_CUT = Object.freeze({title:'Amazon KDP help page on paperback royalties', url:'https://kdp.amazon.com/en_US/help/topic/G201834330', verifiedBy:'Dot', verifiedOn:'2026-12-27'});
  const HC_CUT = Object.freeze({title:'Amazon KDP help page on hardcover royalties', url:'https://kdp.amazon.com/en_US/help/topic/G77F3WPD3KQLJTFS', verifiedBy:'Dot', verifiedOn:'2026-12-27'});
  // Given with its address by the app's owner. Its figures are older than the help pages', which win:
  // Swedish paperbacks change at SEK 110 and hardcovers at SEK 99.
  const BELOW_RULE = Object.freeze({title:'Amazon KDP announcement of 13 May 2025: every print price below the 60% figure gets 50%', url:'https://www.kdpcommunity.com/s/article/Changes-to-KDP-royalty-rates-for-print-books-priced-below-certain-list-prices-for-example-less-than-9-99-USD-and-updates-to-color-printing-costs?forum=undefined&language=en_US', verifiedBy:'', verifiedOn:'2026-12-27'});
  // Print prices are KDP list prices without tax. VAT, GST or JCT is added on top for the customer, so
  // it changes neither the rate nor the royalty. This rule is for print only.
  const TAX_RULE = Object.freeze({title:'Amazon KDP help page on list prices and tax', url:'https://kdp.amazon.com/en_US/help/topic/G8BKPU9AGVZSF9QF', verifiedBy:'', verifiedOn:'2026-12-27'});
  const EURO_STORES = ['DE','FR','IT','ES','NL','IE','BE'];
  const cutRows = (source, rows, euro) => Object.freeze(Object.fromEntries([...rows, ...EURO_STORES.map(s => [s, 'EUR', euro])]
    .map(([store, currency, from]) => [store, Object.freeze({currency, from, source})])));
  const PRINT_CUT = Object.freeze({
    pb:cutRows(PB_CUT, [['US','USD',9.99], ['GB','GBP',7.99], ['CA','CAD',13.99], ['AU','AUD',13.99], ['JP','JPY',1000], ['PL','PLN',40], ['SE','SEK',110]], 9.99),
    hc:cutRows(HC_CUT, [['US','USD',9.99], ['GB','GBP',7.99], ['PL','PLN',40], ['SE','SEK',99]], 9.99)
  });
  // Whether hardcovers are sold in a store is a separate fact from whether a printing cost is known.
  const HC_SOLD = Object.freeze({
    CA:{sold:true, text:'Sold in Canada through Amazon.com. Amazon.ca isn’t a primary marketplace for hardcovers.'},
    AU:{sold:false, text:'Australia isn’t on Amazon’s hardcover distribution list.'},
    JP:{sold:false, text:'Amazon doesn’t support hardcovers in Japan.'}
  });
  const HC_RULES = Object.freeze([verified('Amazon KDP help page on hardcover printing costs', 'GHT976ZKSKUXBB6H'), verified('Amazon KDP help page on hardcover distribution', 'G201834280')]);
  const noCost = (kind, store) => 'Amazon’s cost table has no ' + KIND[kind] + ' figure in ' + STORES[store].currency + ', so no royalty is estimated.';
  const HC_MAX = {USD:250, GBP:250, EUR:250, PLN:1200, SEK:2500};
  const INKS = Object.freeze({black:'Black ink, cream or white paper', groundwood:'Black ink, groundwood paper', standard:'Standard colour', premium:'Premium colour'});
  const FORMATS = Object.freeze(['ebook','kenp','pb','hc']);
  const SCENARIOS = Object.freeze(['low','base','high']);

  // Blank, negative and unreadable entries are "not entered", never zero.
  function num(v){
    if(v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(String(v).trim());
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  const digits = cur => cur === 'JPY' ? 0 : 2;
  function round(value, cur){ const f = 10 ** digits(cur); return Math.round(Number((value * f).toPrecision(12))) / f; }
  // A price as a whole number of the currency's smallest unit, so prices are compared exactly. Null
  // when it has more decimals than the currency: yen has none. Such a price is refused, never rounded.
  function units(value, cur){
    const m = /^(\d+)(?:\.(\d+))?$/.exec(String(value)), rest = m ? (m[2] || '').replace(/0+$/, '') : '', d = digits(cur);
    return !m || rest.length > d ? null : Number(m[1]) * 10 ** d + Number(rest.padEnd(d, '0') || 0);
  }
  const notExact = cur => digits(cur) ? 'Use at most two decimals for a price in ' + cur + '.' : 'Yen prices have no decimals. Type a whole number.';
  function money(value, cur){
    if(value === null || value === undefined) return '—';
    return new Intl.NumberFormat('en-US', {style:'currency', currency:cur, minimumFractionDigits:digits(cur), maximumFractionDigits:digits(cur)}).format(value);
  }

  // printPrice: the cheapest print list price in the same currency, without tax. printTax: the tax rate
  // added to it for the customer, or null when it isn't known. printUnsure: it may include tax.
  function ebook({store, price, vatPct = null, fileMb, option = 'auto', select = false, selectEstimated = false, publicDomain = false, printPrice = null, printTax = null, printUnsure = false}){
    const t = EBOOK[store], cur = STORES[store].currency;
    if(!t) return {unit:null, problem:'Amazon’s price page has no eBook table for ' + STORES[store].name + '.', unavailable:true};
    if(price === null) return {unit:null};
    if(units(price, cur) === null) return {unit:null, missing:true, problem:notExact(cur)};
    if(fileMb === null || fileMb <= 0) return {unit:null, problem:'Enter the eBook file size: price limits and delivery cost depend on it.'};
    const tier = fileMb < 3 ? 0 : fileMb < 10 ? 1 : 2, inside = EBOOK_TAX[store], open = EBOOK_OPEN.includes(store);
    const fits35 = p => p >= t.min35[tier] && p <= t.max35, fits70 = p => p >= t.min70 && p <= t.max70;
    const refused = 'Amazon accepts ' + money(t.min35[tier], cur) + ' to ' + money(t.max35, cur) + ' for a file this size in this store.';
    const tax = vatPct ?? TAX_RATES[store]?.rate ?? (inside || open ? null : 0);
    if(tax === null){
      // Too low with tax is too low without it.
      if(price < t.min35[tier]) return {unit:null, problem:refused};
      return {unit:null, missing:true, problem:inside ? 'Enter the ' + inside + ' rate inside this price. The royalty is paid on the price without it. Type 0 if none applies.'
        : 'Enter the tax rate inside this price, or 0 if it has none. Whether Amazon counts tax in this store isn’t confirmed, so none is assumed.'};
    }
    // The tax comes off here, once. Everything below that needs the price without tax uses net.
    const net = price / (1 + tax / 100), bare = round(net, cur), ok35 = fits35(price);
    // Without a confirmed rule for the store, a limit counts as met or missed only if tax changes nothing.
    if(!inside && fits35(bare) !== ok35) return {unit:null, missing:true, problem:'This price meets Amazon’s limits only with or only without tax, and which one counts here isn’t confirmed. Check it in KDP or choose a price clear of the limit.'};
    let doubt70 = '';
    let why70 = publicDomain ? 'public domain books get 35% only'
      : !fits70(price) && (inside || !fits70(bare)) ? 'the 70% price range here is ' + money(t.min70, cur) + ' to ' + money(t.max70, cur)
      : t.selectFor70 && !select && !selectEstimated ? 'in this store 70% needs a current KDP Select enrollment, and the Pipeline tab doesn’t confirm one'
      : null;
    if(!why70 && !inside && fits70(price) !== fits70(bare)) doubt70 = 'this price is in the 70% range only with or only without tax, and which one counts here isn’t confirmed';
    if(!why70 && t.selectFor70 && !select) doubt70 = doubt70 || 'in this store it needs a current KDP Select enrollment, and the end date in your tracker is an estimate. Confirm the date that KDP shows in the Pipeline tab';
    // DAMPY's own cautious check of the 20% rule: it passes only if it passes with tax and without tax.
    // An unknown print tax rate matters only where the eBook with tax isn't already 20% below print without.
    if(!why70 && printPrice !== null){
      const near = (e, p) => e > p * 0.8 + 1e-9 * Math.max(1, p), gross = printTax === null ? store === 'US' ? printPrice : null : printPrice * (1 + printTax / 100);
      const without = near(net, printPrice), withTax = gross === null ? null : near(price, gross);
      if(printUnsure) doubt70 = doubt70 || 'the print price may include tax, so the 20% check can’t run. Confirm the print price';
      else if(without || withTax) why70 = 'our cautious check wants the eBook at least 20% below your cheapest print price, with and without tax' + (without && withTax !== false ? '' : ', and here only one of them passes. Check it in KDP');
      else if(withTax === null && near(price, printPrice)) doubt70 = doubt70 || 'the 20% check also needs the tax added to your print price. Enter it';
    }
    // Amazon rounds the file size up to the next kilobyte.
    const fee = t.noFeeFromMb && fileMb >= t.noFeeFromMb ? 0 : round(Math.max(t.minFee, Math.ceil(fileMb * 1024) / 1024 * t.perMb), cur);
    const at35 = ok35 ? round(net * 0.35, cur) : null, at70 = why70 ? null : round((net - fee) * 0.70, cur);
    if(why70) doubt70 = '';
    if(doubt70) doubt70 += ', or check this price in KDP';
    const better70 = at70 !== null && (at35 === null || at70 >= at35);
    if(doubt70 && (option === '70' || (option !== '35' && at35 === null))) return {unit:null, missing:true, at35, at70, why70, problem:'70% isn’t confirmed: ' + doubt70 + '.'};
    const pick = option === '35' ? 35 : option === '70' ? 70 : better70 && !doubt70 ? 70 : 35;
    const unit = pick === 70 ? at70 : at35;
    if(unit === null) return {unit:null, at35, at70, why70, problem: pick === 70 ? 'No 70% royalty: ' + why70 + '.' : refused};
    if(unit <= 0) return {unit:null, at35, at70, why70, fee, problem:'The delivery cost is more than the price leaves. Shrink the file or use the 35% option.'};
    // 35% is certain here, so it is what counts, and the open question about 70% is said beside it.
    const check = option === 'auto' && better70 && doubt70 ? 'Counted at 35%. 70% isn’t confirmed: ' + doubt70 + '.' : '';
    return {unit, rate:pick, fee: pick === 70 ? fee : 0, at35, at70, why70, check, tax};
  }

  const tableKey = store => STORES[store].currency === 'EUR' ? 'EUR' : store;
  const KIND = {pb:'paperback', hc:'hardcover'};
  // Whether Amazon's cost page lists this format for the store at all, in any ink.
  const offered = (kind, store) => Object.values(kind === 'hc' ? HC : PB).some(ink => ink[tableKey(store)]);

  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const cutFor = (kind, store, table = PRINT_CUT) => table[kind]?.[store] || null;
  function checkCuts(table){
    const bad = [];
    for(const kind of ['pb', 'hc']) for(const [store, e] of Object.entries(table[kind] || {})){
      const at = kind + ' ' + store + ': ', cur = STORES[store]?.currency, price = v => Number.isFinite(v) && v > 0 && units(v, cur) !== null;
      if(!cur){ bad.push(at + 'unknown store'); continue; }
      if(!offered(kind, store)) bad.push(at + 'Amazon’s cost page lists no ' + KIND[kind] + ' here');
      if(e.currency !== cur) bad.push(at + 'wrong currency');
      if(!price(e.from)) bad.push(at + 'not an exact price in ' + cur);
      if(!/^https:\/\/kdp\.amazon\.com\/[^?#]+$/.test(e.source?.url || '') || !e.source?.verifiedBy || !DAY_RE.test(e.source?.verifiedOn || '')) bad.push(at + 'no official page with who verified it and when');
    }
    return bad;
  }
  // Print formats that Amazon's cost page lists but that have no confirmed price point.
  function missingCuts(table = PRINT_CUT){
    return Object.keys(STORES).flatMap(store => ['pb', 'hc'].filter(kind => offered(kind, store) && !cutFor(kind, store, table)).map(kind => ({store, kind})));
  }
  // Sheets have two sides, so an odd count prints as the next even one.
  function printCost(kind, {store, ink, trim, pages}){
    const cur = STORES[store].currency, books = kind === 'hc' ? HC : PB, what = KIND[kind];
    const bands = books[ink] && books[ink][tableKey(store)];
    if(!offered(kind, store)) return {cost:null, problem:(kind === 'hc' && HC_SOLD[store] ? HC_SOLD[store].text + ' ' : '') + noCost(kind, store), unavailable:true};
    if(!books[ink]) return {cost:null, problem:'Amazon lists no ' + INKS[ink].toLowerCase() + ' ' + what + '.'};
    if(!bands) return {cost:null, problem:'Amazon’s page has no ' + INKS[ink].toLowerCase() + ' ' + what + ' cost for ' + STORES[store].name + '.', unavailable:true};
    if(pages === null) return {cost:null, problem:'Enter the page count.'};
    const n = Math.ceil(pages / 2) * 2, first = bands[0][0], last = bands[bands.length - 1][1];
    if(pages < first || n > last) return {cost:null, problem:'A ' + what + ' with this ink needs ' + first + ' to ' + last + ' pages.'};
    const b = bands.find(x => n <= x[1]), large = trim === 'large';
    return {cost: round((large ? b[4] : b[2]) + n * (large ? b[5] : b[3]), cur), pages:n};
  }
  // Royalty = rate x list price without tax - printing cost.
  // cut: {from}, or null when neither Amazon's table nor the user gives one. Nothing is counted without
  // it, or for a price that isn't exact in the currency.
  // price is the KDP list price without tax. taxPct only shows what the customer pays.
  function print(kind, {store, ink, trim, pages, price, taxPct = null, cut = null}){
    const cur = STORES[store].currency, c = printCost(kind, {store, ink, trim, pages});
    if(c.cost === null) return {unit:null, ...c};
    const out = {cost:c.cost, min50:round(c.cost / 0.5, cur), min60:round(c.cost / 0.6, cur)};
    if(price === null) return {unit:null, ...out};
    const typed = units(price, cur), start = cut && units(cut.from, cur);
    if(typed === null || (cut && start === null)) return {unit:null, ...out, missing:true, problem:(typed === null ? '' : 'The price where 60% starts: ') + notExact(cur)};
    if(kind === 'hc' && HC_MAX[cur] && price > HC_MAX[cur]) return {unit:null, ...out, problem:'The highest hardcover price here is ' + money(HC_MAX[cur], cur) + '.'};
    if(taxPct) out.customer = round(price * (1 + taxPct / 100), cur);
    const at = r => round(price * r - c.cost, cur);
    const rate = cut === null ? null : typed >= start ? 0.6 : 0.5;
    if(rate === null){
      if(at(0.6) < 0) return {unit:null, ...out, problem:'Too low to cover printing. Even at 60% the minimum is ' + money(out.min60, cur) + ' before tax.'};
      return {unit:null, ...out, at50:at(0.5), at60:at(0.6), missing:true, problem:'Enter the price where 60% starts in this store. Until then this format is left out of the totals.'};
    }
    const unit = at(rate);
    if(unit < 0) return {unit:null, ...out, rate:rate * 100, problem:'Below Amazon’s minimum of ' + money(rate === 0.6 ? out.min60 : out.min50, cur) + ' before tax for this book.'};
    return {unit, rate:rate * 100, ...out};
  }

  function blankStore(){
    return {ebook:'', ebookTax:'', vat:'', pb:'', hc:'', printVat:'', pbNet:'', hcNet:'', pbCut:'', hcCut:'', cutDate:'', fx:'', fxDate:'', kenpRate:'', kenpLow:'', kenpHigh:'', kenpDate:'', wht:'',
      sales:{low:{}, base:{}, high:{}}};
  }
  function blankState(){
    return {v:1, market:'US', planning:'USD', planningMonth:'', indiaFebThroughCutoff:false, fileMb:'', option:'auto', publicDomain:false, select:'auto', trim:'', pages:'', pbInk:'premium', hcInk:'premium', otherTax:'', stores:{}};
  }
  // Amazon.com list prices never carry tax, so only the other stores need the question.
  const unsure = (x, kind, code) => num(x[kind]) !== null && x[kind + 'Net'] !== 'yes' && code !== 'US';
  // The eBook field used to say only "list price", with the tax inside it optional. With a tax rate typed,
  // the price included it. Without one, nobody knows, so it is asked about.
  const unsureEbook = (x, code) => Boolean(EBOOK_TAX[code]) && num(x.ebook) !== null && x.ebookTax !== 'yes' && !num(x.vat);
  const hasSales = s => SCENARIOS.some(k => FORMATS.some(f => num(s.sales?.[k]?.[f]) !== null));

  // book: {pages, trim, selectActive, selectConfirmed, selectEstimated}; selectConfirmed is true only when the
  // end date of a current term was copied from KDP or confirmed there, which 70% needs in some stores. costs: {ads, other, startup} in the planning currency.
  function estimate(state, book, costs = {}, cuts = PRINT_CUT){
    const planningMonth = state.planningMonth || currentPlanningMonth();
    const india = indiaDigitalStatus(planningMonth, state.indiaFebThroughCutoff === true);
    const select = state.select === 'yes' || (state.select !== 'no' && Boolean(book.selectActive));
    const pages = num(state.pages) ?? num(book.pages), trim = state.trim || book.trim || 'regular';
    const monthly = (num(costs.ads) || 0) + (num(costs.other) || 0), startup = num(costs.startup) || 0;
    const missing = [], stores = [];
    for(const code of Object.keys(STORES)){
      const s = state.stores?.[code];
      if(!s && code !== state.market) continue;
      const x = {...blankStore(), ...s}, cur = STORES[code].currency;
      const pbPrice = num(x.pb), hcPrice = num(x.hc);
      // Print formats this store sells in its own currency. No price is converted from another store.
      const paper = ['pb', 'hc'].filter(k => offered(k, code) && num(x[k]) !== null);
      // The user's own price point wins over the table, and the screen says which one was used.
      const cut = kind => { const own = num(x[kind + 'Cut']), table = cutFor(kind, code, cuts); return own ? {cut:{from:own}, cutBy:'you'} : {cut:table, cutBy:table ? 'amazon' : ''}; };
      const printed = (kind, price) => {
        const c = cut(kind), r = {...print(kind, {store:code, ink:state[kind + 'Ink'], trim, pages, price, taxPct:num(x.printVat), cut:c.cut}), ...c};
        // Saved before the field said "without tax", so it may include tax. Kept, but not used until confirmed.
        return unsure(x, kind, code) && !r.unavailable ? {cost:r.cost, unit:null, missing:true, ask:true, problem:'This saved price may include tax. Confirm that it is the KDP list price without tax, or type it again.'} : r;
      };
      // The payout per page changes every month, so low and high can have their own rate.
      const kenp = {base:num(x.kenpRate), low:num(x.kenpLow) ?? num(x.kenpRate), high:num(x.kenpHigh) ?? num(x.kenpRate)};
      const items = {
        ebook: unsureEbook(x, code) ? {unit:null, missing:true, ask:true, problem:'This saved price may leave out the ' + EBOOK_TAX[code] + '. Confirm that it includes it, or type it again.'} : ebook({store:code, price:num(x.ebook), vatPct:num(x.vat), fileMb:num(state.fileMb), option:state.option, select:EBOOK[code]?.selectFor70 ? select && Boolean(book.selectConfirmed) : select, selectEstimated:select && Boolean(book.selectEstimated), publicDomain:state.publicDomain,
          printPrice:paper.length ? Math.min(...paper.map(k => num(x[k]))) : null, printTax:num(x.printVat), printUnsure:paper.some(k => unsure(x, k, code))}),
        kenp: !select ? {unit:null, problem:'Counted only while the eBook is in KDP Select.'}
          : kenp.base === null ? {unit:null, missing:true, problem:'Enter your payout per page read for this store.'} : {unit:kenp.base, range:kenp},
        pb: printed('pb', pbPrice),
        hc: printed('hc', hcPrice)
      };
      // Keep the entered historical figures, but never count non-eligible India digital activity.
      if(code === 'IN' && india.status !== 'open'){
        for(const f of ['ebook','kenp']) items[f] = {unit:null, unavailable:india.status === 'closed', missing:india.status === 'hold', problem:india.reason};
      }
      const fx = cur === state.planning ? 1 : num(x.fx), wht = num(x.wht), scenarios = {};
      for(const k of SCENARIOS){
        let gross = 0, entered = false; const by = {}, left = [];
        for(const f of FORMATS){
          const q = num(x.sales?.[k]?.[f]);
          if(q === null) continue;
          entered = true;
          if(q === 0){ by[f] = 0; continue; }
          if(items[f].unit === null){ left.push(f); continue; }
          by[f] = q * (items[f].range ? items[f].range[k] : items[f].unit); gross += by[f];
        }
        const tax = wht === null ? 0 : gross * Math.min(wht, 100) / 100;
        scenarios[k] = {entered, by, left, gross:round(gross, cur), withheld:round(tax, cur), net:round(gross - tax, cur), planning: fx === null ? null : (gross - tax) * fx};
      }
      if(hasSales(x) || code === state.market){
        stores.push({code, name:STORES[code].name, currency:cur, items, fx, wht, scenarios});
      }
      if(hasSales(x)){
        const names = {ebook:'Kindle sales', kenp:'pages read', pb:'paperback sales', hc:'hardcover sales'};
        const kindle = SCENARIOS.some(k => scenarios[k].by.ebook) && items.ebook.check;
        if(kindle) missing.push(STORES[code].name + ' Kindle eBook: ' + kindle);
        if(book.selectEstimated && SCENARIOS.some(k => scenarios[k].by.kenp)) missing.push(STORES[code].name + ' pages read are counted on an estimated KDP Select term. Confirm its end date in the Pipeline tab.');
        const left = new Set(SCENARIOS.flatMap(k => scenarios[k].left));
        left.forEach(f => missing.push(STORES[code].name + ' ' + names[f] + ' are not counted: ' + (items[f].problem || 'enter a price.')));
        if(fx === null) missing.push(STORES[code].name + ' is not in the ' + state.planning + ' total: enter an exchange rate.');
        if(wht === null) missing.push('No withholding tax is entered for ' + STORES[code].name + ', so its royalties are before tax.');
      }
    }
    const otherTax = num(state.otherTax), totals = {};
    for(const k of SCENARIOS){
      const used = stores.filter(s => s.scenarios[k].entered);
      const royalties = used.reduce((a, s) => a + (s.scenarios[k].planning ?? 0), 0);
      const before = royalties - monthly, tax = otherTax === null ? 0 : Math.max(0, before) * Math.min(otherTax, 100) / 100;
      const after = before - tax;
      totals[k] = {entered:used.length > 0, partial:used.some(s => s.fx === null || s.scenarios[k].left.length), royalties:round(royalties, state.planning), after:round(after, state.planning),
        payback: used.length && startup > 0 && after > 0 ? startup / after : null};
    }
    const active = stores.find(s => s.code === state.market), breakEven = {};
    for(const f of FORMATS){
      const unit = active.items[f].unit;
      if(!unit || active.fx === null) continue;
      const net = unit * (1 - Math.min(active.wht || 0, 100) / 100) * active.fx;
      if(net > 0) breakEven[f] = {perMonth:monthly > 0 ? Math.ceil(monthly / net - 1e-9) : null, startup:startup > 0 ? Math.ceil(startup / net - 1e-9) : null};
    }
    return {planning:state.planning, planningMonth, india, select, pages, trim, monthly, startup, stores, active, totals, breakEven, missing:[...new Set(missing)], otherTax};
  }

  const STRICT_NUM_RE = /^-?\d+(?:\.\d+)?$/;
  const csvCell = v => {
    const raw = String(v ?? '');
    const stripped = raw.replace(/^[\s,"';]+/, '');
    const isNum = STRICT_NUM_RE.test(raw.trim()) && !/[\r\n,"';]/.test(raw);
    const safe = (!isNum && /^[=+\-@\t\r]/.test(stripped)) || (!isNum && /^[\t\r]/.test(raw)) ? "'" + raw : raw;
    return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  function csv(state, r){
    const names = {ebook:'Kindle eBook', kenp:'Kindle Unlimited pages read', pb:'Paperback', hc:'Hardcover'};
    const rows = [['Store','Currency','Format','List price','Royalty rate','Print or delivery cost','Royalty per unit','Low per month','Base per month','High per month','Note']];
    for(const s of r.stores){
      const x = {...blankStore(), ...state.stores?.[s.code]};
      for(const f of FORMATS){
        const i = s.items[f];
        rows.push([s.name, s.currency, names[f], f === 'kenp' ? '' : x[f], i.rate ? i.rate + '%' : '', i.cost ?? i.fee ?? '', i.unit ?? (i.unavailable ? 'UNAVAILABLE' : 'MISSING'),
          ...SCENARIOS.map(k => x.sales?.[k]?.[f] ?? ''), i.problem || i.check || (i.range && (i.range.low !== i.range.base || i.range.high !== i.range.base) ? 'Low uses ' + i.range.low + ' and high uses ' + i.range.high : i.cut ? '60% from ' + i.cut.from + (i.cutBy === 'you' ? ', typed by you' : ', ' + i.cut.source.url + ', verified by ' + i.cut.source.verifiedBy + ' on ' + i.cut.source.verifiedOn) : '')]);
      }
      if(s.currency !== r.planning) rows.push([s.name, s.currency, 'Exchange rate to ' + r.planning, s.fx ?? 'MISSING', '', '', '', '', '', '', x.fxDate ? 'dated ' + x.fxDate : '']);
    }
    rows.push(['TOTAL AFTER COSTS', r.planning, '', '', '', '', '', ...SCENARIOS.map(k => r.totals[k].entered ? r.totals[k].after : ''), r.missing.join(' ')]);
    rows.push([], ['Planning month', r.planningMonth], ['India digital status', r.india.status, r.india.reason], ['Scenario sales numbers were typed by the user. They are not forecasts.']);
    for(const src of Object.values(SOURCES)) rows.push([src.title, src.url, 'copy dated ' + (src.copyDate || 'unknown'), 'read ' + src.readOn]);
    for(const src of VERIFIED) rows.push([src.title, src.url, src.verifiedBy ? 'verified by ' + src.verifiedBy : 'verified', src.verifiedOn]);
    return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }

  const VERIFIED = Object.freeze([PB_CUT, HC_CUT, BELOW_RULE, TAX_RULE, INDIA_TRANSITION, ...EBOOK_RULES, ...HC_RULES]);
  const api = {SOURCES, VERIFIED, INDIA_TRANSITION, indiaDigitalStatus, currentPlanningMonth, EBOOK_TAX, EBOOK_OPEN, TAX_RATES, EBOOK_RULES, HC_SOLD, HC_RULES, unsureEbook, noCost, MISSING, PRINT_CUT, CUT_SOURCES:[PB_CUT, HC_CUT], BELOW_RULE, TAX_RULE, units, unsure, FUND, STORES, EBOOK, PB, HC, offered, cutFor, checkCuts, missingCuts, INKS, FORMATS, SCENARIOS, num, round, money, ebook, printCost, print, blankStore, blankState, estimate, csv};
  root.DampyRoyalty = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
