/* ============================================================================
   The ledger. Append-only. It is the only truth about how much money there is
   and what state it is in — and it is what the authorisation path reads.
   Nothing here ever queries a chain: partner events arrive asynchronously and
   append entries. Reading the chain inside a ~2s authorisation is the bug this
   model exists to prevent.
   ========================================================================== */

window.Ledger = (function () {

  // Every entry moves money between four buckets and is never edited.
  // available: spendable now · hold: authorised, not cleared · incoming: received, not spendable
  // payable: cleared, owed to the network until the settlement batch pays it
  const EMPTY = { available: 0, hold: 0, incoming: 0, payable: 0 };

  function create() { return { seq: 0, entries: [] }; }

  function append(book, { type, memo, ref, delta, meta }) {
    const entry = {
      seq: ++book.seq,
      at: Date.now(),
      type,
      memo: memo || '',
      ref: ref || null,
      delta: Object.assign({}, EMPTY, delta),
      meta: meta || {}
    };
    book.entries.push(entry);
    return entry;
  }

  function balances(book) {
    return book.entries.reduce((acc, e) => ({
      available: round(acc.available + e.delta.available),
      hold:      round(acc.hold      + e.delta.hold),
      incoming:  round(acc.incoming  + e.delta.incoming),
      payable:   round(acc.payable   + e.delta.payable)
    }), Object.assign({}, EMPTY));
  }

  // Account balance = Available + On hold. Statements only, never the hero number.
  function accountBalance(book) { const b = balances(book); return round(b.available + b.hold); }

  // What we owe this person. Payable is excluded: once cleared, the debt is to the network.
  function liability(book) { const b = balances(book); return round(b.available + b.hold + b.incoming); }
  // What we owe the network for this account's cleared payments, until settlement.
  function payable(book) { return balances(book).payable; }

  function findOpenHold(book, ref) {
    let open = 0;
    book.entries.forEach(e => { if (e.ref === ref) open = round(open + e.delta.hold); });
    return open;
  }

  function round(n) { return Math.round(n * 100) / 100; }

  /* --- The seven movements this product makes ----------------------------- */

  const movements = {
    fundingReceived: (book, amount, source) => append(book, {
      type: 'funding.received', memo: source, delta: { incoming: amount },
      ref: 'fund_' + (book.seq + 1)
    }),

    fundingAvailable: (book, amount, ref) => append(book, {
      type: 'funding.available', memo: 'Converted and credited', ref,
      delta: { incoming: -amount, available: amount }
    }),

    // Authorisation: reserves, never moves. Answers inside the network's window.
    authApproved: (book, amount, merchant, ref) => append(book, {
      type: 'card.auth', memo: merchant, ref,
      delta: { available: -amount, hold: amount }
    }),

    authDeclined: (book, amount, merchant, reason, ref) => append(book, {
      type: 'card.declined', memo: merchant + ' — ' + reason, ref,
      delta: {}, meta: { declined: true, amount, reason }
    }),

    // Clearing: the merchant presents. The final amount may differ from the hold.
    // The hold becomes a payable to the network; the pool does not move yet.
    cleared: (book, holdAmount, finalAmount, merchant, ref) => append(book, {
      type: 'card.cleared', memo: merchant, ref,
      delta: { hold: -holdAmount, available: round(holdAmount - finalAmount), payable: finalAmount },
      meta: { adjusted: holdAmount !== finalAmount, finalAmount, holdAmount }
    }),

    // Settlement: the daily batch pays the network. Only now does collateral leave the pool.
    settled: (book, amount, ref) => append(book, {
      type: 'network.settled', memo: 'Settlement batch paid to the network', ref,
      delta: { payable: -amount }
    }),

    authReleased: (book, amount, merchant, ref) => append(book, {
      type: 'card.released', memo: merchant + ' — merchant never collected', ref,
      delta: { hold: -amount, available: amount }
    }),

    withdrawalSent: (book, amount, destination, ref) => append(book, {
      type: 'withdrawal.sent', memo: destination, ref, delta: { available: -amount }
    }),

    withdrawalReturned: (book, amount, destination, ref) => append(book, {
      type: 'withdrawal.returned', memo: destination + ' — bank returned it', ref,
      delta: { available: amount }
    })
  };

  return { create, append, balances, accountBalance, liability, payable, findOpenHold, round, movements };
})();
