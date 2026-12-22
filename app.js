/* ============================================================================
   Andina Pay — interactive prototype.
   Employee: invite → identity check → dollar balance → card → first payment
             → FX quote → withdrawal to a local bank.
   Company admin: funding, employees, limits, time-to-available.
   Ledger: the append-only book everything else reads.
   Partner services (identity, card issuing, stablecoin funding) are mocked
   behind the three adapters at the bottom of this file. Non-production.
   ========================================================================== */
(function () {
  const C = window.AP_CONFIG;
  const L = window.Ledger;
  const $app = document.getElementById('app');

  /* ---------------------------------------------------------------- state */
  function fresh() {
    return {
      view: 'employee',
      adminPage: 'overview',
      adminFilter: 'all',
      step: 'invite',
      sheet: null,
      country: C.seed.employee.country,
      program: C.seed.program,
      kyc: { status: 'none', attempts: 0, pep: false, foreignTax: false, enhanced: false },
      card: { issued: false, last4: '0192', frozen: C.failures.cardFrozen, limit: C.card.defaultMonthlyLimit, spent: 0 },
      book: L.create(),
      funding: null,
      holds: [],
      quote: null,
      withdraw: { amount: '', bank: '', error: null, result: null, notice: null },
      // Saved bank accounts live on the profile; the default prefills a withdrawal.
      banks: [{ alias: 'Interbank', number: seedAccount(C.countries[C.seed.employee.country].bankLen), isDefault: true }],
      newBank: { alias: '', number: '' },
      showCardDetails: false,
      // Per-employee spend rules set by the company admin. Key = employee name.
      rules: {},
      rulesFor: null,
      pay: { merchant: 'Cabify', amount: '17.25', result: null },
      pool: C.seed.companyPool,
      failures: Object.assign({}, C.failures),
      metrics: { fundedAt: null, availableAt: null },
      note: null
    };
  }
  // A plausible-looking account number of the right length, same every time.
  function seedAccount(len) { return String(Math.PI).replace('.', '').repeat(3).slice(0, len); }
  let S = fresh();

  /* -------------------------------------------------------------- helpers */
  const money = (n, dec = 2) =>
    Number(n).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });

  function amount(n, size, mods, sign) {
    const neg = n < 0;
    const v = Math.abs(n);
    const parts = money(v).split('.');
    const cls = ['ap-amount', 'ap-amount--' + (size || 'md')].concat(mods || []).join(' ');
    const s = sign || (neg ? '−' : '');
    return `<span class="${cls}">${s}<span class="ap-amount-cur">US$</span>` +
           `<span class="ap-amount-int">${parts[0]}</span><span class="ap-amount-dec">.${parts[1]}</span></span>`;
  }

  function local(usd) {
    const c = C.countries[S.country];
    const dec = (c.currency === 'CLP' || c.currency === 'COP') ? 0 : 2;
    return c.currency + ' ' + money(usd * c.rate, dec);
  }

  const esc = s => String(s).replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  const country = () => C.countries[S.country];
  const spread = () => C.pricing.fxSpread[C.pricing.segment];

  const I = {
    down:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7 7 17"/><path d="M17 17H7V7"/></svg>',
    up:    '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>',
    clock: '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    check: '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L19 7"/></svg>',
    x:     '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>',
    alert: '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 4.3 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
    undo:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 4v4h4"/></svg>',
    cal:   '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
    card:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>',
    home:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1Z"/></svg>',
    user:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
    move:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h13l-3-3M20 15H7l3 3"/></svg>',
    snow:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9"/></svg>',
    shop:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
    eye:   '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    bank:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10 12 4l9 6"/><path d="M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/></svg>',
    plus:  '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
    mark:  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true"><circle cx="17" cy="6.5" r="3.2" fill="var(--maiz)"/><path d="M3 20h18M6 20v-4h5M11 16v-4h5M16 12v-2.2" stroke="var(--lago)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    id:    '<svg class="ap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.6-1.3 1.7-2 3-2s2.4.7 3 2M15 10h3M15 14h3"/></svg>'
  };

  const MERCHANTS = {
    Cabify:  { cat: 'Transport',     amt: '17.25' },
    Spotify: { cat: 'Subscriptions', amt: '11.99' },
    Repsol:  { cat: 'Fuel',          amt: '42.10' }
  };

  // Categories where the cleared amount often differs from the auth (tips, fuel pre-auths, hotels).
  const VARIABLE_CATS = ['Fuel', 'Restaurants', 'Hotels', 'Car rental'];

  const badge = (tone, icon, text) =>
    `<span class="ap-badge"${tone ? ` data-tone="${tone}"` : ''}>${icon || ''}${esc(text)}</span>`;

  function banner(tone, title, body, actions) {
    return `<div class="ap-banner" data-tone="${tone}">${
      tone === 'negative' ? I.x : tone === 'pending' ? I.alert : tone === 'positive' ? I.check : I.clock}
      <div class="ap-banner-body"><p class="ap-banner-title">${esc(title)}</p>
      <p>${body}</p></div><div class="ap-banner-actions">${actions || ''}<button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="dismiss" aria-label="Dismiss">${I.x}</button></div></div>`;
  }

  /* --------------------------------------------------------------- adapters
     Mocked partners. Each one is an interface, which is the point: "the
     stablecoin partner must not be user-visible" is what lets you swap it.  */
  // Programme-wide blocked categories plus whatever the admin set for this person.
  const blockedFor = name => C.card.blockedCategories.concat((S.rules[name] && S.rules[name].blocked) || []);
  // Everything the pool must cover, across every account: what we owe employees
  // (this one live, the rest seeded) plus what we owe the network until settlement.
  const totalOwed = () => L.round(L.liability(S.book) + C.seed.otherLiabilities + L.payable(S.book));
  const Adapters = {
    identity: {
      verify() {
        S.kyc.attempts++;
        if (S.failures.kycBlurryPhoto && S.kyc.attempts === 1) return { ok: false, reason: 'blurry' };
        return { ok: true };
      }
    },
    issuer: {
      // The authorisation path. Reads the ledger. Never the chain.
      authorise(amountUsd, merchant, category) {
        const b = L.balances(S.book);
        if (!S.card.issued) return { approved: false, reason: 'No card issued' };
        if (S.card.frozen) return { approved: false, reason: 'Card is frozen' };
        if (blockedFor(C.seed.employee.name).indexOf(category) >= 0) return { approved: false, reason: 'Category not allowed' };
        if (S.card.spent + amountUsd > S.card.limit) return { approved: false, reason: 'Over the monthly limit' };
        if (amountUsd > b.available) return { approved: false, reason: 'Not enough available' };
        return { approved: true };
      }
    },
    stablecoin: {
      // On/off-ramp + treasury. The pool is the collateral that backs every
      // balance in the ledger: sum of what we owe can never exceed it.
      // Crediting an employee moves money inside the partner — the pool is
      // unchanged. Only a bank payout and a card settlement are real outflows.
      canAssign(amountUsd) { return totalOwed() + amountUsd <= S.pool; },
      payout(amountUsd) {
        if (S.failures.bankDetailsWrong) return { ok: false };
        S.pool = L.round(S.pool - amountUsd);
        return { ok: true };
      },
      settle(amountUsd) { S.pool = L.round(S.pool - amountUsd); }
    }
  };

  /* ---------------------------------------------------------------- timers */
  let tick = null;
  function startTicking() {
    if (tick) return;
    tick = setInterval(() => {
      let dirty = false;
      if (S.funding && !S.funding.arrived && !S.failures.fundingDelayed && Date.now() >= S.funding.etaAt) {
        L.movements.fundingAvailable(S.book, S.funding.amount, S.funding.ref);
        S.funding.arrived = true;
        S.metrics.availableAt = Date.now();
        dirty = true;
      }
      if (S.quote) {
        const left = quoteLeft();
        if (left <= 0) makeQuote(S.quote.amount, S.quote.refreshes + 1);   // the rate rolls over by itself
        else S.quote.state = left <= C.pricing.quoteWarnSeconds ? 'expiring' : 'live';
        dirty = true;
      }
      if (S.showCardDetails && Date.now() > S.detailsUntil) { S.showCardDetails = false; dirty = true; }
      if (S.funding && !S.funding.arrived && S.view === 'employee') dirty = true;
      if (dirty) render();
    }, 1000);
  }
  const quoteLeft = () => Math.max(0, Math.ceil((S.quote.expiresAt - Date.now()) / 1000));
  const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

  /* ------------------------------------------------------------ the shell */
  function render() {
    const a = document.activeElement;
    const keep = a && a.id && $app.contains(a)
      ? { id: a.id, start: a.selectionStart, end: a.selectionEnd } : null;
    const tabs = [['employee', 'Employee'], ['admin', 'Company admin'], ['ledger', 'Ledger'],
                  ['arch', 'Architecture'], ['gtm', 'Go to market'], ['record', 'AI record']];
    $app.innerHTML = `
      <header class="shell-head">
        <div class="shell-brand">
          ${I.mark}
          <span><b>Andina Pay</b><small>prototype · not production</small></span>
        </div>
        <div class="ap-seg" role="tablist">
          ${tabs.map(([k, n]) => `<button class="ap-seg-item" role="tab" aria-selected="${S.view === k}" data-act="view" data-v="${k}">${n}</button>`).join('')}
        </div>
        <button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="reset">Reset demo</button>
      </header>
      <div class="shell-body">
        ${S.view === 'employee' ? employeeView() : S.view === 'admin' ? adminView()
          : S.view === 'arch' ? archView() : S.view === 'gtm' ? gtmView()
          : S.view === 'record' ? recordView() : ledgerView()}
      </div>`;
    if (keep) {
      const el = document.getElementById(keep.id);
      if (el) {
        el.focus();
        try { el.setSelectionRange(keep.start, keep.end); } catch (e) { /* selects and checkboxes */ }
      }
    }
    if (S.view === 'employee') startTicking();
  }

  /* ----------------------------------------------------------- employee UI */
  function employeeView() {
    const inner = S.step === 'invite' ? screenInvite()
                : S.step === 'kyc' ? screenKyc()
                : screenHome();
    return `<div class="stage">
      <div class="phone">${inner}${S.sheet ? sheet() : ''}</div>
      ${demoRail()}
    </div>`;
  }

  function phoneHead(title, sub) {
    return `<header class="ph-head">
      <div style="display:flex;align-items:center;gap:12px">
        <span class="ap-avatar" data-kind="person" style="width:36px;height:36px;font-size:13px">${C.seed.employee.initials}</span>
        <div style="display:flex;flex-direction:column">
          <span style="font:400 12px/16px var(--font-sans);color:var(--ink-muted)">${esc(sub)}</span>
          <span style="font:600 16px/22px var(--font-sans);color:var(--ink)">${esc(title)}</span>
        </div>
      </div>
    </header>`;
  }

  function bottomNav() {
    return `<nav class="ap-bottomnav">
      <a class="ap-nav-item" ${S.sheet ? '' : 'aria-current="page"'} href="#" data-act="close">${I.home}Home</a>
      <a class="ap-nav-item" ${S.sheet === 'card' ? 'aria-current="page"' : ''} href="#" data-act="sheet" data-s="card">${I.card}Card</a>
      <a class="ap-nav-item" ${S.sheet === 'withdraw' ? 'aria-current="page"' : ''} href="#" data-act="sheet" data-s="withdraw">${I.move}Move money</a>
      <a class="ap-nav-item" ${S.sheet === 'profile' ? 'aria-current="page"' : ''} href="#" data-act="sheet" data-s="profile">${I.user}Profile</a>
    </nav>`;
  }

  /* 1 — invitation */
  function screenInvite() {
    const c = country();
    return `${phoneHead('Dollar account', C.seed.employer)}
    <main class="ph-main">
      <section class="pane">
        <p class="eyebrow">Step 1 of 3 · Invitation</p>
        <h1 class="t1">${esc(C.seed.employer)} set up a dollar account for you</h1>
        <p class="muted">Money from your employer arrives in US dollars. You spend it with a card
        anywhere the network is accepted, or withdraw it to your own bank account in local currency.</p>
        <dl class="ap-kv">
          <div class="ap-kv-row"><dt>Programme</dt><dd>${esc(S.program)}</dd></div>
          <div class="ap-kv-row"><dt>Employer</dt><dd>${esc(C.seed.employer)}</dd></div>
          <div class="ap-kv-row"><dt>Monthly card limit</dt><dd class="ap-num">US$ ${money(S.card.limit)}</dd></div>
        </dl>
        <div class="ap-field" style="margin-top:16px">
          <label class="ap-label" for="ctry">Country of residence</label>
          <select class="ap-input" id="ctry" data-act="country">
            ${Object.keys(C.countries).map(k => `<option value="${k}" ${k === S.country ? 'selected' : ''}>${C.countries[k].name}</option>`).join('')}
          </select>
          <p class="ap-help">Sets your identity check, your balance cap and where you can withdraw.</p>
        </div>
        ${!c.payrollAllowed ? `<p class="policy">${I.alert}<span><b>${esc(c.name)}:</b> wages can't be paid in a foreign currency here, so this account carries
          ${esc(S.program.toLowerCase())} money only — your salary keeps arriving the way it always has.</span></p>` : ''}
        ${!c.withdrawals ? `<p class="policy">${I.alert}<span><b>${esc(c.name)}:</b> withdrawals to a local bank are off. You can hold and spend, not cash out.</span></p>` : ''}
      </section>
    </main>
    <footer class="ph-foot"><button class="ap-btn ap-btn--primary ap-btn--lg ap-btn--block" data-act="accept">Accept invitation</button></footer>`;
  }

  /* 2 — identity check */
  function screenKyc() {
    const k = S.kyc;
    const body = k.status === 'retake'
      ? banner('pending', "Your ID photo was blurry. Nothing was submitted.",
          'Lay the document flat, fill the frame and avoid glare. Your details are still here — you only need the photo again.',
          '<button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="photo">Retake photo</button>')
      : k.status === 'review'
      ? (k.enhanced
          ? banner('info', 'Enhanced review', 'Because of your declaration, a compliance analyst reviews your file. Usually 1–2 business days. You can close the app.')
          : banner('info', 'Checking your identity', 'This usually takes under a minute. You can close the app.'))
      : k.status === 'verified'
      ? banner('positive', 'Identity verified', 'Your card can be issued now.')
      : '';
    return `${phoneHead('Identity check', C.seed.employer)}
    <main class="ph-main">
      <section class="pane">
        <p class="eyebrow">Step 2 of 3 · Identity check</p>
        <h1 class="t1">We need to confirm it's you</h1>
        <p class="muted">Every account holder is checked before a card is issued.
        ${esc(country().name)} requires a <b>${esc(country().kycTier)}</b> check.</p>
        ${k.status === 'none' || k.status === 'retake' ? `<div class="ap-field" style="margin-bottom:12px">
          <p class="ap-label">Declarations</p>
          <div class="ap-switch-row" style="margin-top:8px"><label for="pep">I am, or have been, a politically exposed person, or a close relative or associate of one</label>
            <input class="ap-switch" type="checkbox" id="pep" ${k.pep ? 'checked' : ''} data-act="kyc-decl" data-k="pep"></div>
          ${country().kycTier === 'enhanced' ? `<div class="ap-switch-row" style="margin-top:8px"><label for="ftax">I am a tax resident of a country other than ${esc(country().name)}</label>
            <input class="ap-switch" type="checkbox" id="ftax" ${k.foreignTax ? 'checked' : ''} data-act="kyc-decl" data-k="foreignTax"></div>` : ''}
        </div>` : ''}
        <div class="shot">${I.id}<span>Front of your ID document</span></div>
        ${body}
        <ol class="ap-timeline" style="margin-top:16px">
          <li class="ap-step" data-state="${k.status === 'none' ? 'current' : 'done'}"><span class="ap-step-marker">${k.status === 'none' ? '' : I.check}</span>
            <div class="ap-step-body"><p class="ap-step-title">Photo of your ID</p><p class="ap-step-meta">${k.attempts ? k.attempts + ' attempt' + (k.attempts > 1 ? 's' : '') : 'Not started'}</p></div></li>
          <li class="ap-step" data-state="${k.status === 'verified' ? 'done' : k.status === 'review' ? 'current' : k.status === 'retake' ? 'failed' : 'upcoming'}">
            <span class="ap-step-marker">${k.status === 'verified' ? I.check : k.status === 'retake' ? I.x : ''}</span>
            <div class="ap-step-body"><p class="ap-step-title">Checks and screening</p><p class="ap-step-meta">Sanctions and PEP lists${k.enhanced ? ' · enhanced review' : ''}</p></div></li>
          <li class="ap-step" data-state="${k.status === 'verified' ? 'done' : 'upcoming'}"><span class="ap-step-marker">${k.status === 'verified' ? I.check : ''}</span>
            <div class="ap-step-body"><p class="ap-step-title">Account open</p><p class="ap-step-meta">Dollar balance and card</p></div></li>
        </ol>
      </section>
    </main>
    <footer class="ph-foot">${
      k.status === 'verified'
        ? '<button class="ap-btn ap-btn--primary ap-btn--lg ap-btn--block" data-act="open-account">Open my account</button>'
        : `<button class="ap-btn ap-btn--primary ap-btn--lg ap-btn--block" data-act="photo">${k.status === 'retake' ? 'Retake photo' : 'Take photo of ID'}</button>`
    }</footer>`;
  }

  /* 3 — the account */
  function screenHome() {
    const b = L.balances(S.book);
    const c = country();
    const fundingPending = S.funding && !S.funding.arrived;
    const lateFunding = fundingPending && Date.now() > S.funding.etaAt;
    return `${phoneHead('Dollar account', C.seed.employer)}
    <main class="ph-main" style="padding-bottom:84px">
      ${S.note ? banner(S.note.tone, S.note.title, S.note.body, S.note.action || '') : ''}
      <section class="ap-balance" aria-label="Balance">
        <div class="ap-balance-label" style="justify-content:space-between"><span>Available to spend</span>${badge('brand', '', 'USD')}</div>
        <div>${amount(b.available, 'xl')}</div>
        ${b.incoming > 0 ? `<div class="ap-balance-part"><span class="ap-balance-part-head"><span class="ap-dot ap-dot--incoming"></span>US$ ${money(b.incoming)} on the way</span>
            <span class="ap-balance-part-note">${lateFunding ? 'Delayed · ask ' + esc(C.seed.employer) : esc(S.program) + ' from ' + esc(C.seed.employer) + ' · available in ~' + Math.max(1, Math.ceil((S.funding.etaAt - Date.now()) / 1000)) + ' min'}</span></div>` : ''}
      </section>

      <div class="row3" style="grid-template-columns:1fr 1fr">
        <button class="ap-btn ap-btn--primary ap-btn--lg" data-act="sheet" data-s="pay">${I.shop}Pay with card</button>
        <button class="ap-btn ap-btn--secondary ap-btn--lg" data-act="sheet" data-s="withdraw" ${c.withdrawals && blockedFor(C.seed.employee.name).indexOf('Cash withdrawal') < 0 ? '' : 'disabled'}>${I.up}Withdraw</button>
      </div>

      ${S.card.issued ? cardStrip() : `<section class="pane">
        <h2 class="t3">Your card is ready to issue</h2>
        <p class="muted">A virtual card you can use straight away, anywhere the network is accepted.</p>
        <button class="ap-btn ap-btn--primary" data-act="issue-card">Issue virtual card</button>
      </section>`}

      ${activity()}
    </main>
    ${bottomNav()}`;
  }

  function cardStrip() {
    const pct = Math.min(100, Math.round(S.card.spent / S.card.limit * 100));
    return `<section class="strip">
      <div class="ap-card ap-card--sm" data-state="${S.card.frozen ? 'frozen' : 'active'}" style="flex:none">
        <div class="ap-card-art"><span class="t1"></span></div>
      </div>
      <div class="ap-meter" style="flex:1;min-width:0">
        <div class="ap-meter-head"><span style="color:var(--ink);font-weight:500">Virtual card ··· ${S.card.last4}</span>
          <span><strong>US$ ${money(S.card.spent)}</strong> of ${money(S.card.limit, 0)}</span></div>
        <div class="ap-meter-track"><span class="ap-meter-fill" style="width:${pct}%"></span></div>
        <div class="ap-meter-note">${S.card.frozen ? 'Frozen · payments will be declined' : 'Monthly limit set by your employer · resets Jan 1'}</div>
      </div>
    </section>`;
  }

  function activity() {
    // One row per payment: the auth row changes state; a clearing only adds a row for the difference.
    const rows = S.book.entries.slice().reverse().filter(e => e.type !== 'funding.available' && e.type !== 'network.settled'
      && e.type !== 'card.released' && !(e.type === 'card.cleared' && !e.meta.adjusted));
    if (!rows.length) return `<section class="pane"><h2 class="t3">Activity</h2><p class="muted">Nothing yet. When your employer sends money it shows up here first as <b>Incoming</b>.</p></section>`;
    return `<section class="list">
      <div class="list-head"><h2 class="t3">Activity</h2></div>
      ${rows.map(txRow).join('')}
    </section>`;
  }

  function txRow(e) {
    const t = e.type;
    if (t === 'funding.received') {
      const done = S.funding && S.funding.arrived;
      return row(I.down, 'funding', esc(C.seed.employer), esc(S.program) + ' · ' +
        (done ? badge('positive', I.check, 'Available') : badge('info', I.down, 'Incoming')),
        amount(e.delta.incoming, 'md', ['ap-amount--in'], '+'), '');
    }
    if (t === 'card.auth') {
      const h = S.holds.find(x => x.ref === e.ref) || {};
      const released = !h.open && S.book.entries.some(x => x.type === 'card.released' && x.ref === e.ref);
      if (released) return row(I.undo, null, esc(e.memo), 'Card payment · ' + badge('', I.undo, 'Released'),
        amount(-Math.abs(e.delta.available), 'md', ['ap-amount--void']), 'Hold returned to Available');
      // Approved is what happened at the till; clearing only shows up as an adjustment or a release.
      const mayVary = h.open && VARIABLE_CATS.indexOf((MERCHANTS[h.merchant] || {}).cat) >= 0;
      return row(null, null, esc(e.memo), 'Card payment · ' + badge('positive', I.check, 'Approved'),
        amount(-Math.abs(e.delta.available), 'md'), (h.localAmount || '') + (mayVary ? ' · final amount may vary' : ''), e.memo.slice(0, 2).toUpperCase());
    }
    if (t === 'card.declined') {
      return row(null, null, esc(e.meta ? e.memo.split(' — ')[0] : e.memo), 'Card payment · ' + badge('negative', I.x, 'Declined'),
        amount(-e.meta.amount, 'md', ['ap-amount--void']), esc(e.meta.reason), e.memo.slice(0, 2).toUpperCase(), true);
    }
    if (t === 'card.cleared') {
      // Only adjusted clearings reach here: show the difference, not the total again.
      const diff = L.round(e.meta.finalAmount - e.meta.holdAmount);
      return row(null, null, esc(e.memo), 'Final amount adjustment · ' + badge('positive', I.check, 'Completed'),
        amount(-diff, 'md'), '≈ ' + local(Math.abs(diff)) + ' · total US$ ' + money(e.meta.finalAmount), e.memo.slice(0, 2).toUpperCase());
    }
    if (t === 'card.released') {
      return row(I.undo, null, esc(e.memo.split(' — ')[0]), badge('', I.undo, 'Released'), amount(e.delta.available, 'md', ['ap-amount--void']), 'Hold returned to Available');
    }
    if (t === 'withdrawal.sent') {
      return row(I.up, 'withdrawal', esc(e.memo), 'Withdrawal · ' + badge('info', I.up, 'Sending'), amount(e.delta.available, 'md'), e.meta.localAmount || '');
    }
    if (t === 'withdrawal.returned') {
      return row(I.undo, 'withdrawal', esc(e.memo.split(' — ')[0]), badge('negative', I.alert, 'Returned — check bank details'),
        amount(e.delta.available, 'md', ['ap-amount--in'], '+'), 'Money is back in Available');
    }
    return '';
  }

  function row(icon, kind, title, meta, amt, sub, initials, declined) {
    const av = icon
      ? `<span class="ap-avatar"${kind ? ` data-kind="${kind}"` : ''}>${icon}</span>`
      : `<span class="ap-avatar"${declined ? ' data-declined="true"' : ''}>${esc(initials || '··')}</span>`;
    return `<div class="ap-tx">${av}
      <span class="ap-tx-main"><span class="ap-tx-title">${title}</span><span class="ap-tx-meta">${meta}</span></span>
      <span class="ap-tx-side">${amt}${sub ? `<span class="ap-tx-sub">${sub}</span>` : ''}</span></div>`;
  }

  /* ------------------------------------------------------------- the sheets */
  function sheet() {
    const inner = S.sheet === 'pay' ? sheetPay() : S.sheet === 'withdraw' ? sheetWithdraw()
                : S.sheet === 'profile' ? sheetProfile() : sheetCard();
    return `<div class="sheet-scrim" data-act="close"></div><div class="sheet">${inner}</div>`;
  }

  function sheetCard() {
    const head = `<div class="sheet-head"><h2 class="t2">Your card</h2><button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="close">Close</button></div>`;
    if (!S.card.issued) {
      return `${head}
        <section class="pane">
          <h3 class="t3">No card yet</h3>
          <p class="muted">Issue a virtual card and it works straight away — online and in wallets. A physical one can follow.</p>
          <button class="ap-btn ap-btn--primary" data-act="issue-card">Issue virtual card</button>
        </section>`;
    }
    const d = S.showCardDetails;
    return `${head}
      <div class="ap-card" data-state="${S.card.frozen ? 'frozen' : 'active'}">
        <div class="ap-card-art">
          <div class="ap-card-top"><span class="ap-card-kind">Virtual</span>${S.card.frozen ? badge('info', I.snow, 'Frozen') : badge('positive', I.check, 'Active')}</div>
          <div class="ap-card-num ap-mono">${d ? '4821 0093 7714 ' + S.card.last4 : '4821 •••• •••• ' + S.card.last4}</div>
          <div class="ap-card-foot"><span>${esc(C.seed.employee.name)}</span><span class="ap-mono">${d ? '12/29 · CVV 317' : '12/29'}</span></div>
        </div>
      </div>
      <div class="row3" style="margin-top:12px;grid-template-columns:1fr 1fr">
        <button class="ap-btn ap-btn--secondary" data-act="card-details">${I.eye}${d ? 'Hide details' : 'Show details'}</button>
        <button class="ap-btn ap-btn--primary" data-act="sheet" data-s="pay">${I.shop}Pay with card</button>
      </div>
      <div class="ap-switch-row" style="margin-top:16px">
        <label for="frz">Freeze card</label>
        <input class="ap-switch" type="checkbox" id="frz" ${S.card.frozen ? 'checked' : ''} data-act="freeze">
      </div>
      <p class="ap-help">${d ? 'Details are shown for 60 seconds and never stored on this device — the card number lives at the processor.' : 'Freezing stops new payments at once. Holds already placed still settle.'}</p>`;
  }

  function sheetPay() {
    const merchants = MERCHANTS;
    const head = `<div class="sheet-head"><h2 class="t2">Pay with card</h2><button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="close">Close</button></div>`;
    if (!S.card.issued) {
      return `${head}${banner('pending', 'You need a card first', 'Issue the virtual card and come back — it takes one tap.',
        '<button class="ap-btn ap-btn--primary ap-btn--sm" data-act="issue-card">Issue virtual card</button>')}`;
    }
    return `${head}
      <div class="ap-field"><label class="ap-label" for="mch">Merchant</label>
        <select class="ap-input" id="mch" data-act="merchant">
          ${Object.keys(merchants).map(m => `<option ${m === S.pay.merchant ? 'selected' : ''}>${m} · ${merchants[m].cat}</option>`).join('')}
        </select></div>
      <div class="ap-field" style="margin-top:12px"><label class="ap-label" for="pam">Amount · USD</label>
        <input class="ap-input ap-num" id="pam" value="${esc(S.pay.amount)}" data-act="pay-amount" inputmode="decimal"></div>
      <button class="ap-btn ap-btn--primary ap-btn--lg ap-btn--block" style="margin-top:16px" data-act="authorise">${I.shop}Pay US$ ${money(Number(S.pay.amount) || 0)}</button>`;
  }

  function sheetWithdraw() {
    const c = country();
    const q = S.quote;
    const w = S.withdraw;
    if (w.result) {
      return `<div class="sheet-head"><h2 class="t2">Withdrawal</h2><button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="close">Close</button></div>
        ${w.result.ok
          ? banner('positive', 'On its way — ' + esc(w.result.localAmount), 'Usually arrives the same day. You can follow it in Activity.')
          : banner('negative', 'Returned — check bank details',
              'The bank rejected the account number, so the money is back in Available. Nothing was lost; the account holder name has to match yours.')}
        <button class="ap-btn ap-btn--secondary ap-btn--block" style="margin-top:16px" data-act="close">Back to account</button>`;
    }
    const cashBlocked = blockedFor(C.seed.employee.name).indexOf('Cash withdrawal') >= 0;
    if (!c.withdrawals || cashBlocked) {
      return `<div class="sheet-head"><h2 class="t2">Withdraw to bank</h2><button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="close">Close</button></div>
        ${!c.withdrawals
          ? banner('pending', 'Not available in ' + esc(c.name) + ' yet', 'Withdrawals to a local bank are off. You can hold dollars and pay with the card.')
          : banner('pending', 'Cash-outs are blocked by ' + esc(C.seed.employer), 'Your employer turned off cash withdrawals for this account. You can still pay with the card.')}`;
    }
    const left = q ? quoteLeft() : 0;
    return `<div class="sheet-head"><h2 class="t2">Withdraw to bank</h2><button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="close">Close</button></div>
      ${w.notice ? banner('negative', 'Not enough Available any more', w.notice) : ''}
      <div class="ap-amountfield" data-state="${w.error === 'amount' ? 'error' : ''}">
        <div class="ap-amountfield-row"><span class="ap-currency">US$</span>
          <input class="ap-amountfield-input ap-num" id="wam" value="${esc(w.amount)}" placeholder="0.00" data-act="wd-amount" inputmode="decimal"></div>
        <div class="ap-amountfield-meta"><span style="${w.error === 'amount' ? 'color:var(--negative);font-weight:500' : ''}">${w.error === 'amount' ? 'More than your Available balance (US$ ' + money(L.balances(S.book).available) + ')' : 'Available US$ ' + money(L.balances(S.book).available)}</span>
          <button data-act="wd-max">Use max</button></div>
      </div>
      ${q ? `<div class="ap-quote" data-state="${q.state}" style="margin-top:16px">
        <div class="ap-quote-rows">
          <div class="ap-quote-row"><span>Rate</span><strong class="ap-num">1 USD = ${money(q.rate, 2)} ${c.currency}</strong></div>
          <div class="ap-quote-row"><span>Andina fee ${(spread() * 100).toFixed(1)}% (included)</span><strong class="ap-num">US$ ${money(q.fee)}</strong></div>
          <div class="ap-quote-row ap-quote-row--total"><span>You receive</span><strong class="ap-num">${esc(q.localAmount)}</strong></div>
        </div>
        <div class="ap-quote-meter"><span style="width:${Math.round(left / q.ttl * 100)}%"></span></div>
        <div class="ap-quote-timer">${(q.refreshes ? 'Rate updated — check the amount you receive · ' : '') + 'held for ' + mmss(left)}</div>
      </div>` : ''}
      <div class="ap-field" style="margin-top:16px" data-state="${w.error === 'bank' ? 'error' : ''}">
        <label class="ap-label" for="bk">Your account · ${esc(c.bankLabel)}${defaultBank() && w.bank === defaultBank().number ? ' · ' + esc(defaultBank().alias) + ' (default)' : ''}</label>
        <input class="ap-input ap-mono" id="bk" value="${esc(w.bank)}" placeholder="${'0'.repeat(Math.min(c.bankLen, 22))}" data-act="wd-bank" inputmode="numeric">
        <p class="ap-help">${w.error === 'bank' ? 'That is not a valid ' + esc(c.bankLabel.split(' ')[0]) + '. Check the digits.' : 'Must be in your own name. We show the holder name before you confirm.'}</p>
      </div>
      ${q ? `<button class="ap-btn ap-btn--primary ap-btn--lg ap-btn--block" style="margin-top:16px" data-act="confirm-wd">Withdraw ${esc(q.localAmount)}</button>`
          : `<button class="ap-btn ap-btn--primary ap-btn--lg ap-btn--block" style="margin-top:16px" data-act="quote" ${w.error === 'amount' ? 'disabled' : ''}>Get rate</button>`}`;
  }

  const defaultBank = () => S.banks.find(b => b.isDefault) || S.banks[0] || null;

  function sheetProfile() {
    const c = country();
    const nb = S.newBank;
    const lenOk = nb.number.length === c.bankLen;
    return `<div class="sheet-head"><h2 class="t2">Profile</h2><button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="close">Close</button></div>
      <dl class="ap-kv">
        <div class="ap-kv-row"><dt>Name</dt><dd>${esc(C.seed.employee.name)}</dd></div>
        <div class="ap-kv-row"><dt>Residence</dt><dd>${esc(c.name)}</dd></div>
        <div class="ap-kv-row"><dt>Programme</dt><dd>${esc(S.program)} · ${esc(C.seed.employer)}</dd></div>
        <div class="ap-kv-row"><dt>Identity</dt><dd>${S.kyc.status === 'verified' ? badge('positive', I.check, 'Verified') : badge('pending', I.clock, 'Pending')}</dd></div>
      </dl>
      <h3 class="t3" style="margin-top:16px">Bank accounts</h3>
      <p class="muted">Withdrawals go to the default account. Accounts must be in your own name.</p>
      <div class="list" style="margin-top:8px">
        ${S.banks.map((b, i) => `<div class="ap-tx">
          <span class="ap-avatar" data-kind="withdrawal">${I.bank}</span>
          <span class="ap-tx-main"><span class="ap-tx-title">${esc(b.alias)}</span>
            <span class="ap-tx-meta ap-mono">${esc(c.bankLabel.split(' ')[0])} ··· ${esc(b.number.slice(-4))}</span></span>
          <span class="ap-tx-side">${b.isDefault ? badge('brand', I.check, 'Default')
            : `<button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="bank-default" data-i="${i}">Make default</button>`}</span>
        </div>`).join('')}
      </div>
      <div class="pane" style="margin-top:12px">
        <h3 class="t3">Add a bank account</h3>
        <div class="ap-field"><label class="ap-label" for="nba">Bank or alias</label>
          <input class="ap-input" id="nba" value="${esc(nb.alias)}" placeholder="BCP, Scotiabank…" data-act="nb-alias"></div>
        <div class="ap-field" style="margin-top:10px"><label class="ap-label" for="nbn">${esc(c.bankLabel)}</label>
          <input class="ap-input ap-mono" id="nbn" value="${esc(nb.number)}" placeholder="${'0'.repeat(Math.min(c.bankLen, 22))}" data-act="nb-number" inputmode="numeric">
          <p class="ap-help">${nb.number.length && !lenOk ? nb.number.length + ' of ' + c.bankLen + ' digits' : 'We check the holder name before the first withdrawal.'}</p></div>
        <button class="ap-btn ap-btn--primary" style="margin-top:12px" data-act="bank-add" ${lenOk && nb.alias.trim() ? '' : 'disabled'}>${I.plus}Save and make default</button>
      </div>`;
  }

  /* --------------------------------------------------------------- demo rail */
  function demoRail() {
    const f = S.failures;
    const sw = (k, label, note) => `<div class="sw">
      <label class="sw-head"><input class="ap-switch" type="checkbox" ${f[k] ? 'checked' : ''} data-act="fail" data-k="${k}"><span>${label}</span></label>
      <p>${note}</p></div>`;
    return `<aside class="rail">
      <h2 class="t3">Demo controls</h2>
      <p class="muted">The failure states are the top five ticket drivers from the pack, in order of volume.
      Each one can be switched on before you run the flow.</p>
      ${sw('kycBlurryPhoto', 'Unreadable ID photo', '22% of tickets. The first attempt fails with a reason; the second works.')}
      ${sw('quoteExpiresFast', 'Rate expires while you read it', '14% of tickets. Cuts the hold to 8 seconds so it expires on screen.')}
      ${sw('bankDetailsWrong', 'Bank returns the withdrawal', '9% of tickets. The money comes back to Available.')}
      ${sw('fundingDelayed', 'Employer funding is late', 'Incoming stays Incoming past its ETA and names who to ask.')}
      ${sw('cardFrozen', 'Card is frozen', '7% of tickets. Every authorisation declines with the reason.')}
      <div class="rail-foot">
        <p class="muted" style="margin-bottom:8px">Jump to a step</p>
        <div class="rail-steps">
          <button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="goto" data-g="invite">Invitation</button>
          <button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="goto" data-g="kyc">Identity</button>
          <button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="goto" data-g="home">Account</button>
          <button class="ap-btn ap-btn--primary ap-btn--sm" data-act="demo-pay" title="Demo shortcut: skips identity and issues the card">Card payment ⚡</button>
        </div>
        <p class="muted" style="margin-top:8px;font-size:12px">⚡ is a demo shortcut: it skips identity checks. Nothing in the product itself allows that.</p>
      </div>
    </aside>`;
  }

  /* --------------------------------------------------- the company's roster */
  // Five people, one of whom is the live demo account. No database: the admin
  // pages are different reads of state that already exists in memory.
  function roster() {
    return [
      { n: C.seed.employee.name, i: 'VQ', t: C.seed.employee.team + ' · Lima', c: country().name, p: S.program,
        st: S.kyc.status === 'verified' ? ['positive', 'Active'] : S.kyc.status === 'none' && S.step === 'invite' ? ['', 'Invited'] : ['pending', 'KYC pending'],
        s: S.card.spent, l: S.card.limit, me: true },
      { n: 'Tomás Ferrer',   i: 'TF', t: 'Sales · Buenos Aires', c: 'Argentina', p: 'Reimbursement', st: ['positive', 'Active'], s: 842.10, l: 1500 },
      { n: 'Camila Ortiz',   i: 'CO', t: 'Field ops · Santiago', c: 'Chile',     p: 'Allowance',     st: ['positive', 'Active'], s: 311.00, l: 800 },
      { n: 'Rodrigo Mamani', i: 'RM', t: 'Logistics · La Paz',   c: 'Bolivia',   p: 'Benefit',       st: ['info', 'Frozen'],     s: 0,      l: 500 },
      { n: 'Lucía Peña',     i: 'LP', t: 'Finance · Lima',       c: 'Peru',      p: 'Reimbursement', st: ['pending', 'KYC pending'], s: 0, l: 1200 }
    ];
  }
  // The limit the rules engine actually applies: the admin's override if there is one.
  const limitFor = p => p.me ? S.card.limit : ((S.rules[p.n] && S.rules[p.n].limit) || p.l);
  const personRow = (p, withActions) => `<tr ${S.rulesFor === p.n ? 'style="background:var(--lago-soft)"' : ''}>
    <td><div class="ap-cell-main"><span class="ap-avatar ap-avatar--sm" data-kind="person">${p.i}</span>
      <div class="ap-cell-stack">${esc(p.n)}<small>${esc(p.t)}</small></div></div></td>
    <td class="is-muted">${esc(p.c)}</td>
    <td class="is-muted">${esc(p.p)}</td>
    <td>${badge(p.st[0], p.st[0] === 'positive' ? I.check : p.st[0] === 'info' ? I.snow : I.clock, p.st[1])}</td>
    <td class="is-num">${money(p.s)}</td>
    <td class="is-num is-muted">${money(limitFor(p))}</td>
    ${withActions ? `<td><button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="rules" data-n="${esc(p.n)}">Manage rules</button></td>` : ''}</tr>`;
  const PERSON_HEAD = '<th>Employee</th><th>Country</th><th>Programme</th><th>Status</th><th class="is-num">Spend · 30D</th><th class="is-num">Monthly limit</th>';

  /* ------------------------------------------------------------- admin view */
  function adminView() {
    const pages = [['overview', 'Overview', I.home, ''],
                   ['employees', 'Employees', I.user, String(C.seed.activeEmployees)],
                   ['cards', 'Cards & limits', I.card, '']];
    const page = S.adminPage === 'employees' ? employeesPage()
               : S.adminPage === 'cards' ? cardsPage()
               : overviewPage();
    return `<div class="admin">
      <nav class="ap-sidenav" aria-label="Main">
        <div class="ap-sidenav-brand">${I.mark}Andina Pay</div>
        ${pages.map(([k, n, ic, c]) => `<a class="ap-sidenav-item" href="#" data-act="apage" data-p="${k}"
          ${S.adminPage === k ? 'aria-current="page"' : ''}>${ic}${n}${c ? ` <span class="ap-tab-count">${c}</span>` : ''}</a>`).join('')}
      </nav>
      <main class="admin-main">${page}</main>
    </div>`;
  }

  function overviewPage() {
    const tta = S.metrics.fundedAt && S.metrics.availableAt
      ? Math.max(1, Math.round((S.metrics.availableAt - S.metrics.fundedAt) / 1000)) + 's'
      : '—';
    const pending = roster().filter(p => p.st[1] === 'KYC pending').length;
    const mine = L.liability(S.book);
    const owed = L.round(mine + C.seed.otherLiabilities);
    const due = L.payable(S.book);
    const headroom = L.round(S.pool - totalOwed());
    const rows = C.seed.fundingHistory;
    return `<header class="admin-head">
        <div><h1 class="t1">Overview</h1>
          <p class="muted">${C.seed.activeEmployees} employees with dollar accounts in Peru, Argentina, Chile and Bolivia</p></div>
        <button class="ap-btn ap-btn--primary" data-act="fund" title="${esc(S.program)} · credited from the pool to the employee's account">${I.down}Send US$ ${money(C.seed.firstFunding, 0)} to ${esc(C.seed.employee.name)}</button>
      </header>
      <div class="stats">
        ${stat('Pool balance', amount(S.pool, 'lg'), 'Held by the funding partner')}
        ${stat('Committed to employees', amount(owed, 'lg'), 'US$ ' + money(mine) + ' of it to ' + esc(C.seed.employee.name.split(' ')[0]))}
        ${stat('Headroom', amount(headroom, 'lg'), (due > 0 ? 'US$ ' + money(due) + ' awaiting settlement · ' : '') + (headroom < 5000 ? 'low — time to top up' : 'free to assign'))}
        ${stat('Card spend · 30D', amount(C.seed.cardSpend30d + S.card.spent, 'lg'), '<span class="ap-delta" data-trend="good">+8.4%</span> vs Nov')}
        ${stat('Active employees', '<span class="ap-num">' + C.seed.activeEmployees + '</span>', '6 invited · ' + pending + ' pending KYC')}
        ${stat('Time to available', '<span class="ap-num">' + tta + '</span>', 'This session, after you fund · target under 10 min')}
      </div>
      <div class="admin-cols">
        <section class="pane">
          <h2 class="t3">Money in</h2>
          <div class="ap-tablewrap"><table class="ap-table">
            <thead><tr><th>Date</th><th>Rail</th><th>Reference</th><th>State</th><th class="is-num">Amount</th></tr></thead>
            <tbody>${rows.map(r => `<tr>
              <td>${esc(r.date)}</td><td class="is-muted">${esc(r.rail)}</td>
              <td class="is-muted ap-mono">${esc(r.ref)}</td>
              <td>${r.state === 'settled' ? badge('positive', I.check, 'Settled') : badge('pending', I.clock, 'Converting')}</td>
              <td class="is-num">${money(r.amount)}</td></tr>`).join('')}</tbody>
          </table></div>
        </section>
        <aside class="admin-side">
          <section class="pane">
            <h2 class="t3">Where the money is</h2>
            <ol class="ap-timeline" style="margin-top:12px">
              <li class="ap-step" data-state="${S.funding ? 'done' : 'current'}"><span class="ap-step-marker">${S.funding ? I.check : ''}</span>
                <div class="ap-step-body"><p class="ap-step-title">You fund the pool</p><p class="ap-step-meta">Local rail, in your own currency</p></div></li>
              <li class="ap-step" data-state="${S.funding ? (S.funding.arrived ? 'done' : 'current') : 'upcoming'}"><span class="ap-step-marker">${S.funding && S.funding.arrived ? I.check : ''}</span>
                <div class="ap-step-body"><p class="ap-step-title">We credit the employee</p><p class="ap-step-meta">Shows as Incoming while it converts</p></div></li>
              <li class="ap-step" data-state="${S.funding && S.funding.arrived ? 'done' : 'upcoming'}"><span class="ap-step-marker">${S.funding && S.funding.arrived ? I.check : ''}</span>
                <div class="ap-step-body"><p class="ap-step-title">Spendable</p><p class="ap-step-meta">Target: under 10 minutes</p></div></li>
            </ol>
          </section>
        </aside>
      </div>`;
  }

  /* ------------------------------------------------------- admin · employees */
  function employeesPage() {
    const all = roster();
    const f = S.adminFilter;
    const shown = f === 'review' ? all.filter(p => p.st[1] === 'KYC pending')
                : f === 'frozen' ? all.filter(p => p.st[1] === 'Frozen')
                : all;
    const tabs = [['all', 'All employees', all.length],
                  ['review', 'KYC pending', all.filter(p => p.st[1] === 'KYC pending').length],
                  ['frozen', 'Frozen', all.filter(p => p.st[1] === 'Frozen').length]];
    const sel = all.find(p => p.n === S.rulesFor);
    return `<header class="admin-head">
        <div><h1 class="t1">Employees</h1>
        <p class="muted">Every person with a dollar account, the programme that funds them, and what they have spent this month.</p></div>
      </header>
      <section class="pane">
        <div class="ap-tabs" role="tablist">
          ${tabs.map(([k, n, c]) => `<button class="ap-tab" role="tab" aria-selected="${f === k}" data-act="afilter" data-f="${k}">${n} <span class="ap-tab-count">${c}</span></button>`).join('')}
        </div>
        <div class="ap-tablewrap"><table class="ap-table">
          <thead><tr>${PERSON_HEAD}<th>Actions</th></tr></thead>
          <tbody>${shown.length ? shown.map(p => personRow(p, true) +
              (sel && sel.n === p.n ? `<tr><td colspan="7" style="padding:0 0 16px;background:var(--lago-soft)">${rulesPanel(p)}</td></tr>` : '')).join('')
            : '<tr><td colspan="7" class="is-muted">Nobody in this state right now.</td></tr>'}</tbody>
        </table><div class="ap-table-foot"><span>${shown.length} of ${C.seed.activeEmployees} employees</span><span>Page 1 of 29</span></div></div>
      </section>
`;
  }

  // Spend rules for one person: limit, categories, programme. The same checks
  // the rules engine runs at authorisation, exposed to the admin.
  function rulesPanel(p) {
    const cats = ['Travel', 'Fuel', 'Meals', 'Software', 'Subscriptions', 'Cash withdrawal'];
    const r = S.rules[p.n] || { blocked: [] };
    const programmeBlocked = C.card.blockedCategories;
    const b = p.me ? L.balances(S.book) : null;
    return `<section class="pane" id="rules" style="margin:8px 12px 0;border-color:var(--lago)">
      <div style="display:flex;justify-content:space-between;align-items:start;gap:12px">
        <div><h2 class="t3">Rules · ${esc(p.n)}</h2><p class="muted">${esc(p.t)} · ${esc(p.c)}${p.me ? ' · live account' : ''}</p></div>
        <button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="rules-close">Close</button>
      </div>
      <div class="admin-cols" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr));margin-top:4px">
        <div>
          <div class="ap-field"><label class="ap-label" for="rlim">Monthly card limit · USD</label>
            <input class="ap-input ap-num" id="rlim" value="${limitFor(p)}" data-act="rule-limit" data-n="${esc(p.n)}" inputmode="numeric">
            <p class="ap-help">Spent so far this month: US$ ${money(p.s)}. Checked at every authorisation.</p></div>
          ${p.me ? `<div class="ap-field" style="margin-top:12px">
            <label class="ap-label" for="prg">Programme</label>
            <select class="ap-input" id="prg" data-act="program">
              ${['Reimbursement', 'Benefit', 'Allowance', 'Payroll'].map(x =>
                `<option ${x === S.program ? 'selected' : ''} ${x === 'Payroll' && !country().payrollAllowed ? 'disabled' : ''}>${x}</option>`).join('')}
            </select>
            <p class="ap-help">${country().payrollAllowed ? 'Payroll is allowed in ' + esc(country().name) + '.'
              : 'Payroll is not available in ' + esc(country().name) + ' (country policy).'}</p>
          </div>` : ''}
        </div>
        <div>
          <p class="ap-label">Blocked categories</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            ${cats.map(c => {
              const prog = programmeBlocked.indexOf(c) > -1;
              const on = prog || r.blocked.indexOf(c) > -1;
              return `<button class="ap-btn ap-btn--sm ${on ? 'ap-btn--primary' : 'ap-btn--secondary'}" data-act="rule-cat" data-n="${esc(p.n)}" data-c="${c}" ${prog ? 'disabled title="Blocked for the whole programme"' : ''}>${on ? I.x : I.check}${c}</button>`;
            }).join('')}
          </div>
          <p class="ap-help" style="margin-top:8px">Greyed-out categories are blocked for the whole programme in Cards &amp; limits.</p>
          ${b ? `<dl class="ap-kv" style="margin-top:12px">
            <div class="ap-kv-row"><dt>Available</dt><dd>${amount(b.available, 'sm')}</dd></div>
            <div class="ap-kv-row"><dt>On hold</dt><dd>${amount(b.hold, 'sm')}</dd></div>
            <div class="ap-kv-row"><dt>Incoming</dt><dd>${amount(b.incoming, 'sm')}</dd></div>
          </dl>` : ''}
        </div>
      </div>
    </section>`;
  }

  /* ----------------------------------------------------- admin · cards/limits */
  // The rules engine. Three verticals asked for the same thing with three names:
  // per-driver fuel limits, per-trip budgets, per-cost-centre caps. One engine.
  function cardsPage() {
    const cats = ['Travel', 'Fuel', 'Meals', 'Software', 'Subscriptions', 'Cash withdrawal'];
    return `<header class="admin-head">
        <div><h1 class="t1">Cards &amp; limits</h1>
        <p class="muted">Programme-wide rules and per-employee limits.</p></div>
      </header>
      <div class="admin-cols" style="grid-template-columns:minmax(0,1fr)">
        <section class="pane">
          <h2 class="t3">Programme rules</h2>
          <dl class="ap-kv" style="margin-top:4px">
            <div class="ap-kv-row"><dt>Default monthly limit</dt><dd class="ap-num">US$ ${money(C.card.defaultMonthlyLimit, 0)}</dd></div>
            <div class="ap-kv-row"><dt>Authorisation budget</dt><dd class="ap-num">${C.card.authBudgetMs} ms</dd></div>
            <div class="ap-kv-row"><dt>Quote hold</dt><dd class="ap-num">${C.pricing.quoteTtlSeconds} s</dd></div>
          </dl>
          <h2 class="t3" style="margin-top:14px">Categories</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
            ${cats.map(c => C.card.blockedCategories.indexOf(c) > -1
              ? badge('negative', I.x, c) : badge('positive', I.check, c)).join('')}
          </div>
        </section>
      </div>
      <section class="pane">
        <h2 class="t3">Per-employee limits</h2>
        <div class="ap-tablewrap"><table class="ap-table">
          <thead><tr>${PERSON_HEAD}<th>Actions</th></tr></thead>
          <tbody>${roster().map(p => personRow(p, true)).join('')}</tbody>
        </table></div>
      </section>
      <section class="pane">
        <h2 class="t3">Country policy</h2>
        <div class="ap-tablewrap"><table class="ap-table">
          <thead><tr><th>Country</th><th>KYC tier</th><th class="is-num">Balance cap</th><th>Local withdrawal</th><th>Payroll framing</th><th>Bank format</th></tr></thead>
          <tbody>${Object.keys(C.countries).map(k => { const c = C.countries[k]; return `<tr>
            <td><b>${esc(c.name)}</b> <span class="is-muted ap-mono">${k}</span></td>
            <td class="is-muted">${c.kycTier}</td>
            <td class="is-num">${money(c.maxBalance, 0)}</td>
            <td>${c.withdrawals ? badge('positive', I.check, 'Enabled') : badge('', I.x, 'Not yet')}</td>
            <td>${c.payrollAllowed ? badge('positive', I.check, 'Allowed') : badge('pending', I.alert, 'Expense only')}</td>
            <td class="is-muted">${esc(c.bankLabel)}</td></tr>`; }).join('')}</tbody>
        </table></div>
      </section>`;
  }

  const stat = (label, value, foot) =>
    `<div class="ap-stat"><div class="ap-stat-label"><span>${label}</span></div>
     <div class="ap-stat-value">${value}</div><div class="ap-stat-foot">${foot}</div></div>`;

  /* ------------------------------------------------------------ ledger view */
  function ledgerView() { return `<div class="ledger">${ledgerBody()}</div>`; }
  function ledgerBody() {
    const b = L.balances(S.book);
    const owed = L.liability(S.book);
    const due = L.payable(S.book);
    const all = totalOwed();
    const ok = all <= S.pool;
    const open = S.holds.filter(h => h.open);
    return `${S.note ? banner(S.note.tone, S.note.title, S.note.body, S.note.action || '') : ''}
      <header class="admin-head">
        <div><h1 class="t1">Ledger</h1>
          <p class="muted">Account · ${esc(C.seed.employee.name)} (${C.seed.employee.initials}) · append-only</p></div>
      </header>
      <div class="stats">
        ${stat('Available', amount(b.available, 'lg'), 'Spendable now')}
        ${stat('On hold', amount(b.hold, 'lg'), open.length + ' authorisation' + (open.length === 1 ? '' : 's') + ' open')}
        ${stat('Incoming', amount(b.incoming, 'lg'), 'Received, not yet spendable')}
        ${stat('Payable to network', amount(due, 'lg'), 'Cleared, not yet settled')}
      </div>
      <div class="invariant" data-ok="${ok}">
        ${ok ? I.check : I.alert}
        <span>Owed across all accounts <b class="ap-num">US$ ${money(all)}</b> — this one US$ ${money(owed)},
        the other ${C.seed.activeEmployees - 1} US$ ${money(C.seed.otherLiabilities)}, the network US$ ${money(due)} —
        ≤ collateral pool at the funding partner <b class="ap-num">US$ ${money(S.pool)}</b>.</span>
      </div>
      ${open.length ? `<div class="holds">
        <h2 class="t3">Open holds — clearing has not arrived yet</h2>
        <div class="holds-row">${open.map(h => `<div class="hold">
          <div><b>${esc(h.merchant)}</b><br><span class="ap-num muted">US$ ${money(h.amount)} authorised</span></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="clear" data-r="${h.ref}">Clear</button>
            <button class="ap-btn ap-btn--secondary ap-btn--sm" data-act="clear-adj" data-r="${h.ref}">Clear +15% tip</button>
            <button class="ap-btn ap-btn--ghost ap-btn--sm" data-act="release" data-r="${h.ref}">Release</button>
          </div></div>`).join('')}</div>
      </div>` : ''}
      ${due > 0 ? `<div class="holds">
        <h2 class="t3">Pending settlement — owed to the network</h2>
        <div class="hold"><div><b>Today’s batch</b><br><span class="ap-num muted">US$ ${money(due)} cleared, not yet paid</span></div>
          <button class="ap-btn ap-btn--primary ap-btn--sm" data-act="settle-batch">Run settlement batch</button></div>
      </div>` : ''}
      <div class="ap-tablewrap"><table class="ap-table ap-num">
        <thead><tr><th>#</th><th>Time</th><th>Account</th><th>Entry</th><th>Reference</th>
          <th class="is-num">Available</th><th class="is-num">On hold</th><th class="is-num">Incoming</th><th class="is-num">Payable</th></tr></thead>
        <tbody>${S.book.entries.length ? S.book.entries.slice().reverse().map(e => `<tr>
          <td class="is-muted">${e.seq}</td>
          <td class="is-muted">${new Date(e.at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
          <td><div class="ap-cell-main"><span class="ap-avatar ap-avatar--sm" data-kind="person">${C.seed.employee.initials}</span>${esc(C.seed.employee.name)}</div></td>
          <td><div class="ap-cell-stack"><span class="ap-mono">${e.type}</span><small>${esc(e.memo)}</small></div></td>
          <td class="is-muted ap-mono">${e.ref || '—'}</td>
          ${['available', 'hold', 'incoming', 'payable'].map(k => `<td class="is-num ${e.delta[k] ? '' : 'is-muted'}">${e.delta[k] ? (e.delta[k] > 0 ? '+' : '−') + money(Math.abs(e.delta[k])) : '—'}</td>`).join('')}
        </tr>`).join('') : '<tr><td colspan="9" class="is-muted">No entries yet. Fund the account from the company admin, or run the employee flow.</td></tr>'}</tbody>
      </table></div>
`;
  }

  /* ------------------------------------------------------ architecture view */
  // Core architecture diagram, drawn as SVG so it needs no library, scales, and
  // uses the design system's own tokens. Four things the brief asks to see:
  // the authorisation path, clearing and settlement, the funding partner, and
  // where sensitive data lives.
  const SV = {
    box(x, y, w, h, title, sub, kind) {
      const fill = kind === 'us' ? 'var(--lago)' : 'var(--surface)';
      const stroke = kind === 'us' ? 'var(--lago)' : 'var(--line-strong)';
      const ink = kind === 'us' ? 'var(--on-lago)' : 'var(--ink)';
      const dim = kind === 'us' ? 'var(--on-lago)' : 'var(--ink-muted)';
      const op = kind === 'us' ? '.76' : '1';
      const dash = kind === 'vault' ? ' stroke-dasharray="5 4"' : '';
      const tip = title === 'Clearing'
        ? 'Clearing: the network’s daily file is matched against card_auth and the final amounts replace the holds. Settlement: the day’s total is drawn from the collateral pool at the funding partner (settlement_batches). The only moment the card rail and the pool touch.'
        : title + ' — ' + sub;
      return `<g><title>${esc(tip)}</title>
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}"${dash}/>
        <text x="${x + 14}" y="${y + 24}" fill="${ink}" font-size="13.5" font-weight="600">${title}</text>
        <text x="${x + 14}" y="${y + 41}" fill="${dim}" opacity="${op}" font-size="9.8" font-family="var(--font-mono)">${sub}</text>
      </g>`;
    },
    // Orthogonal polyline with an arrow head at the end.
    edge(points, kind) {
      const color = kind === 'auth' ? 'var(--lago)' : kind === 'pii' ? 'var(--pending)' : 'var(--ink-muted)';
      const dash = kind === 'pii' ? ' stroke-dasharray="5 4"' : '';
      const w = kind === 'auth' ? 2.2 : 1.5;
      const head = kind === 'auth' ? 'ah-auth' : kind === 'pii' ? 'ah-pii' : 'ah';
      return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${w}"${dash}
        stroke-linejoin="round" marker-end="url(#${head})"/>`;
    },
    col(x, label) {
      return `<text x="${x}" y="26" fill="var(--ink-muted)" font-size="10.5" font-family="var(--font-mono)"
        letter-spacing="1.3">${label.toUpperCase()}</text>`;
    },
    head(id, color) {
      return `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M0 0 L10 5 L0 10 z" fill="${color}"/></marker>`;
    }
  };

  function archDiagram() {
    return `<svg viewBox="0 0 1060 580" width="100%" role="img"
      aria-label="Core architecture: clients, Andina Pay core, third parties and external rails, with the authorisation path and the sensitive-data boundary marked."
      font-family="var(--font-sans)" style="display:block">
      <defs>
        ${SV.head('ah', 'var(--ink-muted)')}
        ${SV.head('ah-auth', 'var(--lago)')}
        ${SV.head('ah-pii', 'var(--pending)')}
      </defs>

      ${SV.col(20, 'External rails')}
      ${SV.col(250, 'Third parties')}
      ${SV.col(455, 'Andina Pay · regulated issuer')}
      ${SV.col(830, 'Clients')}

      <rect x="455" y="36" width="340" height="420" rx="12" fill="none" stroke="var(--lago)" stroke-width="1.5"/>

      ${SV.box(20, 48, 175, 150, 'Card network', 'routes · clears')}
      ${SV.box(20, 228, 175, 58, 'Local bank', 'off-ramp lands here')}

      ${SV.box(250, 48, 175, 72, 'Issuer processor', 'ISO 8583 · PAN token')}
      ${SV.box(250, 150, 175, 136, 'Funding partner', 'on/off-ramp · treasury')}
      ${SV.box(250, 376, 175, 58, 'Identity vendor', 'document + selfie')}

      ${SV.box(470, 62, 160, 56, 'Rules engine', 'limits · MCC', 'us')}
      ${SV.box(470, 134, 160, 76, 'Ledger', 'ledger_entries', 'us')}
      ${SV.box(470, 226, 160, 76, 'Clearing', 'then settles the pool', 'us')}
      ${SV.box(645, 134, 135, 50, 'Authorisations', 'card_auth', 'us')}
      ${SV.box(645, 200, 135, 50, 'FX quotes', 'fx_quotes', 'us')}
      ${SV.box(645, 266, 135, 50, 'Metabase', 'PII-stripped', 'us')}

      <rect x="470" y="332" width="310" height="110" rx="10" fill="var(--canvas)"
        stroke="var(--pending)" stroke-width="1.5" stroke-dasharray="5 4"/>
      <text x="484" y="352" fill="var(--pending)" font-size="10.5" font-family="var(--font-mono)"
        letter-spacing="1.1">SENSITIVE DATA · ISOLATED</text>
      ${SV.box(484, 366, 282, 60, 'PII / KYC vault', 'documents · kyc_events')}

      ${SV.box(830, 48, 190, 72, 'Employee app', 'balance · card · payout')}
      ${SV.box(830, 150, 190, 72, 'Company admin', 'funding · limits · roster')}

      <!-- authorisation: network → processor → rules → ledger. Nothing else. -->
      ${SV.edge('195,84 244,84', 'auth')}
      ${SV.edge('425,84 464,84', 'auth')}
      ${SV.edge('550,118 550,128', 'auth')}
      ${SV.edge('630,172 639,172', 'auth')}
      <text x="228" y="76" fill="var(--lago)" font-size="9" font-family="var(--font-mono)" text-anchor="middle">auth</text>

      <!-- clearing comes back from the network on its own clock -->
      ${SV.edge('195,160 210,160 210,500 445,500 445,240 464,240', '')}
      <text x="272" y="493" fill="var(--ink-muted)" font-size="10.5" font-family="var(--font-mono)">clearing file · daily batch</text>

      <!-- settlement moves collateral at the partner -->
      ${SV.edge('470,264 431,264', '')}

      <!-- company funding: admin → partner → ledger. Never the auth path. -->
      ${SV.edge('925,222 925,530 237,530 237,230 244,230', '')}
      <text x="600" y="523" fill="var(--ink-muted)" font-size="10.5" font-family="var(--font-mono)">company funding · bank transfer</text>
      ${SV.edge('425,180 442,180 442,172 464,172', '')}

      <!-- off-ramp -->
      ${SV.edge('250,257 201,257', '')}

      <!-- the employee drives spend and withdrawal -->
      ${SV.edge('830,84 636,84', '')}

      <!-- sensitive data never touches the ledger -->
      ${SV.edge('1020,84 1040,84 1040,396 786,396', 'pii')}
      ${SV.edge('484,400 431,400', 'pii')}


      <g font-size="11" font-family="var(--font-mono)" fill="var(--ink-muted)">
        <line x1="20" y1="556" x2="44" y2="556" stroke="var(--lago)" stroke-width="2.2"/>
        <text x="52" y="560">authorisation · ≤ 2 s</text>
        <line x1="210" y1="556" x2="234" y2="556" stroke="var(--ink-muted)" stroke-width="1.5"/>
        <text x="242" y="560">money movement · async</text>
        <line x1="430" y1="556" x2="454" y2="556" stroke="var(--pending)" stroke-width="1.5" stroke-dasharray="5 4"/>
        <text x="462" y="560">sensitive data · isolated</text>
        <rect x="650" y="549" width="14" height="13" rx="3" fill="var(--lago)"/>
        <text x="672" y="560">ours</text>
        <rect x="716" y="549" width="14" height="13" rx="3" fill="var(--surface)" stroke="var(--line-strong)"/>
        <text x="738" y="560">third party</text>
      </g>
    </svg>`;
  }

  const INTERFACES = [
    ['Client → Core', 'An <code>employee_id</code>, amounts, a country code, a session token.',
     'The PAN, the KYC documents, anything from the vault.'],
    ['Core → PII vault', 'A verification request keyed by <code>employee_id</code>.',
     'Documents are shared with the identity vendor to be checked, and with nobody else. The core gets back a verdict and a reason code.'],
    ['Core ↔ Issuer processor', 'The approve/decline answer, a card token, the last four digits.',
     'The PAN, which is created and held at the processor and never stored by us.'],
    ['Core ↔ Funding partner', 'Amounts and an opaque account id.',
     'The employee’s identity, the employer’s name, the programme. Minimum viable disclosure.'],
    ['Core → Metabase', 'The analytics replica, with PII stripped at the copy.',
     'The vault. Stripping PII lowers the bar for sharing a dashboard; it does not remove the review.'],
    ['Network → Core', 'Authorisation messages, clearing files, settlement instructions.',
     '—']
  ];

  function archView() {
    return `<div class="arch">
      <header class="admin-head">
        <div><h1 class="t1">Core architecture</h1>
        <p class="muted">Authorisation, clearing and settlement, the stablecoin funding partner, the ledger,
        and where sensitive data lives. Hover any component for detail.</p>
        <p class="muted" style="margin-top:8px">The initial use case is employee expense reimbursements. The underlying payments core is designed to support
        expense advances, benefits and, where permitted, payroll through configurable funding and spending policies.</p></div>
      </header>

      <div class="dia">${archDiagram()}</div>
      <div class="diacap">
        <div><b>Two clocks.</b> An authorisation is answered within our perimeter in roughly two seconds.
        Clearing and settlement run once a day, on a path that never touches the card’s decision.</div>
        <div><b>Two money events at the partner.</b> <i>Credit</i> is the employer’s funding landing in the ledger.
        <i>Settle</i> is the daily batch moving collateral out of the pool — the only moment the card rail and the pool meet.</div>
        <div><b>Three boundaries.</b> The PAN stays at the processor. KYC documents go to the identity vendor for
        verification and nowhere else; the ledger only ever sees a verdict. The funding partner sees amounts and an opaque id, never a person.</div>
      </div>

      <section class="lane">
        <div class="lane-head"><h2>What crosses each boundary</h2></div>
        <div class="ap-tablewrap"><table class="ap-table ifc">
          <thead><tr><th>Boundary</th><th>What crosses</th><th>What never crosses</th></tr></thead>
          <tbody>${INTERFACES.map(r => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td><td class="is-muted">${r[2]}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>

      <div class="lane-note" data-kind="never">${I.alert}<span>The authorisation request (green path) arrives from the card network through the issuer processor
        and is decided by the rules engine and the ledger, both inside Andina Pay. It does not call the funding partner, the PII vault or a chain.
        This keeps the answer within the ~2 s budget (a design assumption to confirm with the processor) and keeps the partner invisible to the user, as the brief requires.</span></div>

      <p class="foot-note">Built on the existing core: the card processor integration, the ledger, the reconciliation
      jobs, Metabase and the GitHub-based feature-flag config. The only genuinely new third party is the funding partner.</p>
    </div>`;
  }

  /* ------------------------------------------------------------- AI record */
  // Deliverable 5. Four questions, answered in the brief's own order.
  function recordView() {
    return `<div class="rec">
      <header class="admin-head">
        <div><span class="eyebrow">Deliverable</span>
        <h1 class="t1" style="font-size:30px;line-height:36px">AI record</h1>
        <p class="muted"><b>Tool used:</b> Claude, including Claude Design.</p></div>
      </header>

      <section>
        <h2><span>01</span>What I delegated vs. what I owned</h2>
        <ul>
          <li><b>Delegated:</b> prototype implementation, UI generation based on the design system, initial flow and architecture proposals, and implementation of subsequent iterations.</li>
          <li><b>Owned:</b> product definition, interpretation of the business case, scope, architectural trade-offs, user experience and acceptance criteria.</li>
          <li>Used Claude as a sparring partner during planning, challenging proposals before moving into implementation.</li>
        </ul>
      </section>

      <section>
        <h2><span>02</span>How I verified the output</h2>
        <ul>
          <li>Navigated the prototype end-to-end from both the employee and company-admin perspectives.</li>
          <li>Identified missing screens, incomplete interactions, inconsistent navigation and unclear financial states.</li>
          <li>Challenged the balance model, spending headroom, funding rules and how card payments impact the company overview.</li>
          <li>Reviewed the architecture against the case requirements, requesting explicit components, system boundaries, funding responsibilities and sensitive-data isolation.</li>
          <li>Iterated on the prototype and retested the affected flows.</li>
        </ul>
      </section>

      <section>
        <h2><span>03</span>One failed AI attempt and its correction</h2>
        <p>During planning, Claude proposed introducing Just-in-Time (JIT) funding as a Phase 2 initiative.</p>
        <p>I challenged this recommendation for two reasons:</p>
        <ul>
          <li>Phase 2 of the business case is about go-to-market, pricing and validation, not a new funding architecture.</li>
          <li>Introducing funding dependencies into the authorization path could compromise response-time predictability and add unnecessary operational complexity.</li>
        </ul>
        <p>I redirected the proposal toward a prefunded model that separates funding from card authorization, keeping Phase 2 focused on commercial expansion and product validation.</p>
      </section>

      <section>
        <h2><span>04</span>Live-edit plan</h2>
        <p>I will use Claude during the live session to implement changes directly in the existing prototype.</p>
        <ul>
          <li>Translate the new requirement into expected behavior and acceptance criteria.</li>
          <li>Ask Claude to implement the change while preserving unaffected flows.</li>
          <li>Validate the result through the interactive prototype, including the happy path, relevant failure states and any implications for the employee and admin experiences.</li>
        </ul>
        <p>For example, if asked to introduce a new employee spending restriction, I would implement the rule in the admin experience and verify its impact on the employee’s card payment flow.</p>
      </section>
    </div>`;
  }

  /* -------------------------------------------------------- go to market view */
  // Presentation surface: figures and short labels on screen, the evidence on hover.
  const seg = (k, who, n, unit, why, tip) => `<article class="seg" data-tip="${esc(tip)}">
    <span class="seg-k">${k}</span><span class="seg-who">${who}</span>
    <span class="seg-n">${n}<small>${unit}</small></span>
    <p class="seg-why">${why}</p></article>`;
  const step = (i, b, sub, tip) => `<div class="loop-step" data-tip="${esc(tip)}">
    <i>${i}</i><b>${b}</b><small>${sub}</small></div>`;
  const chainN = (n, sub, tip, out) => `<div class="chain-n${out ? ' chain-n--out' : ''}" data-tip="${esc(tip)}">
    <b>${n}</b><small>${sub}</small></div>`;
  const seqRow = (b, sub) => `<div class="seq-row"><div><b>${b}</b><small>${sub}</small></div></div>`;

  const METRICS = [
    'North Star and pilot outcome',
    ['Time to available (p50)', '2.1 days', '&lt;10 min', '10 min – 4 h', '&gt;4 h',
     'The North Star. It is the metric that ties the funding rail to 31% of the ticket mix, and the only one a user feels directly. Stop also if p95 goes past 24 h.'],
    ['7-day activation', '—', '≥40%', '20–40%', '&lt;20%',
     'Share of invited employees who make a card payment within seven days. Activation, not signup: an account with no first payment is a cost, not a customer. Stop threshold measured at day 60.'],
    ['Contribution margin / active employee', 'TBD', '&gt; US$8', 'US$3–8', '&lt; US$3',
     'Seat fee + interchange + net spread, minus processor, KYC, support and ramp cost, per active employee per month. Thresholds are hypotheses: scale when the unit is comfortably positive, stop if it does not cover the fixed cost per seat.'],
    'Guard rails — a breach pauses the rollout',
    ['Authorisation approval', '91.4%', '≥91.4%', '90–91.4%', '&lt;90%',
     'A guard metric. The new product must not degrade the existing core. Nothing scales while this is below baseline, regardless of how good the growth numbers look.'],
    ['Reconciliation breaks', '140/mo', 'flat per 1k tx', 'sub-linear', 'any &gt;24 h',
     'Measured per thousand transactions, not in absolute terms, so growth does not hide a worsening process. Also stop above 0.5% of volume.'],
    ['Clearing exceptions', '0.9%', '≤0.9%', '0.9–1.5%', '&gt;1.5%',
     'Second guard metric. Exceptions are where money quietly goes missing; a rising rate means the auth-to-clearing match is wrong.'],
    'Funnel — fix the product, keep the rollout',
    ['KYC first-attempt pass rate', 'measure in week 1', '≥90%', '75–90%', 'per country only, if the cause is the local document',
     'Share of verifications that pass on the first attempt — measured from kyc_events, not from tickets. The pack says 22% of TICKETS are KYC retries; that is a different denominator and does not give a pass rate. A low rate is friction, not money at risk, so it never pauses the rollout — except per country, when the vendor cannot read that country’s document: inviting more people there only creates tickets until the vendor or the accepted document changes. The usual fix is product: tell people what was wrong with the photo before they resubmit.'],
    ['FX quote expiry rate', 'measure in week 1', '&lt;5%', '≥5%', '—',
     'Share of quotes that expire before confirmation — from fx_quotes. The pack’s 14% is a share of tickets, not of quotes; the baseline has to be measured. A pure UX metric: a visible countdown and an auto-refreshed rate should push it near zero.'],
    ['Tickets per 100 active accounts', 'measure in week 1', '−50%', 'flat or rising', '—',
     'The summary metric for whether the product removed the confusion rather than moving it. Baseline is 1,240 tickets a month over an unknown active base — measured in week one.'],
  ];

  // Revenue estimate: every figure is computed from config.js (pricing + model).
  const pct = r => +(r * 100).toFixed(2) + '%';
  const kUsd = n => 'US$' + money(n / 1000, 0) + 'k';
  function revenueModel() {
    const m = C.model, k = n => Math.round(n / 1000) * 1000;
    const employees = Math.round(m.existingCustomers * m.adoptionRate * m.employeesPerCustomer);
    const tpv = employees * m.spendPerEmployee;
    const withdrawn = m.spendPerEmployee * m.withdrawalShareOfSpend;
    // Rounded to the thousand before adding, so the total equals the lines on screen.
    const seat = k(employees * C.pricing.employerFeePerActiveEmployee);
    const interchange = k(tpv * m.interchangeRate);
    const fx = k(employees * withdrawn * C.pricing.fxSpread.employer);
    return { employees, tpv, withdrawn, seat, interchange, fx, total: seat + interchange + fx };
  }

  function gtmView() {
    const M = C.model, R = revenueModel(), fee = C.pricing.employerFeePerActiveEmployee;
    const feeTxt = money(fee, Number.isInteger(fee) ? 0 : 2);
    return `<div class="gtm">
      <header class="admin-head">
        <div><span class="eyebrow">Go to market</span>
        <p class="gtm-lead">One loop, three segments. <em>Each one pays the next one’s acquisition cost.</em></p></div>
      </header>

      <section class="gtm-block">
        <h2>Who pays what</h2>
        <div class="segs">
          ${seg('Segment A', 'Existing business customers', 'US$' + feeTxt, 'per active employee / month, paid by the company · no monthly fee for the employee · ' + (C.pricing.fxSpread.employer * 100).toFixed(1) + '% FX spread on withdrawals, paid by whoever withdraws',
            'Five of six employers in the pack asked for per-active-employee pricing. The amount is an opening price to validate, not a finding.',
            'Active = at least one transaction that month, so the price tracks the value and we never bill an empty seat. The survey supports the shape (per active employee) — not the US$' + feeTxt + '. That number is the first hypothesis the 90-day plan tests. Addressable base: the 900 existing customers already doing US$14M of monthly TPV.')}
          ${seg('Segment B', 'Standalone individuals', 'US$' + money(C.pricing.employeeMonthlyFee, 0), 'per month · ' + (C.pricing.fxSpread.standalone * 100).toFixed(1) + '% FX spread on withdrawals + interchange on spend',
            'Only 12% of surveyed users would pay more than US$3 a month.',
            '41% would pay between zero and one dollar. A subscription destroys the funnel, so we monetise usage rather than ownership. This is also where the employee lands when they leave the company — the account is theirs, not the employer’s.')}
          ${seg('Segment C', 'Partner integrations', Math.round(C.pricing.partnerRevShareOfSpread * 100) + '%', 'of our FX spread shared with the partner, on the users they bring',
            'Interview C4: one benefits platform, 3–8k users, two quarters.',
            'We pay the partner, not the other way round: a share of the spread their users generate. What they get: onboarding API, shared KYB/KYC, co-branding, and the revenue share. One integration project against a sales force that closes 90 employees at a time. Highest leverage, slowest to build — which is why it starts early.')}
        </div>
      </section>

      <section class="gtm-block">
        <h2>The flywheel</h2>
        <div class="loop">
          ${step('01', 'Employer invites', 'Low incremental CAC', 'The 900 existing customers already have the relationship, the contract and the billing rail. The employee arrives through a link from their own employer, not through an ad — the acquisition cost is the employer conversation, not a campaign.')}
          ${step('02', 'Employee spends', 'Interchange + spread', 'The real lever is not the seat fee — it is TPV per employee. That is why the card sits on the home screen and the bank withdrawal is the secondary action.')}
          ${step('03', 'Leaves, keeps the account', 'Becomes segment B', 'The account belongs to the employee. Losing the employer is not losing the account: it is a segment migration, at zero acquisition cost.')}
          ${step('04', 'The base attracts partners', 'C4: 3–8k users', 'A benefits or HR platform integrates where the users and the volume already are. The individual base is the sales argument for segment C.')}
          ${step('05', 'Better FX pricing', 'Price comes down', 'More volume improves the on/off-ramp cost and the treasury. That funds a lower price to the next employer — and the loop closes back on step 01.')}
        </div>
        <p class="assume">&#8635; Step 05 funds step 01. Three segments, one loop — and no step in it requires a new sales motion.</p>
      </section>

      <section class="gtm-block">
        <h2>Where the margin comes from</h2>
        <div class="chain">
          ${chainN('1–2%', 'Interchange on card spend', 'Paid by the merchant’s acquirer to the issuer — that is us. The network sets the schedule but keeps only a small scheme fee. Out of that, the issuer processor and BIN sponsor take a slice, leaving roughly 0.6–1.2% net to the programme. Cross-border transactions price higher than domestic, and most of this product is cross-border.')}
          ${chainN('0.5–0.7%', 'FX spread, net of partner cost', '1.0–1.2% charged against an estimated 0.3–0.5% on/off-ramp cost at the partner. 68% of surveyed users accept a spread in the 0.8–1.2% band, so there is no room above it.')}
          ${chainN('Float', 'Excluded from the model', 'Yield on the collateral pool exists, but it is left out of the economics until two things are confirmed: that the partner contract passes it through, and that paying or keeping it does not reclassify the product in each jurisdiction. Until then it is upside, not margin.', true)}
        </div>
        <p class="assume">Interchange and ramp costs are stated assumptions, not figures from the pack. Revenue lines, before processor, network, KYC, support, fraud and treasury costs — this is a revenue model, not yet a profitability case.</p>
      </section>

      <section class="gtm-block">
        <h2>Order of magnitude</h2>
        <div class="chain">
          ${chainN(money(R.employees, 0), 'active employees', 'Assumption: ' + pct(M.adoptionRate) + ' of the ' + money(M.existingCustomers, 0) + ' existing customers adopt, at an average of ' + money(M.employeesPerCustomer, 0) + ' employees each.')}
          ${chainN(kUsd(R.seat), 'monthly seat revenue', money(R.employees, 0) + ' active employees at US$' + feeTxt + ' (config.js).')}
          ${chainN(kUsd(R.interchange), 'monthly interchange', 'US$' + money(M.spendPerEmployee, 0) + ' average spend per employee is US$' + money(R.tpv / 1e6, 1) + 'M of incremental TPV on top of the current US$14M, at ' + pct(M.interchangeRate) + '.')}
          ${chainN(kUsd(R.fx), 'monthly FX spread, gross', 'Assumes US$' + money(R.withdrawn, 0) + ' withdrawn per employee per month (' + pct(M.withdrawalShareOfSpend) + ' of spend) at ' + (C.pricing.fxSpread.employer * 100).toFixed(1) + '%. Gross: the partner’s ramp cost (~0.3–0.5%) comes out of this.')}
          ${chainN('≈ ' + kUsd(R.total), 'monthly revenue, before costs', 'Seat fees + interchange + gross spread. Not profit: processor, network, KYC, support, fraud and treasury costs are not in it. The lever is spend per employee, not the seat fee.', true)}
        </div>
        <p class="assume">Every figure is an assumption built on the pack’s baseline, derived from config.js — change the price there and this page follows.</p>
      </section>

      <section class="gtm-block">
        <h2>Three verticals, one configurable core</h2>
        <div class="ap-tablewrap"><table class="ap-table">
          <thead><tr><th>Core capability</th><th>Travel</th><th>Fleet</th><th>Corporate</th></tr></thead>
          <tbody>
            <tr><td><b>Spending limits</b></td><td>Trip budget</td><td>Driver budget</td><td>Employee budget</td></tr>
            <tr><td><b>Category controls</b></td><td>Hotels &amp; transport</td><td>Fuel</td><td>Business expenses</td></tr>
            <tr><td><b>Funding allocation</b></td><td>Travel allowance</td><td>Operating expenses</td><td>Reimbursements</td></tr>
            <tr><td><b>Reconciliation</b></td><td>Per trip</td><td>Per driver</td><td>Per cost centre</td></tr>
          </tbody>
        </table></div>
        <p class="assume">Each row is one capability in the core, configured three ways. Nothing in this product is built for a single vertical.</p>
      </section>

      <section class="gtm-block">
        <h2>Sequence</h2>
        <div class="seq">
          ${seqRow('Segment A, one country, ten companies', 'The relationship already exists. One corridor keeps the compliance surface small enough to learn from.')}
          ${seqRow('Segment C starts on day 30, in parallel', 'An integration takes a quarter to land. The pipeline has to start before the volume is needed, not after.')}
          ${seqRow('Segment B is inherited, not sold', 'It opens the first time an employee leaves a customer. No campaign, no acquisition spend — just not closing the account.')}
        </div>
      </section>

      <section class="gtm-block">
        <h2>First 90 days</h2>
        <div class="lane-note" data-kind="goal">${I.check}<span><b>North Star: median time-to-available under 10 minutes</b>,
          from a baseline of 2.1 days. Activation metric: share of invited employees who make a card payment within 7 days.</span></div>
        <p class="assume" style="margin:8px 0 10px">“Pause rollout” means no new companies and no new countries until the metric recovers. It never means switching a feature off.</p>
        <div class="ap-tablewrap"><table class="ap-table">
          <thead><tr><th>Metric</th><th>Today</th><th>Scale</th><th>Fix first</th><th>Pause rollout</th></tr></thead>
          <tbody>${METRICS.map(m => typeof m === 'string' ? `<tr><td colspan="5" class="is-muted" style="font:500 11px/16px var(--font-mono);letter-spacing:.08em;text-transform:uppercase;padding-top:14px">${m}</td></tr>` : `<tr>
            <td data-tip="${esc(m[5])}" style="cursor:help"><b>${m[0]}</b></td>
            <td class="is-muted ap-num">${m[1]}</td>
            <td class="ap-num">${m[2]}</td>
            <td class="ap-num">${m[3]}</td>
            <td class="ap-num">${m[4]}</td></tr>`).join('')}</tbody>
        </table></div>
        <p class="assume">Nothing scales while a guard rail is breached, whatever the growth numbers say. Funnel metrics prioritise the backlog; they do not gate the rollout.
        Every metric has an owner and a Metabase dashboard from day one.
        Rows marked “measure in week 1” or TBD have no baseline in the pack (the ticket shares are not rates); their thresholds are hypotheses to validate.</p>
      </section>
    </div>`;
  }

  /* ----------------------------------------------------------------- actions */
  function act(name, el) {
    const b = L.balances(S.book);
    S.note = null;
    switch (name) {
      case 'view': S.view = el.dataset.v; break;
      case 'apage': S.adminPage = el.dataset.p; S.adminFilter = 'all'; break;
      case 'afilter': S.adminFilter = el.dataset.f; break;
      case 'rules': S.rulesFor = el.dataset.n; S.adminPage = 'employees'; break;
      case 'rules-close': S.rulesFor = null; break;
      case 'rule-limit': {
        const n = el.dataset.n, v = Math.max(0, Number(el.value) || 0);
        if (n === C.seed.employee.name) S.card.limit = v;
        else S.rules[n] = Object.assign({ blocked: [] }, S.rules[n], { limit: v });
        return;
      }
      case 'rule-cat': {
        const n = el.dataset.n, c = el.dataset.c;
        const r = S.rules[n] = Object.assign({ blocked: [] }, S.rules[n]);
        r.blocked = r.blocked.indexOf(c) > -1 ? r.blocked.filter(x => x !== c) : r.blocked.concat(c);
        break;
      }
      case 'afpage': S.adminPage = 'employees'; S.adminFilter = el.dataset.f; break;
      case 'reset': S = fresh(); break;
      case 'noop': break;
      case 'close': S.sheet = null; S.withdraw.result = null; break;
      case 'sheet':
        S.sheet = el.dataset.s;
        if (S.sheet === 'withdraw' && !S.withdraw.bank && defaultBank()) S.withdraw.bank = defaultBank().number;
        break;
      case 'demo-pay': S.step = 'home'; S.view = 'employee'; S.sheet = 'pay'; if (!S.card.issued) S.card.issued = true; break;
      case 'card-details': S.showCardDetails = !S.showCardDetails; S.detailsUntil = Date.now() + 60000; startTicking(); break;
      case 'nb-alias': S.newBank.alias = el.value; render(); return;
      case 'nb-number': S.newBank.number = el.value.replace(/\D/g, ''); render(); return;
      case 'bank-add':
        S.banks.forEach(x => x.isDefault = false);
        S.banks.push({ alias: S.newBank.alias.trim(), number: S.newBank.number, isDefault: true });
        S.withdraw.bank = S.newBank.number;
        S.newBank = { alias: '', number: '' };
        break;
      case 'bank-default':
        S.banks.forEach((x, i) => x.isDefault = i === Number(el.dataset.i));
        S.withdraw.bank = defaultBank().number;
        break;
      case 'goto': S.step = el.dataset.g; S.view = 'employee'; S.sheet = null; break;

      case 'country': S.country = el.value; break;
      case 'accept': S.step = 'kyc'; break;

      case 'photo': {
        const r = Adapters.identity.verify();
        if (!r.ok) { S.kyc.status = 'retake'; break; }
        S.kyc.status = 'review';
        S.kyc.enhanced = S.kyc.pep;   // a PEP declaration routes the file to manual review; a positive list hit would do the same
        setTimeout(() => { S.kyc.status = 'verified'; render(); }, S.kyc.enhanced ? 4000 : 1200);
        break;
      }
      case 'kyc-decl': S.kyc[el.dataset.k] = el.checked; break;
      case 'open-account':
        S.step = 'home';
        if (!S.funding) fundEmployee();
        break;

      case 'issue-card':
        S.card.issued = true;
        S.note = { tone: 'positive', title: 'Virtual card issued', body: 'You can use it right away. The number is in the Card tab.' };
        break;
      case 'freeze': S.card.frozen = el.checked; break;

      case 'merchant': S.pay.merchant = el.value.split(' · ')[0]; S.pay.amount = MERCHANTS[S.pay.merchant].amt; break;
      case 'pay-amount': S.pay.amount = el.value; render(); return;
      case 'authorise': {
        const amt = Math.max(0, Number(S.pay.amount) || 0);
        const m = S.pay.merchant;
        const res = Adapters.issuer.authorise(amt, m, MERCHANTS[m].cat);
        const ref = 'auth_' + (S.book.seq + 1);
        if (!res.approved) {
          L.movements.authDeclined(S.book, amt, m, res.reason, ref);
          S.note = { tone: 'negative', title: 'Declined — ' + res.reason,
            body: 'Nothing moved. ' + (res.reason === 'Card is frozen' ? 'Unfreeze the card and try again.' : res.reason === 'Category not allowed' ? C.seed.employer + ' blocked this category.' : 'Ask your employer to raise the limit, or wait for funding.') };
        } else {
          L.movements.authApproved(S.book, amt, m, ref);
          S.card.spent = L.round(S.card.spent + amt);
          S.holds.push({ ref, merchant: m, amount: amt, open: true, localAmount: '≈ ' + local(amt) });
          S.note = { tone: 'positive', title: 'Approved — US$ ' + money(amt) + ' at ' + m,
            body: 'Paid. Already deducted from Available.' + (VARIABLE_CATS.indexOf(MERCHANTS[m].cat) >= 0 ? ' The final amount may change if ' + m + ' adds a tip or adjusts the charge.' : '') };
        }
        S.sheet = null;
        break;
      }
      case 'clear': case 'clear-adj': {
        const h = S.holds.find(x => x.ref === el.dataset.r);
        if (!h) break;
        const final = name === 'clear-adj' ? L.round(h.amount * 1.15) : h.amount;
        const extra = L.round(final - h.amount);
        L.movements.cleared(S.book, h.amount, final, h.merchant, h.ref);
        S.card.spent = L.round(S.card.spent - h.amount + final);
        h.open = false;
        if (extra > b.available) {
          // The network presents more than we can cover from Available. We still owe it:
          // that gap is issuer exposure, recovered from the next credit, and it is flagged.
          S.note = { tone: 'negative', title: 'Over-clearing — US$ ' + money(L.round(extra - b.available)) + ' issuer exposure',
            body: esc(h.merchant) + ' presented more than the hold and more than Available covers. The network still gets paid; the shortfall is recovered from the next credit and goes to the exceptions queue.' };
        }
        break;
      }
      case 'settle-batch': {
        const due = L.payable(S.book);
        if (due <= 0) break;
        L.movements.settled(S.book, due, 'batch_' + (S.book.seq + 1));
        Adapters.stablecoin.settle(due);
        break;
      }
      case 'release': {
        const h = S.holds.find(x => x.ref === el.dataset.r);
        if (!h) break;
        L.movements.authReleased(S.book, h.amount, h.merchant, h.ref);
        S.card.spent = L.round(S.card.spent - h.amount);
        h.open = false;
        break;
      }

      case 'wd-amount': {
        S.withdraw.notice = null;
        S.withdraw.amount = el.value;
        const n = Number(el.value) || 0;
        S.withdraw.error = n > b.available ? 'amount' : null;   // validate as they type
        if (S.quote && n !== S.quote.amount) S.quote = null;
        render(); return;
      }
      case 'wd-bank': S.withdraw.bank = el.value.replace(/\D/g, ''); S.withdraw.error = null; return;
      case 'wd-max': S.withdraw.amount = String(b.available); S.quote = null; break;
      case 'quote': {
        const amt = Number(S.withdraw.amount) || 0;
        if (amt <= 0 || amt > b.available) { S.withdraw.error = 'amount'; break; }
        makeQuote(amt, 0);
        break;
      }
      case 'confirm-wd': {
        const q = S.quote;
        if (!q) break;
        // The quote guarantees a price, never the money. Both are re-checked now,
        // because a card payment may have landed between quoting and confirming.
        if (q.amount > b.available) {
          S.quote = null;
          S.withdraw.error = 'amount';
          S.withdraw.notice = 'Your Available balance changed since you got the rate — a card payment went through. Enter a new amount.';
          break;
        }
        if (quoteLeft() <= 0) { makeQuote(q.amount, q.refreshes + 1); break; }
        const c = country();
        if (S.withdraw.bank.length !== c.bankLen) { S.withdraw.error = 'bank'; break; }
        const ref = 'wd_' + (S.book.seq + 1);
        const dest = 'To ' + (c.currency === 'ARS' ? 'BBVA' : 'Interbank') + ' ··· ' + S.withdraw.bank.slice(-4);
        const e = L.movements.withdrawalSent(S.book, q.amount, dest, ref);
        e.meta.localAmount = '≈ ' + q.localAmount;
        const out = Adapters.stablecoin.payout(q.amount);
        if (!out.ok) {
          L.movements.withdrawalReturned(S.book, q.amount, dest, ref);
          S.withdraw.result = { ok: false };
        } else {
          S.withdraw.result = { ok: true, localAmount: q.localAmount };
        }
        S.quote = null;
        break;
      }

      case 'fund': fundEmployee(); S.view = 'employee'; S.step = 'home'; break;
      case 'program': S.program = el.value; break;
      case 'fail': {
        S.failures[el.dataset.k] = el.checked;
        if (el.dataset.k === 'cardFrozen') S.card.frozen = el.checked;
        break;
      }
    }
    render();
  }

  // A held rate. On expiry the tick calls this again: the price moves a little,
  // the counter restarts, and the person never has to ask for a new one.
  function makeQuote(amt, refreshes) {
    const ttl = S.failures.quoteExpiresFast ? 8 : C.pricing.quoteTtlSeconds;
    const c = country();
    const drift = 1 + (refreshes % 2 ? -0.0015 : 0.0015) * Math.min(refreshes, 1);
    const rate = L.round(c.rate * drift * 100) / 100;
    const fee = L.round(amt * spread());
    const net = L.round(amt - fee);
    const dec = c.currency === 'CLP' ? 0 : 2;
    S.quote = { amount: amt, fee, rate, ttl, state: 'live', refreshes,
      expiresAt: Date.now() + ttl * 1000,
      localAmount: c.currency + ' ' + money(net * rate, dec) };
    startTicking();
  }

  function fundEmployee() {
    const amt = C.seed.firstFunding;
    if (S.funding && !S.funding.arrived) {
      S.note = { tone: 'pending', title: 'A transfer is still converting',
        body: 'The previous funding has not landed as Available yet. One funding event at a time keeps Incoming honest.' };
      return;
    }
    if (!Adapters.stablecoin.canAssign(amt)) {
      S.note = { tone: 'negative', title: 'Not enough collateral',
        body: 'Crediting this would put what we owe above the pool at the funding partner. Top the pool up first.' };
      return;
    }
    const e = L.movements.fundingReceived(S.book, amt, C.seed.employer);
    S.funding = { ref: e.ref, amount: amt, etaAt: Date.now() + C.seed.fundingEtaSeconds * 1000, arrived: false };
    S.metrics.fundedAt = Date.now();
    S.metrics.availableAt = null;
    startTicking();
  }

  /* ------------------------------------------------------------ delegation */
  $app.addEventListener('click', ev => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    ev.preventDefault();
    if (el.dataset.act === 'dismiss') { S.note = null; el.closest('.ap-banner').remove(); return; }
    act(el.dataset.act, el);
  });
  $app.addEventListener('change', ev => {
    const el = ev.target.closest('[data-act]');
    if (!el) return;
    if (el.tagName === 'SELECT' || el.type === 'checkbox') act(el.dataset.act, el);
  });
  $app.addEventListener('input', ev => {
    const el = ev.target.closest('[data-act]');
    if (el && el.tagName === 'INPUT' && el.type !== 'checkbox') act(el.dataset.act, el);
  });

  render();
})();
