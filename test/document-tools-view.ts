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
  const editFirst = async value => {
    await wait(()=>document.querySelector('.data-grid tbody button:not([disabled])'));
    document.querySelector('.data-grid tbody button:not([disabled])').click();
    await wait(()=>document.querySelector('.data-grid textarea'));
    typeValue(document.querySelector('.data-grid textarea'), value);
    await delay(20);
  };
  const closeKey = () => editor.key({key:'w',code:'KeyW',keyCode:87,metaKey:true});
  const saveKey = () => editor.key({key:'s',code:'KeyS',keyCode:83,metaKey:true});
`;

export const checkTable =
  tools +
  `
  const original=editor.getValue();
  await choose('view: data table');
  await wait(()=>document.querySelector('.data-grid tbody button'));
  document.querySelector('.data-grid thead button').click();
  await wait(()=>document.querySelector('.data-grid tbody button').textContent==='a');
  await editFirst('temporary');
  document.querySelector('.data-grid .apply-cell').click();
  await wait(()=>editor.getValue().includes('temporary') && !document.querySelector('.data-grid textarea'));
  editor.key({key:'z',code:'KeyZ',keyCode:90,metaKey:true});
  await wait(()=>editor.getValue()===original && document.querySelector('.data-grid tbody button').textContent==='a');
  await editFirst('a,b');
  closeKey();
  await wait(()=>!document.querySelector('.data-grid'));
  editor.focus();
  saveKey();
  return editor.getValue();
`;

export const checkJsonTable =
  tools +
  `
  await choose('view: data table');
  await editFirst('invalid');
  saveKey();
  await wait(()=>document.querySelector('.data-grid footer')?.textContent.includes('valid JSON'));
  closeKey();
  await choose('file: save');
  await choose('view: data table');
  await wait(()=>document.querySelector('.data-grid textarea')?.value==='invalid');
  if(editor.getValue()!=='[1]') throw new Error('Invalid cell changed source');
  document.querySelector('.data-grid textarea').focus();
  editor.key({key:'Escape',code:'Escape'});
  await wait(()=>!document.querySelector('.data-grid textarea'));
  await editFirst('2');
  saveKey();
  await wait(()=>editor.getValue()==='[2]' && !document.querySelector('.data-grid textarea'));
  await editFirst('3');
  await choose('file: save');
  await wait(()=>editor.getValue()==='[3]' && !document.querySelector('.data-grid textarea'));
  await editFirst('4');
  document.querySelector('.cog').click();
  await wait(()=>editor.path().endsWith('/settings.json'));
  document.querySelector('.cog').click();
  await wait(()=>editor.path().endsWith('/data.json'));
  if (editor.getValue()!=='[4]') throw new Error('Switch lost the table draft');
  editor.focus();
  saveKey();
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
  const caret=view().state.selection.main;
  if (!caret.empty || caret.head!==editor.getValue().length) throw new Error('Caret before pasted link');
  editor.select(0);
  editor.key({key:'s',code:'KeyS',keyCode:83,metaKey:true});
  editor.key({key:'V',code:'KeyV',keyCode:86,metaKey:true,shiftKey:true});
  await wait(()=>document.querySelector('.preview img.md-image')?.naturalWidth===13);
  document.querySelector('.preview-header [aria-label="close preview"]').click();
  await wait(()=>!document.querySelector('.preview'));
  return editor.getValue();
`;
