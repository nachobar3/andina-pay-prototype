/* ============================================================================
   Andina Pay — the ONLY file you edit live.
   Pricing, country policy and failure switches. Change a number, reload, demo.
   ========================================================================== */

window.AP_CONFIG = {

  /* --- Pricing -------------------------------------------------------------
     Who pays what, per segment. Survey in the pack: 68% accept 0.8–1.2% FX
     spread; only 12% pay more than US$3/month; 5 of 6 employers prefer a
     per-active-employee fee over per-transaction.                          */
  pricing: {
    segment: 'employer',            // employer | standalone | partner
    employerFeePerActiveEmployee: 4.00,   // US$/month, paid by the company
    employeeMonthlyFee: 0.00,             // US$/month, paid by the employee
    fxSpread: { employer: 0.010, standalone: 0.012, partner: 0.012 },
    partnerRevShareOfSpread: 0.30,
    quoteTtlSeconds: 45,            // how long a rate is held
    quoteWarnSeconds: 15            // last N seconds render as "expiring"
  },

  /* --- Revenue model (Go to market → Order of magnitude) --------------------
     Assumptions behind the monthly revenue estimate. The page multiplies them;
     the seat fee and the FX spread come from `pricing` above.              */
  model: {
    existingCustomers: 900,         // from the pack
    adoptionRate: 0.10,             // share of those customers that adopt
    employeesPerCustomer: 50,       // average active employees per customer
    spendPerEmployee: 800,          // US$/month on the card
    interchangeRate: 0.012,         // gross, on card spend
    withdrawalShareOfSpend: 0.40    // withdrawn to a local bank, as a share of spend
  },

  /* --- Country policy ------------------------------------------------------
     Residency rules — ILLUSTRATIVE: the pack gives no per-country rules, so every
     value below is an assumption to validate with Compliance before launch.
     In a real build this is the GitHub-backed feature-flag
     config: adding a country is a PR, not a release.
     payrollAllowed=false is the labour constraint from the compliance memo:
     wages can be agreed in USD but must be PAID in local currency.         */
  countries: {
    PE: { name: 'Peru',      currency: 'PEN', rate: 3.72,    kycTier: 'standard', maxBalance: 10000, withdrawals: true,  payrollAllowed: false, bankLabel: 'CCI (20 digits)',  bankLen: 20 },
    AR: { name: 'Argentina', currency: 'ARS', rate: 1170.58, kycTier: 'enhanced', maxBalance:  5000, withdrawals: true,  payrollAllowed: false, bankLabel: 'CBU (22 digits)',  bankLen: 22 },
    CL: { name: 'Chile',     currency: 'CLP', rate: 942.30,  kycTier: 'standard', maxBalance: 10000, withdrawals: true,  payrollAllowed: false, bankLabel: 'Cuenta (9 digits)', bankLen: 9 },
    BO: { name: 'Bolivia',   currency: 'BOB', rate: 6.91,    kycTier: 'enhanced', maxBalance:  3000, withdrawals: false, payrollAllowed: false, bankLabel: 'Cuenta (10 digits)', bankLen: 10 }
  },

  /* --- Card programme ----------------------------------------------------- */
  card: {
    defaultMonthlyLimit: 1000,
    blockedCategories: ['Subscriptions'],   // employer rule, enforced at authorisation
    authBudgetMs: 2000                      // the network's answer window
  },

  /* --- Failure switches ----------------------------------------------------
     Taken from the 30-day ticket sample, in order of volume:
     31% pending vs available · 22% KYC retries · 14% quote expiry
     · 9% wrong bank details · 7% card declined.                            */
  failures: {
    kycBlurryPhoto: true,     // 22% of tickets — first attempt fails, second works
    quoteExpiresFast: false,  // 14% — cuts the rate hold to 8s so it expires live
    bankDetailsWrong: false,  // 9%  — the bank returns the money after sending
    fundingDelayed: false,    // the employer's money stays Incoming past its ETA
    cardFrozen: false         // 7%  — card declines until unfrozen
  },

  /* --- Demo seed ----------------------------------------------------------- */
  seed: {
    employer: 'Altiplano Logística',
    employee: { name: 'Valentina Quispe', initials: 'VQ', team: 'Operations', country: 'PE' },
    program: 'Reimbursement',
    firstFunding: 600.00,
    fundingEtaSeconds: 6,          // "available in ~6 min" compressed to seconds
    companyPool: 48210.00,
    // Prior top-ups, so the Funding page opens in a realistic working state.
    fundingHistory: [
      { date: 'Nov 28', amount: 24000, rail: 'Wire · USD',  ref: 'fnd_8831', state: 'settled' },
      { date: 'Nov 14', amount: 18500, rail: 'Wire · USD',  ref: 'fnd_8702', state: 'settled' },
      { date: 'Oct 31', amount: 21000, rail: 'Wire · USD',  ref: 'fnd_8544', state: 'settled' }
    ],
    activeEmployees: 142,
    otherLiabilities: 12840.00,   // owed to the employees this prototype does not simulate
    cardSpend30d: 31904.12
  }
};
