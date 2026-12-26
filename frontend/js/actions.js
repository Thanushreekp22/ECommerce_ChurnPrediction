/*
frontend/js/actions.js
Retention-strategy planner.

Builds a dynamic catalogue of interventions from the scored customers:
  A) groups every per-customer SHAP recommendation by its root driver
  B) adds rule-based cohorts detected in raw fields (new tenure, complaints,
     low satisfaction, inactivity, low cashback, single-order, low app hours)
  C) guarantees a catch-all outreach play covering any at-risk customer that
     no specific strategy touches

Every strategy reports how many customers it targets and an ESTIMATED number
that a campaign could retain (SAVE_RATE assumption, clearly footnoted).
Clicking a card opens a drill-down listing the affected customers.
*/

const SAVE_RATE = 0.30; // assumed campaign success rate used for estimates
const PRIORITY_ORDER = { High: 0, Medium: 1, Low: 2 };

function num(v){ if (v == null) return null; const n = typeof v === 'number' ? v : parseFloat(v); return Number.isNaN(n) ? null : n; }
function baseOf(driven){ const s = String(driven || ''); const i = s.indexOf('_'); return (i > 0 ? s.slice(0, i) : s).toLowerCase(); }

const STRATEGY_LIBRARY = {
  complain:              { title:'Complaint resolution fast-track',    desc:'Assign a dedicated support agent, respond within 24 hours and pair the fix with a goodwill credit on the next order.' },
  tenure:                { title:'Early-tenure onboarding programme',  desc:'Guide young accounts with onboarding check-ins, milestone rewards and proactive success calls in their first months.' },
  satisfactionscore:     { title:'Service-recovery & satisfaction lift', desc:'Survey dissatisfied customers within 48 hours and offer a tailored make-good on their next order.' },
  dayssincelastorder:    { title:'Win-back reactivation sequence',      desc:'Re-engage inactive buyers with personalised product picks and a time-limited comeback offer.' },
  recency:               { title:'Win-back reactivation sequence',      desc:'Re-engage inactive buyers with personalised product picks and a time-limited comeback offer.' },
  tenure_days:           { title:'Early-tenure onboarding programme',  desc:'Guide recently-acquired accounts with onboarding check-ins and a second-purchase reward.' },
  frequency:             { title:'Purchase-frequency booster',         desc:'Use bundles or subscribe-and-save nudges to raise order cadence for single-order accounts.' },
  total:                 { title:'Purchase-value retention plan',      desc:'Protect spend-driven accounts with VIP check-ins and an exclusive retention perk.' },
  monetary:              { title:'High-value customer retention',      desc:'Shield your most valuable accounts with premium benefits, free shipping and loyalty perks.' },
  average:               { title:'Premium VIP experience programme',   desc:'Offer curated, concierge-style benefits to at-risk premium-order customers.' },
  cashbackamount:        { title:'Rewards & cashback boost',           desc:'Highlight and top-up rewards so at-risk customers immediately feel more value from staying.' },
  couponused:            { title:'Personalised coupon bundles',        desc:'Send curated coupon packs aligned to each customer’s favourite category to spark the next purchase.' },
  ordercount:            { title:'Purchase-frequency booster',         desc:'Use bundles or subscribe-and-save nudges to raise order cadence for single-order accounts.' },
  hourspendonapp:        { title:'In-app engagement push',             desc:'Trigger curated in-app deals and content to lift session time and product discovery.' },
  numberofdeviceregistered:{ title:'Multi-device stickiness',         desc:'Offer a bonus for registering extra devices to deepen platform habit.' },
  warehousetohome:       { title:'Delivery-experience fix',            desc:'Review logistics pain for far-distance customers; add proactive delivery updates and compensation.' },
  monthlycharges:        { title:'Plan-value review',                  desc:'Review pricing fit and move at-risk accounts to better-value plans before cancellation.' },
  general:               { title:'Proactive outreach programme',       desc:'A personal retention call or tailored offer for high-value at-risk customers without a specific trigger.' },
};

