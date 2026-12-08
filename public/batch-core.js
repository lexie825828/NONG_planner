import {applyProposal,cleanData} from './chat-core.js';
import {PLAN_TYPES} from './planner-core.js';
function prepare(state,entries){
 if(!Array.isArray(entries)||!entries.length)throw Error('请至少选择一条建议');
 if(entries.length>32)throw Error('每次最多确认 32 条建议');
 const next=structuredClone(state),seen=new Set(),errors=[],applied=[];
 for(const entry of entries){const proposal=structuredClone(entry.proposal),data=structuredClone(entry.data||{});try{
  if(!proposal?.id||seen.has(proposal.id))throw Error('同一条建议不能重复选择');seen.add(proposal.id);
  if(['task','project'].includes(proposal.kind)&&!Object.hasOwn(PLAN_TYPES,data.planningType))throw Error('请确认短期、中期或长期计划类型');
  const record=applyProposal(next,proposal,data,{confirmed:true});proposal.data=cleanData(proposal.kind,record);applied.push({entry,proposal,record});
  // Update the copy at the same location, rather than matching IDs across unrelated chats.
  for(let si=0;si<(state.sessions||[]).length;si++)for(let mi=0;mi<state.sessions[si].messages.length;mi++){
   const pi=(state.sessions[si].messages[mi].proposals||[]).indexOf(entry.proposal);
   if(pi>=0)next.sessions[si].messages[mi].proposals[pi]=proposal;
  }
 }catch(error){errors.push({id:entry.proposal?.id,message:error.message});}}
 return {next,errors,applied};
}
export function previewProposalBatch(state,entries){const {errors,applied}=prepare(state,entries);return {errors,count:applied.length};}
export function applyProposalBatch(state,entries,{confirmed=false}={}){
 if(!confirmed)throw Error('需要用户明确确认批量写入');
 const result=prepare(state,entries);if(result.errors.length)throw Error(result.errors.map(e=>e.message).join('；'));
 Object.assign(state,result.next);for(const item of result.applied)Object.assign(item.entry.proposal,item.proposal);
 return result.applied.map(item=>item.record);
}
