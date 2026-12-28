(()=>{
  const input=document.querySelector('#help-search');
  const links=[...document.querySelectorAll('#help-topics a')];
  const empty=document.querySelector('#empty-topics');
  function filter(){
    const words=input.value.toLowerCase().trim().split(/\s+/);
    for(const link of links){
      const text=(link.textContent+' '+link.dataset.search+' '+document.getElementById(link.hash.slice(1)).textContent).toLowerCase();
      link.hidden=!words.every(word=>text.includes(word));
    }
    empty.hidden=links.some(a=>!a.hidden);
  }
  input.addEventListener('input',filter);
  empty.querySelector('button').onclick=()=>{input.value='';filter();input.focus()};
  window.addEventListener('pageshow',filter);
})();
