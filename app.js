const $=s=>document.querySelector(s);
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.metadata.readonly';
let driveAccessToken='',driveAccessTokenExpiresAt=0,driveIdentityPromise=null;
const hasGoogleClientId=()=>typeof GOOGLE_CLIENT_ID==='string'&&/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(GOOGLE_CLIENT_ID);
function parseDriveLink(value){
  let url;
  try{url=new URL(value.trim())}catch{return{error:'Paste a valid Google Drive file link.'}}
  if(!['http:','https:'].includes(url.protocol))return{error:'Paste a valid Google Drive file link.'};
  if(!['drive.google.com','docs.google.com'].includes(url.hostname.toLowerCase()))return{error:'Paste a valid Google Drive file link.'};
  if(url.hostname.toLowerCase()==='drive.google.com'){
    const folder=url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([^/]+)\/?$/);
    if(folder)return isDriveId(folder[1])?{folderId:folder[1]}:{error:'Paste a valid Google Drive folder link.'}
  }
  let id='';
  const file=url.pathname.match(/^\/file\/d\/([^/]+)\/(?:view|preview)\/?$/);
  if(file)id=file[1];
  else if(/^\/(?:open|uc)\/?$/.test(url.pathname))id=url.searchParams.get('id')||'';
  return isDriveId(id)?{id}:{error:'Paste a valid Google Drive file link.'}
}
function loadGoogleIdentity(){
  if(window.google&&window.google.accounts&&window.google.accounts.oauth2)return Promise.resolve();
  if(driveIdentityPromise)return driveIdentityPromise;
  driveIdentityPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;
    script.onload=()=>window.google&&window.google.accounts&&window.google.accounts.oauth2
      ?resolve():reject(new Error('Google sign-in did not load.'));
    script.onerror=()=>reject(new Error('Could not load Google sign-in.'));
    document.head.append(script)}).catch(error=>{driveIdentityPromise=null;throw error});
  return driveIdentityPromise}
function requestDriveAccessToken(onToken,onError,prompt,saveForDriveLinks){
  if(!hasGoogleClientId()){
    onError(new Error('Set your Google OAuth Web client ID in drive-config.js first.'));return}
  if(!window.google||!window.google.accounts||!window.google.accounts.oauth2){
    onError(new Error('Google sign-in is still loading. Try again in a moment.'));return}
  try{
    const client=window.google.accounts.oauth2.initTokenClient({
      client_id:GOOGLE_CLIENT_ID,scope:DRIVE_SCOPE,
      callback:response=>{
        if(response.error){onError(new Error(response.error_description||response.error));return}
        if(!response.access_token){onError(new Error('Google did not return an access token.'));return}
        const expiresAt=Date.now()+(Number(response.expires_in)||3600)*1000;
        if(saveForDriveLinks!==false){driveAccessToken=response.access_token;driveAccessTokenExpiresAt=expiresAt}
        onToken(response.access_token,expiresAt)
      },
      error_callback:error=>onError(new Error(error.message||'Google sign-in was not completed.'))});
    client.requestAccessToken({prompt:prompt||'consent'})
  }catch(error){onError(error)}
}
async function listDriveFolder(folderId,token,onProgress){
  const files=[];let pageToken='';
  do{
    const params=new URLSearchParams({
      q:"'"+folderId+"' in parents and trashed = false",pageSize:'1000',orderBy:'name',
      fields:'nextPageToken,files(id,name,mimeType)',supportsAllDrives:'true',includeItemsFromAllDrives:'true'});
    if(pageToken)params.set('pageToken',pageToken);
    const response=await fetch('https://www.googleapis.com/drive/v3/files?'+params.toString(),{
      headers:{authorization:'Bearer '+token}});
    let result;
    try{result=await response.json()}catch{throw new Error('Google Drive returned an unreadable folder response.')}
    if(!response.ok)throw new Error(result.error&&result.error.message||'Google Drive could not list this folder.');
    if(!Array.isArray(result.files))throw new Error('Google Drive returned an invalid folder listing.');
    files.push(...result.files.filter(file=>file&&isDriveId(file.id)&&typeof file.name==='string'&&
      typeof file.mimeType==='string'&&(file.mimeType.startsWith('image/')||file.mimeType.startsWith('video/'))));
    pageToken=result.nextPageToken||'';
    if(onProgress)onProgress(files.length)
  }while(pageToken);
  return files
}
async function getGoogleDriveStorageUsage(token){
  const response=await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',{
    headers:{authorization:'Bearer '+token}});
  let result;
  try{result=await response.json()}catch{throw new Error('Google Drive returned an unreadable storage response.')}
  if(!response.ok)throw new Error(result.error&&result.error.message||'Google Drive could not read storage usage.');
  const quota=result.storageQuota;
  if(!quota)throw new Error('Google Drive did not return storage quota information.');
  const inDrive=Number(quota.usageInDrive),inTrash=Number(quota.usageInDriveTrash||0);
  const bytes=Number.isFinite(inDrive)?inDrive+inTrash:Number(quota.usage);
  if(!Number.isFinite(bytes))throw new Error('Google Drive returned invalid storage usage.');
  const limit=quota.limit==null?null:Number(quota.limit);
  if(limit!==null&&!Number.isFinite(limit))throw new Error('Google Drive returned an invalid storage limit.');
  return{bytes,limit,email:result.user&&result.user.emailAddress||''}}
async function existingDriveIds(ids){
  const found=new Set();
  for(let i=0;i<ids.length;i+=100){
    const {data,error}=await sb.from('media').select('drive_id').in('drive_id',ids.slice(i,i+100));
    if(error)throw error;
    (data||[]).forEach(row=>{if(row.drive_id)found.add(row.drive_id)})
  }
  return found
}
const USERS={gef:{n:'Gef',c:'#2F7F86'},jini:{n:'Jini',c:'#B3265B'}};
const ALBUMS=['Trips','Dates','Home','Anniversary'];
let items=[],trash=[];
let nextId=100,view='timeline',album=null,query='',user=null,userKey=null,who='all',lbList=[],lbIdx=0;
let backgroundTrack=null,musicError='',musicNotice='',musicCoverNotice='';
let selectionMode=false,selectedItems=new Set();
let profilePhotos={gef:null,jini:null};
let supabaseUsagePromise=null;
let supabaseUsage={status:'idle',bytes:0,files:0,error:''};
const googleUsage={
  gef:{status:'idle',bytes:0,limit:null,error:'',email:''},
  jini:{status:'idle',bytes:0,limit:null,error:'',email:''}};
const googleUsageCredentials={gef:null,jini:null};
const googleUsagePromises={gef:null,jini:null};
const googleUsageRequests={gef:0,jini:0};

/* login */
let pick=null;
document.querySelectorAll('.av').forEach(b=>b.onclick=()=>{pick=b.dataset.u;document.querySelectorAll('.av').forEach(x=>x.setAttribute('aria-pressed',x===b));$('#pw').focus()});
$('#eye').onclick=()=>{const p=$('#pw'),s=p.type==='password';p.type=s?'text':'password';$('#eye').textContent=s?'Hide':'Show'};
function updateProfileIcons(){
  ['gef','jini'].forEach(key=>{
    const image=$('#profile'+(key==='gef'?'Gef':'Jini')+'Photo');
    const button=$('#profile'+(key==='gef'?'Gef':'Jini')+'Button');
    const initial=button.querySelector('.profile-initial'),photo=profilePhotos[key];
    if(photo){
      image.src=photo.url;image.classList.remove('hide');initial.classList.add('hide');
      image.onerror=()=>{image.classList.add('hide');initial.classList.remove('hide')}
    }else{
      image.removeAttribute('src');image.classList.add('hide');initial.classList.remove('hide')
    }
    button.setAttribute('aria-label',(photo?'Change ':'Upload ')+USERS[key].n+"'s profile picture")
  })}
function profilePhotoLoadError(error){
  const message=/profile_photos|schema cache|relation .* does not exist/i.test(error.message)
    ?'Profile photos need the latest database setup. Run supabase/setup.sql in Supabase SQL Editor.'
    :'Could not load profile photos: '+error.message;
  toast(message)}
async function refreshProfilePhotos(){
  profilePhotos=await loadProfilePhotos();updateProfileIcons()}
