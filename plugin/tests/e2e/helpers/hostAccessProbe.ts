export function hostAccessProbe(chat: string, action: string): string {
  return `(async()=>{
    const T=window.__abeleTest,chats=T.ChatService.getInstance(),path=${JSON.stringify(chat)};
    const until=async (label,find)=>{for(let i=0;i<400;i++){const value=find();if(value)return value;await new Promise(r=>setTimeout(r,50))}throw Error('Host access UI did not settle: '+label)};
    const openDetails=async row=>{
      const header=row.querySelector(':scope > .tree-item-self[aria-expanded=false]');
      if(header)header.click();
      const detail=await until('command details button',()=>row.querySelector('.abele-chat-msg_tool-call > .abele-chat-msg__icon'));
      if(detail.getAttribute('aria-expanded')==='false')detail.click();
    };
    const surfaces=window.__e2eHost?.surfaces ?? document;
    const visible=selector=>[...surfaces.querySelectorAll(selector)].filter(el=>el.getClientRects().length);
    const button=(text,root=surfaces)=>[...root.querySelectorAll('button,[role="button"],.menu-item')].find(el=>el.textContent.trim()===text&&el.getClientRects().length);
    const session=chats.getSessionByFile(path);
    ${action}
  })()`
}