/* Cohort rules scanned across at-risk customers so strategies adapt to the data. */
const COHORT_RULES = [
  { base:'complain',            prio:'High',   match:c => { const v = num(c.Complain ?? c.complain ?? c.complaints); return v != null && v >= 1; } },
  { base:'satisfactionscore',   prio:'High',   match:c => { const v = num(c.SatisfactionScore ?? c.satisfaction); return v != null && v <= 2; } },
  { base:'tenure',              prio:'High',   match:c => {
      const m = num(c.Tenure ?? c.tenure_months);           if (m != null && m < 6) return true;
      const d = num(c.tenure_days ?? c.account_age_days);   return d != null && d < 180; } },
  { base:'dayssincelastorder',  prio:'Medium', match:c => { const v = num(c.DaySinceLastOrder ?? c.last_activity_days); return v != null && v >= 15; } },
  { base:'cashbackamount',      prio:'Medium', match:c => { const v = num(c.CashbackAmount ?? c.cashback_amount); return v != null && v < 100; } },
  { base:'couponused',          prio:'Medium', match:c => { const v = num(c.CouponUsed ?? c.coupon_used); return v != null && v === 0; } },
  { base:'ordercount',          prio:'Medium', match:c => { const v = num(c.OrderCount ?? c.number_of_orders); return v != null && v <= 1; } },
  { base:'hourspendonapp',      prio:'Medium', match:c => { const v = num(c.HourSpendOnApp ?? c.hour_spend_on_app); return v != null && v > 0 && v <= 1; } },
  // RFM cohorts from datasets that include transaction-style customer fields.
  // Keys match baseOf() on the recommender's driven_by values so cards merge.
  { base:'recency',             prio:'High',   match:c => { const v = num(c.recency); return v != null && v >= 30; } },
  { base:'frequency',           prio:'Medium', match:c => { const v = num(c.frequency ?? c.total_orders); return v != null && v <= 1; } },
  { base:'total',               prio:'Medium', match:c => { const v = num(c.total_spend ?? c.monetary); return v != null && v > 200; } },
  { base:'average',             prio:'Low',    match:c => { const v = num(c.average_order_value); return v != null && v > 50; } },
];

function ensureStrategy(cat, base){
  if (!cat[base]) {
    const lib = STRATEGY_LIBRARY[base] || {};
    cat[base] = {
      key: base,
      title: lib.title || ('Targeted retention play: ' + base.replace(/_/g,' ')),
      desc: lib.desc || '',
      priority: 'Low',
      customers: new Set(),
      probs: [],
      examples: []
    };
  }
  return cat[base];
}

function buildStrategies(payload){
  const customers = payload.customers || [];
  const cat = {};
  const isAtRisk = c => (c.churn_probability || 0) >= 0.5 || c.risk_level === 'High';
  const atRisk = customers.filter(isAtRisk);

  // A) SHAP-driven recommendations grouped by root driver
  customers.forEach(c => {
    (c.recommendations || []).forEach(r => {
      const base = baseOf(r.driven_by) || 'general';
      const e = ensureStrategy(cat, base);
      e.customers.add(c.customer_id);
      e.probs.push(c.churn_probability || 0);
      if (!e.desc && r.recommendation) e.desc = r.recommendation;
      const p = r.priority || 'Medium';
      if ((PRIORITY_ORDER[p] ?? 1) < (PRIORITY_ORDER[e.priority] ?? 1)) e.priority = p;
      if (e.examples.length < 100) e.examples.push({ customer_id:c.customer_id, prob:c.churn_probability||0, risk:c.risk_level||'Medium' });
    });
  });

  // B) Rule-based cohorts from raw fields (adapt to each dataset)
  atRisk.forEach(c => {
    COHORT_RULES.forEach(rule => {
      if (!rule.match(c)) return;
      const e = ensureStrategy(cat, rule.base);
      e.customers.add(c.customer_id);
      e.probs.push(c.churn_probability || 0);
      if ((PRIORITY_ORDER[rule.prio] ?? 1) < (PRIORITY_ORDER[e.priority] ?? 1)) e.priority = rule.prio;
      if (e.examples.length < 100) e.examples.push({ customer_id:c.customer_id, prob:c.churn_probability||0, risk:c.risk_level||'Medium' });
    });
  });

  // C) Catch-all: every remaining at-risk customer gets an actionable play
  const covered = new Set();
  Object.entries(cat).forEach(([base, e]) => { if (base !== 'general') e.customers.forEach(id => covered.add(id)); });
  const uncovered = atRisk.filter(c => !covered.has(c.customer_id));
  if (uncovered.length) {
    const e = ensureStrategy(cat, 'general');
    uncovered.forEach(c => {
      e.customers.add(c.customer_id);
      e.probs.push(c.churn_probability || 0);
      if (e.examples.length < 100) e.examples.push({ customer_id:c.customer_id, prob:c.churn_probability||0, risk:c.risk_level||'Medium' });
    });
  }

  const strategies = Object.values(cat)
    .map(e => {
      const affected = e.customers.size;
      const avgProb = e.probs.length ? e.probs.reduce((a,b)=>a+b,0)/e.probs.length : 0;
      return {
        key:e.key, title:e.title, desc:e.desc || STRATEGY_LIBRARY[e.key]?.desc || '',
        priority:e.priority, affected, estSaved: Math.round(affected * SAVE_RATE),
        avgProbability: Math.round(avgProb*100), customerIds:[...e.customers], examples:e.examples
      };
    })
    .filter(s => s.affected > 0)
    .sort((a,b) => (PRIORITY_ORDER[a.priority]-PRIORITY_ORDER[b.priority]) || (b.affected-a.affected));

  const totalAtRisk = payload.summary?.predicted_churn != null
    ? payload.summary.predicted_churn : atRisk.length;
  const coveredIds = new Set(); strategies.forEach(s => s.customerIds.forEach(id => coveredIds.add(id)));
  const stats = {
    totalAtRisk,
    covered: [...coveredIds].filter(id => atRisk.some(c => String(c.customer_id)===String(id))).length,
    estSavedTotal: strategies.reduce((a,s)=>a+s.estSaved,0),
    count: strategies.length
  };
  return { strategies, stats };
}

