const tools = `
  const choose = async title => {
    editor.focus();
    editor.key({ key: 'P', code:'KeyP', keyCode:80, metaKey:true, shiftKey:true });
    const item = () => [...document.querySelectorAll('.palette-name')].find(el=>el.title===title);
    await wait(item);
    item().click();
  };
  const typeValue = (area,value)=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(area,value);
    area.dispatchEvent(new Event('input',{bubbles:true}));
  };
`;

export const checkTable =
  tools +
  `
  await choose('view: data table');
  await wait(()=>document.querySelector('.data-grid tbody button'));
  document.querySelector('.data-grid thead button').click();
  await wait(()=>document.querySelector('.data-grid tbody button').textContent==='a');
  document.querySelector('.data-grid tbody button').click();
  await wait(()=>document.querySelector('.data-grid textarea'));
  typeValue(document.querySelector('.data-grid textarea'),'a,b');
  await delay(20);
  document.querySelector('.data-grid footer button:last-child').click();
  await wait(()=>editor.getValue().includes('"a,b"'));
  document.querySelector('.data-grid header button:last-child').click();
  await wait(()=>!document.querySelector('.data-grid'));
  editor.focus();
  editor.key({ key:'s', code:'KeyS', keyCode:83, metaKey:true });
  return editor.getValue();
`;

export const checkPromptAndPaste =
  tools +
  `
  const original=editor.getValue();
  await choose('edit: fill prompt template');
  await wait(()=>document.querySelector('.prompt-form textarea'));
  typeValue(document.querySelector('.prompt-form textarea'),'Jane');
  await wait(()=>document.querySelector('.prompt-form pre').textContent.includes('Jane'));
  let copied;
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text}}});
  try {
    document.querySelector('.prompt-form footer button').click();
    await wait(()=>!document.querySelector('.prompt-form'));
    if(copied!=='Jane Jane\\n' || editor.getValue()!==original) throw new Error('Prompt copy changed document or duplicated fields');
  } finally {delete navigator.clipboard}
  editor.focus();
  editor.select(original.length);
  const canvas=document.createElement('canvas');
  canvas.width=13;canvas.height=7;
  const blob=await new Promise(resolve=>canvas.toBlob(resolve));
  const paste=new Event("paste",{bubbles:true,cancelable:true});
  Object.defineProperty(paste,"clipboardData",{value:{files:[new File([blob],"shot.png",{type:"image/png"})]}});
  view().contentDOM.dispatchEvent(paste);
  await wait(()=>editor.getValue().includes('panqe-image-'));
  editor.select(0);
  editor.key({key:'s',code:'KeyS',keyCode:83,metaKey:true});
  editor.key({key:'V',code:'KeyV',keyCode:86,metaKey:true,shiftKey:true});
  await wait(()=>document.querySelector('.preview img.md-image')?.naturalWidth===13);
  document.querySelector('.preview-header [aria-label="close preview"]').click();
  await wait(()=>!document.querySelector('.preview'));
  return editor.getValue();
`;
