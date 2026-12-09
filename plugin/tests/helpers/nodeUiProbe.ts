/** Browser helpers: resolve UI and consume it in one polling turn, never after an await. */
export const NODE_UI_PROBE = `
const uiEnabled=el=>el&&!el.disabled&&!el.classList.contains('is-disabled')&&el.getAttribute('aria-disabled')!=='true';
const useUi=async(find,use,description=find.toString())=>{let result,last;try{await until(()=>{const el=find();last=el?.outerHTML?.slice(0,800)??null;if(!el?.isConnected)return false;result=use(el);return true});return result}catch(error){throw Error(String(error)+'; UI target: '+description+'; observed '+JSON.stringify({last,menus:[...document.querySelectorAll('.menu-item')].map(el=>({text:el.textContent,disabled:!uiEnabled(el)})),modals:[...document.querySelectorAll('.modal')].map(el=>el.textContent.slice(0,1000))}))}};
const clickUi=find=>useUi(()=>{const el=find();return uiEnabled(el)?el:null},el=>el.click(),find.toString());
const menuUi=async(open,title,use)=>{
  // Dismiss the previous opening, then accept the current connected item. Native menus
  // may reuse their elements; element identity is not a request-completion signal.
  if(document.querySelector('.menu-item')){
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));
    await until(()=>!document.querySelector('.menu-item'));
  }
  await clickUi(open);
  return useUi(()=>[...document.querySelectorAll('.menu-item')].find(item=>item.textContent.includes(title)&&uiEnabled(item)),use,'menu item '+JSON.stringify(title)+' after '+open.toString());
};
`