/* ── Rendering ───────────────────────────────────────────────────────────── */
let sortBy='impact', prioFilter='all', showAll=false, catalog={strategies:[],stats:{}};

function strategyCardHtml(s){
  return `<section class="card strat-card prio-${s.priority}" data-key="${escapeHtml(s.key)}">
    <div class="strat-head">
      <div style="flex:1;min-width:0">
        <span class="prio-badge ${s.priority}">${s.priority} priority</span>
        <h3>${escapeHtml(s.title)}</h3>
      </div>
    </div>
    <p class="strat-desc">${escapeHtml(s.desc)}</p>
    <div class="strat-stats">
      <div><strong>${s.affected.toLocaleString()}</strong><span>${s.affected===1?'customer':'customers'} targeted</span></div>
      <div><strong>≈${s.estSaved.toLocaleString()}</strong><span>est. could be saved*</span></div>
      <div><strong>${s.avgProbability}%</strong><span>avg churn chance</span></div>
    </div>
    <button class="btn btn-secondary strategy-view-btn" data-open-strategy="${escapeHtml(s.key)}">View affected customers</button>
  </section>`;
}

function overviewHtml(stats){
  return `
  <div class="kpi-grid">
    <div class="kpi-card kpi-danger"><div class="kpi-label">At-risk customers</div><div class="kpi-value">${stats.totalAtRisk.toLocaleString()}</div><div class="kpi-sub">predicted to churn</div></div>
    <div class="kpi-card kpi-info"><div class="kpi-label">Actionable strategies</div><div class="kpi-value">${stats.count}</div><div class="kpi-sub">adapted to this dataset</div></div>
    <div class="kpi-card kpi-warn"><div class="kpi-label">Est. savable*</div><div class="kpi-value">≈${stats.estSavedTotal.toLocaleString()}</div><div class="kpi-sub">across all campaigns</div></div>
    <div class="kpi-card kpi-good"><div class="kpi-label">At-risk customers covered</div><div class="kpi-value">${stats.covered.toLocaleString()}</div><div class="kpi-sub">of ${stats.totalAtRisk.toLocaleString()} at-risk ${stats.totalAtRisk===1?'customer':'customers'}</div></div>
  </div>`;
}

function visibleStrategies(){
  let list=catalog.strategies.filter(s=>prioFilter==='all'||s.priority===prioFilter);
  if(sortBy==='customers')list=list.slice().sort((a,b)=>b.affected-a.affected);
  else if(sortBy==='saved')list=list.slice().sort((a,b)=>b.estSaved-a.estSaved);
  return list;
}