['gef','jini'].forEach(key=>{
  const title=key==='gef'?'Gef':'Jini',button=$('#profile'+title+'Button'),input=$('#profile'+title+'File');
  button.onclick=()=>{
    if(userKey!==key){toast('Sign in as '+title+' to upload '+title+"'s profile picture.");return}
    input.click()
  };
  input.onchange=async()=>{
    const file=input.files&&input.files[0];if(!file)return;
    button.disabled=true;
    try{
      const saved=await saveProfilePhoto(key,file,profilePhotos[key]&&profilePhotos[key].path);
      profilePhotos[key]={path:saved.path,url:saved.url};updateProfileIcons();
      toast(saved.cleanupError?'Profile picture updated, but the previous image could not be removed: '+saved.cleanupError:title+"'s profile picture updated.")
    }catch(error){toast('Could not update '+title+"'s profile picture: "+error.message)}
    finally{button.disabled=false;input.value=''}
  }
});
function enter(k){pick=k;user=USERS[k];userKey=k;$('#login').classList.add('hide');$('#app').classList.remove('hide');$('#mei').textContent=user.n[0];$('#mei').style.background=user.c;$('#men').textContent=user.n;updateProfileIcons();refreshProfilePhotos().catch(profilePhotoLoadError);render();refreshSharedMusic(true).catch(showMusicError);toast('Welcome back, '+user.n)}
function bad(msg){$('#err').textContent=msg;const c=$('#lform');c.classList.remove('shake');void c.offsetWidth;c.classList.add('shake')}
$('#lform').onsubmit=async e=>{e.preventDefault();
  if(!sb)return bad('Add your Supabase URL and key in config.js first.');
  if(!pick||!$('#pw').value)return bad(!pick?'Tap your name first.':'Enter your password.');
  const btn=$('#lform .btn');btn.disabled=true;
  try{const r=await signIn(pick,$('#pw').value);if(!r.ok)return bad(r.msg);
    await loadItems();$('#err').textContent='';enter(pick)}
  catch(x){bad('Could not load your gallery: '+x.message+' (did you run setup.sql?)')}
  finally{btn.disabled=false}};
$('#me').onclick=()=>{if(sb)sb.auth.signOut();driveAccessToken='';driveAccessTokenExpiresAt=0;['gef','jini'].forEach(key=>{googleUsageRequests[key]++;googleUsagePromises[key]=null;googleUsageCredentials[key]=null;googleUsage[key]={status:'idle',bytes:0,limit:null,error:'',email:''}});const audio=$('#musicPlayer');audio.pause();audio.removeAttribute('src');audio.load();backgroundTrack=null;$('#musicBar').classList.add('hide');$('#app').classList.add('hide');$('#login').classList.remove('hide');$('#pw').value='';$('#err').textContent=''};
$('#theme').onclick=()=>{const r=document.documentElement,dark=r.dataset.theme?r.dataset.theme==='dark':matchMedia('(prefers-color-scheme:dark)').matches;r.dataset.theme=dark?'light':'dark';ST.theme=r.dataset.theme;saveState()};

function showMusicError(error){
  musicError=/background_music|schema cache/i.test(error.message)
    ?'Check that background_music has path, title, and cover_path columns and the authenticated read/insert/update/delete policies.'
    :'Could not load shared music: '+error.message;
  if(view==='settings')render();
  toast(musicError)
}
async function refreshSharedMusic(autoplay){
  const track=await loadBackgroundMusic(),audio=$('#musicPlayer'),bar=$('#musicBar');
  backgroundTrack=track;musicError='';
  if(!track){audio.pause();audio.removeAttribute('src');audio.dataset.path='';audio.load();bar.classList.add('hide');if(view==='settings')render();return}
  if(audio.dataset.path!==track.path){audio.src=track.url;audio.dataset.path=track.path;audio.load()}
  $('#musicCover').src=track.coverUrl||'assets/app-bg.jpg';
  $('#musicName').textContent=track.title||'Our shared song';
  $('#musicStatus').textContent='';
  bar.classList.remove('hide');
  restoreMusicBox();
  if(autoplay){
    try{await audio.play()}
    catch{$('#musicStatus').textContent='Autoplay blocked — press Play.'}
  }
  if(view==='settings')render()
}
$('#musicPlayer').onplay=()=>{$('#musicStatus').textContent='Now playing'};
$('#musicPlayer').onpause=()=>{$('#musicStatus').textContent='Paused'};

function constrainMusicBox(left,top,width,height){
  const box=$('#musicBar');
  const maxWidth=Math.max(190,window.innerWidth-16),maxHeight=Math.max(240,window.innerHeight-16);
  width=Math.min(Math.max(190,width),maxWidth);height=Math.min(Math.max(240,height),maxHeight);
  left=Math.min(Math.max(0,left),window.innerWidth-width);
  top=Math.min(Math.max(0,top),window.innerHeight-height);
  box.style.left=left+'px';box.style.top=top+'px';
  box.style.right='auto';box.style.bottom='auto';box.style.transform='none';
  box.style.width=width+'px';box.style.height=height+'px';
  return{left,top,width,height}
}
function saveMusicBox(){
  const box=$('#musicBar'),rect=box.getBoundingClientRect();
  const state={left:rect.left,top:rect.top,width:rect.width,height:rect.height};
  try{localStorage.setItem('gj_music_box',JSON.stringify(state))}
  catch(error){toast('Could not save music player position: '+error.message)}
}
function restoreMusicBox(){
  let state;
  try{state=JSON.parse(localStorage.getItem('gj_music_box')||'null')}
  catch(error){toast('Could not read saved music player position: '+error.message);return}
  if(!state||![state.left,state.top,state.width,state.height].every(Number.isFinite))return;
  constrainMusicBox(state.left,state.top,state.width,state.height)
}
function beginMusicBoxGesture(handle,resize){
  handle.addEventListener('pointerdown',event=>{
    if(event.button!==0&&event.pointerType==='mouse')return;
    event.preventDefault();
    const box=$('#musicBar'),rect=box.getBoundingClientRect();
    const start={x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,width:rect.width,height:rect.height};
    handle.setPointerCapture(event.pointerId);
    const move=moveEvent=>{
      const dx=moveEvent.clientX-start.x,dy=moveEvent.clientY-start.y;
      if(resize)constrainMusicBox(start.left,start.top,start.width+dx,start.height+dy);
      else constrainMusicBox(start.left+dx,start.top+dy,start.width,start.height)
    };
    const finish=()=>{
      handle.removeEventListener('pointermove',move);
      handle.removeEventListener('pointerup',finish);
      handle.removeEventListener('pointercancel',finish);
      if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);
      saveMusicBox()
    };
    handle.addEventListener('pointermove',move);
    handle.addEventListener('pointerup',finish);
    handle.addEventListener('pointercancel',finish)
  })
}
beginMusicBoxGesture($('#musicDragHandle'),false);
beginMusicBoxGesture($('#musicResizeHandle'),true);
window.addEventListener('resize',()=>{
  const box=$('#musicBar');
  if(box.classList.contains('hide')||!box.style.left)return;
  const rect=box.getBoundingClientRect();
  constrainMusicBox(rect.left,rect.top,rect.width,rect.height);saveMusicBox()
});

/* helpers */
function toast(m,undo){const t=el('div','toast',m);t.setAttribute('role','status');
  if(undo){const b=el('button','','Undo');b.style.cssText='margin-left:.8rem;border:0;background:none;color:var(--acc);font-weight:700';b.onclick=()=>{undo();t.remove()};t.append(b)}
  document.body.append(t);setTimeout(()=>t.remove(),undo?6000:2200)}
const bg=i=>`linear-gradient(145deg,hsl(${i.h} 68% 64%),hsl(${(i.h+45)%360} 58% 38%))`;
function mediaEl(i,big){
  if(i.driveId&&isDriveId(i.driveId)){
    if(i.k==='v'&&!big){const card=el('div','drive-video-card');card.append(el('span','','▶'));return card}
    if(i.k==='p'){
      const m=el('img');m.src='https://drive.google.com/thumbnail?id='+i.driveId+'&sz=w'+(big?'1600':'640');
      m.loading='lazy';m.referrerPolicy='no-referrer';m.alt=i.t;
      m.onerror=()=>m.replaceWith(driveFallback(i));return m
    }
  }
  if(i.src){const m=el(i.k==='v'?'video':'img');m.src=i.src;if(i.k==='v'){m.muted=true;m.preload='metadata';if(big){m.controls=true;m.muted=false}}else m.alt=i.t;return m}
  const p=el('div','ph');p.style.background=bg(i);p.style.aspectRatio='1/'+i.r;return p}
function driveFallback(i){const card=el('div','ph drive-fallback','Google Drive preview unavailable');card.setAttribute('role','img');card.setAttribute('aria-label',i.t+' preview unavailable');return card}
function match(i){if(who!=='all'&&i.u!==who)return false;const q=query.trim().toLowerCase();if(!q)return true;
  const mo=new Date(i.d+'T00:00').toLocaleDateString('en',{month:'long',year:'numeric'}).toLowerCase();
  return (i.t+' '+i.a+' '+mo).toLowerCase().includes(q)}
