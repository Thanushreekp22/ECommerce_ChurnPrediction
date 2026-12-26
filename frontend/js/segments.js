function hasSegmentGroups(segments){
  return Object.values(segments||{}).some(groups=>groups&&Object.keys(groups).length>0);
}
function buildNumericSegments(data){
  const customers=data.customers||[], schema=data.schema||{};
  const columns=schema.numeric_cols?.length?schema.numeric_cols:(schema.feature_cols||[]);
  const segments={};
  columns.forEach(column=>{
    const normalized=String(column).toLowerCase().replace(/[^a-z0-9]/g,'');
    if(normalized==='id'||/(customer|client|user|account|record|order|transaction)id$/.test(normalized)||normalized.startsWith('churn')||normalized==='risklevel')return;
    const observations=customers.map(customer=>{
      const raw=customer[column];
      return {value:raw==null||raw===''?NaN:Number(raw),churned:Number(customer.churn_probability)>=.5};
    }).filter(item=>Number.isFinite(item.value));
    if(new Set(observations.map(item=>item.value)).size<3)return;
    const sorted=observations.map(item=>item.value).sort((a,b)=>a-b);
    const lower=sorted[Math.floor((sorted.length-1)/3)];
    const upper=sorted[Math.floor(2*(sorted.length-1)/3)];
    if(lower>=upper)return;
    const groups={
      'Lower third':{churned:0,retained:0,total:0},
      'Middle third':{churned:0,retained:0,total:0},
      'Upper third':{churned:0,retained:0,total:0}
    };
    observations.forEach(item=>{
      const label=item.value<=lower?'Lower third':item.value<=upper?'Middle third':'Upper third';
      const group=groups[label];
      group.total++;
      group[item.churned?'churned':'retained']++;
    });
    segments[column]=Object.fromEntries(Object.entries(groups).filter(([,group])=>group.total>0));
  });
  return segments;
}

function segmentRows(segs){
  return Object.entries(segs).flatMap(([column,values])=>Object.entries(values).map(([value,stats])=>({column,value,...stats,rate:(stats.churned||0)/Math.max(stats.total||0,1)})));
}
function renderSegmentOverview(data){
  const all=segmentRows(data.segments||{}), summary=data.summary||{};
  const top=all.filter(x=>x.total>=3).sort((a,b)=>b.rate-a.rate)[0]||all.sort((a,b)=>b.rate-a.rate)[0];
  const html=top?`<section class="card segment-highlight"><div class="segment-eyebrow">Priority segment</div><h2>${escapeHtml(top.value)}</h2><p>${escapeHtml(top.column)} · ${(top.rate*100).toFixed(1)}% predicted churn across ${top.total} customers</p></section>`:
    `<section class="card segment-highlight"><div class="segment-eyebrow">Customer segments</div><h2>No segment data available</h2><p>This dataset does not contain usable customer attributes for group comparisons.</p></section>`;
  document.getElementById('segment-overview').innerHTML=html+
    `<section class="card segment-stat danger"><span>High risk</span><strong>${Number(summary.high_risk||0).toLocaleString()}</strong><p class="muted">customers needing attention</p></section>`+
    `<section class="card segment-stat warning"><span>Medium risk</span><strong>${Number(summary.medium_risk||0).toLocaleString()}</strong><p class="muted">customers to monitor</p></section>`+
    `<section class="card segment-stat good"><span>Stable</span><strong>${Number(summary.low_risk||0).toLocaleString()}</strong><p class="muted">low-risk customers</p></section>`;
}
function renderSegmentCards(data){
  const segs=data.segments||{}, grid=document.getElementById('segment-grid');
  const entries=Object.entries(segs);
  if(!entries.length){grid.innerHTML='<div class="card empty">No categorical or numeric features could be grouped for this dataset.</div>';return;}
  grid.innerHTML=entries.slice(0,12).map(([col,values])=>{
    const rows=Object.entries(values).sort((a,b)=>(b[1].total||0)-(a[1].total||0)).slice(0,8);
    const totalCustomers=Object.values(values).reduce((sum,c)=>sum+(c.total||0),0);
    return `<section class="card segment-card"><div class="segment-card-head"><div><h3>${escapeHtml(col)}</h3><p>Compare predicted churn by group</p></div><span class="segment-count">${totalCustomers} customers</span></div><div class="segment-card-body">${rows.map(([value,c])=>{
      const total=c.total||1,churn=(c.churned||0)/total*100,retained=(c.retained||0)/total*100;
      return `<div class="segment-item"><div class="segment-label"><span title="${escapeHtml(value)}">${escapeHtml(value)}</span><span>${churn.toFixed(0)}% churn</span></div><div class="segment-track"><div class="segment-churned" style="width:${churn}%"></div><div class="segment-retained" style="width:${retained}%"></div></div></div>`;
    }).join('')}</div></section>`;
  }).join('');
}
async function initSegments(){
  const state = await requireAnalytics();  if (!state) return;
  const payload=state.payload;
  const hasCategoricalSegments=hasSegmentGroups(payload.segments);
  const segments=hasCategoricalSegments?payload.segments:buildNumericSegments(payload);
  basePage('segments',`
    <div class="page-head"><div><h1>Customer Segments</h1><p>Compare predicted churn across customer groups and feature ranges.</p></div></div>
    ${!hasCategoricalSegments&&Object.keys(segments).length?'<p class="segment-note">No categorical features were available, so numeric features are grouped into lower, middle and upper thirds.</p>':''}
    <div class="segment-overview" id="segment-overview"></div>
    <div class="legend-small"><span><i style="background:var(--red)"></i>Predicted churn</span><span><i style="background:var(--green)"></i>Predicted stable</span></div>
    <div class="segment-grid" id="segment-grid"></div>
  `);
  const segmentData={...payload,segments};
  renderSegmentOverview(segmentData);renderSegmentCards(segmentData);
}
document.addEventListener('DOMContentLoaded',initSegments);
