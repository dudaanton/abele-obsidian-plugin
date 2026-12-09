/** Browser helpers: resolve UI and consume it in one polling turn, never after an await. */
export const NODE_UI_PROBE = `
const useUi=async(find,use)=>{let result;await until(()=>{const el=find();if(!el?.isConnected)return false;result=use(el);return true});return result};
const clickUi=find=>useUi(()=>{const el=find();return el&&!el.disabled&&!el.classList.contains('is-disabled')?el:null},el=>el.click());
const menuUi=async(open,title,use)=>{const previous=new Set(document.querySelectorAll('.menu-item'));await clickUi(open);return useUi(()=>[...document.querySelectorAll('.menu-item')].find(item=>!previous.has(item)&&item.textContent.includes(title)),use)};
`