function toggleSelectedItem(id){
  if(selectedItems.has(id))selectedItems.delete(id);else selectedItems.add(id);
  render()
}
function tile(i,list){
  const w=el('div');w.style.position='relative';
  const b=el('button','tile');b.setAttribute('aria-label','Open '+i.t);b.append(mediaEl(i,false));
  if(i.k==='v')b.append(el('span','badge','▶ '+(i.dur||'Video')));
  if(i.driveId)b.append(el('span','drive-badge'+(i.k==='v'?' video':''),'Google Drive'));
  b.append(el('span','cap',i.t));const U=USERS[i.u];if(U){const up=el('span','up',U.n[0]);up.style.background=U.c;up.title='Uploaded by '+U.n;b.append(up)}
  b.onclick=()=>selectionMode?toggleSelectedItem(i.id):openLb(list,list.indexOf(i));
  const h=el('button','heart'+(i.fav?' on':''),i.fav?'♥':'♡');h.setAttribute('aria-label',i.fav?'Remove favorite':'Add favorite');
  h.onclick=e=>{e.stopPropagation();i.fav=!i.fav;persist(i);render()};
  w.classList.toggle('selected-item',selectionMode&&selectedItems.has(i.id));
  w.style.breakInside='avoid';w.append(b,h);
  if(selectionMode){
    const check=el('button','selection-check',selectedItems.has(i.id)?'✓':'');check.type='button';
    check.setAttribute('aria-label',(selectedItems.has(i.id)?'Deselect ':'Select ')+i.t);
    check.setAttribute('aria-pressed',String(selectedItems.has(i.id)));
    check.onclick=e=>{e.stopPropagation();toggleSelectedItem(i.id)};w.append(check)
  }
  return w}
function grid(list){const g=el('div','mas');list.forEach(i=>g.append(tile(i,list)));return g}
function selectionToolbar(list){
  if(!list.length)return null;
  const bar=el('div','selection-toolbar');
  const toggle=el('button','btn ghost',selectionMode?'Done selecting':'Select items');toggle.type='button';
  toggle.onclick=()=>{selectionMode=!selectionMode;if(!selectionMode)selectedItems.clear();render()};
  bar.append(toggle);
  if(!selectionMode)return bar;
  const visibleSelected=list.filter(i=>selectedItems.has(i.id)).length;
  const selectAll=el('button','btn ghost',visibleSelected===list.length?'Deselect all':'Select all');selectAll.type='button';
  selectAll.onclick=()=>{
    if(visibleSelected===list.length)list.forEach(i=>selectedItems.delete(i.id));
    else list.forEach(i=>selectedItems.add(i.id));
    render()
  };
  const count=el('span','selection-count',visibleSelected+' selected');
  const albumSelect=el('select','selection-album');albumSelect.setAttribute('aria-label','Destination album');
  albumSelect.append(new Option('Move to album...',''));ALBUMS.forEach(a=>albumSelect.append(new Option(a,a)));
  const move=el('button','btn','Move');move.type='button';move.disabled=!visibleSelected;
  move.onclick=()=>{const destination=albumSelect.value;if(destination)moveSelectedItems(list,destination)};
  const remove=el('button','btn ghost','Move to Deleted');remove.type='button';remove.disabled=!visibleSelected;
  remove.onclick=()=>deleteSelectedItems(list);
  bar.append(selectAll,count,albumSelect,move,remove);return bar
}
async function moveSelectedItems(list,destination){
  const chosen=list.filter(i=>selectedItems.has(i.id));
  if(!chosen.length)return;
  let moved=0;const failures=[];
  for(const item of chosen){
    const previous=item.a;item.a=destination;
    try{await persist(item);selectedItems.delete(item.id);moved++}
    catch(error){item.a=previous;failures.push(item.t+': '+error.message)}
  }
  render();
  if(failures.length)toast(moved+' moved; '+failures.length+' failed: '+failures[0]);
  else toast('Moved '+moved+' item'+(moved===1?'':'s')+' to '+destination+'.')
}
async function deleteSelectedItems(list){
  const chosen=list.filter(i=>selectedItems.has(i.id));
  if(!chosen.length||!confirm('Move '+chosen.length+' selected item'+(chosen.length===1?'':'s')+' to Recently Deleted? You can restore them for 30 days.'))return;
  let deleted=0;const failures=[];
  for(const item of chosen){
    const previousDeleted=item.del;
    item.del=Date.now();
    try{
      await persist(item);
      items.splice(items.indexOf(item),1);trash.push(item);selectedItems.delete(item.id);deleted++
    }catch(error){item.del=previousDeleted;failures.push(item.t+': '+error.message)}
  }
  selectionMode=false;render();
  if(failures.length)toast(deleted+' moved to Recently Deleted; '+failures.length+' failed: '+failures[0]);
  else toast('Moved '+deleted+' item'+(deleted===1?'':'s')+' to Recently Deleted.')
}
async function permanentlyDeleteItems(list){
  if(!list.length||!confirm('Permanently delete '+list.length+' selected item'+(list.length===1?'':'s')+'? This cannot be undone.'))return;
  let deleted=0;const failures=[];
  for(const item of list){
    try{
      await dbDel(item.id);
      const index=trash.indexOf(item);if(index!==-1)trash.splice(index,1);
      selectedItems.delete(item.id);deleted++
    }catch(error){failures.push(item.t+': '+error.message)}
  }
  render();
  if(failures.length)toast(deleted+' permanently deleted; '+failures.length+' failed: '+failures[0]);
  else toast('Permanently deleted '+deleted+' item'+(deleted===1?'':'s')+'.')
}
async function restoreItems(list){
  if(!list.length)return;
  let restored=0;const failures=[];
  for(const item of list){
    const previousDeleted=item.del;delete item.del;
    try{
      await persist(item);
      const index=trash.indexOf(item);if(index!==-1)trash.splice(index,1);
      items.push(item);selectedItems.delete(item.id);restored++
    }catch(error){item.del=previousDeleted;failures.push(item.t+': '+error.message)}
  }
  render();
  if(failures.length)toast(restored+' restored; '+failures.length+' failed: '+failures[0]);
  else toast('Restored '+restored+' item'+(restored===1?'':'s')+'.')
}

