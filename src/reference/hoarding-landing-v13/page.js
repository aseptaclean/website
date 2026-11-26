const examples={"Belongings": ["What should we keep an eye out for?", "Tell us what matters to you and who should get it.", "We write down where to set those things aside.", "If we\u2019re unsure about an item, we check with the person you named."], "Removal": ["What needs to come out?", "Show us what can go and which rooms you need to reach.", "We list what we\u2019ll carry out and what disposal is included.", "You review the list before we start."], "Cleaning": ["What will you clean once the room is clear?", "Tell us about spoiled food, droppings or floors you can\u2019t reach.", "We list the rooms and surfaces we\u2019ll clean.", "If we find more work underneath, we talk to you before adding it."]};
const roomButtons=document.querySelectorAll('[data-room]');
roomButtons.forEach(button=>button.addEventListener('click',()=>{
  const room=button.dataset.room;
  roomButtons.forEach(other=>other.setAttribute('aria-pressed',String(other===button)));
  document.querySelector('#sample h3').textContent=room;
  document.querySelectorAll('#sample .scope-row span').forEach((row,index)=>{row.textContent=examples[room][index];});
}));
function openAnswer(){const target=document.getElementById(location.hash.slice(1));if(target instanceof HTMLDetailsElement)target.open=true;}
window.addEventListener('hashchange',openAnswer);openAnswer();
