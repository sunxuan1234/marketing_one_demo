/* V7 分析可见性：角色 × 实际选中组织层级的分组/分析项隐藏配置。
 * 默认全部可见，只存 hide；分组隐藏覆盖其全部分析项，取消分组隐藏后恢复逐项覆盖。
 * 可见性不放宽数据范围：行级范围与适用性仍由 WBAccess/引擎硬约束。
 * 写入需显式启用的演示能力 analysis.visibility.write（仅 R3 集团范围演示包），纯内存、不回写源系统。
 */
window.WBAnalysisAccess=(()=>{
'use strict';
if(!window.WBOrg||!window.WBDemo||!window.WBAccess||!window.WBAnalysis)
  throw new Error('WBAnalysisAccess: 需要先加载 organization.js、demo-profiles.js、access.js 与 analysis-v6.js');
const Org=window.WBOrg,Demo=window.WBDemo,Access=window.WBAccess;
const ACTION='analysis.visibility.write';

/* 层级取组织树语义层级（不含候选节点类型）；标签沿用组织基线原文。 */
const LEVELS=Object.freeze(Org.TREE_TYPES.map(id=>Object.freeze({id,label:Org.TYPE_LABEL[id]||id})));
const LEVEL_IDS=new Set(Org.TREE_TYPES);

/* 注册表成员关系：reading 组的分析项沿用 meter.* 前缀，必须按成员扫描，不能按前缀推断归属。 */
const GROUP_ORDER=new Map();   // groupId -> 注册表序号（规范排序用）
const ITEM_ORDER=new Map();    // itemId -> 全局序号
const ITEM_GROUP=new Map();    // itemId -> 所属 groupId
window.WBAnalysis.GROUPS.forEach((g,gi)=>{
  GROUP_ORDER.set(g.id,gi);
  g.items.forEach(it=>{ITEM_ORDER.set(it.id,ITEM_ORDER.size);ITEM_GROUP.set(it.id,g.id);});
});

/* 报表等价映射：搜索与报表中心共用这一处判定。groups=整组可见才算可见；items=全部列出项可见才算可见。
 * 未列出的报表（P-RPT-001/015 等）保持原样可见，不做推断。 */
const REPORT_EQUIV=new Map([
  ['P-RPT-002',{items:['meter.weekly']}],
  ['P-RPT-003',{items:['meter.fault']}],
  ['P-RPT-004',{items:['sold.swapWeekly']}],
  ['P-RPT-005',{items:['sold.swapFault']}],
  ['P-RPT-006',{items:['meter.warehouse']}],
  ['P-RPT-007',{items:['meter.warehouse']}],
  ['P-RPT-008',{items:['meter.warehouse']}],
  ['P-RPT-009',{items:['meter.readRate','meter.arrival']}],
  ['P-RPT-010',{items:['alert.readStatus']}],
  ['P-RPT-011',{groups:['alert']}],
  ['P-RPT-012',{items:['alert.zero3']}],
  ['P-RPT-013',{items:['sold.bigUser']}],
  ['P-RPT-014',{items:['alert.zero3','alert.volYoy']}],
  ['P-RPT-016',{items:['reg.total']}],
  ['P-RPT-017',{items:['meter.booklet']}],
  ['P-RPT-018',{items:['meter.bookAdjust']}],
  ['P-RPT-019',{items:['meter.bookNew']}],
  ['P-RPT-020',{items:['reg.new']}],
  ['P-RPT-021',{items:['reg.closed']}]
]);

const store=new Map();   // 'roleId|level' -> {groups:[隐藏分组],items:[隐藏分析项]}（注册表规范序、冻结）
let revision=0;          // 仅真实策略变化递增；与 WBAccess.scopeVersion 相互独立
const keyOf=(roleId,level)=>roleId+'|'+level;
const ruleOf=ctx=>ctx?(store.get(keyOf(ctx.roleId,ctx.level))||null):null;
function scopeAllows(f){
  const state=f==null?window.WB.state:f;
  const scope=Access.current().scope;
  if(scope.unbound||!scope.roots.length)return false;
  const id=state?.orgNodeId;
  return id==null||id===''||scope.nodeIds.has(String(id));
}

/* 上下文：显式且已授权的组织节点优先；否则取绑定根的实际层级。
 * 同层多根保持该绑定层级（如两条线路→line），绝不向未拥有的共同祖先扩权；
 * 混合层级或无绑定→null。共享维度筛选不改变选中节点层级。 */
function context(f){
  const state=(f==null)?(window.WB&&window.WB.state):f;
  const cur=Access.current();
  const roleId=cur&&cur.roleId;
  if(!roleId)return null;
  const scope=cur.scope||{};
  if(scope.unbound)return null;
  const explicit=state&&typeof state==='object'?state.orgNodeId:null;
  if(explicit!=null&&explicit!==''){
    const id=String(explicit);
    const node=Org.get(id);
    if(node&&!Org.isCandidate(id)&&LEVEL_IDS.has(node.type)&&Access.owns(id))return {roleId,level:node.type};
    return null;
  }
  const roots=(scope.roots||[]).map(String).filter(id=>Org.has(id)&&!Org.isCandidate(id));
  if(!roots.length)return null;
  const level=Org.get(roots[0]).type;
  if(!LEVEL_IDS.has(level))return null;
  for(let i=1;i<roots.length;i++){if(Org.get(roots[i]).type!==level)return null;}
  return {roleId,level};
}

function groupVisible(groupId,f){
  if(!GROUP_ORDER.has(groupId)||!scopeAllows(f))return false;
  const rule=ruleOf(context(f));
  return !(rule&&rule.groups.indexOf(groupId)>=0);
}
function itemVisible(groupId,itemId,f){
  if(ITEM_GROUP.get(itemId)!==groupId||!scopeAllows(f))return false;
  const rule=ruleOf(context(f));
  if(!rule)return true;
  return rule.groups.indexOf(groupId)<0&&rule.items.indexOf(itemId)<0;
}
function reportVisible(reportId,f){
  const equiv=REPORT_EQUIV.get(reportId);
  if(!equiv)return true;
  if(!scopeAllows(f))return false;
  const rule=ruleOf(context(f));
  if(!rule)return true;
  if(equiv.groups){for(const g of equiv.groups){if(rule.groups.indexOf(g)>=0)return false;}}
  if(equiv.items){for(const id of equiv.items){
    if(rule.groups.indexOf(ITEM_GROUP.get(id))>=0||rule.items.indexOf(id)>=0)return false;
  }}
  return true;
}
/* 原样结构返回：浅拷贝分组 + 过滤后的分析项数组；不修改注册表，不返回空分组。 */
function visibleGroups(f){
  if(!scopeAllows(f))return [];
  const rule=ruleOf(context(f));
  const hiddenGroups=rule?rule.groups:[];
  const hiddenItems=rule?rule.items:[];
  const out=[];
  window.WBAnalysis.GROUPS.forEach(g=>{
    if(hiddenGroups.indexOf(g.id)>=0)return;
    const items=g.items.filter(it=>hiddenItems.indexOf(it.id)<0);
    if(items.length)out.push(Object.assign({},g,{items}));
  });
  return out;
}
function version(){return revision;}
/* 只读副本：供授权页按授权读取展示；未知角色/层级返回空默认，绝不暴露内部存储。 */
function settings(roleId,level){
  const rule=(typeof roleId==='string'&&typeof level==='string')?store.get(keyOf(roleId,level)):null;
  return {groups:rule?rule.groups.slice():[],items:rule?rule.items.slice():[]};
}

/* 原子校验辅助：任一非法 ID 整体拒绝，不做部分写入；去重后按注册表序排序，保证幂等写入。 */
function canonicalIds(list,order,kind){
  const seen=new Set();
  for(let i=0;i<list.length;i++){
    const id=list[i];
    if(typeof id!=='string'||!order.has(id))return {ok:false,reason:kind+':'+String(id)};
    seen.add(id);
  }
  return {ok:true,ids:Array.from(seen).sort((a,b)=>order.get(a)-order.get(b))};
}
function sameIds(a,b){
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++){if(a[i]!==b[i])return false;}
  return true;
}
/* 审计走平台日志：目标固定集团根节点，仅集团范围身份可见；目标文案为角色×层级。 */
function audit(result,roleId,level,reason,detail){
  const admin=window.WB_ADMIN;
  if(!admin||typeof admin.log!=='function')return;
  const role=Demo.role(roleId);
  admin.log(ACTION,String(roleId)+'×'+String(level),{
    orgNodeId:Org.ROOT_ID,
    targetLabel:(role?role.label:String(roleId))+'×'+(Org.TYPE_LABEL[level]||String(level)),
    result,reason:reason||'',detail:detail||''
  });
}
function save(roleId,level,rules){
  const verdict=Access.canWithReason(ACTION,{orgNodeId:Org.ROOT_ID});
  if(!verdict.ok){
    audit('denied',roleId,level,verdict.reason,'');
    return {ok:false,reason:verdict.reason||'denied'};
  }
  if(!Demo.role(roleId))return {ok:false,reason:'invalid-role'};
  if(typeof level!=='string'||!LEVEL_IDS.has(level))return {ok:false,reason:'invalid-level'};
  if(!rules||typeof rules!=='object'||Array.isArray(rules))return {ok:false,reason:'invalid-rules'};
  const rawGroups=rules.groups===undefined?[]:rules.groups;
  const rawItems=rules.items===undefined?[]:rules.items;
  if(!Array.isArray(rawGroups)||!Array.isArray(rawItems))return {ok:false,reason:'invalid-rules'};
  const groups=canonicalIds(rawGroups,GROUP_ORDER,'unknown-group');
  if(!groups.ok)return {ok:false,reason:groups.reason};
  const items=canonicalIds(rawItems,ITEM_ORDER,'unknown-item');
  if(!items.ok)return {ok:false,reason:items.reason};
  const key=keyOf(roleId,level);
  const prev=store.get(key)||{groups:[],items:[]};
  if(sameIds(prev.groups,groups.ids)&&sameIds(prev.items,items.ids))return {ok:true,changed:false,revision};
  store.set(key,Object.freeze({groups:Object.freeze(groups.ids),items:Object.freeze(items.ids)}));
  revision+=1;
  audit('ok',roleId,level,'','隐藏分组 '+groups.ids.length+' 个、分析项 '+items.ids.length+' 项');
  document.dispatchEvent(new CustomEvent('wb:analysis-visibility-change'));
  return {ok:true,changed:true,revision};
}
return Object.freeze({levels:LEVELS,context,groupVisible,itemVisible,reportVisible,visibleGroups,version,settings,save});
})();