/* views */
function render(){
  const tabs=[['timeline','Timeline'],['calendar','Calendar'],['albums','Albums'],['favs','Favorites'],['trash','Deleted'],['settings','Storage']];
  [$('#tabs'),$('#btabs')].forEach(c=>{c.replaceChildren();tabs.forEach(([k,l])=>{const b=el('button','',l);if(view===k||(k==='albums'&&album))b.setAttribute('aria-current','page');b.onclick=()=>{if(k==='settings')supabaseUsage.status='idle';view=k;album=null;selectionMode=false;selectedItems.clear();render()};c.append(b)})});
  const m=$('#main');m.replaceChildren();if((view!=='albums'&&view!=='calendar'&&view!=='settings'&&view!=='trash')||album){const f=el('div','fl');[['all','Everyone'],['gef','Gef'],['jini','Jini']].forEach(([k,l])=>{const b=el('button','',k==='all'?l:'By '+l);b.setAttribute('aria-pressed',who===k);b.onclick=()=>{who=k;selectedItems.clear();render()};f.append(b)});m.append(f)}
  const sorted=[...items].sort((a,b)=>b.d.localeCompare(a.d)).filter(match);
  const hero=(t,p)=>{const h=el('div','hero');const d=el('div');d.append(el('h2','',t),el('p','',p));h.append(d);return h};
  const selectable=view==='trash'?trash:album?sorted.filter(i=>i.a===album):view==='favs'?sorted.filter(i=>i.fav):view==='timeline'?sorted:[];
  const visibleIds=new Set(selectable.map(i=>i.id));selectedItems=new Set([...selectedItems].filter(id=>visibleIds.has(id)));
  if(view==='calendar'){m.append(hero('Our calendar','Together since December 10, 2024.'),calendarView());return}
  if(album){const l=selectable;const h=hero(album,l.length+' memories');const back=el('button','btn ghost','Back to albums');back.onclick=()=>{album=null;selectionMode=false;selectedItems.clear();render()};const ren=el('button','btn','Rename');ren.onclick=()=>nameDialog('Rename album',album,v=>{const old=album;
    renameAlbumDB(old,v).then(()=>{[...items,...trash].forEach(i=>{if(i.a===old)i.a=v});ALBUMS[ALBUMS.indexOf(old)]=v;album=v;render();toast('Renamed to "'+v+'"')}).catch(x=>toast(x.message))});const del=el('button','btn ghost','Delete album');del.onclick=()=>deleteAlbum(album);const bg2=el('div');bg2.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap';bg2.append(ren,del,back);h.append(bg2);m.append(h);const tools=selectionToolbar(l);if(tools)m.append(tools);m.append(l.length?grid(l):empty());return}
  if(view==='trash'){m.append(hero('Recently deleted','Items wait here for 30 days, then they are removed for good.'),trashView());return}
  if(view==='settings'){m.append(hero('Storage & backup','Where your memories live, and where the safety copy goes.'),settingsView());return}
  if(view==='albums'){const ah=hero('Albums','Group your memories by story.');const nb=el('button','btn','+ New album');nb.onclick=()=>nameDialog('New album','',v=>{createAlbumDB(v).then(()=>{render();toast('Album "'+v+'" created')}).catch(x=>toast(x.message))});ah.append(nb);m.append(ah);const g=el('div','albums');
    ALBUMS.forEach(a=>{const l=items.filter(i=>i.a===a),row=ALBUMROWS.find(x=>x.name===a);
      const cover=row&&row.cover_media_id?[...items,...trash].find(i=>i.id===row.cover_media_id):null;
      const b=el('div','alb'),open=el('div','alb-open');
      const c=cover?mediaEl(cover,false):l[0]?mediaEl({...l[0],src:null}):el('div','ph');
      if(!cover&&!l[0])c.style.background='var(--line)';c.style.aspectRatio='auto';c.style.height='150px';
      const t=el('div','t');t.append(el('h3','',a),el('small','',l.length+' items'));open.append(c,t);
      open.setAttribute('role','button');open.setAttribute('aria-label','Open album '+a);open.tabIndex=0;
      open.onclick=()=>{album=a;render()};open.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open.click()}};
      const choose=el('button','btn ghost','Choose cover');choose.type='button';choose.onclick=()=>coverDialog(a);
      const del=el('button','btn ghost','Delete album');del.type='button';del.onclick=()=>deleteAlbum(a);
      const actions=el('div','album-actions');actions.append(choose,del);
      b.append(open,actions);g.append(b)});m.append(g);return}
  if(view==='favs'){const l=selectable;m.append(hero('Favorites',l.length+' hearts'));const tools=selectionToolbar(l);if(tools)m.append(tools);m.append(l.length?grid(l):empty('Tap the heart on any photo or video to keep it here.'));return}
  m.append(hero('Our timeline',sorted.length+' photos and videos'));
  const tools=selectionToolbar(sorted);if(tools)m.append(tools);
  if(!sorted.length){m.append(empty());return}
  const by={};sorted.forEach(i=>(by[i.d.slice(0,7)]??=[]).push(i));
  Object.keys(by).sort().reverse().forEach(k=>{const h=el('h3','mo',new Date(k+'-01T00:00').toLocaleDateString('en',{month:'long',year:'numeric'}));h.append(el('span','',by[k].length+' items'));m.append(h,grid2(by[k],sorted))})
}
function grid2(list,all){const g=el('div','mas');list.forEach(i=>g.append(tile(i,all)));return g}
function empty(t){const e=el('div','empty',t||'Nothing here yet. Tap + to upload your first memory.');return e}

async function deleteAlbum(name){
  const mediaCount=[...items,...trash].filter(i=>i.a===name).length;
  const detail=mediaCount?' Its '+mediaCount+' photo/video item'+(mediaCount===1?'':'s')+' will stay in your gallery.':'';
  if(!confirm('Delete the album "'+name+'"?'+detail))return;
  try{
    await deleteAlbumDB(name);
    [...items,...trash].forEach(i=>{if(i.a===name)i.a=''});
    if(album===name)album=null;
    selectionMode=false;selectedItems.clear();render();
    toast('Album deleted. Its media remain in your gallery.')
  }catch(error){toast(error.message)}
}

function coverDialog(name){
  const photos=items.filter(i=>i.a===name&&i.k!=='v');
  const ov=el('div','ov'),md=el('div','modal');md.setAttribute('role','dialog');md.setAttribute('aria-label','Choose cover for '+name);
  md.append(el('h2','', 'Choose a cover for '+name),el('p','calendar-legend','Upload a new cover from your device, or choose a photo already in this album.'));
  const error=el('p','err');error.setAttribute('role','alert');error.style.overflowWrap='anywhere';
  const options=el('div','cover-options');
  const close=()=>ov.remove();
  const setCover=async mediaId=>{
    try{await setAlbumCoverDB(name,mediaId);close();render();toast(mediaId?'Album cover updated.':'Album cover removed.')}
    catch(e){
      error.textContent=/cover_media_id|schema cache/i.test(e.message)
        ?"Supabase needs the album-cover database update. In Supabase SQL Editor, run: alter table public.albums add column if not exists cover_media_id uuid references public.media(id) on delete set null; then run: NOTIFY pgrst, 'reload schema';"
        :'Could not update album cover: '+e.message
    }
  };
  const fileInput=el('input');fileInput.type='file';fileInput.accept='image/*';fileInput.className='hide';
  const upload=el('button','btn','Upload cover photo');upload.type='button';
  const uploadNote=el('p','calendar-legend cover-upload-note','The uploaded image will also be added to this album.');
  upload.onclick=()=>fileInput.click();
  fileInput.onchange=async()=>{
    const file=fileInput.files&&fileInput.files[0];
    if(!file)return;
    if(!file.type.startsWith('image/')){error.textContent='Choose an image file for the album cover.';fileInput.value='';return}
    upload.disabled=true;error.textContent='Uploading cover photo...';
    const photo={id:uid(),t:file.name.replace(/\.[^.]+$/,''),d:localDateKey(new Date(file.lastModified||Date.now())),uploadedOn:localDateKey(new Date()),k:'p',a:name,blob:file,src:URL.createObjectURL(file),fav:false,u:userKey};
    items.push(photo);
    try{
      await persist(photo);
      await setAlbumCoverDB(name,photo.id);
      close();render();toast('Cover uploaded and set.')
    }catch(e){
      if(!PATHS[photo.id])items.splice(items.indexOf(photo),1);
      render();
      error.textContent=/cover_media_id|schema cache/i.test(e.message)
        ?"The photo was uploaded, but Supabase needs the album-cover database update. Run the updated supabase/setup.sql in Supabase SQL Editor, then try selecting the uploaded photo as the cover."
        :'Could not upload or set album cover: '+e.message
    }finally{
      upload.disabled=false;fileInput.value=''
    }
  };
  md.append(upload,uploadNote,fileInput);
  photos.forEach(photo=>{
    const option=el('button','cover-option');option.type='button';option.setAttribute('aria-label','Use '+photo.t+' as album cover');
    const image=mediaEl(photo,false);image.className='cover-thumb';option.append(image,el('span','cover-option-title',photo.t));
    option.onclick=()=>setCover(photo.id);options.append(option)
  });
  if(!photos.length)options.append(empty('Add a photo to this album before choosing a cover.'));
  const actions=el('div','mrow'),clear=el('button','btn ghost','Use default cover'),cancel=el('button','btn','Done');
  clear.type=cancel.type='button';clear.onclick=()=>setCover(null);cancel.onclick=close;actions.append(clear,cancel);
  md.append(options,error,actions);ov.append(md);ov.onclick=e=>{if(e.target===ov)close()};document.body.append(ov)
}