function renderStrategies(){
  document.getElementById('actions-overview').innerHTML=overviewHtml(catalog.stats);
  const list=visibleStrategies();
  const shown=showAll?list:list.slice(0,6);
  const el=document.getElementById('strategy-list');
  if(!list.length){el.innerHTML='<div class="card empty" style="padding:30px;text-align:center">No at-risk customers were identified in this analysis.</div>';return;}
  el.innerHTML=shown.map(strategyCardHtml).join('')+
    (list.length>6?`<div style="text-align:center;margin-top:6px"><button class="btn btn-secondary" id="toggle-all-strategies">${showAll?'Show fewer':'Show all '+list.length+' strategies'}</button></div>`:'')+
    '<p class="est-note">* Savings assume a '+Math.round(SAVE_RATE*100)+'% campaign success rate on targeted customers; customers may appear in more than one strategy.</p>';
  document.getElementById('toggle-all-strategies')?.addEventListener('click',()=>{showAll=!showAll;renderStrategies();});
}

function openStrategy(key){
  const s=catalog.strategies.find(x=>x.key===key);if(!s)return;
  const rows=s.examples.map(x=>{
    const risk=x.risk||'Medium';
    return `<tr><td class="mono">${escapeHtml(x.customer_id)}</td><td><b>${((x.prob||0)*100).toFixed(0)}%</b></td><td><span class="risk-badge ${escapeHtml(risk)}">${escapeHtml(risk)}</span></td></tr>`;
  }).join('');
  const more=s.customerIds.length>s.examples.length?`<p class="muted strategy-more">Showing ${s.examples.length} of ${s.customerIds.length} affected customers.</p>`:'';
  document.getElementById('strategy-title').textContent=s.title;
  document.getElementById('strategy-body').innerHTML=`
    <div class="banner strategy-summary"><div><strong>${s.affected.toLocaleString()} ${s.affected===1?'customer':'customers'} affected</strong><span> · estimated ≈${s.estSaved.toLocaleString()} could be retained · average churn chance ${s.avgProbability}%</span></div></div>
    <p class="strategy-description">${escapeHtml(s.desc)}</p>
    <div class="table-wrap"><table class="data-table strategy-customer-table"><thead><tr><th>Customer ID</th><th>Churn probability</th><th>Risk level</th></tr></thead><tbody>${rows}</tbody></table></div>${more}
    <p class="est-note">Estimated savings assume a ${Math.round(SAVE_RATE*100)}% campaign success rate.</p>`;
  showModal('strategy-modal');
}
function hideStrategy(){hideModal('strategy-modal');}

async function initActions(){
  const state=await requireAnalytics();if(!state)return;
  catalog=buildStrategies(state.payload);
  basePage('actions',`
    <div class="page-head"><div><h1>Retention Strategies</h1><p>Recommendations adapted to this dataset's churn drivers, with the affected customer groups.</p></div></div>
    <div id="actions-overview"></div>
    <div class="strategy-toolbar">
      <span class="muted" style="font-size:12px">Priority:</span>
      <button class="filter-btn active" data-prio="all">All</button>
      <button class="filter-btn" data-prio="High">High</button>
      <button class="filter-btn" data-prio="Medium">Medium</button>
      <button class="filter-btn" data-prio="Low">Low</button>
      <span class="muted" style="font-size:12px;margin-left:auto">Sort:</span>
      <select id="strategy-sort" class="sort-select"><option value="impact">Biggest impact</option><option value="customers">Most customers</option><option value="saved">Most savable</option></select>
    </div>
    <div id="strategy-list" class="strat-grid"></div>
    <div class="modal-overlay" id="strategy-modal" onclick="if(event.target===this)hideStrategy()">
      <div class="modal"><div class="modal-head"><h3 id="strategy-title">Strategy</h3><button class="modal-close" aria-label="Close strategy details" onclick="hideStrategy()">×</button></div><div class="modal-body" id="strategy-body"></div></div>
    </div>`);
  document.querySelectorAll('.strategy-toolbar .filter-btn').forEach(b=>b.onclick=()=>{
    prioFilter=b.dataset.prio;showAll=false;
    document.querySelectorAll('.strategy-toolbar .filter-btn').forEach(x=>x.classList.toggle('active',x===b));
    renderStrategies();
  });
  document.getElementById('strategy-sort').onchange=e=>{sortBy=e.target.value;renderStrategies();};
  document.getElementById('strategy-list').addEventListener('click',e=>{
    const open=e.target.closest('[data-open-strategy]');if(open){openStrategy(open.dataset.openStrategy);return;}
  });
  renderStrategies();
}
document.addEventListener('DOMContentLoaded',initActions);
