const tabs=document.querySelectorAll('button[role=tab]')
const fields=['#demoName','#demoStatus','#notes textarea','#demoCallback'].map(s=>document.querySelector(s))
const saved=JSON.parse(localStorage.getItem('linia-demo-card')||'null')
if(saved)fields.forEach((f,i)=>{if(typeof saved[i]==='string')f.value=saved[i]})
document.getElementById('cardForm').onsubmit=e=>{
  e.preventDefault()
  localStorage.setItem('linia-demo-card',JSON.stringify(fields.map(f=>f.value)))
  document.getElementById('saved').textContent='Учебная карточка сохранена на этом компьютере'
}
tabs.forEach((b,i)=>b.onclick=()=>{
  tabs.forEach(t=>t.setAttribute('aria-selected',String(t===b)))
  document.getElementById('notes').hidden=!i
  document.getElementById('info').hidden=!!i
})
