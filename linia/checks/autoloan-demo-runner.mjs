import {readFileSync} from 'node:fs'
import {startCall,handleTurn,cardFor,parseGuide} from '../public/autoloan.mjs'
const guide=parseGuide(readFileSync(new URL('../public/autoloan-guide.json',import.meta.url),'utf8'))
import {demoCases as input} from '../public/autoloan-cases.mjs'
const result=input.map(({caseId,name,lines,existingCard})=>{
 const call=startCall(caseId,name,existingCard)
 for(const line of lines)handleTurn(call,line,guide)
 return {caseId,name,turns:call.turns.map(({speaker,text,source})=>({speaker,text,source})),card:cardFor(call,{finish:true})}
})
console.log(JSON.stringify(result,null,2))