function calendarView(){
  const start=Date.UTC(2024,11,10),now=new Date(),today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
  const daysTogether=Math.floor((today-start)/864e5)+1;
  const uploadsByDate={};
  [...items,...trash].forEach(it=>{if(it.uploadedOn)uploadsByDate[it.uploadedOn]=(uploadsByDate[it.uploadedOn]||0)+1});
  const w=el('section','calendar-wrap'),count=el('div','sc together-count');
  count.append(el('span','calendar-kicker','EVERY DAY, A LITTLE MORE'),el('strong','',daysTogether.toLocaleString()+' days together'),el('p','','Our story began on December 10, 2024.'));
  const cal=el('div','sc calendar-card'),nav=el('div','calendar-nav');
  let year=now.getFullYear(),month=now.getMonth();
  const title=el('h3','calendar-month'),prev=el('button','calendar-arrow','‹'),next=el('button','calendar-arrow','›');
  prev.type=next.type='button';prev.setAttribute('aria-label','Previous month');next.setAttribute('aria-label','Next month');
  const grid=el('div','calendar-grid');
  const draw=()=>{
    title.textContent=new Date(Date.UTC(year,month,1)).toLocaleDateString('en',{month:'long',year:'numeric',timeZone:'UTC'});
    prev.disabled=year===2024&&month===11;
    grid.replaceChildren();
    ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach(day=>{const d=el('span','calendar-weekday',day);d.setAttribute('aria-hidden','true');grid.append(d)});
    const firstDay=new Date(Date.UTC(year,month,1)).getUTCDay(),monthLength=new Date(Date.UTC(year,month+1,0)).getUTCDate();
    for(let i=0;i<firstDay;i++)grid.append(el('span','calendar-blank'));
    for(let day=1;day<=monthLength;day++){
      const date=Date.UTC(year,month,day),isMonthsary=day===10&&date>=start,isToday=date===today;
      const dateKey=[year,String(month+1).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
      const uploadCount=uploadsByDate[dateKey]||0;
      const cell=el('div','calendar-day'+(isMonthsary?' monthsary':'')+(isToday?' today':'')+(uploadCount?' has-uploads':''));
      cell.append(el('span','calendar-number',String(day)));
      if(isMonthsary)cell.append(el('small','calendar-label','♥ Monthsary'));
      if(uploadCount)cell.append(el('small','calendar-upload-count',uploadCount+' upload'+(uploadCount===1?'':'s')));
      if(uploadCount)cell.title=uploadCount+' upload'+(uploadCount===1?'':'s')+' on this date';
      if(isToday)cell.setAttribute('aria-current','date');
      grid.append(cell);
    }
  };
  prev.onclick=()=>{month--;if(month<0){month=11;year--}draw()};
  next.onclick=()=>{month++;if(month>11){month=0;year++}draw()};
  nav.append(prev,title,next);cal.append(nav,grid);
  const key=el('p','calendar-legend');
  key.append(el('span','calendar-heart','♥'),document.createTextNode(' Every 10th is our monthsary'));
  const uploadKey=el('p','calendar-legend');uploadKey.append(el('span','calendar-upload-key','●'),document.createTextNode(' Dates with uploaded photos or videos'));
  w.append(count,cal,key,uploadKey);draw();return w
}

/* album names */
function nameDialog(title,init,ok){
  const ov=el('div','ov'),md=el('div','modal');md.setAttribute('role','dialog');md.setAttribute('aria-label',title);
  md.append(el('h2','',title));
  const inp=el('input','nm');inp.value=init;inp.maxLength=40;inp.placeholder='Album name';inp.setAttribute('aria-label','Album name');
  const er=el('p','err');er.style.margin='.5rem 0 0';
  const c=el('button','btn ghost','Cancel');c.onclick=()=>ov.remove();const sv=el('button','btn','Save');
  const go=()=>{const v=inp.value.trim();if(!v){er.textContent='Give it a name.';return}
    if(ALBUMS.some(a=>a.toLowerCase()===v.toLowerCase()&&a!==init)){er.textContent='You already have an album with that name.';return}
    ov.remove();if(v!==init)ok(v)};
  sv.onclick=go;inp.onkeydown=e=>{if(e.key==='Enter')go();if(e.key==='Escape')ov.remove()};
  const r=el('div','mrow');r.style.justifyContent='flex-end';r.append(c,sv);
  md.append(inp,er,r);ov.append(md);ov.onclick=e=>{if(e.target===ov)ov.remove()};document.body.append(ov);inp.focus();inp.select()}
/* recently deleted */
function trashView(){
  const w=el('div');
  if(!trash.length){w.append(empty('Nothing here. Deleted photos and videos wait here for 30 days.'));return w}
  const bar=el('div','selection-toolbar');
  const toggle=el('button','btn ghost',selectionMode?'Done selecting':'Select items');toggle.type='button';
  toggle.onclick=()=>{selectionMode=!selectionMode;if(!selectionMode)selectedItems.clear();render()};
  bar.append(toggle);
  if(selectionMode){
    const visibleSelected=trash.filter(it=>selectedItems.has(it.id)).length;
    const selectAll=el('button','btn ghost',visibleSelected===trash.length?'Deselect all':'Select all');selectAll.type='button';
    selectAll.onclick=()=>{
      if(visibleSelected===trash.length)trash.forEach(it=>selectedItems.delete(it.id));
      else trash.forEach(it=>selectedItems.add(it.id));
      render()
    };
    const count=el('span','selection-count',visibleSelected+' selected');
    const restore=el('button','btn','Restore selected');restore.type='button';restore.disabled=!visibleSelected;
    restore.onclick=()=>restoreItems(trash.filter(it=>selectedItems.has(it.id)));
    const remove=el('button','btn ghost','Delete forever');remove.type='button';remove.disabled=!visibleSelected;
    remove.onclick=()=>permanentlyDeleteItems(trash.filter(it=>selectedItems.has(it.id)));
    bar.append(selectAll,count,restore,remove)
  }
  w.append(bar);
  const g=el('div','mas');
  trash.forEach(it=>{
    const t=el('div','tile');t.style.cursor='default';t.append(mediaEl(it,false));
    if(it.driveId)t.append(el('span','drive-badge'+(it.k==='v'?' video':''),'Google Drive'));
    t.append(el('span','cap',it.t+' · '+Math.max(0,30-Math.floor((Date.now()-it.del)/864e5))+' days left'));
    const bar=el('div','tr');
    const rs=el('button','btn','Restore');rs.onclick=()=>restoreItems([it]);
    const fo=el('button','btn ghost','Delete forever');fo.onclick=()=>permanentlyDeleteItems([it]);
    bar.append(rs,fo);const wrap=el('div');wrap.style.cssText='break-inside:avoid;margin-bottom:.7rem;position:relative';
    wrap.classList.toggle('selected-item',selectionMode&&selectedItems.has(it.id));wrap.append(t,bar);
    if(selectionMode){const check=el('button','selection-check',selectedItems.has(it.id)?'✓':'');check.type='button';
      check.setAttribute('aria-label',(selectedItems.has(it.id)?'Deselect ':'Select ')+it.t);
      check.setAttribute('aria-pressed',String(selectedItems.has(it.id)));
      check.onclick=e=>{e.stopPropagation();toggleSelectedItem(it.id)};wrap.append(check)}
    g.append(wrap)});
  w.append(g);return w}
/* storage & settings */
function card(t,d){const c=el('div','sc');c.append(el('h3','',t),el('p','',d));return c}
function formatUsageSize(bytes){
  const amount=bytes>=1e9?bytes/1e9:bytes/1e6,unit=bytes>=1e9?' GB':' MB';
  return amount.toFixed(2).replace(/\.?0+$/,'')+unit}
function configuredSupabaseLimit(){
  try{const value=Number(localStorage.getItem('gj_supabase_limit_gb'));return Number.isFinite(value)&&value>0?value*1e9:null}
  catch{return null}}
function storageGauge(title){
  const root=el('section','storage-gauge'),heading=el('div','storage-gauge-heading');
  const icon=el('span','storage-gauge-icon','☁'),label=el('strong','',title);
  const status=el('span','storage-gauge-status'),track=el('div','storage-gauge-track'),fill=el('i');
  const details=el('p','storage-gauge-details'),account=el('p','storage-gauge-account');
  const action=el('button','storage-gauge-action');
  track.setAttribute('role','progressbar');track.setAttribute('aria-label',title+' storage usage');
  track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax','100');track.append(fill);
  heading.append(icon,label,status);root.append(heading,track,details,account,action);
  return{root,status,track,fill,details,account,action}}
function updateStorageGauge(gauge,status,details,percent,account){
  gauge.status.textContent=status;gauge.details.textContent=details;gauge.account.textContent=account||'';
  gauge.account.classList.toggle('hide',!account);
  gauge.track.classList.toggle('hide',percent===null);
  if(percent!==null){
    const shown=Math.min(100,percent);
    gauge.track.setAttribute('aria-valuenow',String(Math.round(shown)));
    gauge.track.setAttribute('aria-valuetext',Math.round(percent)+'% used');
    gauge.fill.style.width=shown+'%';
    gauge.root.classList.toggle('near-limit',percent>=85)
  }else gauge.root.classList.remove('near-limit')}
function refreshSupabaseUsage(update){
  if(supabaseUsagePromise){update();return supabaseUsagePromise.then(update)}
  supabaseUsage.status='loading';supabaseUsage.error='';update();
  supabaseUsagePromise=getSupabaseStorageUsage().then(result=>{
    supabaseUsage={status:'ready',bytes:result.bytes,files:result.files,error:''}
  }).catch(error=>{
    supabaseUsage={status:'error',bytes:0,files:0,error:error.message||'Could not read Supabase storage usage.'}
  }).finally(()=>{supabaseUsagePromise=null;update()});
  return supabaseUsagePromise}
function refreshGoogleUsage(key,update){
  if(googleUsagePromises[key]){update();return googleUsagePromises[key].then(update)}
  const request=++googleUsageRequests[key],usage=googleUsage[key];
  usage.status='loading';usage.error='';update();
  googleUsagePromises[key]=new Promise((resolve,reject)=>{
    const fetchUsage=token=>getGoogleDriveStorageUsage(token).then(resolve,reject);
    const saved=googleUsageCredentials[key];
    if(saved&&saved.expiresAt>Date.now())fetchUsage(saved.token);
    else loadGoogleIdentity().then(()=>requestDriveAccessToken((token,expiresAt)=>{
      googleUsageCredentials[key]={token,expiresAt};fetchUsage(token)
    },reject,'select_account',false)).catch(reject)
  }).then(result=>{
    if(request===googleUsageRequests[key])googleUsage[key]={status:'ready',bytes:result.bytes,limit:result.limit,error:'',email:result.email}
  }).catch(error=>{
    if(request===googleUsageRequests[key])googleUsage[key]={...googleUsage[key],status:'error',error:error.message||'Could not read Google Drive storage usage.'}
  }).finally(()=>{if(request===googleUsageRequests[key]){googleUsagePromises[key]=null;update()}});
  return googleUsagePromises[key]}
function storageUsageView(){
  const wrap=el('div','storage-usage-grid'),supabase=storageGauge('Supabase Storage');
  const limitDetails=el('details','storage-limit-details'),limitSummary=el('summary','','Set Supabase capacity');
  const limitRow=el('div','storage-limit-row'),limitLabel=el('label','', 'Limit (GB)');
  const limitInput=el('input');limitInput.type='number';limitInput.min='0.01';limitInput.step='0.1';
  limitInput.placeholder='e.g. 15';limitInput.setAttribute('aria-label','Supabase storage limit in gigabytes');
  const currentLimit=configuredSupabaseLimit();if(currentLimit)limitInput.value=(currentLimit/1e9).toString();
  limitLabel.append(limitInput);
  const saveLimit=el('button','btn ghost','Save');saveLimit.type='button';
  const limitMessage=el('p','storage-limit-note','This limit is saved on this device. Set it to your Supabase plan allowance.');
  limitRow.append(limitLabel,saveLimit);limitDetails.append(limitSummary,limitRow,limitMessage);
  const updateSupabase=()=>{
    const limit=configuredSupabaseLimit();
    if(supabaseUsage.status==='loading'){
      updateStorageGauge(supabase,'Checking…','Reading media bucket usage…',null)
    }else if(supabaseUsage.status==='error'){
      updateStorageGauge(supabase,'Unavailable',supabaseUsage.error,null)
    }else if(supabaseUsage.status==='ready'){
      const percent=limit?supabaseUsage.bytes/limit*100:null;
      const state=percent===null?'Limit not set':percent>=100?'Over limit':Math.round(percent)+'% full';
      const details=limit?formatUsageSize(supabaseUsage.bytes)+' of '+formatUsageSize(limit)+' used':
        formatUsageSize(supabaseUsage.bytes)+' used · set capacity for percentage';
      updateStorageGauge(supabase,state,details,percent)
    }else updateStorageGauge(supabase,'Checking…','Storage usage has not been checked yet.',null);
    supabase.action.textContent='Refresh';supabase.action.disabled=supabaseUsage.status==='loading';
    supabase.action.onclick=()=>refreshSupabaseUsage(updateSupabase)
  };
  saveLimit.onclick=()=>{
    const value=limitInput.value.trim(),gb=Number(value);
    if(!value||!Number.isFinite(gb)||gb<=0){limitMessage.textContent='Enter a storage limit greater than 0 GB.';return}
    try{
      localStorage.setItem('gj_supabase_limit_gb',String(gb));
      limitMessage.textContent='Supabase storage limit saved.';
      updateSupabase()
    }catch(error){limitMessage.textContent='Could not save this limit on the device: '+error.message}
  };
  supabase.action.setAttribute('aria-label','Refresh Supabase usage');
  supabase.root.append(limitDetails);
  updateSupabase();
  if(supabaseUsage.status==='idle'||supabaseUsage.status==='loading')refreshSupabaseUsage(updateSupabase);

  const updateGoogle=key=>{
    const usage=googleUsage[key],gauge=googleGauges[key];
    if(usage.status==='loading')updateStorageGauge(gauge,'Checking…','Reading Google Drive quota…',null);
    else if(usage.status==='error')updateStorageGauge(gauge,'Unavailable',usage.error,null);
    else if(usage.status==='ready'){
      const percent=usage.limit?usage.bytes/usage.limit*100:null;
      const state=percent===null?'Limit unavailable':percent>=100?'Over limit':Math.round(percent)+'% full';
      const details=usage.limit?formatUsageSize(usage.bytes)+' of '+formatUsageSize(usage.limit)+' used':
        formatUsageSize(usage.bytes)+' used · quota limit unavailable';
      updateStorageGauge(gauge,state,details,percent,usage.email?'Account: '+usage.email:'')
    }else updateStorageGauge(gauge,'Not connected','Connect this Google account to check usage.',null);
    gauge.action.textContent=usage.status==='ready'?'Refresh':'Connect';
    gauge.action.disabled=usage.status==='loading';
    gauge.action.setAttribute('aria-label',(usage.status==='ready'?'Refresh ':'Connect ')+USERS[key].n+' Google Drive usage');
    gauge.action.onclick=()=>refreshGoogleUsage(key,()=>updateGoogle(key))
  };
  const googleGauges={
    gef:storageGauge('Gef · Google Drive'),
    jini:storageGauge('Jini · Google Drive')};
  updateGoogle('gef');updateGoogle('jini');
  wrap.append(supabase.root,googleGauges.gef.root,googleGauges.jini.root);
  wrap.append(el('p','storage-usage-note','Google account storage is shared with Gmail and Google Photos.'));
  return wrap}
function settingsView(){
  const w=el('div','set');
  const a=card('Where your files live','Photos and videos are saved in your Supabase project, so Gef and Jini see the same gallery on any device. Now: '+items.length+' items, and '+trash.length+' in Recently deleted.');
  const lb=el('button','btn','Download list backup');lb.onclick=exportList;
  const tip=el('p','','Tip: open any photo or video and tap Download to save the original file. The Supabase meter above includes all files in the media bucket, including deleted items until they are permanently removed.');
  tip.style.marginTop='.8rem';a.append(lb,tip);
  const p=card('Change my password','Signed in as '+user.n+'. Use 12 or more characters.');
  const o=el('input'),n=el('input'),msg=el('p','err');
  [o,n].forEach((x,i)=>{x.type='password';x.placeholder=i?'New password':'Current password';x.className='nm';x.autocomplete=i?'new-password':'current-password'});
  const pb=el('button','btn','Change password');pb.style.marginTop='.6rem';
  pb.onclick=async()=>{const r=await changePw(userKey,o.value,n.value);msg.textContent=r.ok?'':r.msg;if(r.ok){o.value=n.value='';toast('Password changed')}};
  p.append(o,n,msg,pb);
  w.append(storageUsageView(),a,musicSettingsView(),p);return w}
function musicSettingsView(){
  const c=card('Shared background music','Upload an MP3 and its cover photo. The player stays docked on the side; browsers may require you to press Play.');
  const current=el('p','music-current',backgroundTrack?'Current song: '+backgroundTrack.title:'No shared song uploaded yet.');
  const input=el('input','nm');input.type='file';input.accept='.mp3,audio/mpeg';input.setAttribute('aria-label','Choose an MP3 file');
  const selected=el('p','music-selection','Choose an MP3 file above, then click Upload MP3.');selected.setAttribute('aria-live','polite');
  const msg=el('p','music-message');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');msg.textContent=musicError||musicNotice;
  const upload=el('button','btn','Upload MP3');upload.type='button';
  let uploading=false;
  const uploadSelectedFile=async()=>{
    const file=input.files&&input.files[0];
    if(uploading)return;
    if(!file){musicNotice='Choose an MP3 file first.';msg.textContent=musicNotice;toast(musicNotice);return}
    if(!/\.mp3$/i.test(file.name)){musicNotice='That file does not have an .mp3 extension. Choose an MP3 file.';msg.textContent=musicNotice;toast(musicNotice);return}
    uploading=true;upload.disabled=true;musicNotice='Uploading "'+file.name+'" to shared storage...';msg.textContent=musicNotice;
    try{
      backgroundTrack=await uploadBackgroundMusic(file);
      musicError='';musicNotice='MP3 uploaded and saved for both of you.';
      current.textContent='Current song: '+backgroundTrack.title;
      input.value='';selected.textContent='Saved: '+file.name;
      msg.textContent=musicNotice;
      try{await refreshSharedMusic(true)}
      catch(error){musicNotice='MP3 saved for both of you, but the player could not load it: '+error.message}
      render();toast(musicNotice)
    }catch(error){
      musicError=/background_music|schema cache/i.test(error.message)
        ?'MP3 upload failed: Supabase cannot access the background_music table. Check its authenticated policies and table columns.'
        :'MP3 upload failed: '+error.message;
      musicNotice='';msg.textContent=musicError;toast(musicError)
    }finally{
      uploading=false;upload.disabled=false
    }
  };
  input.onchange=()=>{
    const file=input.files&&input.files[0];
    musicNotice='';msg.textContent='';
    if(!file){selected.textContent='Choose an MP3 file to upload it automatically.';return}
    selected.textContent='Selected: '+file.name+' ('+(file.size/1048576).toFixed(2)+' MB). Upload starting...';
    uploadSelectedFile()
  };
  upload.onclick=uploadSelectedFile;
  const row=el('div','music-actions');row.append(upload);
  if(backgroundTrack){
    const remove=el('button','btn ghost','Remove song');remove.type='button';
    remove.onclick=async()=>{
      if(!confirm('Remove the shared song for both of you?'))return;
      remove.disabled=true;
      try{await removeBackgroundMusic();backgroundTrack=null;musicError='';await refreshSharedMusic(false);render();toast('Shared song removed.')}
      catch(error){msg.textContent='Could not remove the shared song: '+error.message;remove.disabled=false}
    };
    row.append(remove)
  }
  c.append(current,input,selected,msg,row);
  const coverInput=el('input','nm');coverInput.type='file';coverInput.accept='image/*';coverInput.setAttribute('aria-label','Choose cover photo for shared music');
  const coverSelected=el('p','music-selection',backgroundTrack&&backgroundTrack.coverUrl?'A cover photo is set. Choose another image to replace it.':'Choose a cover photo after uploading the MP3.');
  const coverMsg=el('p','music-message');coverMsg.setAttribute('role','status');coverMsg.setAttribute('aria-live','polite');coverMsg.textContent=musicCoverNotice;
  coverInput.disabled=!backgroundTrack;
  coverInput.onchange=async()=>{
    const file=coverInput.files&&coverInput.files[0];
    if(!file)return;
    if(!file.type.startsWith('image/')){coverMsg.textContent='Choose an image file for the music cover.';coverInput.value='';return}
    coverInput.disabled=true;coverMsg.textContent='Uploading cover photo...';
    try{
      await uploadBackgroundMusicCover(file);
      musicCoverNotice='Cover photo saved for both of you.';
      coverSelected.textContent='Cover saved: '+file.name;
      await refreshSharedMusic(false);render()
    }catch(error){
      coverMsg.textContent=/cover_path|schema cache/i.test(error.message)
        ?'Supabase needs the cover_path column on background_music. Add it in Table Editor, then try again.'
        :'Could not save the music cover: '+error.message;
      musicCoverNotice=coverMsg.textContent;
      coverInput.disabled=false
    }finally{coverInput.value=''}
  };
  const coverTitle=el('h3','','Player cover photo');coverTitle.style.marginTop='1.2rem';
  c.append(coverTitle,coverInput,coverSelected,coverMsg);return c
}
function openLb(list,i){lbList=list;lbIdx=i;drawLb()}
function drawLb(){document.querySelector('.lb')?.remove();const it=lbList[lbIdx];if(!it)return;
  const lb=el('div','lb');lb.setAttribute('role','dialog');lb.setAttribute('aria-label',it.t);
  const top=el('div','bar2');const x=el('button','x','Close');x.onclick=closeLb;
  const hb=el('button','x',it.fav?'♥ Favorited':'♡ Favorite');hb.onclick=()=>{it.fav=!it.fav;persist(it);drawLb();render()};const del=el('button','x','Delete');
  del.onclick=()=>{if(!confirm('Move "'+it.t+'" to Recently deleted? You can restore it for 30 days.'))return;
    const at=items.indexOf(it);items.splice(at,1);it.del=Date.now();trash.push(it);persist(it);closeLb();render();
    toast('Moved to Recently deleted',()=>{trash.splice(trash.indexOf(it),1);delete it.del;items.splice(at,0,it);persist(it);render()})};
  top.append(x,hb);
  if(it.driveId&&isDriveId(it.driveId)){
    const driveLink=el('a','x drive-open','Open in Drive');driveLink.href='https://drive.google.com/file/d/'+it.driveId+'/view';
    driveLink.target='_blank';driveLink.rel='noopener noreferrer';top.append(driveLink,del)
  }else{
    const dlb=el('button','x','Download');dlb.onclick=()=>downloadItem(it);top.append(dlb,del)
  }
  const st=el('div','st');
  if(it.driveId&&isDriveId(it.driveId)&&it.k==='v'){
    const frame=el('iframe');frame.src='https://drive.google.com/file/d/'+it.driveId+'/preview';
    frame.allow='autoplay; fullscreen';frame.allowFullscreen=true;frame.loading='lazy';frame.referrerPolicy='no-referrer';
    frame.title=it.t;st.append(frame)
  }else if(it.k==='v'&&!it.src){const p=mediaEl(it);p.style.display='grid';p.style.placeItems='center';p.append(el('span','', '▶ '+it.dur));p.lastChild.style.cssText='font-size:2rem';st.append(p)}else st.append(mediaEl(it,true));
  const pv=el('button','nv','‹'),nx=el('button','nv','›');pv.style.left='.6rem';nx.style.right='.6rem';pv.setAttribute('aria-label','Previous');nx.setAttribute('aria-label','Next');
  pv.onclick=()=>step(-1);nx.onclick=()=>step(1);
  const ft=el('div','ft');ft.append(el('h3','',it.t),el('small','',new Date(it.d+'T00:00').toLocaleDateString('en',{dateStyle:'long'})+' · '+it.a+' · Uploaded by '+(USERS[it.u]?USERS[it.u].n:'Unknown')));
  lb.append(top,st,pv,nx,ft);document.body.append(lb);x.focus()}
function step(n){lbIdx=(lbIdx+n+lbList.length)%lbList.length;drawLb()}
function closeLb(){document.querySelector('.lb')?.remove()}
document.addEventListener('keydown',e=>{if(!document.querySelector('.lb'))return;if(e.key==='Escape')closeLb();if(e.key==='ArrowLeft')step(-1);if(e.key==='ArrowRight')step(1)});

/* upload */
$('#q').oninput=e=>{query=e.target.value;render()};
$('#fab').onclick=openUpload;
$('#driveFab').onclick=openDriveDialog;
function openDriveDialog(){
  const ov=el('div','ov'),md=el('div','modal');md.setAttribute('role','dialog');md.setAttribute('aria-label','Add a Google Drive link');
  md.append(el('h2','','Add a Drive link'));
  const link=el('input','nm');link.type='url';link.placeholder='Paste a Google Drive share link';link.setAttribute('aria-label','Drive link');
  const title=el('input','nm');title.type='text';title.maxLength=120;title.placeholder='Title';title.setAttribute('aria-label','Title');
  const kind=el('select');kind.setAttribute('aria-label','Type');
  kind.append(new Option('Video','video'),new Option('Photo','photo'));
  const albumSelect=el('select');albumSelect.setAttribute('aria-label','Album');albumSelect.append(new Option('No album',''));
  ALBUMS.forEach(name=>albumSelect.append(new Option(name,name)));
  if(album)albumSelect.value=album;
  const linkWrap=el('label','row','Drive link');linkWrap.append(link);
  const titleWrap=el('label','row','Title');titleWrap.append(title);
  const kindWrap=el('label','row','Type');kindWrap.append(kind);
  const albumWrap=el('label','row','Album');albumWrap.append(albumSelect);
  const note=el('p','calendar-legend',"Share the file as 'Anyone with the link - Viewer', or it may not load.");
  const folderNote=el('p','calendar-legend','Folder import adds supported photos and videos directly inside the folder. Nested folders and other file types are skipped.');
  folderNote.classList.add('hide');
  const driveStatus=el('p','calendar-legend');driveStatus.setAttribute('role','status');driveStatus.setAttribute('aria-live','polite');
  const error=el('p','err');error.setAttribute('role','alert');error.style.overflowWrap='anywhere';
  const cancel=el('button','btn ghost','Cancel');cancel.type='button';cancel.onclick=()=>ov.remove();
  const connect=el('button','btn ghost','Connect Google Drive');connect.type='button';connect.classList.add('hide');
  const save=el('button','btn','Add link');save.type='button';
  const updateLinkType=()=>{
    const parsed=parseDriveLink(link.value),isFolder=!!parsed.folderId;
    titleWrap.classList.toggle('hide',isFolder);kindWrap.classList.toggle('hide',isFolder);
    folderNote.classList.toggle('hide',!isFolder);connect.classList.toggle('hide',!isFolder);
    save.textContent=isFolder?'Import folder':'Add link';
    if(!isFolder){driveStatus.textContent='';connect.disabled=false;return}
    if(driveAccessToken&&driveAccessTokenExpiresAt>Date.now()){
      driveStatus.textContent='Google Drive is connected for this browser session.';connect.disabled=false;return}
    driveStatus.textContent=hasGoogleClientId()?'Loading Google sign-in...':'Set the Google OAuth Web client ID in drive-config.js.';
    connect.disabled=!hasGoogleClientId();
    const folderId=parsed.folderId;
    if(hasGoogleClientId())loadGoogleIdentity().then(()=>{
      if(parseDriveLink(link.value).folderId!==folderId)return;
      if(!driveAccessToken)driveStatus.textContent='Connect Google Drive to import this folder.';
      connect.disabled=false
    }).catch(e=>{if(parseDriveLink(link.value).folderId===folderId)driveStatus.textContent=e.message;connect.disabled=false})
  };
  link.oninput=updateLinkType;
  connect.onclick=()=>{
    if(!hasGoogleClientId()){driveStatus.textContent='Set your Google OAuth Web client ID in drive-config.js first.';return}
    connect.disabled=true;driveStatus.textContent='Waiting for Google authorization...';
    requestDriveAccessToken(()=>{
      connect.disabled=false;driveStatus.textContent='Google Drive connected for this browser session.'
    },e=>{
      connect.disabled=false;driveStatus.textContent='Could not connect Google Drive: '+e.message
    })
  };
  save.onclick=async()=>{
    const parsed=parseDriveLink(link.value);
    if(parsed.error){error.textContent=parsed.error;return}
    save.disabled=true;error.textContent='';
    if(parsed.folderId){
      if(!driveAccessToken||driveAccessTokenExpiresAt<=Date.now()){
        error.textContent='Connect Google Drive before importing this folder.';save.disabled=false;return}
      const token=driveAccessToken;
      try{
        driveStatus.textContent='Reading files from the folder...';
        const files=await listDriveFolder(parsed.folderId,token,count=>{driveStatus.textContent='Found '+count+' supported photos/videos so far...'});
        if(!files.length)throw new Error('No supported photos or videos were found directly inside this folder.');
        const existing=await existingDriveIds(files.map(file=>file.id));
        const newFiles=files.filter(file=>!existing.has(file.id));
        const skipped=files.length-newFiles.length;
        if(!newFiles.length){
          driveStatus.textContent='All '+files.length+' supported files are already in the gallery.';
          save.disabled=false;return}
        const day=localDateKey(new Date());
        const imported=newFiles.map(file=>({id:uid(),t:file.name.replace(/\.[^.]+$/,'')||'Untitled',d:day,uploadedOn:day,
          k:file.mimeType.startsWith('video/')?'v':'p',a:albumSelect.value,fav:false,u:userKey,driveId:file.id,newDrive:true}));
        driveStatus.textContent='Saving '+imported.length+' items to the gallery...';
        try{await persistDriveBatch(imported)}
        catch(e){
          const saved=e.savedItems||[];
          if(saved.length){items.unshift(...saved);view='timeline';album=null;render()}
          error.textContent=e.message;save.disabled=false;return
        }
        items.unshift(...imported);ov.remove();view='timeline';album=null;render();
        toast('Added '+imported.length+' Drive item'+(imported.length===1?'':'s')+
          (skipped?' ('+skipped+' already in the gallery)':''));return
      }catch(e){error.textContent='Folder import failed: '+e.message;save.disabled=false;return}
    }
    const item={id:uid(),t:title.value.trim()||'Untitled',d:localDateKey(new Date()),uploadedOn:localDateKey(new Date()),
      k:kind.value==='photo'?'p':'v',a:albumSelect.value,fav:false,u:userKey,driveId:parsed.id,newDrive:true};
    try{
      await persist(item);items.unshift(item);ov.remove();view='timeline';album=null;render();toast('Drive link added')
    }catch(e){error.textContent='Could not save this Drive link: '+e.message;save.disabled=false}
  };
  const actions=el('div','mrow'),buttons=el('div');buttons.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap';
  buttons.append(cancel,connect,save);actions.append(buttons);
  md.append(linkWrap,titleWrap,kindWrap,albumWrap,note,folderNote,driveStatus,error,actions);
  ov.append(md);ov.onclick=e=>{if(e.target===ov)ov.remove()};document.body.append(ov);link.focus()
}
function openUpload(){
  const ov=el('div','ov'),md=el('div','modal');md.setAttribute('role','dialog');md.setAttribute('aria-label','Upload');
  md.append(el('h2','','Add to our story'));
  const dz=el('label','drop');dz.append(el('div','', 'Drop photos and videos here, or tap to choose'));
  const inp=el('input');inp.type='file';inp.multiple=true;inp.accept='image/*,video/*';inp.className='hide';dz.append(inp);
  const list=el('div'),files=[];let done=0;
  const add=el('button','btn','Add to gallery');add.disabled=true;
  const sel=el('select');ALBUMS.forEach(a=>sel.append(new Option(a,a)));sel.setAttribute('aria-label','Album');if(album)sel.value=album;
  const cancel=el('button','btn ghost','Cancel');cancel.onclick=()=>ov.remove();
  function take(fl){[...fl].forEach(f=>{if(!/^(image|video)\//.test(f.type))return;files.push(f);
    const r=el('div','row');r.append(el('span','',f.name));const b=el('div','bar'),i=el('i');b.append(i);r.append(b);list.append(r);
    let p=0;const t=setInterval(()=>{p+=Math.random()*28+8;if(p>=100){p=100;clearInterval(t);done++;add.disabled=done<files.length}i.style.width=p+'%'},180)})}
  inp.onchange=()=>take(inp.files);
  ['dragover','dragenter'].forEach(n=>dz.addEventListener(n,e=>{e.preventDefault();dz.classList.add('over')}));
  ['dragleave','drop'].forEach(n=>dz.addEventListener(n,e=>{e.preventDefault();dz.classList.remove('over')}));
  dz.addEventListener('drop',e=>take(e.dataTransfer.files));
  add.onclick=()=>{files.forEach(f=>{const it={id:uid(),t:f.name.replace(/\.[^.]+$/,''),d:new Date(f.lastModified||Date.now()).toISOString().slice(0,10),uploadedOn:localDateKey(new Date()),k:f.type.startsWith('video')?'v':'p',a:sel.value,blob:f,src:URL.createObjectURL(f),fav:false,u:userKey};items.push(it);persist(it).catch(x=>{const at=items.indexOf(it);if(at>-1)items.splice(at,1);render();toast('Upload failed: '+(x.message||x))})});
    ov.remove();view='timeline';album=null;render();toast(files.length+' added to '+sel.value)};
  const row=el('div','mrow');const r2=el('div');r2.style.cssText='display:flex;gap:.5rem;align-items:center';r2.append(el('span','', 'Album'),sel);const r3=el('div');r3.style.cssText='display:flex;gap:.5rem';r3.append(cancel,add);row.append(r2,r3);
  md.append(dz,list,row);ov.append(md);ov.onclick=e=>{if(e.target===ov)ov.remove()};document.body.append(ov)}

/* start */
(async function init(){
  ST=loadState();if(ST.theme)document.documentElement.dataset.theme=ST.theme;
  if(!sb){$('#err').textContent='Add your Supabase URL and key in config.js first.';return}
  const {data}=await sb.auth.getSession();
  if(data.session){const k=data.session.user.email.split('@')[0];
    if(USERS[k]){try{await loadItems();enter(k)}catch(e){$('#err').textContent='Could not load: '+e.message}}}
  window.addEventListener('focus',async()=>{if(userKey){try{await loadItems();render()}catch(e){}try{await refreshProfilePhotos()}catch(error){profilePhotoLoadError(error)}}});
})();
