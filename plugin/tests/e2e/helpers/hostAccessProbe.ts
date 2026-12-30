export function hostAccessProbe(chat: string, action: string): string {
  return `(async()=>{
    const T=window.__abeleTest,chats=T.ChatService.getInstance(),path=${JSON.stringify(chat)};
    const until=async find=>{for(let i=0;i<400;i++){const value=find();if(value)return value;await new Promise(r=>setTimeout(r,50))}throw Error('Host access UI did not settle')};
    const visible=selector=>[...document.querySelectorAll(selector)].filter(el=>el.getClientRects().length);
    const button=(text,root=document)=>[...root.querySelectorAll('button,[role="button"],.menu-item')].find(el=>el.textContent.trim()===text&&el.getClientRects().length);
    const session=chats.getSessionByFile(path);
    ${action}
  })()`
}
